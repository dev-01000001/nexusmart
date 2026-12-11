use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{Request, StatusCode};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use chrono::Utc;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tokio::net::TcpListener;
use tower::ServiceExt;
use uuid::Uuid;

use nexusmart_aiops::config::{Config, DEV_DEFAULT_API_TOKEN};
use nexusmart_aiops::detector::{
    Detector, METRIC_ERROR_RATE, METRIC_LATENCY_P95, METRIC_MEMORY_BYTES,
};
use nexusmart_aiops::engine::AiopsEngine;
use nexusmart_aiops::http::build_router;
use nexusmart_aiops::http_client::ResilientHttpClient;
use nexusmart_aiops::llm::notify_telegram_async;
use nexusmart_aiops::metrics::Metrics;
use nexusmart_aiops::models::{AnomalySignal, GatheredContext, Incident, IncidentStatus};

#[tokio::test]
async fn test_o2_detector_queries_filter_job_nexusmart_services() {
    let captured_queries: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let state = captured_queries.clone();

    let app = Router::new()
        .route(
            "/api/v1/query",
            get(
                |State(queries): State<Arc<Mutex<Vec<String>>>>,
                 Query(params): Query<HashMap<String, String>>| async move {
                    if let Some(q) = params.get("query") {
                        queries.lock().unwrap().push(q.clone());
                    }
                    Json(json!({
                        "status": "success",
                        "data": { "resultType": "vector", "result": [] }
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

    let cfg = Config {
        prometheus_url: format!("http://{addr}"),
        nats_monitor_url: None,
        ..Default::default()
    };
    let http = ResilientHttpClient::new(Duration::from_secs(2));
    let mut detector = Detector::new(cfg, http, Metrics::new());

    let snapshot = detector.poll_once().await;
    assert!(snapshot.prometheus_ok);

    let queries = captured_queries.lock().unwrap().clone();
    assert!(
        queries.len() >= 10,
        "expected detector to execute PromQL queries, got {}",
        queries.len()
    );

    let service_metrics = [
        "http_requests_total",
        "grpc_errors_total",
        "grpc_requests_total",
        "http_request_duration_seconds_bucket",
        "http_request_duration_seconds_count",
        "grpc_request_duration_seconds_bucket",
        "grpc_request_duration_seconds_count",
        "process_cpu_seconds_total",
        "process_resident_memory_bytes",
        "nexusmart_dependency_up",
    ];

    for metric in service_metrics {
        let matching: Vec<&String> = queries.iter().filter(|q| q.contains(metric)).collect();
        assert!(
            !matching.is_empty(),
            "expected at least one detector query for {metric}"
        );
        for q in matching {
            // Every occurrence of `metric` in `q` must select job="nexusmart-services"
            let mut rest = q.as_str();
            while let Some(idx) = rest.find(metric) {
                let after = &rest[idx + metric.len()..];
                let selector = after
                    .strip_prefix('{')
                    .and_then(|s| s.split('}').next())
                    .unwrap_or("");
                assert!(
                    selector.contains(r#"job="nexusmart-services""#),
                    "detector query for {metric} missing job=\"nexusmart-services\": {q}"
                );
                rest = after;
            }
        }
    }
}

#[tokio::test]
async fn test_o2_telegram_notification_includes_concrete_metric_values() {
    let received: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let state = received.clone();

    let app = Router::new()
        .route(
            "/webhook",
            post(
                |State(store): State<Arc<Mutex<Vec<Value>>>>, Json(body): Json<Value>| async move {
                    store.lock().unwrap().push(body);
                    (StatusCode::OK, Json(json!({ "status": "accepted" })))
                },
            ),
        )
        .with_state(state);

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let now = Utc::now();
    let mut snapshot = HashMap::new();
    snapshot.insert(METRIC_LATENCY_P95.to_string(), 1.25);
    snapshot.insert(METRIC_ERROR_RATE.to_string(), 0.25);
    snapshot.insert(METRIC_MEMORY_BYTES.to_string(), 600.0 * 1024.0 * 1024.0);

    let incident = Incident {
        id: Uuid::new_v4(),
        service: "payment".to_string(),
        root_cause_service: "payment".to_string(),
        category: "latency_degradation".to_string(),
        status: IncidentStatus::Open,
        opened_at: now,
        updated_at: now,
        resolved_at: None,
        deploy_id: None,
        anomalies: vec![
            AnomalySignal {
                service: "payment".to_string(),
                metric: METRIC_LATENCY_P95.to_string(),
                value: 1.25,
                mean: 0.03,
                std_dev: 0.01,
                z_score: 18.5,
                ewma: 0.42,
                ewma_deviation: 12.1,
                threshold_breached: true,
                statistical_breached: true,
                reason: "latency_p95=1.2500 breached safety threshold (0.8500)".to_string(),
                observed_at: now,
            },
            AnomalySignal {
                service: "payment".to_string(),
                metric: METRIC_ERROR_RATE.to_string(),
                value: 0.25,
                mean: 0.005,
                std_dev: 0.002,
                z_score: 24.5,
                ewma: 0.08,
                ewma_deviation: 15.0,
                threshold_breached: true,
                statistical_breached: true,
                reason: "error_rate=0.2500 breached safety threshold (0.2000)".to_string(),
                observed_at: now,
            },
            AnomalySignal {
                service: "payment".to_string(),
                metric: METRIC_MEMORY_BYTES.to_string(),
                value: 600.0 * 1024.0 * 1024.0,
                mean: 128.0 * 1024.0 * 1024.0,
                std_dev: 16.0 * 1024.0 * 1024.0,
                z_score: 29.5,
                ewma: 300.0 * 1024.0 * 1024.0,
                ewma_deviation: 4.2,
                threshold_breached: true,
                statistical_breached: true,
                reason: "memory_bytes breached threshold".to_string(),
                observed_at: now,
            },
        ],
        metrics_snapshot: snapshot,
        context: GatheredContext::default(),
        rca: None,
        rca_error: None,
        feedback: Vec::new(),
        remediations: Vec::new(),
        correlated_alerts: Vec::new(),
        healthy_polls: 0,
    };

    let http = ResilientHttpClient::new(Duration::from_secs(2));
    notify_telegram_async(Some(format!("http://{addr}/webhook")), http, incident);

    for _ in 0..40 {
        if !received.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }

    let payloads = received.lock().unwrap().clone();
    assert_eq!(payloads.len(), 1, "expected 1 Telegram webhook call");

    let annotations = &payloads[0]["alerts"][0]["annotations"];
    let description = annotations["description"]
        .as_str()
        .expect("Telegram alert must include annotations.description with metric values");
    assert!(
        description.contains("latency_p95") && description.contains("1.250s"),
        "description must include latency_p95 value: {description}"
    );
    assert!(
        description.contains("error_rate") && description.contains("25.00%"),
        "description must include error_rate percentage: {description}"
    );
    assert!(
        description.contains("memory_bytes") && description.contains("600.0 MiB"),
        "description must include memory_bytes value in MiB: {description}"
    );
    let metrics_field = annotations["metrics"]
        .as_str()
        .expect("Telegram alert should include annotations.metrics");
    assert!(metrics_field.contains("latency_p95=1.250s"));
}

#[derive(Default)]
struct MockAlertmanagerState {
    post_attempts: AtomicUsize,
    created_silences: Mutex<Vec<Value>>,
    deleted_silence_ids: Mutex<Vec<String>>,
}

#[tokio::test]
async fn test_o2_maintenance_creates_retries_and_deletes_alertmanager_silence() {
    let am_state = Arc::new(MockAlertmanagerState::default());

    let am_app = Router::new()
        .route(
            "/api/v2/silences",
            post(
                |State(st): State<Arc<MockAlertmanagerState>>, Json(body): Json<Value>| async move {
                    let attempt = st.post_attempts.fetch_add(1, Ordering::SeqCst) + 1;
                    if attempt == 1 {
                        return (
                            StatusCode::SERVICE_UNAVAILABLE,
                            Json(json!({ "error": "transient overload" })),
                        );
                    }
                    st.created_silences.lock().unwrap().push(body);
                    (
                        StatusCode::OK,
                        Json(json!({ "silenceID": "sil-order-001" })),
                    )
                },
            ),
        )
        .route(
            "/api/v2/silence/{id}",
            delete(
                |State(st): State<Arc<MockAlertmanagerState>>, Path(id): Path<String>| async move {
                    st.deleted_silence_ids.lock().unwrap().push(id);
                    StatusCode::OK
                },
            ),
        )
        .with_state(am_state.clone());

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, am_app).await;
    });

    let cfg = Config {
        alertmanager_url: Some(format!("http://{addr}")),
        telegram_webhook_url: None,
        http_timeout_secs: 2,
        ..Default::default()
    };
    let engine = AiopsEngine::new(cfg, Metrics::new());
    let app = build_router(engine);
    let auth = format!("Bearer {DEV_DEFAULT_API_TOKEN}");

    // 1. Enable maintenance -> must POST /api/v2/silences (retrying once on 503)
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/maintenance")
                .header("authorization", &auth)
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"service":"order","active":true,"reason":"schema patch","duration_minutes":20}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(
        body["silence_id"].as_str(),
        Some("sil-order-001"),
        "maintenance response should include created Alertmanager silence_id: {body}"
    );

    assert_eq!(
        am_state.post_attempts.load(Ordering::SeqCst),
        2,
        "Alertmanager silence creation should retry transient 503"
    );
    let created = am_state.created_silences.lock().unwrap().clone();
    assert_eq!(created.len(), 1);
    assert_eq!(created[0]["createdBy"], "aiops");
    assert_eq!(created[0]["matchers"][0]["name"], "service");
    assert_eq!(created[0]["matchers"][0]["value"], "order");
    assert_eq!(created[0]["matchers"][0]["isRegex"], false);
    assert_eq!(created[0]["matchers"][0]["isEqual"], true);
    assert!(created[0]["startsAt"].as_str().is_some());
    assert!(created[0]["endsAt"].as_str().is_some());

    // 2. Disable maintenance -> must DELETE /api/v2/silence/sil-order-001
    let resp = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/maintenance")
                .header("authorization", &auth)
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"service":"order","active":false,"reason":"completed"}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let deleted = am_state.deleted_silence_ids.lock().unwrap().clone();
    assert_eq!(
        deleted,
        vec!["sil-order-001".to_string()],
        "disabling maintenance must expire/delete the Alertmanager silence"
    );
}
