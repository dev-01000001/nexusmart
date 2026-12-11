use axum::body::Bytes;
use axum::extract::{MatchedPath, Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use tracing::{info_span, warn, Instrument};
use uuid::Uuid;

use crate::engine::{
    AiopsEngine, DEFAULT_RCA_ACCURACY_DAYS, MAX_MAINTENANCE_DURATION_MINUTES,
    MIN_MAINTENANCE_DURATION_MINUTES,
};
use crate::metrics::red_metrics_middleware;
use crate::models::{AlertmanagerWebhook, DeployRecord};
use crate::remediator::RemediationPolicyError;
use crate::telemetry::{attach_parent_context, extract_otel_context, sanitize_urls_in_text};

pub fn build_router(engine: AiopsEngine) -> Router {
    let metrics = engine.metrics.clone();

    Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route("/metrics", get(metrics_handler))
        .route("/api/v1/incidents", get(list_incidents))
        .route("/api/v1/incidents/{id}", get(get_incident))
        .route("/api/v1/incidents/{id}/feedback", post(submit_feedback))
        .route("/api/v1/incidents/{id}/remediate", post(remediate_incident))
        .route("/api/v1/rca/accuracy", get(get_rca_accuracy))
        .route("/api/v1/scan", post(trigger_scan))
        .route("/api/v1/deploys", get(list_deploys).post(create_deploy))
        .route("/api/v1/deploys/{id}/mark-bad", post(mark_deploy_bad))
        .route("/api/v1/audit", get(list_audit))
        .route("/api/v1/alerts/webhook", post(alertmanager_webhook))
        .route(
            "/api/v1/maintenance",
            get(list_maintenance).post(set_maintenance),
        )
        .layer(middleware::from_fn_with_state(
            engine.clone(),
            api_auth_middleware,
        ))
        .layer(middleware::from_fn_with_state(
            metrics,
            red_metrics_middleware,
        ))
        .layer(middleware::from_fn(trace_context_middleware))
        .with_state(engine)
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let len_diff = a.len() ^ b.len();
    let max_len = a.len().max(b.len());
    let mut diff: u8 = 0;
    for i in 0..max_len {
        let ab = if i < a.len() { a[i] } else { 0 };
        let bb = if i < b.len() { b[i] } else { 0 };
        diff |= ab ^ bb;
    }
    std::hint::black_box(len_diff) == 0 && std::hint::black_box(diff) == 0
}

fn extract_auth_token(headers: &HeaderMap) -> Option<&str> {
    if let Some(auth_val) = headers.get(axum::http::header::AUTHORIZATION) {
        if let Ok(raw) = auth_val.to_str() {
            let trimmed = raw.trim();
            if let Some((scheme, rest)) = trimmed.split_once(char::is_whitespace) {
                if scheme.eq_ignore_ascii_case("bearer") {
                    let token = rest.trim();
                    if !token.is_empty() {
                        return Some(token);
                    }
                }
            }
        }
    }
    if let Some(tok_val) = headers.get("x-aiops-token") {
        if let Ok(raw) = tok_val.to_str() {
            let token = raw.trim();
            if !token.is_empty() {
                return Some(token);
            }
        }
    }
    None
}

async fn api_auth_middleware(
    State(engine): State<AiopsEngine>,
    req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path();
    let matched_path = req.extensions().get::<MatchedPath>().map(|mp| mp.as_str());

    let is_alert_webhook = matched_path == Some("/api/v1/alerts/webhook")
        || path == "/api/v1/alerts/webhook"
        || path == "/api/v1/alerts/webhook/";

    let is_api_route = matched_path.is_some_and(|p| p.starts_with("/api/v1/"))
        || path == "/api/v1"
        || path.starts_with("/api/v1/");

    if !is_api_route {
        return next.run(req).await;
    }

    let expected = if is_alert_webhook {
        engine.config.effective_alert_webhook_token()
    } else {
        engine.config.api_token.trim()
    };

    let authorized = !expected.is_empty()
        && extract_auth_token(req.headers())
            .is_some_and(|provided| constant_time_eq(provided.as_bytes(), expected.as_bytes()));

    if !authorized {
        let mut resp = json_error(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "missing or invalid authentication token",
        );
        resp.headers_mut().insert(
            axum::http::header::WWW_AUTHENTICATE,
            HeaderValue::from_static("Bearer"),
        );
        return resp;
    }

    next.run(req).await
}

async fn trace_context_middleware(req: Request, next: Next) -> Response {
    let headers = req.headers();
    let x_trace_id = headers
        .get("x-trace-id")
        .and_then(|v| v.to_str().ok())
        .map(ToString::to_string);
    let parent_cx = extract_otel_context(headers);

    let span = info_span!(
        "http_request",
        service = "aiops",
        trace_id = tracing::field::Empty,
        method = %req.method(),
        path = %req.uri().path()
    );
    let trace_id = attach_parent_context(&span, parent_cx, x_trace_id.as_deref());
    span.record("trace_id", trace_id.as_str());

    let mut resp = next.run(req).instrument(span).await;
    if let Ok(val) = HeaderValue::from_str(&trace_id) {
        resp.headers_mut().insert("x-trace-id", val);
    }
    resp
}

fn json_error(status: StatusCode, code: &str, message: impl Into<String>) -> Response {
    let body = serde_json::json!({
        "error": {
            "code": code,
            "message": message.into(),
        }
    });
    (status, Json(body)).into_response()
}

async fn healthz() -> impl IntoResponse {
    Json(serde_json::json!({
        "status": "ok",
        "service": "aiops"
    }))
}

async fn readyz(State(engine): State<AiopsEngine>) -> impl IntoResponse {
    match engine.check_ready().await {
        Ok(()) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "status": "ready",
                "service": "aiops",
                "prometheus": {
                    "reachable": true,
                }
            })),
        ),
        Err(err) => {
            warn!(
                service = "aiops",
                error = %sanitize_urls_in_text(&err),
                "readiness check failed: prometheus unreachable"
            );
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(serde_json::json!({
                    "status": "degraded",
                    "service": "aiops",
                    "prometheus": {
                        "reachable": false,
                    }
                })),
            )
        }
    }
}

