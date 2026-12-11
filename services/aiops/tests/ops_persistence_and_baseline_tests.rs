use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use chrono::{Duration as ChronoDuration, Utc};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use sqlx::Executor;
use tokio::net::TcpListener;
use tower::ServiceExt;
use uuid::Uuid;

use nexusmart_aiops::config::{
    Config, DEFAULT_BASELINE_DAYS, DEFAULT_GRAFANA_URL, DEV_DEFAULT_API_TOKEN,
};
use nexusmart_aiops::detector::{Detector, METRIC_LATENCY_P95};
use nexusmart_aiops::engine::AiopsEngine;
use nexusmart_aiops::http::build_router;
use nexusmart_aiops::http_client::ResilientHttpClient;
use nexusmart_aiops::metrics::Metrics;
use nexusmart_aiops::models::{
    DeployRecord, FeedbackRecord, GatheredContext, Incident, IncidentStatus, RcaResult,
};
use nexusmart_aiops::store::AiopsStore;

async fn send_json(app: &Router, req: Request<Body>) -> (StatusCode, Value) {
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let val = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| json!({ "raw": String::from_utf8_lossy(&bytes) }));
    (status, val)
}

#[derive(Default)]
struct BaselinePromState {
    range_calls: Mutex<Vec<HashMap<String, String>>>,
    live_p95_payment: Mutex<f64>,
    fail_range: Mutex<bool>,
}

async fn spawn_baseline_prom(state: Arc<BaselinePromState>) -> String {
    let app = Router::new()
        .route(
            "/api/v1/query_range",
            get(
                |State(st): State<Arc<BaselinePromState>>,
                 Query(params): Query<HashMap<String, String>>| async move {
                    st.range_calls.lock().unwrap().push(params.clone());
                    if *st.fail_range.lock().unwrap() {
                        return (
                            StatusCode::INTERNAL_SERVER_ERROR,
                            Json(json!({ "status": "error", "error": "prometheus unavailable" })),
                        );
                    }
                    let q = params.get("query").map(String::as_str).unwrap_or("");
                    let result = if q.contains("http_request_duration_seconds_bucket") {
                        // Return 120 healthy samples (> old 60-sample 10m RAM window) at ~25ms.
                        let base_ts = 1_700_000_000i64;
                        let values: Vec<Value> = (0..120)
                            .map(|i| {
                                let jitter = if i % 2 == 0 { 0.002 } else { -0.002 };
                                json!([base_ts + i * 30, format!("{:.4}", 0.025 + jitter)])
                            })
                            .collect();
                        vec![json!({
                            "metric": { "service": "payment" },
                            "values": values
                        })]
                    } else {
                        vec![]
                    };
                    (
                        StatusCode::OK,
                        Json(json!({
                            "status": "success",
                            "data": { "resultType": "matrix", "result": result }
                        })),
                    )
                },
            ),
        )
        .route(
            "/api/v1/query",
            get(
                |State(st): State<Arc<BaselinePromState>>,
                 Query(params): Query<HashMap<String, String>>| async move {
                    let q = params.get("query").map(String::as_str).unwrap_or("");
                    let result = if q.starts_with("up{") || q == "up" {
                        vec![json!({ "metric": { "service": "payment" }, "value": [1, "1"] })]
                    } else if q.contains("http_request_duration_seconds_bucket") {
                        let v = *st.live_p95_payment.lock().unwrap();
                        vec![json!({ "metric": { "service": "payment" }, "value": [1, v.to_string()] })]
                    } else {
                        vec![]
                    };
                    Json(json!({
                        "status": "success",
                        "data": { "resultType": "vector", "result": result }
                    }))
                },
            ),
        )
        .with_state(state);

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    format!("http://{addr}")
}

