use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::{Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use tokio::net::TcpListener;
use url::Url;

use nexusmart_aiops::config::Config;
use nexusmart_aiops::context::ContextCollector;
use nexusmart_aiops::engine::AiopsEngine;
use nexusmart_aiops::http_client::ResilientHttpClient;
use nexusmart_aiops::llm::build_telegram_alert_payload;
use nexusmart_aiops::metrics::Metrics;

type CapturedQueries = Arc<Mutex<Vec<HashMap<String, String>>>>;

#[tokio::test]
async fn test_ops03_context_collector_filters_tempo_by_service_name() {
    let tempo_queries: CapturedQueries = Arc::new(Mutex::new(Vec::new()));
    let state = tempo_queries.clone();

    let app = Router::new()
        .route(
            "/loki/api/v1/query_range",
            get(|| async { Json(json!({ "status": "success", "data": { "result": [] } })) }),
        )
        .route(
            "/api/search",
            get(
                |State(captured): State<CapturedQueries>,
                 Query(params): Query<HashMap<String, String>>| async move {
                    captured.lock().unwrap().push(params);
                    Json(json!({
                        "traces": [{
                            "traceID": "4bf92f3577b34da6a3ce929d0e0e4736",
                            "rootServiceName": "payment",
                            "rootTraceName": "POST /payments",
                            "durationMs": 950
                        }]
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
        loki_url: format!("http://{addr}"),
        tempo_url: format!("http://{addr}"),
        ..Default::default()
    };
    let http = ResilientHttpClient::new(Duration::from_secs(2));
    let collector = ContextCollector::new(cfg, http);

    let ctx = collector
        .gather("payment", &[], HashMap::new(), HashMap::new())
        .await;
    assert_eq!(ctx.slow_traces.len(), 1);

    let captured = tempo_queries.lock().unwrap().clone();
    assert_eq!(captured.len(), 1, "expected 1 Tempo /api/search request");
    let params = &captured[0];
    let q_or_tags = params
        .get("q")
        .or_else(|| params.get("tags"))
        .map(String::as_str)
        .unwrap_or("");
    assert!(
        q_or_tags.contains("service.name") && q_or_tags.contains("payment"),
        "Tempo /api/search must filter by service.name='payment', got params: {params:?}"
    );
}

#[derive(Default)]
struct MiniObsState {
    p95_payment: Mutex<f64>,
    telegram_payloads: Mutex<Vec<Value>>,
}

async fn spawn_mini_obs(state: Arc<MiniObsState>) -> String {
    let app = Router::new()
        .route(
            "/api/v1/query",
            get(
                |State(st): State<Arc<MiniObsState>>,
                 Query(params): Query<HashMap<String, String>>| async move {
                    let q = params.get("query").map(String::as_str).unwrap_or("");
                    let result = if q.starts_with("up{") || q == "up" {
                        vec![json!({ "metric": { "service": "payment" }, "value": [1, "1"] })]
                    } else if q.contains("http_request_duration_seconds_bucket") {
                        let v = *st.p95_payment.lock().unwrap();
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
        .route(
            "/loki/api/v1/query_range",
            get(|| async { Json(json!({ "status": "success", "data": { "result": [] } })) }),
        )
        .route(
            "/api/search",
            get(|| async {
                Json(json!({
                    "traces": [{
                        "traceID": "trace-pay-ops03",
                        "rootServiceName": "payment",
                        "rootTraceName": "POST /payments",
                        "durationMs": 1400
                    }]
                }))
            }),
        )
        .route(
            "/telegram",
            post(
                |State(st): State<Arc<MiniObsState>>, Json(body): Json<Value>| async move {
                    st.telegram_payloads.lock().unwrap().push(body);
                    Json(json!({ "ok": true }))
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

fn parse_panes(raw_url: &str) -> Value {
    let parsed = Url::parse(raw_url).expect("valid Grafana Explore URL");
    assert_eq!(parsed.path(), "/explore");
    let params: HashMap<String, String> = parsed.query_pairs().into_owned().collect();
    assert_eq!(params.get("schemaVersion").map(String::as_str), Some("1"));
    let panes_raw = params.get("panes").expect("panes query parameter");
    serde_json::from_str(panes_raw).expect("panes JSON")
}

#[tokio::test]
async fn test_ops03_rca_and_telegram_grafana_explore_links_configured_vs_empty() {
    // Guard: default LLM model must remain claude-opus-5-5
    assert_eq!(Config::default().llm_model, "claude-opus-5-5");

    // Case 1: GRAFANA_URL configured -> RcaResult & Telegram payload include Loki + Tempo Explore links
    let state = Arc::new(MiniObsState {
        p95_payment: Mutex::new(0.025),
        telegram_payloads: Mutex::new(Vec::new()),
    });
    let base = spawn_mini_obs(state.clone()).await;

    let cfg = Config {
        prometheus_url: base.clone(),
        loki_url: base.clone(),
        tempo_url: base.clone(),
        grafana_url: Some("https://grafana.nexusmart.vn/".to_string()),
        nats_monitor_url: None,
        telegram_webhook_url: Some(format!("{base}/telegram")),
        http_timeout_secs: 2,
        ..Default::default()
    };
    let engine = AiopsEngine::new(cfg, Metrics::new());

    // Baseline healthy poll then inject p95 latency spike
    let _ = engine.scan_once().await;
    *state.p95_payment.lock().unwrap() = 1.40;
    let scan = engine.scan_once().await;
    assert_eq!(scan.incidents.len(), 1);

    let inc = &scan.incidents[0];
    let rca = inc.rca.as_ref().expect("RCA result present");
    assert_eq!(rca.root_cause_service, "payment");

    let loki_url = rca.loki_url.as_deref().expect("loki_url present");
    let tempo_url = rca.tempo_url.as_deref().expect("tempo_url present");
    assert!(loki_url.starts_with("https://grafana.nexusmart.vn/explore?"));
    assert!(tempo_url.starts_with("https://grafana.nexusmart.vn/explore?"));

    let loki_panes = parse_panes(loki_url);
    assert_eq!(loki_panes["a"]["datasource"], "loki");
    let loki_expr = loki_panes["a"]["queries"][0]["expr"]
        .as_str()
        .expect("loki expr");
    assert!(
        loki_expr.contains(r#"service="payment""#),
        "unexpected Loki expr: {loki_expr}"
    );
    let loki_from: i64 = loki_panes["a"]["range"]["from"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let loki_to: i64 = loki_panes["a"]["range"]["to"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!(loki_to > loki_from, "Loki range must be valid");

    let tempo_panes = parse_panes(tempo_url);
    assert_eq!(tempo_panes["a"]["datasource"], "tempo");
    let tempo_q = tempo_panes["a"]["queries"][0]["query"]
        .as_str()
        .expect("tempo query");
    assert!(
        tempo_q.contains(r#"resource.service.name="payment""#),
        "unexpected Tempo query: {tempo_q}"
    );
    assert_eq!(
        tempo_panes["a"]["range"]["from"], loki_panes["a"]["range"]["from"],
        "Loki and Tempo links should share the incident time window"
    );

    // Direct Telegram payload check
    let tg = build_telegram_alert_payload(inc);
    let annotations = &tg["alerts"][0]["annotations"];
    assert_eq!(annotations["loki_url"].as_str(), Some(loki_url));
    assert_eq!(annotations["tempo_url"].as_str(), Some(tempo_url));
    let desc = annotations["description"].as_str().unwrap();
    assert!(desc.contains(loki_url), "description missing Loki link");
    assert!(desc.contains(tempo_url), "description missing Tempo link");

    // Wait briefly for async Telegram webhook delivery
    for _ in 0..20 {
        if !state.telegram_payloads.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    let sent = state.telegram_payloads.lock().unwrap().clone();
    assert_eq!(sent.len(), 1, "Telegram webhook should receive 1 alert");
    assert_eq!(
        sent[0]["alerts"][0]["annotations"]["loki_url"].as_str(),
        Some(loki_url)
    );
    assert_eq!(
        sent[0]["alerts"][0]["annotations"]["tempo_url"].as_str(),
        Some(tempo_url)
    );

    // Case 2: GRAFANA_URL unset/empty -> links omitted in RcaResult JSON and Telegram payload
    let state2 = Arc::new(MiniObsState {
        p95_payment: Mutex::new(0.025),
        telegram_payloads: Mutex::new(Vec::new()),
    });
    let base2 = spawn_mini_obs(state2.clone()).await;
    let cfg2 = Config {
        prometheus_url: base2.clone(),
        loki_url: base2.clone(),
        tempo_url: base2.clone(),
        grafana_url: None,
        nats_monitor_url: None,
        telegram_webhook_url: None,
        http_timeout_secs: 2,
        ..Default::default()
    };
    let engine2 = AiopsEngine::new(cfg2, Metrics::new());
    let _ = engine2.scan_once().await;
    *state2.p95_payment.lock().unwrap() = 1.40;
    let scan2 = engine2.scan_once().await;
    assert_eq!(scan2.incidents.len(), 1);
    let inc2 = &scan2.incidents[0];
    let rca2 = inc2.rca.as_ref().expect("RCA result present");
    assert!(rca2.loki_url.is_none());
    assert!(rca2.tempo_url.is_none());

    let serialized = serde_json::to_value(rca2).unwrap();
    assert!(serialized.get("loki_url").is_none());
    assert!(serialized.get("tempo_url").is_none());

    let tg2 = build_telegram_alert_payload(inc2);
    let ann2 = &tg2["alerts"][0]["annotations"];
    assert!(ann2.get("loki_url").is_none());
    assert!(ann2.get("tempo_url").is_none());
    let desc2 = ann2["description"].as_str().unwrap();
    assert!(!desc2.contains("Loki:") && !desc2.contains("Tempo:"));
}