async fn metrics_handler(State(engine): State<AiopsEngine>) -> impl IntoResponse {
    let body = engine.metrics.render_prometheus();
    (
        StatusCode::OK,
        [(
            axum::http::header::CONTENT_TYPE,
            "text/plain; version=0.0.4; charset=utf-8",
        )],
        body,
    )
}

#[derive(Debug, Deserialize)]
struct IncidentQuery {
    service: Option<String>,
    status: Option<String>,
}

async fn list_incidents(
    State(engine): State<AiopsEngine>,
    Query(q): Query<IncidentQuery>,
) -> impl IntoResponse {
    let incidents = engine
        .list_incidents(q.service.as_deref(), q.status.as_deref())
        .await;
    let total = incidents.len();
    Json(serde_json::json!({
        "incidents": incidents,
        "total": total,
    }))
}

async fn get_incident(State(engine): State<AiopsEngine>, Path(id): Path<Uuid>) -> Response {
    match engine.get_incident(id).await {
        Some(inc) => (StatusCode::OK, Json(inc)).into_response(),
        None => json_error(
            StatusCode::NOT_FOUND,
            "not_found",
            format!("incident '{id}' not found"),
        ),
    }
}

#[derive(Debug, Deserialize)]
struct FeedbackBody {
    correct: bool,
    #[serde(default)]
    note: String,
}

async fn submit_feedback(
    State(engine): State<AiopsEngine>,
    Path(id): Path<Uuid>,
    Json(body): Json<FeedbackBody>,
) -> Response {
    match engine.submit_feedback(id, body.correct, body.note).await {
        Some(inc) => (StatusCode::OK, Json(inc)).into_response(),
        None => json_error(
            StatusCode::NOT_FOUND,
            "not_found",
            format!("incident '{id}' not found"),
        ),
    }
}

#[derive(Debug, Deserialize)]
struct RcaAccuracyQuery {
    days: Option<i64>,
    service: Option<String>,
}

async fn get_rca_accuracy(
    State(engine): State<AiopsEngine>,
    Query(q): Query<RcaAccuracyQuery>,
) -> Response {
    let days = q.days.unwrap_or(DEFAULT_RCA_ACCURACY_DAYS);
    if !(1..=365).contains(&days) {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "days must be between 1 and 365",
        );
    }
    let report = engine.rca_accuracy(days, q.service.as_deref()).await;
    (StatusCode::OK, Json(report)).into_response()
}

#[derive(Debug, Deserialize)]
struct RemediateBody {
    action: String,
    #[serde(default)]
    replicas: Option<u32>,
    #[serde(default)]
    service: Option<String>,
}