#[tokio::test]
async fn test_ops02_baseline_loads_multi_day_query_range_and_detects_spike_on_first_poll() {
    let state = Arc::new(BaselinePromState {
        range_calls: Mutex::new(Vec::new()),
        live_p95_payment: Mutex::new(0.55), // > min_stat_value (0.45) but < hard_threshold (0.85)
        fail_range: Mutex::new(false),
    });
    let base = spawn_baseline_prom(state.clone()).await;

    let cfg = Config {
        prometheus_url: base.clone(),
        nats_monitor_url: None,
        baseline_days: 3,
        poll_interval_secs: 30,
        rolling_window: 60,
        warmup_samples: 3,
        http_timeout_secs: 2,
        ..Default::default()
    };

    // Counter-proof: without baseline, poll #1 at 0.55s (< hard threshold 0.85s) does NOT trigger.
    let mut cold_det = Detector::new(
        cfg.clone(),
        ResilientHttpClient::new(Duration::from_secs(2)),
        Metrics::new(),
    );
    let cold_snap = cold_det.poll_once().await;
    assert!(
        cold_snap
            .anomalies
            .iter()
            .all(|a| a.metric != METRIC_LATENCY_P95),
        "cold detector without baseline should not statistically trigger on poll #1"
    );

    // With multi-day baseline loaded from Prometheus query_range:
    let mut warm_det = Detector::new(
        cfg,
        ResilientHttpClient::new(Duration::from_secs(2)),
        Metrics::new(),
    );
    let report = warm_det.load_baseline().await;
    assert!(
        report.errors.is_empty(),
        "unexpected baseline errors: {:?}",
        report.errors
    );
    assert_eq!(report.baseline_days, 3);
    assert_eq!(report.step_secs, 30);
    assert_eq!(report.loaded_series, 1);
    assert_eq!(report.loaded_samples, 120);
    assert_eq!(
        warm_det.series_len("payment", METRIC_LATENCY_P95),
        120,
        "rolling series must retain multi-day baseline beyond the 60-sample RAM window"
    );

    // Verify query_range parameters sent to Prometheus
    let calls = state.range_calls.lock().unwrap().clone();
    assert!(calls.len() >= 9);
    for params in &calls {
        let start: i64 = params.get("start").unwrap().parse().unwrap();
        let end: i64 = params.get("end").unwrap().parse().unwrap();
        assert_eq!(
            end - start,
            3 * 86_400,
            "start..end must span AIOPS_BASELINE_DAYS=3"
        );
        assert_eq!(params.get("step").map(String::as_str), Some("30s"));
    }

    // Very first live poll at 0.55s immediately triggers statistical anomaly using multi-day baseline!
    let snap = warm_det.poll_once().await;
    let sig = snap
        .anomalies
        .iter()
        .find(|a| a.service == "payment" && a.metric == METRIC_LATENCY_P95)
        .expect("expected immediate statistical anomaly on poll #1 after baseline load");
    assert!(sig.statistical_breached);
    assert!(!sig.threshold_breached);
    assert!(sig.z_score > 3.0);
}

#[tokio::test]
async fn test_ops02_baseline_prometheus_error_starts_with_empty_baseline_without_failing() {
    let state = Arc::new(BaselinePromState {
        range_calls: Mutex::new(Vec::new()),
        live_p95_payment: Mutex::new(0.02),
        fail_range: Mutex::new(true),
    });
    let base = spawn_baseline_prom(state).await;

    let cfg = Config {
        prometheus_url: base,
        nats_monitor_url: None,
        baseline_days: DEFAULT_BASELINE_DAYS,
        poll_interval_secs: 10,
        http_timeout_secs: 2,
        ..Default::default()
    };

    let http = ResilientHttpClient::with_policy(
        Duration::from_secs(2),
        0,
        Duration::from_millis(1),
        5,
        Duration::from_secs(10),
    );
    let mut det = Detector::new(cfg, http, Metrics::new());
    let report = det.load_baseline().await;

    assert!(
        !report.errors.is_empty(),
        "expected recorded Prometheus errors"
    );
    assert_eq!(report.loaded_series, 0);
    assert_eq!(report.loaded_samples, 0);
    assert_eq!(det.series_len("payment", METRIC_LATENCY_P95), 0);
}

