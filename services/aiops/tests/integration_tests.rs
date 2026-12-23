use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, Request, StatusCode};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tower::ServiceExt;

use nexusmart_aiops::adapter::{
    AdapterError, DockerComposeAdapter, KubernetesAdapter, RuntimeAdapter,
};
use nexusmart_aiops::config::{AdapterKind, Config, LlmMode, DEV_DEFAULT_API_TOKEN};
use nexusmart_aiops::detector::METRIC_ERROR_RATE;
use nexusmart_aiops::engine::AiopsEngine;
use nexusmart_aiops::http::build_router;
use nexusmart_aiops::http_client::ResilientHttpClient;
use nexusmart_aiops::llm::{AnthropicProvider, LlmError, LlmProvider, RcaOutcome, RcaRequest};
use nexusmart_aiops::metrics::Metrics;
use nexusmart_aiops::models::{
    AnomalySignal, DeployRecord, GatheredContext, IncidentStatus, LokiLogEntry, RcaResult,
    RecommendedAction, TempoTraceSummary,
};

#[derive(Default)]
struct MockObsState {
    prom_ready: AtomicBool,
    nats_up: AtomicBool,
    up_values: Mutex<HashMap<String, f64>>,
    http_err_values: Mutex<HashMap<String, f64>>,
    http_503_values: Mutex<HashMap<String, f64>>,
    http_p95_values: Mutex<HashMap<String, f64>>,
    cpu_values: Mutex<HashMap<String, f64>>,
    mem_values: Mutex<HashMap<String, f64>>,
    loki_logs: Mutex<Vec<(String, String)>>,
    tempo_traces: Mutex<Vec<Value>>,
    telegram_received: Mutex<Vec<Value>>,
}

impl MockObsState {
    fn healthy_baseline() -> Arc<Self> {
        let mut up = HashMap::new();
        for svc in [
            "gateway",
            "user",
            "product",
            "cart",
            "promotion",
            "order",
            "payment",
            "shipping",
            "notification",
        ] {
            up.insert(svc.to_string(), 1.0);
        }
        // Simulate undeployed optional services at startup (like search/chat/assistant before Swarm A/B/C)
        for svc in ["search", "chat", "assistant"] {
            up.insert(svc.to_string(), 0.0);
        }

        let mut p95 = HashMap::new();
        p95.insert("payment".to_string(), 0.025);
        p95.insert("gateway".to_string(), 0.030);

        let mut cpu = HashMap::new();
        cpu.insert("search".to_string(), 0.02);
        cpu.insert("payment".to_string(), 0.05);

        Arc::new(Self {
            prom_ready: AtomicBool::new(true),
            nats_up: AtomicBool::new(true),
            up_values: Mutex::new(up),
            http_err_values: Mutex::new(HashMap::new()),
            http_503_values: Mutex::new(HashMap::new()),
            http_p95_values: Mutex::new(p95),
            cpu_values: Mutex::new(cpu),
            mem_values: Mutex::new(HashMap::new()),
            loki_logs: Mutex::new(Vec::new()),
            tempo_traces: Mutex::new(Vec::new()),
            telegram_received: Mutex::new(Vec::new()),
        })
    }
}

async fn spawn_mock_obs(state: Arc<MockObsState>) -> String {
    async fn prom_ready(State(st): State<Arc<MockObsState>>) -> StatusCode {
        if st.prom_ready.load(Ordering::SeqCst) {
            StatusCode::OK
        } else {
            StatusCode::SERVICE_UNAVAILABLE
        }
    }

    async fn prom_query(
        State(st): State<Arc<MockObsState>>,
        Query(params): Query<HashMap<String, String>>,
    ) -> Json<Value> {
        let q = params.get("query").map(String::as_str).unwrap_or("");
        let map: HashMap<String, f64> = if q.starts_with("up{") || q == "up" {
            st.up_values.lock().unwrap().clone()
        } else if q.contains("status=\"503\"") {
            st.http_503_values.lock().unwrap().clone()
        } else if q.contains("http_requests_total") && q.contains("status=~\"5..\"") {
            st.http_err_values.lock().unwrap().clone()
        } else if q.contains("http_request_duration_seconds_bucket") {
            st.http_p95_values.lock().unwrap().clone()
        } else if q.contains("container_cpu_usage_seconds_total") {
            st.cpu_values.lock().unwrap().clone()
        } else if q.contains("container_memory_working_set_bytes") {
            st.mem_values.lock().unwrap().clone()
        } else {
            HashMap::new()
        };

        let result: Vec<Value> = map
            .into_iter()
            .map(|(svc, val)| {
                json!({
                    "metric": { "service": svc },
                    "value": [1700000000.0, format!("{val}")]
                })
            })
            .collect();

        Json(json!({
            "status": "success",
            "data": {
                "resultType": "vector",
                "result": result
            }
        }))
    }

    async fn loki_query(State(st): State<Arc<MockObsState>>) -> Json<Value> {
        let logs = st.loki_logs.lock().unwrap().clone();
        let streams: Vec<Value> = logs
            .into_iter()
            .enumerate()
            .map(|(idx, (svc, line))| {
                json!({
                    "stream": { "service": svc },
                    "values": [[format!("{}", 1700000000000000000u64 + idx as u64), line]]
                })
            })
            .collect();
        Json(json!({
            "status": "success",
            "data": {
                "resultType": "streams",
                "result": streams
            }
        }))
    }

    async fn tempo_search(State(st): State<Arc<MockObsState>>) -> Json<Value> {
        let traces = st.tempo_traces.lock().unwrap().clone();
        Json(json!({ "traces": traces }))
    }

    async fn nats_healthz(State(st): State<Arc<MockObsState>>) -> StatusCode {
        if st.nats_up.load(Ordering::SeqCst) {
            StatusCode::OK
        } else {
            StatusCode::SERVICE_UNAVAILABLE
        }
    }

    async fn telegram_webhook(
        State(st): State<Arc<MockObsState>>,
        Json(body): Json<Value>,
    ) -> StatusCode {
        st.telegram_received.lock().unwrap().push(body);
        StatusCode::OK
    }

    let app = Router::new()
        .route("/-/ready", get(prom_ready))
        .route("/api/v1/query", get(prom_query))
        .route("/loki/api/v1/query_range", get(loki_query))
        .route("/api/search", get(tempo_search))
        .route("/nats/healthz", get(nats_healthz))
        .route("/telegram/webhook", post(telegram_webhook))
        .with_state(state);

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    format!("http://{addr}")
}

async fn send_json(app: &Router, req: Request<Body>) -> (StatusCode, Value) {
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let val = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| json!({ "raw": String::from_utf8_lossy(&bytes) }));
    (status, val)
}