async fn remediate_incident(
    State(engine): State<AiopsEngine>,
    Path(id): Path<Uuid>,
    Json(body): Json<RemediateBody>,
) -> Response {
    let Some((record, result)) = engine
        .remediate_incident(id, body.service, &body.action, body.replicas)
        .await
    else {
        return json_error(
            StatusCode::NOT_FOUND,
            "not_found",
            format!("incident '{id}' not found"),
        );
    };

    match result {
        Ok(()) => (StatusCode::OK, Json(record)).into_response(),
        Err(RemediationPolicyError::BlockedAllowlist(msg)) => (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "error": {
                    "code": "blocked_allowlist",
                    "message": msg,
                },
                "remediation": record,
            })),
        )
            .into_response(),
        Err(RemediationPolicyError::BlockedInvalidInput(msg)) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "error": {
                    "code": "invalid_input",
                    "message": msg,
                },
                "remediation": record,
            })),
        )
            .into_response(),
        Err(RemediationPolicyError::BlockedIncidentResolved(msg)) => (
            StatusCode::CONFLICT,
            Json(serde_json::json!({
                "error": {
                    "code": "incident_resolved",
                    "message": msg,
                },
                "remediation": record,
            })),
        )
            .into_response(),
        Err(RemediationPolicyError::BlockedRateLimit(msg)) => (
            StatusCode::TOO_MANY_REQUESTS,
            Json(serde_json::json!({
                "error": {
                    "code": "rate_limited",
                    "message": msg,
                },
                "remediation": record,
            })),
        )
            .into_response(),
        Err(RemediationPolicyError::ExecutionFailed(msg)) => (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({
                "error": {
                    "code": "execution_failed",
                    "message": msg,
                },
                "remediation": record,
            })),
        )
            .into_response(),
    }
}

async fn trigger_scan(State(engine): State<AiopsEngine>) -> impl IntoResponse {
    let result = engine.scan_once().await;
    (StatusCode::OK, Json(result))
}

#[derive(Debug, Deserialize)]
struct DeployQuery {
    service: Option<String>,
}

async fn list_deploys(
    State(engine): State<AiopsEngine>,
    Query(q): Query<DeployQuery>,
) -> impl IntoResponse {
    let deploys = engine.list_deploys(q.service.as_deref()).await;
    let total = deploys.len();
    Json(serde_json::json!({
        "deploys": deploys,
        "total": total,
    }))
}

#[derive(Debug, Deserialize)]
struct CreateDeployBody {
    service: String,
    version: String,
    image: String,
    #[serde(default)]
    deployed_at: Option<DateTime<Utc>>,
    #[serde(default)]
    commit: Option<String>,
    #[serde(default)]
    has_db_migration: bool,
}

async fn create_deploy(
    State(engine): State<AiopsEngine>,
    Json(body): Json<CreateDeployBody>,
) -> Response {
    let svc = body.service.trim().to_ascii_lowercase();
    if svc.is_empty() || body.version.trim().is_empty() || body.image.trim().is_empty() {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "service, version, and image are required",
        );
    }
    let rec = DeployRecord {
        id: Uuid::new_v4(),
        service: svc,
        version: body.version.trim().to_string(),
        image: body.image.trim().to_string(),
        deployed_at: body.deployed_at.unwrap_or_else(Utc::now),
        commit: body.commit,
        has_db_migration: body.has_db_migration,
        marked_bad: false,
        bad_reason: None,
        marked_bad_at: None,
        bad_incident_id: None,
    };
    let saved = engine.record_deploy(rec).await;
    (StatusCode::CREATED, Json(saved)).into_response()
}

#[derive(Debug, Default, Deserialize)]
struct MarkBadDeployBody {
    #[serde(default)]
    reason: String,
    #[serde(default)]
    rollback_revision: Option<String>,
    #[serde(default)]
    triggered_by: Option<String>,
}

async fn mark_deploy_bad(
    State(engine): State<AiopsEngine>,
    Path(id): Path<Uuid>,
    body: Bytes,
) -> Response {
    let parsed: MarkBadDeployBody = if body.iter().all(|b| b.is_ascii_whitespace()) {
        MarkBadDeployBody::default()
    } else {
        match serde_json::from_slice(&body) {
            Ok(v) => v,
            Err(_) => {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_input",
                    "request body must be valid JSON",
                );
            }
        }
    };

    match engine
        .mark_deploy_bad(
            id,
            parsed.reason,
            parsed.rollback_revision,
            parsed.triggered_by,
        )
        .await
    {
        Some((deploy, incident)) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "deploy": deploy,
                "incident": incident,
            })),
        )
            .into_response(),
        None => json_error(
            StatusCode::NOT_FOUND,
            "not_found",
            format!("deploy '{id}' not found"),
        ),
    }
}