#[tokio::test]
async fn test_ops03_rca_accuracy_30_day_window_by_service_and_auth() {
    let store = AiopsStore::in_memory();
    let now = Utc::now();

    let make_inc = |svc: &str, fb: Option<(bool, chrono::DateTime<Utc>)>| Incident {
        id: Uuid::new_v4(),
        service: svc.to_string(),
        root_cause_service: svc.to_string(),
        category: "latency_degradation".to_string(),
        status: IncidentStatus::Resolved,
        opened_at: now - ChronoDuration::days(1),
        updated_at: now,
        resolved_at: Some(now),
        deploy_id: None,
        anomalies: Vec::new(),
        metrics_snapshot: HashMap::new(),
        context: GatheredContext::default(),
        rca: Some(RcaResult {
            root_cause_service: svc.to_string(),
            category: "latency_degradation".to_string(),
            summary: format!("slow {svc}"),
            confidence: 0.9,
            evidence: vec!["p95 spike".to_string()],
            recommended_action: None,
            insufficient_data: false,
            loki_url: None,
            tempo_url: None,
        }),
        rca_error: None,
        feedback: fb
            .map(|(correct, submitted_at)| {
                vec![FeedbackRecord {
                    correct,
                    note: "reviewed".to_string(),
                    submitted_at,
                }]
            })
            .unwrap_or_default(),
        remediations: Vec::new(),
        correlated_alerts: Vec::new(),
        healthy_polls: 2,
    };

    // Recent (within 30d): payment 2 correct + 1 incorrect, order 1 correct
    store
        .save_incident(&make_inc(
            "payment",
            Some((true, now - ChronoDuration::days(1))),
        ))
        .await;
    store
        .save_incident(&make_inc(
            "payment",
            Some((true, now - ChronoDuration::days(5))),
        ))
        .await;
    store
        .save_incident(&make_inc(
            "payment",
            Some((false, now - ChronoDuration::days(10))),
        ))
        .await;
    store
        .save_incident(&make_inc(
            "order",
            Some((true, now - ChronoDuration::days(2))),
        ))
        .await;
    // Stale (>30d): MUST be excluded from default 30-day window
    store
        .save_incident(&make_inc(
            "order",
            Some((false, now - ChronoDuration::days(35))),
        ))
        .await;
    // No feedback: excluded
    store.save_incident(&make_inc("search", None)).await;

    let engine = AiopsEngine::with_store(Config::default(), Metrics::new(), store);
    let app = build_router(engine);
    let auth = format!("Bearer {DEV_DEFAULT_API_TOKEN}");

    // 1. Unauthorized without AIOPS_API_TOKEN -> 401
    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("GET")
            .uri("/api/v1/rca/accuracy")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // 2. Authorized default 30-day accuracy
    let (st, body) = send_json(
        &app,
        Request::builder()
            .method("GET")
            .uri("/api/v1/rca/accuracy")
            .header("authorization", &auth)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(body["window_days"], 30);
    assert_eq!(body["total"], 4);
    assert_eq!(body["correct"], 3);
    assert_eq!(body["incorrect"], 1);
    assert!((body["accuracy_rate"].as_f64().unwrap() - 0.75).abs() < 1e-6);

    let by_svc = body["by_service"].as_array().unwrap();
    assert_eq!(by_svc.len(), 2);
    assert_eq!(by_svc[0]["service"], "order");
    assert_eq!(by_svc[0]["total"], 1);
    assert_eq!(by_svc[0]["correct"], 1);
    assert_eq!(by_svc[0]["incorrect"], 0);
    assert_eq!(by_svc[1]["service"], "payment");
    assert_eq!(by_svc[1]["total"], 3);
    assert_eq!(by_svc[1]["correct"], 2);
    assert_eq!(by_svc[1]["incorrect"], 1);

    // 3. Service filter + invalid days rejected with 400
    let (st, filtered) = send_json(
        &app,
        Request::builder()
            .method("GET")
            .uri("/api/v1/rca/accuracy?service=order&days=60")
            .header("authorization", &auth)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        filtered["total"], 2,
        "60d window includes the 35d-old order feedback"
    );

    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("GET")
            .uri("/api/v1/rca/accuracy?days=0")
            .header("authorization", &auth)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_ops06_mark_deploy_bad_creates_linked_incident_idempotent_and_auth() {
    let cfg = Config {
        grafana_url: Some(DEFAULT_GRAFANA_URL.to_string()),
        ..Default::default()
    };
    let engine = AiopsEngine::new(cfg, Metrics::new());
    let app = build_router(engine.clone());
    let auth = format!("Bearer {DEV_DEFAULT_API_TOKEN}");

    // Create a deploy record first
    let (st, created_deploy) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri("/api/v1/deploys")
            .header("authorization", &auth)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"service":"payment","version":"v2.9.0","image":"ghcr.io/nexusmart/payment:v2.9.0","commit":"abc1234","has_db_migration":false}"#,
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let deploy_id = created_deploy["id"].as_str().unwrap().to_string();

    // 1. Unauthorized without token -> 401
    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri(format!("/api/v1/deploys/{deploy_id}/mark-bad"))
            .header("content-type", "application/json")
            .body(Body::from(r#"{"reason":"5xx spike"}"#))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // 2. Unknown deploy id -> 404
    let (st, _) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri(format!("/api/v1/deploys/{}/mark-bad", Uuid::new_v4()))
            .header("authorization", &auth)
            .header("content-type", "application/json")
            .body(Body::from(r#"{"reason":"missing"}"#))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);

    // 3. Mark deploy bad -> marks deploy + creates linked bad_release incident with Grafana links & redaction
    let (st, body) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri(format!("/api/v1/deploys/{deploy_id}/mark-bad"))
            .header("authorization", &auth)
            .header("content-type", "application/json")
            .body(Body::from(
                r#"{"reason":"5xx spike after rollout api_key=sk-ant-secret12345678","rollback_revision":"41","triggered_by":"rollback.sh"}"#,
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(body["deploy"]["id"], deploy_id);
    assert_eq!(body["deploy"]["marked_bad"], true);
    let incident_id = body["incident"]["id"].as_str().unwrap().to_string();
    assert_eq!(body["deploy"]["bad_incident_id"], incident_id);
    assert_eq!(body["incident"]["deploy_id"], deploy_id);
    assert_eq!(body["incident"]["service"], "payment");
    assert_eq!(body["incident"]["category"], "bad_release");
    assert_eq!(body["incident"]["status"], "open");
    assert!(
        !body["deploy"]["bad_reason"]
            .as_str()
            .unwrap()
            .contains("sk-ant-secret12345678"),
        "reason must be redacted"
    );
    assert!(
        body["incident"]["rca"]["loki_url"]
            .as_str()
            .unwrap()
            .starts_with("http://localhost:3400/explore?"),
        "incident RCA must use GRAFANA_URL for Loki link"
    );
    assert!(
        body["incident"]["rca"]["tempo_url"]
            .as_str()
            .unwrap()
            .starts_with("http://localhost:3400/explore?"),
        "incident RCA must use GRAFANA_URL for Tempo link"
    );

    // 4. Idempotent retry returns the same incident without duplicating
    let (st, body2) = send_json(
        &app,
        Request::builder()
            .method("POST")
            .uri(format!("/api/v1/deploys/{deploy_id}/mark-bad"))
            .header("authorization", &auth)
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(body2["incident"]["id"], incident_id);
    assert_eq!(engine.list_incidents(Some("payment"), None).await.len(), 1);
}

#[tokio::test]
async fn test_ops_connect_without_database_url_runs_in_ram_mode() {
    let cfg = Config {
        database_url: None,
        ..Default::default()
    };
    let engine = AiopsEngine::connect(cfg, Metrics::new())
        .await
        .expect("connect with empty AIOPS_DATABASE_URL must succeed in RAM mode");
    assert!(!engine.is_persistent());

    let dep = engine
        .record_deploy(DeployRecord {
            id: Uuid::new_v4(),
            service: "order".to_string(),
            version: "v1.0.0".to_string(),
            image: "nexusmart/order:v1.0.0".to_string(),
            deployed_at: Utc::now(),
            commit: None,
            has_db_migration: false,
            marked_bad: false,
            bad_reason: None,
            marked_bad_at: None,
            bad_incident_id: None,
        })
        .await;
    assert_eq!(engine.list_deploys(Some("order")).await.len(), 1);
    assert_eq!(engine.list_deploys(Some("order")).await[0].id, dep.id);
}

#[tokio::test]
async fn test_ops_pg_store_persists_incidents_rca_feedback_deploys_maintenance_across_restart() {
    let db_url = match std::env::var("TEST_AIOPS_DB_URL") {
        Ok(v) if !v.trim().is_empty() => v,
        _ => {
            eprintln!(
                "skipping test_ops_pg_store_persists_incidents_rca_feedback_deploys_maintenance_across_restart: TEST_AIOPS_DB_URL not set"
            );
            return;
        }
    };

    let schema = format!("aiops_it_{}", Uuid::new_v4().simple());
    let admin = PgPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(Duration::from_secs(10))
        .connect(&db_url)
        .await
        .expect("connect TEST_AIOPS_DB_URL admin pool");
    sqlx::query(&format!("CREATE SCHEMA {schema}"))
        .execute(&admin)
        .await
        .expect("create isolated schema");
    admin.close().await;

    let schema_for_hook = schema.clone();
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(10))
        .after_connect(move |conn, _meta| {
            let s = schema_for_hook.clone();
            Box::pin(async move {
                conn.execute(format!("SET search_path TO {s}, public").as_str())
                    .await?;
                Ok(())
            })
        })
        .connect(&db_url)
        .await
        .expect("connect isolated aiops test pool");

    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("run aiops migrations in isolated schema");

    let cfg = Config {
        grafana_url: Some("http://localhost:3400".to_string()),
        alertmanager_url: None,
        ..Default::default()
    };

    // Instance 1 writes deploy, marks bad (creates incident + RCA), submits feedback, sets maintenance
    let engine1 = AiopsEngine::with_store(
        cfg.clone(),
        Metrics::new(),
        AiopsStore::from_pool(pool.clone()),
    );
    assert!(engine1.is_persistent());

    let deploy = engine1
        .record_deploy(DeployRecord {
            id: Uuid::new_v4(),
            service: "payment".to_string(),
            version: "v3.1.0".to_string(),
            image: "ghcr.io/nexusmart/payment:v3.1.0".to_string(),
            deployed_at: Utc::now(),
            commit: Some("cafebabe".to_string()),
            has_db_migration: false,
            marked_bad: false,
            bad_reason: None,
            marked_bad_at: None,
            bad_incident_id: None,
        })
        .await;

    let (bad_deploy, inc) = engine1
        .mark_deploy_bad(
            deploy.id,
            "latency regression".to_string(),
            Some("12".to_string()),
            Some("ci-rollback".to_string()),
        )
        .await
        .expect("mark deploy bad");
    assert!(bad_deploy.marked_bad);

    let inc_with_fb = engine1
        .submit_feedback(inc.id, true, "accurate root cause".to_string())
        .await
        .expect("submit feedback");
    assert_eq!(inc_with_fb.feedback.len(), 1);

    engine1
        .set_maintenance(
            "shipping".to_string(),
            true,
            "planned db index".to_string(),
            Some(30),
            None,
        )
        .await
        .expect("set maintenance");

    drop(engine1);

    // Instance 2 simulates process restart against the same aiops_db
    let engine2 = AiopsEngine::with_store(cfg, Metrics::new(), AiopsStore::from_pool(pool.clone()));

    let reloaded_deploys = engine2.list_deploys(Some("payment")).await;
    assert_eq!(reloaded_deploys.len(), 1);
    assert!(reloaded_deploys[0].marked_bad);
    assert_eq!(reloaded_deploys[0].bad_incident_id, Some(inc.id));

    let reloaded_inc = engine2
        .get_incident(inc.id)
        .await
        .expect("incident must persist across restart");
    assert_eq!(reloaded_inc.deploy_id, Some(deploy.id));
    assert_eq!(reloaded_inc.feedback.len(), 1);
    assert!(reloaded_inc.feedback[0].correct);
    assert!(reloaded_inc.rca.is_some());

    let acc = engine2.rca_accuracy(30, None).await;
    assert_eq!(acc.total, 1);
    assert_eq!(acc.correct, 1);
    assert_eq!(acc.incorrect, 0);
    assert!((acc.accuracy_rate.unwrap() - 1.0).abs() < 1e-9);

    assert!(engine2.is_in_maintenance("shipping").await);
    assert_eq!(engine2.list_maintenance().await.len(), 1);

    // Cleanup isolated schema
    pool.close().await;
    if let Ok(admin2) = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(10))
        .connect(&db_url)
        .await
    {
        let _ = sqlx::query(&format!("DROP SCHEMA IF EXISTS {schema} CASCADE"))
            .execute(&admin2)
            .await;
        admin2.close().await;
    }
}