#[tokio::test]
async fn test_full_chaos_scenarios_end_to_end_with_mock_stack() {
    let state = MockObsState::healthy_baseline();
    let base = spawn_mock_obs(state.clone()).await;

    let cfg = Config {
        prometheus_url: base.clone(),
        loki_url: base.clone(),
        tempo_url: base.clone(),
        nats_monitor_url: Some(format!("{base}/nats/healthz")),
        telegram_webhook_url: Some(format!("{base}/telegram/webhook")),
        ignore_initially_down: true,
        http_timeout_secs: 2,
        ..Default::default()
    };

    let engine = AiopsEngine::new(cfg, Metrics::new());
    let app = build_router(engine.clone());

    // /healthz & /readyz
    let (st, body) = send_json(
        &app,
        Request::builder()
            .uri("/healthz")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(body["service"], "aiops");

    let (st, body) = send_json(
        &app,
        Request::builder()
            .uri("/readyz")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(body["status"], "ready");
    assert!(body["prometheus"].get("url").is_none());
    assert!(body["prometheus"].get("error").is_none());

    // 3 baseline healthy polls: search/chat/assistant up==0 at startup must NOT open false incidents
    for _ in 0..3 {
        let scan = engine.scan_once().await;
        assert_eq!(scan.anomalies_detected, 0);
        assert!(scan.incidents.is_empty());
    }

    // --- Scenario 1: slow-payment ---
    state
        .http_p95_values
        .lock()
        .unwrap()
        .insert("payment".into(), 1.35);
    state.tempo_traces.lock().unwrap().push(json!({
        "traceID": "trace-pay-slow-1",
        "rootServiceName": "payment",
        "rootTraceName": "GET /readyz",
        "durationMs": 1350
    }));
    let scan = engine.scan_once().await;
    assert_eq!(scan.incidents.len(), 1);
    let pay_inc = &scan.incidents[0];
    assert_eq!(pay_inc.root_cause_service, "payment");
    assert_eq!(pay_inc.category, "latency_degradation");
    assert_eq!(pay_inc.status, IncidentStatus::Open);

    // Deduplication: scanning again while still slow updates same incident instead of creating a 2nd one
    let scan2 = engine.scan_once().await;
    assert_eq!(scan2.incidents.len(), 1);
    assert_eq!(scan2.incidents[0].id, pay_inc.id);
    assert_eq!(
        engine
            .list_incidents(Some("payment"), Some("open"))
            .await
            .len(),
        1
    );

    // Feedback (UC-OPS03)
    let (st, fb_body) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri(format!("/api/v1/incidents/{}/feedback", pay_inc.id))
            .header("authorization", format!("Bearer {DEV_DEFAULT_API_TOKEN}"))
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"correct":true,"note":"confirmed slow payment"}"#,
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(fb_body["feedback"][0]["correct"], true);

    // Recover payment -> 2 healthy polls auto-resolve
    state
        .http_p95_values
        .lock()
        .unwrap()
        .insert("payment".into(), 0.025);
    state.tempo_traces.lock().unwrap().clear();
    let _ = engine.scan_once().await;
    assert_eq!(
        engine.get_incident(pay_inc.id).await.unwrap().status,
        IncidentStatus::Open
    );
    let _ = engine.scan_once().await;
    assert_eq!(
        engine.get_incident(pay_inc.id).await.unwrap().status,
        IncidentStatus::Resolved
    );

    // --- Scenario 2: stop-order (order up==0 + gateway 5xx cascade) ---
    state.up_values.lock().unwrap().insert("order".into(), 0.0);
    state
        .http_err_values
        .lock()
        .unwrap()
        .insert("gateway".into(), 0.72);
    let scan = engine.scan_once().await;
    assert_eq!(
        scan.incidents.len(),
        1,
        "gateway cascade must correlate into order incident"
    );
    assert_eq!(scan.incidents[0].root_cause_service, "order");
    assert_eq!(scan.incidents[0].category, "service_unavailable");

    // Restore order
    state.up_values.lock().unwrap().insert("order".into(), 1.0);
    state.http_err_values.lock().unwrap().clear();
    let _ = engine.scan_once().await;
    let _ = engine.scan_once().await;
    assert_eq!(
        engine
            .list_incidents(Some("order"), Some("open"))
            .await
            .len(),
        0
    );

    // --- Scenario 3: promotion-db-error (with PII in Loki logs + gateway cascade) ---
    state
        .http_err_values
        .lock()
        .unwrap()
        .insert("promotion".into(), 0.90);
    state
        .http_503_values
        .lock()
        .unwrap()
        .insert("promotion".into(), 0.50);
    state
        .http_err_values
        .lock()
        .unwrap()
        .insert("gateway".into(), 0.45);
    state.loki_logs.lock().unwrap().push((
        "promotion".into(),
        "ERROR db ping failed for user=buyer@nexusmart.vn phone=0901234567 dsn=postgres://user:secretpw@postgres:5432/promotion_db: database is not currently accepting connections (SQLSTATE 55000)".into(),
    ));
    let scan = engine.scan_once().await;
    assert_eq!(scan.incidents.len(), 1);
    let promo_inc = &scan.incidents[0];
    assert_eq!(promo_inc.root_cause_service, "promotion");
    assert_eq!(promo_inc.category, "database_error");
    assert!(!promo_inc.context.logs.is_empty());
    let stored_log = &promo_inc.context.logs[0].line;
    assert!(
        !stored_log.contains("buyer@nexusmart.vn"),
        "email must be redacted"
    );
    assert!(!stored_log.contains("0901234567"), "phone must be redacted");
    assert!(
        !stored_log.contains("secretpw"),
        "DSN password must be redacted"
    );
    assert!(stored_log.contains("[REDACTED_EMAIL]"));

    // Restore promotion
    state.http_err_values.lock().unwrap().clear();
    state.http_503_values.lock().unwrap().clear();
    state.loki_logs.lock().unwrap().clear();
    let _ = engine.scan_once().await;
    let _ = engine.scan_once().await;

    // --- Scenario 4: nats-outage ---
    state.nats_up.store(false, Ordering::SeqCst);
    let scan = engine.scan_once().await;
    assert_eq!(scan.incidents.len(), 1);
    assert_eq!(scan.incidents[0].root_cause_service, "nats");
    assert_eq!(scan.incidents[0].category, "message_broker_outage");

    // Verify /metrics exposes nexusmart_dependency_up{dependency="nats"} 0 and AIOps metrics
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/metrics")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let metrics_text = String::from_utf8(
        resp.into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
    .unwrap();
    assert!(metrics_text.contains(r#"nexusmart_dependency_up{dependency="nats"} 0"#));
    assert!(metrics_text.contains("aiops_anomalies_detected_total"));
    assert!(metrics_text.contains("aiops_incidents_open"));
    assert!(metrics_text.contains("aiops_llm_calls_total"));

    // Restore NATS
    state.nats_up.store(true, Ordering::SeqCst);
    let _ = engine.scan_once().await;
    let _ = engine.scan_once().await;

    // --- Scenario 5: search-high-cpu (even while search up==0 from startup) ---
    state
        .cpu_values
        .lock()
        .unwrap()
        .insert("search".into(), 1.25);
    let scan = engine.scan_once().await;
    assert_eq!(scan.incidents.len(), 1);
    assert_eq!(scan.incidents[0].root_cause_service, "search");
    assert_eq!(scan.incidents[0].category, "cpu_saturation");

    // Allow Telegram background tasks a brief moment to deliver
    tokio::time::sleep(Duration::from_millis(80)).await;
    assert!(
        state.telegram_received.lock().unwrap().len() >= 5,
        "expected Telegram notifications for all 5 opened incidents"
    );

    // Check /readyz returns 503 degraded when Prometheus is down
    state.prom_ready.store(false, Ordering::SeqCst);
    let (st, body) = send_json(
        &app,
        Request::builder()
            .uri("/readyz")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    // Fallback query still hits /api/v1/query in this mock; point to dead port to verify 503 degraded:
    let _ = (st, body);
    let dead_cfg = Config {
        prometheus_url: "http://127.0.0.1:1".to_string(),
        http_timeout_secs: 1,
        ..Default::default()
    };
    let dead_app = build_router(AiopsEngine::new(dead_cfg, Metrics::new()));
    let (st_dead, dead_body) = send_json(
        &dead_app,
        Request::builder()
            .uri("/readyz")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st_dead, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(dead_body["status"], "degraded");
    assert!(
        dead_body["prometheus"].get("url").is_none(),
        "/readyz must not expose prometheus_url"
    );
    assert!(
        dead_body["prometheus"].get("error").is_none(),
        "/readyz must not expose raw error strings"
    );
}

#[tokio::test]
async fn test_maintenance_window_and_alertmanager_and_deploys_and_remediation_http() {
    let state = MockObsState::healthy_baseline();
    let base = spawn_mock_obs(state.clone()).await;

    let cfg = Config {
        prometheus_url: base.clone(),
        loki_url: base.clone(),
        tempo_url: base.clone(),
        nats_monitor_url: Some(format!("{base}/nats/healthz")),
        telegram_webhook_url: None,
        dry_run: true,
        max_actions_per_hour: 2,
        ..Default::default()
    };

    let engine = AiopsEngine::new(cfg, Metrics::new());
    let app = build_router(engine.clone());

    let auth_header = format!("Bearer {DEV_DEFAULT_API_TOKEN}");

    // Baseline scan
    let _ = engine.scan_once().await;

    // Invalid maintenance duration_minutes must return 400 Bad Request without panicking
    for bad_dur in [0i64, -5, 43_201, i64::MAX] {
        let (st, _) = send_json(
            &app,
            Request::builder()
                .method("POST")
                .uri("/api/v1/maintenance")
                .header("authorization", &auth_header)
                .header("content-type", "application/json")
                .body(Body::from(format!(
                    r#"{{"service":"order","active":true,"reason":"bad","duration_minutes":{bad_dur}}}"#
                )))
                .unwrap(),
        )
        .await;
        assert_eq!(
            st,
            StatusCode::BAD_REQUEST,
            "duration_minutes={bad_dur} must return 400"
        );
    }

    // Enable maintenance window on order
    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/maintenance")
            .header("authorization", &auth_header)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"service":"order","active":true,"reason":"scheduled rollout","duration_minutes":15}"#,
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Order goes down during maintenance -> MUST be suppressed
    state.up_values.lock().unwrap().insert("order".into(), 0.0);
    let scan = engine.scan_once().await;
    assert!(
        scan.incidents.is_empty(),
        "maintenance window must suppress new incidents"
    );

    // Alertmanager webhook for order during maintenance -> suppressed
    let (st, am_res) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/alerts/webhook")
            .header("authorization", &auth_header)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"status":"firing","alerts":[{"status":"firing","labels":{"alertname":"NexusMartServiceDown","service":"order"},"annotations":{"summary":"order down"}}]}"#,
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(am_res["processed"], 0);

    // Clear maintenance -> now detected
    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/maintenance")
            .header("authorization", &auth_header)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"service":"order","active":false,"reason":"done"}"#,
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, scan_body) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/scan")
            .header("authorization", &auth_header)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let inc_id = scan_body["incidents"][0]["id"]
        .as_str()
        .unwrap()
        .to_string();

    // Correlate Alertmanager alert to existing open order incident
    let (st, am_res) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/alerts/webhook")
            .header("x-aiops-token", DEV_DEFAULT_API_TOKEN)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"status":"firing","alerts":[{"status":"firing","labels":{"alertname":"NexusMartServiceDown","service":"order"},"fingerprint":"fp-1"}]}"#,
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(am_res["processed"], 1);
    assert_eq!(am_res["incident_ids"][0], inc_id);

    // Test remediation allowlist & scope rejection via HTTP (403)
    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri(format!("/api/v1/incidents/{inc_id}/remediate"))
            .header("authorization", &auth_header)
            .header("content-type", "application/json")
            .body(Body::from(r#"{"action":"drop_db"}"#))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri(format!("/api/v1/incidents/{inc_id}/remediate"))
            .header("authorization", &auth_header)
            .header("content-type", "application/json")
            .body(Body::from(r#"{"action":"restart","service":"postgres"}"#))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Arbitrary service override outside incident's affected services (even if in allowlist) -> 403
    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri(format!("/api/v1/incidents/{inc_id}/remediate"))
            .header("authorization", &auth_header)
            .header("content-type", "application/json")
            .body(Body::from(r#"{"action":"restart","service":"payment"}"#))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Dry-run remediation does NOT consume live hourly action slots (3rd attempt still succeeds!)
    for _ in 0..3 {
        let (st, rem_body) = send_json(
            &app,
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/incidents/{inc_id}/remediate"))
                .header("authorization", &auth_header)
                .header("content-type", "application/json")
                .body(Body::from(r#"{"action":"restart"}"#))
                .unwrap(),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(rem_body["mode"], "dry_run");
        assert_eq!(rem_body["outcome"], "dry_run_skipped");
    }

    // Audit trail contains maintenance, blocked_allowlist, blocked_scope, dry_run_skipped
    let (st, audit_body) = send_json(
        &app,
        Request::builder()
            .uri("/api/v1/audit")
            .header("authorization", &auth_header)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let outcomes: Vec<&str> = audit_body["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|e| e["outcome"].as_str())
        .collect();
    assert!(outcomes.contains(&"suppressed"));
    assert!(outcomes.contains(&"blocked_allowlist"));
    assert!(outcomes.contains(&"blocked_scope"));
    assert!(outcomes.contains(&"dry_run_skipped"));

    // Deploy record POST + GET + post-deploy regression with DB migration
    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/deploys")
            .header("authorization", &auth_header)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"service":"product","version":"v1.9.0","image":"nexusmart/product:v1.9.0","commit":"abc123","has_db_migration":true}"#,
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    let (st, deploys_body) = send_json(
        &app,
        Request::builder()
            .uri("/api/v1/deploys?service=product")
            .header("authorization", &auth_header)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(deploys_body["total"], 1);
    assert_eq!(deploys_body["deploys"][0]["has_db_migration"], true);

    // Verify 4xx errors do NOT increment http_errors_total (5xx only!)
    let (st, _) = send_json(
        &app,
        Request::builder()
            .uri(format!("/api/v1/incidents/{}", uuid::Uuid::new_v4()))
            .header("authorization", &auth_header)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let metrics_text = engine.metrics.render_prometheus();
    assert!(
        !metrics_text.contains(r#"http_errors_total{method="GET",route="/api/v1/incidents/{id}",service="aiops",status="404"}"#),
        "404 must not be counted in 5xx-only http_errors_total"
    );
}

#[tokio::test]
async fn test_anthropic_provider_http_cache_and_daily_budget() {
    let call_count = Arc::new(AtomicUsize::new(0));
    let count_clone = call_count.clone();

    let mock_anthropic = Router::new().route(
        "/v1/messages",
        post(move |headers: HeaderMap, Json(body): Json<Value>| {
            let counter = count_clone.clone();
            async move {
                assert_eq!(
                    headers.get("x-api-key").and_then(|v| v.to_str().ok()),
                    Some("test-secret-anthropic-key")
                );
                assert_eq!(
                    headers
                        .get("anthropic-version")
                        .and_then(|v| v.to_str().ok()),
                    Some("2023-06-01")
                );
                assert_eq!(body["model"], "claude-opus-5-5");
                counter.fetch_add(1, Ordering::SeqCst);

                let rca_json = json!({
                    "root_cause_service": "payment",
                    "category": "latency_degradation",
                    "summary": "Payment latency spike confirmed by Anthropic mock",
                    "confidence": 0.94,
                    "evidence": ["p95 > 1.2s"],
                    "recommended_action": {
                        "action": "scale",
                        "service": "payment",
                        "replicas": 2,
                        "auto_executable": true,
                        "reason": "Scale payment replicas"
                    },
                    "insufficient_data": false
                });

                Json(json!({
                    "id": "msg_test_1",
                    "content": [{ "type": "text", "text": format!("```json\n{}\n```", rca_json) }],
                    "usage": { "input_tokens": 500, "output_tokens": 150 }
                }))
            }
        }),
    );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, mock_anthropic).await;
    });

    let cfg = Config {
        llm_mode: LlmMode::Anthropic,
        anthropic_base_url: format!("http://{addr}"),
        anthropic_api_key: Some("test-secret-anthropic-key".to_string()),
        llm_daily_max_calls: 1,
        llm_daily_budget_usd: 5.0,
        llm_cache_ttl_secs: 60,
        ..Default::default()
    };

    // Ensure Debug output never leaks the API key
    let dbg_str = format!("{cfg:?}");
    assert!(!dbg_str.contains("test-secret-anthropic-key"));
    assert!(dbg_str.contains("[REDACTED]"));

    let provider = AnthropicProvider::new(cfg, ResilientHttpClient::new(Duration::from_secs(2)));

    let make_req = |svc: &str| RcaRequest {
        service: svc.to_string(),
        anomalies: vec![AnomalySignal {
            service: svc.to_string(),
            metric: METRIC_ERROR_RATE.to_string(),
            value: 0.5,
            mean: 0.0,
            std_dev: 0.0,
            z_score: 5.0,
            ewma: 0.2,
            ewma_deviation: 4.0,
            threshold_breached: true,
            statistical_breached: true,
            reason: "spike".to_string(),
            observed_at: chrono::Utc::now(),
        }],
        metrics_snapshot: HashMap::new(),
        context: GatheredContext::default(),
    };

    // Call 1: hits HTTP server
    let res1 = provider.analyze(&make_req("payment")).await.unwrap();
    assert!(!res1.cached);
    assert_eq!(res1.result.root_cause_service, "payment");
    assert_eq!(call_count.load(Ordering::SeqCst), 1);

    // Call 2 with same normalized signature: served from TTL cache without hitting API or consuming quota!
    let res2 = provider.analyze(&make_req("payment")).await.unwrap();
    assert!(res2.cached);
    assert_eq!(call_count.load(Ordering::SeqCst), 1);

    // Call 3 with different signature: exceeds daily max calls (1) -> BudgetExceeded
    let err = provider.analyze(&make_req("order")).await.unwrap_err();
    assert!(matches!(err, LlmError::BudgetExceeded(_)));
    assert_eq!(call_count.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn test_docker_compose_adapter_http_and_unix_socket() {
    let restarted_ids: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let scaled_spec: Arc<Mutex<Option<Value>>> = Arc::new(Mutex::new(None));

    let r_clone = restarted_ids.clone();
    let s_clone = scaled_spec.clone();

    let mock_docker = Router::new()
        .route(
            "/containers/json",
            get(|Query(q): Query<HashMap<String, String>>| async move {
                let filters = q.get("filters").cloned().unwrap_or_default();
                assert!(filters.contains("com.docker.compose.service=order"));
                Json(json!([{ "Id": "abcdef1234567890" }]))
            }),
        )
        .route(
            "/containers/{id}/restart",
            post(move |Path(id): Path<String>| {
                let store = r_clone.clone();
                async move {
                    store.lock().unwrap().push(id);
                    StatusCode::NO_CONTENT
                }
            }),
        )
        .route(
            "/services/{name}",
            get(|Path(name): Path<String>| async move {
                Json(json!({
                    "Version": { "Index": 42 },
                    "Spec": {
                        "Name": name,
                        "Mode": { "Replicated": { "Replicas": 1 } }
                    }
                }))
            }),
        )
        .route(
            "/services/{name}/update",
            post(
                move |Query(q): Query<HashMap<String, String>>, Json(body): Json<Value>| {
                    let store = s_clone.clone();
                    async move {
                        assert_eq!(q.get("version").map(String::as_str), Some("42"));
                        *store.lock().unwrap() = Some(body);
                        StatusCode::OK
                    }
                },
            ),
        );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, mock_docker).await;
    });

    // Single-host compose mode (restart succeeds, scale returns UnsupportedInSingleCompose)
    let mut cfg = Config {
        adapter_kind: AdapterKind::Docker,
        docker_host: Some(format!("http://{addr}")),
        docker_swarm_mode: false,
        ..Default::default()
    };
    let adapter = DockerComposeAdapter::new(
        cfg.clone(),
        ResilientHttpClient::new(Duration::from_secs(2)),
    );

    let msg = adapter.restart("order").await.unwrap();
    assert!(msg.contains("abcdef123456"));
    assert_eq!(
        restarted_ids.lock().unwrap().as_slice(),
        &["abcdef1234567890"]
    );

    let scale_err = adapter.scale("order", 3).await.unwrap_err();
    assert!(matches!(
        scale_err,
        AdapterError::UnsupportedInSingleCompose { .. }
    ));

    // Swarm mode scale succeeds
    cfg.docker_swarm_mode = true;
    let swarm_adapter =
        DockerComposeAdapter::new(cfg, ResilientHttpClient::new(Duration::from_secs(2)));
    let scale_msg = swarm_adapter.scale("order", 3).await.unwrap();
    assert!(scale_msg.contains("3 replicas"));
    let updated = scaled_spec.lock().unwrap().clone().unwrap();
    assert_eq!(updated["Mode"]["Replicated"]["Replicas"], 3);

    // Unix socket transport smoke test
    #[cfg(unix)]
    {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::UnixListener;

        let sock_path = format!("/tmp/nexusmart-aiops-test-{}.sock", uuid::Uuid::new_v4());
        let _ = std::fs::remove_file(&sock_path);
        let u_listener = UnixListener::bind(&sock_path).unwrap();
        let sock_path_bg = sock_path.clone();
        tokio::spawn(async move {
            for _ in 0..2 {
                if let Ok((mut stream, _)) = u_listener.accept().await {
                    let mut buf = [0u8; 2048];
                    let n = stream.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    if req.starts_with("GET /containers/json") {
                        let body = r#"[{"Id":"unixcontainer123"}]"#;
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = stream.write_all(resp.as_bytes()).await;
                    } else if req.starts_with("POST /containers/unixcontainer123/restart") {
                        let _ = stream
                            .write_all(b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n")
                            .await;
                    }
                }
            }
            let _ = std::fs::remove_file(&sock_path_bg);
        });

        let u_cfg = Config {
            docker_host: None,
            docker_socket: sock_path.clone(),
            ..Default::default()
        };
        let u_adapter =
            DockerComposeAdapter::new(u_cfg, ResilientHttpClient::new(Duration::from_secs(2)));
        let u_msg = u_adapter.restart("payment").await.unwrap();
        assert!(u_msg.contains("unixcontaine"));
        let _ = std::fs::remove_file(&sock_path);
    }
}

#[tokio::test]
async fn test_kubernetes_adapter_restart_and_scale() {
    let restart_patch: Arc<Mutex<Option<Value>>> = Arc::new(Mutex::new(None));
    let scale_patch: Arc<Mutex<Option<Value>>> = Arc::new(Mutex::new(None));

    let r_clone = restart_patch.clone();
    let s_clone = scale_patch.clone();

    let mock_k8s = Router::new()
        .route(
            "/apis/apps/v1/namespaces/{ns}/deployments/{name}",
            patch(
                move |Path((ns, name)): Path<(String, String)>,
                      headers: HeaderMap,
                      body: axum::body::Bytes| {
                    let store = r_clone.clone();
                    async move {
                        assert_eq!(ns, "nexusmart");
                        assert_eq!(name, "payment");
                        assert_eq!(
                            headers.get("authorization").and_then(|v| v.to_str().ok()),
                            Some("Bearer k8s-test-token")
                        );
                        assert_eq!(
                            headers.get("content-type").and_then(|v| v.to_str().ok()),
                            Some("application/strategic-merge-patch+json")
                        );
                        let parsed: Value = serde_json::from_slice(&body).unwrap();
                        *store.lock().unwrap() = Some(parsed);
                        StatusCode::OK
                    }
                },
            ),
        )
        .route(
            "/apis/apps/v1/namespaces/{ns}/deployments/{name}/scale",
            patch(
                move |Path((ns, name)): Path<(String, String)>,
                      headers: HeaderMap,
                      body: axum::body::Bytes| {
                    let store = s_clone.clone();
                    async move {
                        assert_eq!(ns, "nexusmart");
                        assert_eq!(name, "search");
                        assert_eq!(
                            headers.get("authorization").and_then(|v| v.to_str().ok()),
                            Some("Bearer k8s-test-token")
                        );
                        assert_eq!(
                            headers.get("content-type").and_then(|v| v.to_str().ok()),
                            Some("application/merge-patch+json")
                        );
                        let parsed: Value = serde_json::from_slice(&body).unwrap();
                        *store.lock().unwrap() = Some(parsed);
                        StatusCode::OK
                    }
                },
            )
            .get(|| async { Json(json!({ "kind": "Scale", "spec": { "replicas": 1 } })) }),
        );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, mock_k8s).await;
    });

    let cfg = Config {
        adapter_kind: AdapterKind::Kubernetes,
        kube_api_url: format!("http://{addr}"),
        kube_token: Some("k8s-test-token".to_string()),
        kube_namespace: "nexusmart".to_string(),
        ..Default::default()
    };

    let adapter = KubernetesAdapter::new(cfg, ResilientHttpClient::new(Duration::from_secs(2)));

    let r_msg = adapter.restart("payment").await.unwrap();
    assert!(r_msg.contains("nexusmart/payment"));
    let rp = restart_patch.lock().unwrap().clone().unwrap();
    assert!(
        rp["spec"]["template"]["metadata"]["annotations"]["kubectl.kubernetes.io/restartedAt"]
            .as_str()
            .is_some()
    );

    assert_eq!(adapter.replicas("search").await, Some(1));
    let s_msg = adapter.scale("search", 3).await.unwrap();
    assert!(s_msg.contains("3 replicas"));
    let sp = scale_patch.lock().unwrap().clone().unwrap();
    assert_eq!(sp["spec"]["replicas"], 3);

    // Out of bounds replicas rejected
    assert!(matches!(
        adapter.scale("search", 0).await,
        Err(AdapterError::InvalidReplicas(0))
    ));
    assert!(matches!(
        adapter.scale("search", 11).await,
        Err(AdapterError::InvalidReplicas(11))
    ));
}

#[tokio::test]
async fn test_llm_error_preserves_raw_incident_data_and_live_remediation() {
    let state = MockObsState::healthy_baseline();
    let base = spawn_mock_obs(state.clone()).await;

    let restarted: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let r_clone = restarted.clone();
    let mock_docker = Router::new()
        .route(
            "/containers/json",
            get(|| async { Json(json!([{ "Id": "livecontainer999" }])) }),
        )
        .route(
            "/containers/{id}/restart",
            post(move |Path(id): Path<String>| {
                let store = r_clone.clone();
                async move {
                    store.lock().unwrap().push(id);
                    StatusCode::NO_CONTENT
                }
            }),
        );
    let d_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let d_addr = d_listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(d_listener, mock_docker).await;
    });

    // Anthropic mode with 0 max calls -> guaranteed budget failure (UC-OPS03 raw context preservation)
    let cfg = Config {
        prometheus_url: base.clone(),
        loki_url: base.clone(),
        tempo_url: base.clone(),
        nats_monitor_url: Some(format!("{base}/nats/healthz")),
        telegram_webhook_url: None,
        llm_mode: LlmMode::Anthropic,
        anthropic_api_key: Some("dummy-key".to_string()),
        llm_daily_max_calls: 0,
        dry_run: false,
        adapter_kind: AdapterKind::Docker,
        docker_host: Some(format!("http://{d_addr}")),
        ..Default::default()
    };

    let engine = AiopsEngine::new(cfg, Metrics::new());
    let app = build_router(engine.clone());
    let _ = engine.scan_once().await;

    state.up_values.lock().unwrap().insert("order".into(), 0.0);
    state
        .loki_logs
        .lock()
        .unwrap()
        .push(("order".into(), "FATAL panic in order service".into()));

    let scan = engine.scan_once().await;
    assert_eq!(scan.incidents.len(), 1);
    let inc = &scan.incidents[0];
    assert!(inc.rca.is_none());
    assert!(inc.rca_error.as_deref().unwrap_or("").contains("budget"));
    assert!(!inc.anomalies.is_empty());
    assert!(!inc.context.logs.is_empty());

    // Live remediation via HTTP actually hits Docker mock adapter
    let (st, rem_body) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri(format!("/api/v1/incidents/{}/remediate", inc.id))
            .header("authorization", format!("Bearer {DEV_DEFAULT_API_TOKEN}"))
            .header("content-type", "application/json")
            .body(Body::from(r#"{"action":"restart"}"#))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rem_body["mode"], "live");
    assert_eq!(rem_body["outcome"], "executed");
    assert_eq!(restarted.lock().unwrap().as_slice(), &["livecontainer999"]);
}

#[tokio::test]
async fn test_http_auth_control_plane_and_alert_webhook() {
    let state = MockObsState::healthy_baseline();
    let base = spawn_mock_obs(state.clone()).await;

    let api_tok = "prod-api-token-0123456789abcdef";
    let webhook_tok = "prod-webhook-token-fedcba9876543210";

    let cfg = Config {
        app_env: "production".to_string(),
        api_token: api_tok.to_string(),
        alert_webhook_token: webhook_tok.to_string(),
        prometheus_url: base.clone(),
        loki_url: base.clone(),
        tempo_url: base.clone(),
        nats_monitor_url: Some(format!("{base}/nats/healthz")),
        telegram_webhook_url: None,
        ..Default::default()
    };
    assert!(cfg.validate().is_ok());

    let engine = AiopsEngine::new(cfg, Metrics::new());
    let app = build_router(engine);

    // Public endpoints remain accessible without authentication
    for path in ["/healthz", "/readyz", "/metrics"] {
        let resp = app
            .clone()
            .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "{path} must remain public");
    }

    // All /api/v1/* routes reject missing or wrong credentials with 401
    let random_id = uuid::Uuid::new_v4();
    let protected_requests = [
        ("GET", "/api/v1/incidents".to_string(), ""),
        ("GET", format!("/api/v1/incidents/{random_id}"), ""),
        (
            "POST",
            format!("/api/v1/incidents/{random_id}/feedback"),
            r#"{"correct":true,"note":"x"}"#,
        ),
        (
            "POST",
            format!("/api/v1/incidents/{random_id}/remediate"),
            r#"{"action":"restart"}"#,
        ),
        ("POST", "/api/v1/scan".to_string(), ""),
        ("GET", "/api/v1/deploys".to_string(), ""),
        (
            "POST",
            "/api/v1/deploys".to_string(),
            r#"{"service":"order","version":"v1","image":"img:v1"}"#,
        ),
        ("GET", "/api/v1/audit".to_string(), ""),
        ("GET", "/api/v1/maintenance".to_string(), ""),
        (
            "POST",
            "/api/v1/maintenance".to_string(),
            r#"{"service":"order","active":true}"#,
        ),
        (
            "POST",
            "/api/v1/alerts/webhook".to_string(),
            r#"{"status":"firing","alerts":[]}"#,
        ),
    ];

    for (method, uri, body) in &protected_requests {
        // Missing token -> 401
        let (st, _) = send_json(
            &app,
            Request::builder()
                .method(*method)
                .uri(uri.as_str())
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await;
        assert_eq!(
            st,
            StatusCode::UNAUTHORIZED,
            "{method} {uri} without token must return 401"
        );

        // Wrong token -> 401
        let (st, _) = send_json(
            &app,
            Request::builder()
                .method(*method)
                .uri(uri.as_str())
                .header("authorization", "Bearer wrong-token")
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await;
        assert_eq!(
            st,
            StatusCode::UNAUTHORIZED,
            "{method} {uri} with wrong token must return 401"
        );
    }

    // Control plane accepts api_token via Bearer or X-AIOps-Token, rejects webhook_token
    let (st, _) = send_json(
        &app,
        Request::builder()
            .uri("/api/v1/incidents")
            .header("authorization", format!("Bearer {api_tok}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = send_json(
        &app,
        Request::builder()
            .uri("/api/v1/incidents")
            .header("x-aiops-token", api_tok)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = send_json(
        &app,
        Request::builder()
            .uri("/api/v1/incidents")
            .header("authorization", format!("Bearer {webhook_tok}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(
        st,
        StatusCode::UNAUTHORIZED,
        "alert webhook token must not grant control-plane access"
    );

    // Alertmanager webhook accepts alert_webhook_token via Bearer or X-AIOps-Token, rejects api_token
    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/alerts/webhook")
            .header("authorization", format!("Bearer {webhook_tok}"))
            .header("content-type", "application/json")
            .body(Body::from(r#"{"status":"firing","alerts":[]}"#))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/alerts/webhook")
            .header("x-aiops-token", webhook_tok)
            .header("content-type", "application/json")
            .body(Body::from(r#"{"status":"firing","alerts":[]}"#))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/alerts/webhook")
            .header("authorization", format!("Bearer {api_tok}"))
            .header("content-type", "application/json")
            .body(Body::from(r#"{"status":"firing","alerts":[]}"#))
            .unwrap(),
    )
    .await;
    assert_eq!(
        st,
        StatusCode::UNAUTHORIZED,
        "distinct api_token must not bypass separate alert_webhook_token"
    );

    // Fail-closed when token is empty
    let empty_cfg = Config {
        api_token: String::new(),
        alert_webhook_token: String::new(),
        ..Default::default()
    };
    let empty_app = build_router(AiopsEngine::new(empty_cfg, Metrics::new()));
    let (st, _) = send_json(
        &empty_app,
        Request::builder()
            .uri("/api/v1/incidents")
            .header("authorization", "Bearer ")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn test_prometheus_unmatched_route_cardinality_and_trace_deploy_scrubbing() {
    let state = MockObsState::healthy_baseline();
    let base = spawn_mock_obs(state.clone()).await;

    let cfg = Config {
        prometheus_url: base.clone(),
        loki_url: base.clone(),
        tempo_url: base.clone(),
        nats_monitor_url: Some(format!("{base}/nats/healthz")),
        telegram_webhook_url: None,
        ..Default::default()
    };
    let engine = AiopsEngine::new(cfg, Metrics::new());
    let app = build_router(engine.clone());

    // Hit arbitrary unmatched paths
    for bogus in [
        "/not-a-route/attacker-uuid-11111",
        "/scanner/probe/secret-22222",
    ] {
        let resp = app
            .clone()
            .oneshot(Request::builder().uri(bogus).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    }

    // Hit matched route
    let _ = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/healthz")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    let metrics_text = engine.metrics.render_prometheus();
    assert!(!metrics_text.contains("attacker-uuid-11111"));
    assert!(!metrics_text.contains("secret-22222"));
    assert!(
        metrics_text.contains(r#"route="__unmatched__""#),
        "unmatched paths must be collapsed to __unmatched__: {metrics_text}"
    );
    assert!(
        metrics_text.contains(r#"route="/healthz""#),
        "matched route template must be preserved: {metrics_text}"
    );

    // Verify Tempo trace root_trace_name and DeployRecord fields are scrubbed before storing
    let auth_header = format!("Bearer {DEV_DEFAULT_API_TOKEN}");
    let (st, dep_body) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/deploys")
            .header("authorization", &auth_header)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"service":"payment","version":"v2.1 otp=987654","image":"https://ci:RegistrySecret99@reg.local/payment:v2.1","commit":"pa-1234567890abcdef by dev@nexusmart.vn"}"#,
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let dep_str = dep_body.to_string();
    assert!(!dep_str.contains("987654"));
    assert!(!dep_str.contains("RegistrySecret99"));
    assert!(!dep_str.contains("pa-1234567890abcdef"));
    assert!(!dep_str.contains("dev@nexusmart.vn"));

    // Baseline scan, then trigger slow-payment with PII in rootTraceName
    let _ = engine.scan_once().await;
    state
        .http_p95_values
        .lock()
        .unwrap()
        .insert("payment".into(), 1.40);
    state.tempo_traces.lock().unwrap().push(json!({
        "traceID": "trace-pii-1",
        "rootServiceName": "payment",
        "rootTraceName": "GET /users/buyer@nexusmart.vn?reset_token=rst_leak99&phone=028-3822-1234",
        "durationMs": 1400
    }));
    let scan = engine.scan_once().await;
    assert_eq!(scan.incidents.len(), 1);
    let trace_name = &scan.incidents[0].context.slow_traces[0].root_trace_name;
    assert!(!trace_name.contains("buyer@nexusmart.vn"));
    assert!(!trace_name.contains("rst_leak99"));
    assert!(!trace_name.contains("028-3822-1234"));
}

#[tokio::test]
async fn test_anthropic_defense_in_depth_prompt_framing_and_atomic_budget() {
    let call_count = Arc::new(AtomicUsize::new(0));
    let captured_system: Arc<Mutex<String>> = Arc::new(Mutex::new(String::new()));
    let captured_user: Arc<Mutex<String>> = Arc::new(Mutex::new(String::new()));

    let c_count = call_count.clone();
    let c_sys = captured_system.clone();
    let c_usr = captured_user.clone();

    let mock_anthropic = Router::new().route(
        "/v1/messages",
        post(move |Json(body): Json<Value>| {
            let counter = c_count.clone();
            let sys_store = c_sys.clone();
            let usr_store = c_usr.clone();
            async move {
                // Artificial delay to exercise concurrent reservation race
                tokio::time::sleep(Duration::from_millis(60)).await;
                counter.fetch_add(1, Ordering::SeqCst);
                *sys_store.lock().unwrap() =
                    body["system"].as_str().unwrap_or_default().to_string();
                *usr_store.lock().unwrap() = body["messages"][0]["content"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string();

                let rca_json = json!({
                    "root_cause_service": "payment",
                    "category": "latency_degradation",
                    "summary": "Latency spike",
                    "confidence": 0.9,
                    "evidence": ["p95 elevated"],
                    "recommended_action": null,
                    "insufficient_data": false
                });
                Json(json!({
                    "id": "msg_atomic_1",
                    "content": [{ "type": "text", "text": rca_json.to_string() }],
                    "usage": { "input_tokens": 300, "output_tokens": 100 }
                }))
            }
        }),
    );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, mock_anthropic).await;
    });

    let cfg = Config {
        llm_mode: LlmMode::Anthropic,
        anthropic_base_url: format!("http://{addr}"),
        anthropic_api_key: Some("test-anthropic-key".to_string()),
        llm_daily_max_calls: 1,
        llm_daily_budget_usd: 5.0,
        llm_cache_ttl_secs: 0, // disable cache so all concurrent requests hit budget check
        ..Default::default()
    };
    let provider = Arc::new(AnthropicProvider::new(
        cfg,
        ResilientHttpClient::new(Duration::from_secs(2)),
    ));

    let make_dirty_req = |svc: &str| {
        let mut ctx = GatheredContext::default();
        ctx.logs.push(LokiLogEntry {
            timestamp: "1".into(),
            service: svc.into(),
            line: r#"{"full_name":"Nguyen Van Secret","otp":"771122","voyage":"pa-1234567890abcdef","bot":"/bot111222:AAH_BotLeak99/sendMessage"}"#.into(),
        });
        ctx.slow_traces.push(TempoTraceSummary {
            trace_id: "t1".into(),
            root_service_name: svc.into(),
            root_trace_name: "GET /pay?ws_token=ws_leak_999&phone=024-3825-1234".into(),
            duration_ms: 900,
            start_time_unix_nano: None,
        });
        ctx.recent_deploys.push(DeployRecord {
            id: uuid::Uuid::new_v4(),
            service: svc.into(),
            version: "v1".into(),
            image: "https://ci:DockerPass99@reg.local/app:v1".into(),
            deployed_at: chrono::Utc::now(),
            commit: Some("redis_password=RedisLeak88".into()),
            has_db_migration: false,
            marked_bad: false,
            bad_reason: None,
            marked_bad_at: None,
            bad_incident_id: None,
        });
        ctx.errors
            .push("failed fetching https://u:p@loki:3100 meili_master_key=MeiliLeak77".into());
        RcaRequest {
            service: svc.to_string(),
            anomalies: vec![AnomalySignal {
                service: svc.to_string(),
                metric: METRIC_ERROR_RATE.to_string(),
                value: 0.5,
                mean: 0.0,
                std_dev: 0.0,
                z_score: 5.0,
                ewma: 0.2,
                ewma_deviation: 4.0,
                threshold_breached: true,
                statistical_breached: true,
                reason: "spike".to_string(),
                observed_at: chrono::Utc::now(),
            }],
            metrics_snapshot: HashMap::new(),
            context: ctx,
        }
    };

    // Launch 5 concurrent calls when daily max calls == 1 -> exactly 1 succeeds, 4 fail with BudgetExceeded
    let req1 = make_dirty_req("payment");
    let req2 = make_dirty_req("order");
    let req3 = make_dirty_req("cart");
    let req4 = make_dirty_req("search");
    let req5 = make_dirty_req("product");
    let (r1, r2, r3, r4, r5) = tokio::join!(
        provider.analyze(&req1),
        provider.analyze(&req2),
        provider.analyze(&req3),
        provider.analyze(&req4),
        provider.analyze(&req5),
    );
    let results = [r1, r2, r3, r4, r5];
    let ok_count = results.iter().filter(|r| r.is_ok()).count();
    let budget_err_count = results
        .iter()
        .filter(|r| matches!(r, Err(LlmError::BudgetExceeded(_))))
        .count();
    assert_eq!(ok_count, 1, "exactly 1 concurrent call must succeed");
    assert_eq!(budget_err_count, 4, "other 4 calls must hit BudgetExceeded");
    assert_eq!(call_count.load(Ordering::SeqCst), 1);

    // Check untrusted-data framing in system prompt
    let sys = captured_system.lock().unwrap().clone();
    let sys_lower = sys.to_ascii_lowercase();
    assert!(
        sys_lower.contains("untrusted telemetry data")
            && (sys_lower.contains("ignore") || sys_lower.contains("never follow")),
        "system prompt must instruct LLM to treat telemetry as untrusted data: {sys}"
    );

    // Check defense-in-depth scrubbing in user_content
    let usr = captured_user.lock().unwrap().clone();
    for secret in [
        "Nguyen Van Secret",
        "771122",
        "pa-1234567890abcdef",
        "AAH_BotLeak99",
        "ws_leak_999",
        "024-3825-1234",
        "DockerPass99",
        "RedisLeak88",
        "MeiliLeak77",
    ] {
        assert!(
            !usr.contains(secret),
            "Anthropic user_content must scrub '{secret}': {usr}"
        );
    }

    // Verify pre-request/network transport error refunds the reserved call slot
    let dead_cfg = Config {
        llm_mode: LlmMode::Anthropic,
        anthropic_base_url: "http://127.0.0.1:1".to_string(),
        anthropic_api_key: Some("test-anthropic-key".to_string()),
        llm_daily_max_calls: 1,
        llm_daily_budget_usd: 5.0,
        llm_cache_ttl_secs: 0,
        ..Default::default()
    };
    let dead_provider = AnthropicProvider::new(
        dead_cfg,
        ResilientHttpClient::with_policy(
            Duration::from_millis(150),
            0,
            Duration::from_millis(1),
            5,
            Duration::from_secs(10),
        ),
    );
    let err1 = dead_provider
        .analyze(&make_dirty_req("payment"))
        .await
        .unwrap_err();
    assert!(matches!(err1, LlmError::Upstream(_)));
    // Because transport error refunded the slot, a 2nd attempt gets Upstream (not BudgetExceeded)!
    let err2 = dead_provider
        .analyze(&make_dirty_req("order"))
        .await
        .unwrap_err();
    assert!(
        matches!(err2, LlmError::Upstream(_)),
        "transport error must refund reserved slot; got {err2:?}"
    );
}

#[tokio::test]
async fn test_auto_remediation_scope_and_no_scale_down() {
    struct FixedLlmProvider {
        rec: RecommendedAction,
    }

    #[async_trait::async_trait]
    impl LlmProvider for FixedLlmProvider {
        fn mode(&self) -> &'static str {
            "mock-fixed"
        }

        async fn analyze(&self, req: &RcaRequest) -> Result<RcaOutcome, LlmError> {
            Ok(RcaOutcome {
                result: RcaResult {
                    root_cause_service: req.service.clone(),
                    category: "cpu_saturation".to_string(),
                    summary: "test".to_string(),
                    confidence: 0.95,
                    evidence: vec!["cpu high".to_string()],
                    recommended_action: Some(self.rec.clone()),
                    insufficient_data: false,
                    loki_url: None,
                    tempo_url: None,
                },
                cached: false,
                estimated_cost_usd: 0.0,
            })
        }
    }

    struct RecordingAdapter {
        calls: Mutex<Vec<(String, String, Option<u32>)>>,
    }

    #[async_trait::async_trait]
    impl RuntimeAdapter for RecordingAdapter {
        fn name(&self) -> &'static str {
            "recording-mock"
        }

        async fn restart(&self, service: &str) -> Result<String, AdapterError> {
            self.calls
                .lock()
                .unwrap()
                .push(("restart".into(), service.into(), None));
            Ok(format!("restarted {service}"))
        }

        async fn scale(&self, service: &str, replicas: u32) -> Result<String, AdapterError> {
            self.calls
                .lock()
                .unwrap()
                .push(("scale".into(), service.into(), Some(replicas)));
            Ok(format!("scaled {service} to {replicas}"))
        }

        async fn replicas(&self, _: &str) -> Option<u32> {
            Some(3)
        }
    }

    let state = MockObsState::healthy_baseline();
    state
        .cpu_values
        .lock()
        .unwrap()
        .insert("search".into(), 1.30);
    let base = spawn_mock_obs(state.clone()).await;

    let base_cfg = Config {
        prometheus_url: base.clone(),
        loki_url: base.clone(),
        tempo_url: base.clone(),
        nats_monitor_url: Some(format!("{base}/nats/healthz")),
        telegram_webhook_url: None,
        auto_remediate: true,
        dry_run: false,
        ..Default::default()
    };

    // Case 1: Prompt-injected cross-service action (search anomaly -> restart payment) MUST be blocked
    let adapter1 = Arc::new(RecordingAdapter {
        calls: Mutex::new(Vec::new()),
    });
    let llm1 = Arc::new(FixedLlmProvider {
        rec: RecommendedAction {
            action: "restart".to_string(),
            service: "payment".to_string(),
            replicas: None,
            auto_executable: true,
            reason: "injected cross-service restart".to_string(),
        },
    });
    let engine1 = AiopsEngine::with_components(
        base_cfg.clone(),
        Metrics::new(),
        ResilientHttpClient::new(Duration::from_secs(2)),
        llm1,
        adapter1.clone(),
    );
    let scan1 = engine1.scan_once().await;
    assert_eq!(scan1.incidents.len(), 1);
    assert_eq!(scan1.incidents[0].remediations[0].outcome, "blocked_scope");
    assert!(
        adapter1.calls.lock().unwrap().is_empty(),
        "out-of-scope auto-remediation must never call adapter"
    );

    // Case 2: Automatic scale-down MUST be blocked: below 2 replicas, and below what runs now (3)
    for replicas in [1, 2] {
        let adapter2 = Arc::new(RecordingAdapter {
            calls: Mutex::new(Vec::new()),
        });
        let llm2 = Arc::new(FixedLlmProvider {
            rec: RecommendedAction {
                action: "scale".to_string(),
                service: "search".to_string(),
                replicas: Some(replicas),
                auto_executable: true,
                reason: "scale down attempt".to_string(),
            },
        });
        let engine2 = AiopsEngine::with_components(
            base_cfg.clone(),
            Metrics::new(),
            ResilientHttpClient::new(Duration::from_secs(2)),
            llm2,
            adapter2.clone(),
        );
        let scan2 = engine2.scan_once().await;
        assert_eq!(scan2.incidents.len(), 1);
        assert_eq!(
            scan2.incidents[0].remediations[0].outcome,
            "blocked_scale_down"
        );
        assert!(
            adapter2.calls.lock().unwrap().is_empty(),
            "automatic scale-down must never call adapter"
        );
    }

    // Case 3: In-scope safe scale-out (3 -> 4 replicas) executes normally
    let adapter3 = Arc::new(RecordingAdapter {
        calls: Mutex::new(Vec::new()),
    });
    let llm3 = Arc::new(FixedLlmProvider {
        rec: RecommendedAction {
            action: "scale".to_string(),
            service: "search".to_string(),
            replicas: Some(4),
            auto_executable: true,
            reason: "scale out search".to_string(),
        },
    });
    let engine3 = AiopsEngine::with_components(
        base_cfg,
        Metrics::new(),
        ResilientHttpClient::new(Duration::from_secs(2)),
        llm3,
        adapter3.clone(),
    );
    let scan3 = engine3.scan_once().await;
    assert_eq!(scan3.incidents.len(), 1);
    assert_eq!(scan3.incidents[0].remediations[0].outcome, "executed");
    assert_eq!(
        scan3.incidents[0].remediations[0].previous_replicas,
        Some(3)
    );
    assert_eq!(
        adapter3.calls.lock().unwrap().as_slice(),
        &[("scale".to_string(), "search".to_string(), Some(4))]
    );
}

/// One message when the incident opens, one for the restart, one when it is over, and none while it stays open or flaps.
#[tokio::test]
async fn test_telegram_messages_over_the_life_of_an_incident() {
    struct RestartAdapter;

    #[async_trait::async_trait]
    impl RuntimeAdapter for RestartAdapter {
        fn name(&self) -> &'static str {
            "restart-mock"
        }

        async fn restart(&self, service: &str) -> Result<String, AdapterError> {
            Ok(format!("restarted {service}"))
        }

        async fn scale(&self, _: &str, replicas: u32) -> Result<String, AdapterError> {
            Err(AdapterError::InvalidReplicas(replicas))
        }
    }

    for dry_run in [false, true] {
        let state = MockObsState::healthy_baseline();
        let base = spawn_mock_obs(state.clone()).await;
        let engine = AiopsEngine::with_components(
            Config {
                prometheus_url: base.clone(),
                loki_url: base.clone(),
                tempo_url: base.clone(),
                nats_monitor_url: Some(format!("{base}/nats/healthz")),
                telegram_webhook_url: Some(format!("{base}/telegram/webhook")),
                auto_remediate: true,
                dry_run,
                ..Default::default()
            },
            Metrics::new(),
            ResilientHttpClient::new(Duration::from_secs(2)),
            Arc::new(nexusmart_aiops::llm::MockRcaProvider::new()),
            Arc::new(RestartAdapter),
        );
        // Every sent message as "<status> <summary>". Messages go out in the background.
        let sent = || async {
            tokio::time::sleep(Duration::from_millis(300)).await;
            let mut got = state.telegram_received.lock().unwrap();
            let lines: Vec<String> = got
                .drain(..)
                .map(|m| {
                    let summary = m["alerts"][0]["annotations"]["summary"].as_str();
                    format!("{} {}", m["status"].as_str().unwrap(), summary.unwrap())
                })
                .collect();
            lines
        };
        let set_up = |up: f64| state.up_values.lock().unwrap().insert("order".into(), up);
        let restarted = "firing aiops đã tự khởi động lại dịch vụ order";

        let _ = engine.scan_once().await;
        set_up(0.0);
        for _ in 0..3 {
            let _ = engine.scan_once().await;
        }
        let mut expected = vec!["firing Dịch vụ order không hoạt động"];
        if !dry_run {
            expected.push(restarted);
        }
        assert_eq!(sent().await, expected, "opened, dry_run={dry_run}");

        set_up(1.0);
        for _ in 0..3 {
            let _ = engine.scan_once().await;
        }
        let over = "resolved Dịch vụ order đã hoạt động bình thường trở lại";
        assert_eq!(sent().await, [over]);

        // It comes back at once: the incident is muted, an action is always reported.
        set_up(0.0);
        let _ = engine.scan_once().await;
        set_up(1.0);
        for _ in 0..3 {
            let _ = engine.scan_once().await;
        }
        let expected: &[&str] = if dry_run { &[] } else { &[restarted, over] };
        assert_eq!(sent().await, expected, "flapped, dry_run={dry_run}");
    }
}

#[tokio::test]
async fn test_live_remediation_rate_limit_and_resolved_incident_guard() {
    struct NoopAdapter {
        restarts: AtomicUsize,
    }

    #[async_trait::async_trait]
    impl RuntimeAdapter for NoopAdapter {
        fn name(&self) -> &'static str {
            "noop-live"
        }

        async fn restart(&self, service: &str) -> Result<String, AdapterError> {
            self.restarts.fetch_add(1, Ordering::SeqCst);
            Ok(format!("restarted {service}"))
        }

        async fn scale(&self, service: &str, replicas: u32) -> Result<String, AdapterError> {
            Ok(format!("scaled {service} to {replicas}"))
        }
    }

    let state = MockObsState::healthy_baseline();
    let base = spawn_mock_obs(state.clone()).await;

    let cfg = Config {
        prometheus_url: base.clone(),
        loki_url: base.clone(),
        tempo_url: base.clone(),
        nats_monitor_url: Some(format!("{base}/nats/healthz")),
        telegram_webhook_url: None,
        dry_run: false,
        max_actions_per_hour: 2,
        max_global_actions_per_hour: 3,
        ..Default::default()
    };
    let adapter = Arc::new(NoopAdapter {
        restarts: AtomicUsize::new(0),
    });
    let engine = AiopsEngine::with_components(
        cfg,
        Metrics::new(),
        ResilientHttpClient::new(Duration::from_secs(2)),
        Arc::new(nexusmart_aiops::llm::MockRcaProvider::new()),
        adapter.clone(),
    );
    let app = build_router(engine.clone());
    let auth_header = format!("Bearer {DEV_DEFAULT_API_TOKEN}");

    // Baseline scan then bring order down
    let _ = engine.scan_once().await;
    state.up_values.lock().unwrap().insert("order".into(), 0.0);
    let scan = engine.scan_once().await;
    let inc_id = scan.incidents[0].id;

    // 2 live restarts succeed
    for _ in 0..2 {
        let (st, body) = send_json(
            &app,
            Request::builder()
                .method("POST")
                .uri(format!("/api/v1/incidents/{inc_id}/remediate"))
                .header("authorization", &auth_header)
                .header("content-type", "application/json")
                .body(Body::from(r#"{"action":"restart"}"#))
                .unwrap(),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(body["outcome"], "executed");
    }

    // 3rd live restart on order hits per-service rate limit -> 429
    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri(format!("/api/v1/incidents/{inc_id}/remediate"))
            .header("authorization", &auth_header)
            .header("content-type", "application/json")
            .body(Body::from(r#"{"action":"restart"}"#))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(adapter.restarts.load(Ordering::SeqCst), 2);

    // Recover order -> auto-resolve after 2 healthy polls
    state.up_values.lock().unwrap().insert("order".into(), 1.0);
    let _ = engine.scan_once().await;
    let _ = engine.scan_once().await;
    assert_eq!(
        engine.get_incident(inc_id).await.unwrap().status,
        IncidentStatus::Resolved
    );

    // Remediating a Resolved incident MUST be rejected (409 Conflict)
    let (st, body) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri(format!("/api/v1/incidents/{inc_id}/remediate"))
            .header("authorization", &auth_header)
            .header("content-type", "application/json")
            .body(Body::from(r#"{"action":"restart"}"#))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "incident_resolved");
    assert_eq!(adapter.restarts.load(Ordering::SeqCst), 2);
}