#[derive(Debug, Deserialize)]
struct AuditQuery {
    service: Option<String>,
    outcome: Option<String>,
}

async fn list_audit(
    State(engine): State<AiopsEngine>,
    Query(q): Query<AuditQuery>,
) -> impl IntoResponse {
    let entries = engine.list_audit(q.service.as_deref(), q.outcome.as_deref());
    let total = entries.len();
    Json(serde_json::json!({
        "entries": entries,
        "total": total,
    }))
}

async fn alertmanager_webhook(
    State(engine): State<AiopsEngine>,
    Json(payload): Json<AlertmanagerWebhook>,
) -> impl IntoResponse {
    let (processed, incident_ids) = engine.handle_alertmanager_webhook(payload).await;
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": "ok",
            "processed": processed,
            "incident_ids": incident_ids,
        })),
    )
}

#[derive(Debug, Deserialize)]
struct MaintenanceBody {
    service: String,
    #[serde(default = "default_true")]
    active: bool,
    #[serde(default)]
    reason: String,
    #[serde(default)]
    duration_minutes: Option<i64>,
    #[serde(default)]
    until: Option<DateTime<Utc>>,
}

fn default_true() -> bool {
    true
}

async fn set_maintenance(
    State(engine): State<AiopsEngine>,
    Json(body): Json<MaintenanceBody>,
) -> Response {
    if body.service.trim().is_empty() {
        return json_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "service is required",
        );
    }
    if let Some(mins) = body.duration_minutes {
        if !(MIN_MAINTENANCE_DURATION_MINUTES..=MAX_MAINTENANCE_DURATION_MINUTES).contains(&mins) {
            return json_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                format!(
                    "duration_minutes must be between {MIN_MAINTENANCE_DURATION_MINUTES} and {MAX_MAINTENANCE_DURATION_MINUTES}"
                ),
            );
        }
    }
    match engine
        .set_maintenance(
            body.service,
            body.active,
            body.reason,
            body.duration_minutes,
            body.until,
        )
        .await
    {
        Ok(window) => (StatusCode::OK, Json(window)).into_response(),
        Err(msg) => json_error(StatusCode::BAD_REQUEST, "invalid_input", msg),
    }
}

async fn list_maintenance(State(engine): State<AiopsEngine>) -> impl IntoResponse {
    let windows = engine.list_maintenance().await;
    let total = windows.len();
    Json(serde_json::json!({
        "windows": windows,
        "total": total,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_constant_time_eq() {
        assert!(constant_time_eq(b"secret-token-1234", b"secret-token-1234"));
        assert!(!constant_time_eq(
            b"secret-token-1234",
            b"secret-token-1235"
        ));
        assert!(!constant_time_eq(b"short", b"longer-token"));
        assert!(constant_time_eq(b"", b""));
    }

    #[test]
    fn test_extract_auth_token_variants() {
        let mut h = HeaderMap::new();
        assert_eq!(extract_auth_token(&h), None);

        h.insert("authorization", HeaderValue::from_static("Bearer tok-abc"));
        assert_eq!(extract_auth_token(&h), Some("tok-abc"));

        h.insert(
            "authorization",
            HeaderValue::from_static("bearer tok-lower"),
        );
        assert_eq!(extract_auth_token(&h), Some("tok-lower"));

        h.clear();
        h.insert("x-aiops-token", HeaderValue::from_static("custom-hdr-tok"));
        assert_eq!(extract_auth_token(&h), Some("custom-hdr-tok"));

        h.clear();
        h.insert(
            "authorization",
            HeaderValue::from_static("Basic dXNlcjpwYXNz"),
        );
        assert_eq!(extract_auth_token(&h), None);
    }

    #[tokio::test]
    async fn test_trace_context_middleware_uses_active_otel_trace_id_for_logs_and_header() {
        use std::io;
        use std::sync::{Arc, Mutex};

        use axum::body::Body;
        use opentelemetry::trace::TracerProvider as _;
        use opentelemetry_sdk::export::trace::SpanData;
        use opentelemetry_sdk::trace::{SpanProcessor, TracerProvider};
        use tower::ServiceExt;
        use tracing::instrument::WithSubscriber;
        use tracing_subscriber::layer::SubscriberExt;

        #[derive(Debug, Default, Clone)]
        struct CaptureProcessor {
            spans: Arc<Mutex<Vec<SpanData>>>,
        }

        impl SpanProcessor for CaptureProcessor {
            fn on_start(
                &self,
                _span: &mut opentelemetry_sdk::trace::Span,
                _cx: &opentelemetry::Context,
            ) {
            }
            fn on_end(&self, span: SpanData) {
                self.spans.lock().unwrap().push(span);
            }
            fn force_flush(&self) -> opentelemetry::trace::TraceResult<()> {
                Ok(())
            }
            fn shutdown(&self) -> opentelemetry::trace::TraceResult<()> {
                Ok(())
            }
        }

        #[derive(Clone, Default)]
        struct SharedBuf(Arc<Mutex<Vec<u8>>>);

        impl io::Write for SharedBuf {
            fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
                self.0.lock().unwrap().extend_from_slice(buf);
                Ok(buf.len())
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }

        impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for SharedBuf {
            type Writer = SharedBuf;
            fn make_writer(&'a self) -> Self::Writer {
                self.clone()
            }
        }

        let processor = CaptureProcessor::default();
        let captured_spans = processor.spans.clone();
        let tp = TracerProvider::builder()
            .with_span_processor(processor)
            .build();
        let tracer = tp.tracer("aiops-http-test");

        let log_buf = SharedBuf::default();
        let dispatch = tracing::Dispatch::new(
            tracing_subscriber::registry()
                .with(
                    tracing_subscriber::fmt::layer()
                        .json()
                        .with_current_span(true)
                        .with_span_list(false)
                        .flatten_event(true)
                        .with_writer(log_buf.clone()),
                )
                .with(tracing_opentelemetry::layer().with_tracer(tracer)),
        );

        let app = Router::new()
            .route(
                "/ping",
                get(|| async {
                    tracing::info!(service = "aiops", "handled ping");
                    StatusCode::OK
                }),
            )
            .layer(middleware::from_fn(trace_context_middleware));

        // 1. Request WITHOUT traceparent: log trace_id and x-trace-id must match the active OTel span.
        let resp_no_parent = app
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .uri("/ping")
                    .body(Body::empty())
                    .unwrap(),
            )
            .with_subscriber(dispatch.clone())
            .await
            .unwrap();
        assert_eq!(resp_no_parent.status(), StatusCode::OK);
        let hdr_tid_1 = resp_no_parent
            .headers()
            .get("x-trace-id")
            .unwrap()
            .to_str()
            .unwrap()
            .to_string();

        // 2. Request WITH traceparent: OTel span, x-trace-id header, and log trace_id all inherit parent.
        const PARENT_TRACE_ID: &str = "4bf92f3577b34da6a3ce929d0e0e4736";
        const PARENT_SPAN_ID: &str = "00f067aa0ba902b7";
        let resp_with_parent = app
            .oneshot(
                axum::http::Request::builder()
                    .uri("/ping")
                    .header(
                        "traceparent",
                        format!("00-{PARENT_TRACE_ID}-{PARENT_SPAN_ID}-01"),
                    )
                    .body(Body::empty())
                    .unwrap(),
            )
            .with_subscriber(dispatch)
            .await
            .unwrap();
        assert_eq!(resp_with_parent.status(), StatusCode::OK);
        let hdr_tid_2 = resp_with_parent
            .headers()
            .get("x-trace-id")
            .unwrap()
            .to_str()
            .unwrap()
            .to_string();

        let spans = captured_spans.lock().unwrap();
        assert_eq!(spans.len(), 2, "expected 2 OTel spans from 2 requests");
        let otel_tid_1 = spans[0].span_context.trace_id().to_string();
        let otel_tid_2 = spans[1].span_context.trace_id().to_string();
        assert_eq!(hdr_tid_1, otel_tid_1);
        assert_eq!(otel_tid_2, PARENT_TRACE_ID);
        assert_eq!(spans[1].parent_span_id.to_string(), PARENT_SPAN_ID);
        assert_eq!(hdr_tid_2, PARENT_TRACE_ID);

        let logs_raw = String::from_utf8(log_buf.0.lock().unwrap().clone()).unwrap();
        let log_lines: Vec<serde_json::Value> = logs_raw
            .lines()
            .filter(|l| !l.trim().is_empty())
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(log_lines.len(), 2, "expected 2 JSON log lines: {logs_raw}");
        assert_eq!(
            log_lines[0]["span"]["trace_id"].as_str(),
            Some(otel_tid_1.as_str()),
            "request without traceparent must log active OTel trace_id"
        );
        assert_eq!(
            log_lines[1]["span"]["trace_id"].as_str(),
            Some(PARENT_TRACE_ID),
            "request with traceparent must log parent OTel trace_id"
        );
    }
}
