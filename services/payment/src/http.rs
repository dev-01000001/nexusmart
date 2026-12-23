use std::convert::Infallible;
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::{MatchedPath, Path, Query, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use chrono::{NaiveDate, Utc};
use futures_util::stream::{self, Stream, StreamExt};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::broadcast::error::RecvError;
use tracing::{debug, error, info, warn, Instrument};
use uuid::Uuid;

use crate::auth::{
    resolve_payment_read_scope, seller_scoped_amount_vnd, seller_scoped_order_id, Caller, GrpcAuth,
    PaymentViewScope, CAP_LEDGER_READ, CAP_RECONCILIATION_WRITE,
};
use crate::config::VietQrMode;
use crate::domain::{vn_today, PaymentSseEvent, PaymentWithAllocations, SalesChannel};
use crate::error::PaymentError;
use crate::metrics::red_metrics_middleware;
use crate::service::{PaymentService, ZaloPayCallbackOutcome};
use crate::telemetry::{
    attach_parent_context, extract_context_from_http, extract_or_generate_trace_id, mask_secret,
};
use crate::webhook_security::{
    ensure_webhook_secret_usable, extract_sepay_apikey, parse_payos_webhook_payload,
    parse_sepay_webhook_payload, parse_shop_transfer, verify_payos_webhook_signature,
    verify_sepay_apikey, verify_webhook_request, IncomingWebhookPayload,
};
use crate::zalopay::{
    ZaloPayCallbackRequest, ZALOPAY_CALLBACK_RETURN_INVALID_MAC, ZALOPAY_CALLBACK_RETURN_RETRY,
};

#[derive(Clone)]
pub struct HttpState {
    pub service: PaymentService,
    pub auth: GrpcAuth,
}

#[derive(Debug, Default, Deserialize)]
struct LedgerSummaryQuery {
    #[serde(default)]
    sales_channel: String,
}

#[derive(Debug, Default, Deserialize)]
struct ReconciliationQuery {
    #[serde(default)]
    date: String,
    #[serde(default)]
    sales_channel: String,
}

#[derive(Debug, Default, Deserialize)]
struct ReconciliationReportsQuery {
    #[serde(default)]
    limit: Option<i32>,
    #[serde(default)]
    sales_channel: String,
}

pub fn build_router(service: PaymentService, auth: GrpcAuth) -> Router {
    let metrics = service.metrics().clone();
    let state = HttpState { service, auth };

    Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route("/metrics", get(metrics_handler))
        .route("/webhooks/payment", post(handle_payment_webhook))
        .route("/webhooks/vietqr", post(handle_vietqr_webhook))
        .route("/webhooks/zalopay", post(handle_zalopay_webhook))
        .route("/payments/{id}/events", get(payment_events_sse))
        .route("/internal/ledger/summary", get(internal_ledger_summary))
        .route(
            "/internal/reconciliation/queue",
            get(internal_reconciliation_queue),
        )
        .route(
            "/internal/reconciliation/run",
            post(internal_reconciliation_run),
        )
        .route(
            "/internal/reconciliation/reports",
            get(internal_reconciliation_reports),
        )
        .layer(middleware::from_fn_with_state(
            metrics,
            red_metrics_middleware,
        ))
        .layer(middleware::from_fn(http_trace_middleware))
        .with_state(state)
}

#[derive(Clone, Debug)]
struct RequestTraceId(String);

async fn http_trace_middleware(mut req: Request, next: Next) -> Response {
    let start = Instant::now();
    let method = req.method().as_str().to_string();
    let route = req
        .extensions()
        .get::<MatchedPath>()
        .map(|mp| mp.as_str().to_string())
        .unwrap_or_else(|| req.uri().path().to_string());

    let parent_cx = extract_context_from_http(req.headers());
    let x_trace_id = header_str(req.headers(), "x-trace-id").map(ToString::to_string);

    let span = tracing::info_span!(
        "http.request",
        otel.name = %format!("{method} {route}"),
        otel.kind = "server",
        http.method = %method,
        http.route = %route,
        trace_id = tracing::field::Empty,
    );
    let trace_id = attach_parent_context(&span, parent_cx, x_trace_id.as_deref());
    span.record("trace_id", trace_id.as_str());
    req.extensions_mut()
        .insert(RequestTraceId(trace_id.clone()));

    let mut resp = next.run(req).instrument(span.clone()).await;

    if let Ok(val) = HeaderValue::from_str(&trace_id) {
        resp.headers_mut().insert("x-trace-id", val);
    }

    let status = resp.status();
    let duration_ms = (start.elapsed().as_secs_f64() * 1000.0 * 1000.0).round() / 1000.0;
    let is_ops_probe = matches!(route.as_str(), "/healthz" | "/readyz" | "/metrics");

    span.in_scope(|| {
        if is_ops_probe && status.is_success() {
            debug!(
                service = "payment",
                method = %method,
                route = %route,
                status = status.as_u16(),
                duration_ms = duration_ms,
                trace_id = %trace_id,
                "http request"
            );
        } else if status.is_server_error() {
            error!(
                service = "payment",
                method = %method,
                route = %route,
                status = status.as_u16(),
                duration_ms = duration_ms,
                trace_id = %trace_id,
                "http request"
            );
        } else if status.is_client_error() {
            warn!(
                service = "payment",
                method = %method,
                route = %route,
                status = status.as_u16(),
                duration_ms = duration_ms,
                trace_id = %trace_id,
                "http request"
            );
        } else {
            info!(
                service = "payment",
                method = %method,
                route = %route,
                status = status.as_u16(),
                duration_ms = duration_ms,
                trace_id = %trace_id,
                "http request"
            );
        }
    });

    resp
}

async fn healthz() -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(json!({
            "status": "ok",
            "service": "payment"
        })),
    )
}

async fn readyz(State(state): State<HttpState>) -> impl IntoResponse {
    match state.service.check_ready().await {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({
                "status": "ready",
                "service": "payment"
            })),
        ),
        Err(_) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({
                "status": "not_ready",
                "service": "payment"
            })),
        ),
    }
}

async fn metrics_handler(State(state): State<HttpState>) -> impl IntoResponse {
    let body = state.service.metrics().render_prometheus();
    (
        StatusCode::OK,
        [(
            header::CONTENT_TYPE,
            "text/plain; version=0.0.4; charset=utf-8",
        )],
        body,
    )
}

async fn handle_payment_webhook(
    State(state): State<HttpState>,
    trace_ext: Option<Extension<RequestTraceId>>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<impl IntoResponse, PaymentError> {
    process_webhook_http(state, trace_ext, headers, body, "payment_gateway", false).await
}

async fn handle_vietqr_webhook(
    State(state): State<HttpState>,
    trace_ext: Option<Extension<RequestTraceId>>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<impl IntoResponse, PaymentError> {
    let default_provider = state.service.vietqr().mode().as_str();
    process_webhook_http(state, trace_ext, headers, body, default_provider, true).await
}

/// ZaloPay v2 IPN / Callback endpoint (`POST /webhooks/zalopay`, F2 & F2-bis).
/// Returns strictly `{ "return_code": 1 | -1 | 0, "return_message": "..." }`:
/// - `1` (HTTP 200): confirmed, duplicate, queued for reconciliation/late-refund, or terminal ignore.
/// - `-1` (HTTP 401 on invalid MAC; HTTP 400 on malformed/mismatched request): rejected, 0 DB writes.
/// - `0` (HTTP 200): transient error / still processing so ZaloPay retries up to 3 times.
/// - HTTP 503 when running in `APP_ENV=production` with mock mode or placeholder `ZALOPAY_KEY2`.
///
/// Never logs raw callback body, full MAC, or signing keys.
async fn handle_zalopay_webhook(
    State(state): State<HttpState>,
    trace_ext: Option<Extension<RequestTraceId>>,
    headers: HeaderMap,
    body: Bytes,
) -> impl IntoResponse {
    let trace_id = trace_ext
        .map(|Extension(RequestTraceId(id))| id)
        .unwrap_or_else(|| {
            extract_or_generate_trace_id(
                header_str(&headers, "traceparent"),
                header_str(&headers, "x-trace-id"),
            )
        });

    if let Err(err) = state.service.zalopay().ensure_callback_usable() {
        let (status, metric_label) = match &err {
            PaymentError::ServiceUnavailable(_) => {
                (StatusCode::SERVICE_UNAVAILABLE, "rejected_misconfigured")
            }
            _ => (StatusCode::UNAUTHORIZED, "rejected_signature"),
        };
        state.service.metrics().record_webhook(metric_label);
        warn!(
            trace_id = %trace_id,
            reason = %err,
            "rejected ZaloPay callback due to unsafe production or missing key2 configuration"
        );
        return (
            status,
            Json(json!({
                "return_code": ZALOPAY_CALLBACK_RETURN_INVALID_MAC,
                "return_message": err.to_string(),
            })),
        );
    }

    let cb_req: ZaloPayCallbackRequest = match serde_json::from_slice(&body) {
        Ok(req) => req,
        Err(_) => {
            state
                .service
                .metrics()
                .record_webhook("zalopay_invalid_json");
            warn!(
                trace_id = %trace_id,
                "rejected ZaloPay callback with invalid JSON envelope"
            );
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({
                    "return_code": ZALOPAY_CALLBACK_RETURN_INVALID_MAC,
                    "return_message": "invalid json payload"
                })),
            );
        }
    };

    match state
        .service
        .process_zalopay_callback(cb_req, &trace_id)
        .await
    {
        Ok(outcome) => {
            let (return_code, return_message) = outcome.zalopay_return_code();
            let status = match outcome {
                ZaloPayCallbackOutcome::InvalidMac => StatusCode::UNAUTHORIZED,
                ZaloPayCallbackOutcome::Rejected { .. } => StatusCode::BAD_REQUEST,
                _ => StatusCode::OK,
            };
            (
                status,
                Json(json!({
                    "return_code": return_code,
                    "return_message": return_message,
                })),
            )
        }
        Err(err) => {
            state
                .service
                .metrics()
                .record_webhook("zalopay_internal_retry");
            error!(
                trace_id = %trace_id,
                error = %err,
                "transient error while processing ZaloPay callback; returning return_code=0 for retry"
            );
            (
                StatusCode::OK,
                Json(json!({
                    "return_code": ZALOPAY_CALLBACK_RETURN_RETRY,
                    "return_message": "temporary error",
                })),
            )
        }
    }
}

async fn process_webhook_http(
    state: HttpState,
    trace_ext: Option<Extension<RequestTraceId>>,
    headers: HeaderMap,
    body: Bytes,
    default_provider: &str,
    require_non_mock_vietqr_in_prod: bool,
) -> Result<impl IntoResponse, PaymentError> {
    let trace_id = trace_ext
        .map(|Extension(RequestTraceId(id))| id)
        .unwrap_or_else(|| {
            extract_or_generate_trace_id(
                header_str(&headers, "traceparent"),
                header_str(&headers, "x-trace-id"),
            )
        });

    let cfg = state.service.config();
    if require_non_mock_vietqr_in_prod
        && cfg.is_production()
        && state.service.vietqr().mode() == VietQrMode::Mock
    {
        state
            .service
            .metrics()
            .record_webhook("rejected_misconfigured");
        warn!(
            trace_id = %trace_id,
            "rejected VietQR webhook: mock mode is not allowed in production"
        );
        return Err(PaymentError::ServiceUnavailable(
            "VietQR webhooks disabled: mock mode is not allowed in production".to_string(),
        ));
    }

    let signature = header_str(&headers, "x-signature");
    let timestamp = header_str(&headers, "x-timestamp");
    let authorization = header_str(&headers, "authorization");
    let effective_vietqr = state.service.effective_vietqr().await?;
    let vietqr_mode = effective_vietqr.mode();
    let effective_payos_checksum = effective_vietqr.effective_payos_checksum_key();
    let effective_sepay_token = effective_vietqr.effective_sepay_api_token();
    let effective_webhook_secret = effective_vietqr.effective_webhook_secret();

    // VIETQR_MODE=shop: SePay watches the shops' own account and confirms direct payments (ADR-0013).
    // The placeholder key is committed to the repository, so it is refused in every environment.
    if require_non_mock_vietqr_in_prod
        && vietqr_mode == VietQrMode::Shop
        && extract_sepay_apikey(authorization).is_some()
    {
        authenticate_sepay(
            &state,
            effective_sepay_token,
            authorization,
            true,
            &trace_id,
        )?;
        let raw_json: serde_json::Value = serde_json::from_slice(&body)
            .map_err(|e| PaymentError::Validation(format!("invalid JSON webhook body: {e}")))?;
        let Some(transfer) = parse_shop_transfer(&raw_json)? else {
            state.service.metrics().record_webhook("ignored");
            return Ok(webhook_accepted(json!({ "status": "ignored" })));
        };
        let result = state
            .service
            .process_shop_transfer(&transfer, &trace_id)
            .await?;
        return Ok(webhook_accepted(json!(result)));
    }

    // H-09: On `/webhooks/vietqr`, dispatch provider-native authentication when configured:
    // - PayOS: VIETQR_MODE=payos with payos_checksum_key configured and (X-Signature absent or
    //   PayOS payload `signature` present) -> verify PayOS HMAC-SHA256 body signature.
    // - SePay: VIETQR_MODE=sepay with sepay_api_token configured and `Authorization: Apikey <token>`
    //   present -> verify token in constant time.
    // - Otherwise: require timestamp-bound `X-Signature` + `X-Timestamp` with PAYMENT_WEBHOOK_SECRET.
    let parsed_json_for_payos: Option<serde_json::Value> = if require_non_mock_vietqr_in_prod
        && vietqr_mode == VietQrMode::PayOs
        && !effective_payos_checksum.trim().is_empty()
    {
        serde_json::from_slice::<serde_json::Value>(&body).ok()
    } else {
        None
    };
    let use_payos_auth = require_non_mock_vietqr_in_prod
        && vietqr_mode == VietQrMode::PayOs
        && !effective_payos_checksum.trim().is_empty()
        && (signature.is_none()
            || parsed_json_for_payos
                .as_ref()
                .and_then(|v| v.get("signature"))
                .is_some());
    let use_sepay_auth = require_non_mock_vietqr_in_prod
        && vietqr_mode == VietQrMode::Sepay
        && !effective_sepay_token.trim().is_empty()
        && extract_sepay_apikey(authorization).is_some();

    let (raw_json, payload) = if use_payos_auth {
        if let Err(err) =
            ensure_webhook_secret_usable(effective_payos_checksum, cfg.is_production())
        {
            let metric_label = if matches!(err, PaymentError::ServiceUnavailable(_)) {
                "rejected_misconfigured"
            } else {
                "rejected_signature"
            };
            state.service.metrics().record_webhook(metric_label);
            warn!(
                trace_id = %trace_id,
                reason = %err,
                "rejected PayOS webhook: payos_checksum_key is missing or placeholder"
            );
            return Err(err);
        }
        let raw_json = match parsed_json_for_payos {
            Some(v) => v,
            None => {
                state.service.metrics().record_webhook("rejected_signature");
                warn!(
                    trace_id = %trace_id,
                    "rejected PayOS webhook due to invalid JSON body"
                );
                return Err(PaymentError::Unauthorized(
                    "invalid PayOS webhook JSON payload".to_string(),
                ));
            }
        };
        if let Err(err) = verify_payos_webhook_signature(effective_payos_checksum, &raw_json) {
            state.service.metrics().record_webhook("rejected_signature");
            warn!(
                trace_id = %trace_id,
                reason = %err,
                "rejected PayOS webhook due to invalid HMAC signature"
            );
            return Err(err);
        }
        let payload = parse_payos_webhook_payload(&raw_json)?;
        (raw_json, payload)
    } else if use_sepay_auth {
        authenticate_sepay(
            &state,
            effective_sepay_token,
            authorization,
            cfg.is_production(),
            &trace_id,
        )?;
        let raw_json: serde_json::Value = serde_json::from_slice(&body)
            .map_err(|e| PaymentError::Validation(format!("invalid JSON webhook body: {e}")))?;
        let payload = parse_sepay_webhook_payload(&raw_json)?;
        (raw_json, payload)
    } else {
        if let Err(err) =
            ensure_webhook_secret_usable(effective_webhook_secret, cfg.is_production())
        {
            let metric_label = if matches!(err, PaymentError::ServiceUnavailable(_)) {
                "rejected_misconfigured"
            } else {
                "rejected_signature"
            };
            state.service.metrics().record_webhook(metric_label);
            warn!(
                trace_id = %trace_id,
                reason = %err,
                "rejected webhook: webhook secret is missing or placeholder"
            );
            return Err(err);
        }

        if let Err(err) = verify_webhook_request(
            effective_webhook_secret,
            &body,
            signature,
            timestamp,
            cfg.webhook_replay_window_secs,
            Utc::now(),
        ) {
            state.service.metrics().record_webhook("rejected_signature");
            warn!(
                trace_id = %trace_id,
                signature_masked = %mask_secret(signature.unwrap_or("")),
                has_timestamp = timestamp.is_some(),
                reason = %err,
                "rejected webhook due to invalid signature or replay check"
            );
            return Err(err);
        }

        let raw_json: serde_json::Value = serde_json::from_slice(&body)
            .map_err(|e| PaymentError::Validation(format!("invalid JSON webhook body: {e}")))?;
        let payload: IncomingWebhookPayload =
            serde_json::from_value(raw_json.clone()).map_err(|e| {
                PaymentError::Validation(format!("invalid webhook payload schema: {e}"))
            })?;
        (raw_json, payload)
    };

    let result = state
        .service
        .process_verified_webhook(payload, raw_json, default_provider, &trace_id)
        .await?;

    Ok(webhook_accepted(json!(result)))
}

/// SePay sends a webhook again unless the 200 answer contains `"success": true`.
fn webhook_accepted(mut body: serde_json::Value) -> (StatusCode, Json<serde_json::Value>) {
    body["success"] = json!(true);
    (StatusCode::OK, Json(body))
}

/// Checks SePay's `Authorization: Apikey` header and records why a request was refused.
fn authenticate_sepay(
    state: &HttpState,
    token: &str,
    authorization: Option<&str>,
    reject_placeholder: bool,
    trace_id: &str,
) -> Result<(), PaymentError> {
    ensure_webhook_secret_usable(token, reject_placeholder)
        .and_then(|()| verify_sepay_apikey(token, authorization))
        .inspect_err(|err| {
            let label = if matches!(err, PaymentError::ServiceUnavailable(_)) {
                "rejected_misconfigured"
            } else {
                "rejected_signature"
            };
            state.service.metrics().record_webhook(label);
            warn!(trace_id = %trace_id, reason = %err, "rejected SePay webhook");
        })
}

/// Server-Sent Events stream for checkout payment status updates (UC-PAY01).
/// Enforces Bearer JWT authentication and payment ownership (defense-in-depth behind gateway).
async fn payment_events_sse(
    State(state): State<HttpState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, PaymentError> {
    let auth_header = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok());
    let caller = state
        .auth
        .authenticate_header(auth_header, "PaymentEventsSse")?;

    let payment_id = Uuid::parse_str(id.trim())
        .map_err(|_| PaymentError::Validation("invalid payment_id: expected UUID".to_string()))?;
    // P3-8: Subscribe BEFORE reading the DB snapshot so a status transition committed between
    // `get_payment` and stream setup cannot be missed.
    let rx = state.service.subscribe_sse();
    let pwa = state
        .service
        .get_payment(Some(payment_id), None, None)
        .await?;

    let scope = resolve_payment_read_scope(&caller, &pwa)?;
    let sse_projection = SseEventProjection::from_scope(&scope, &pwa);

    let p = pwa.payment;
    let payment_id = p.id;
    let initial_terminal = is_sse_terminal_status(&p.status);
    let initial_evt = sse_projection.project(PaymentSseEvent {
        payment_id: p.id,
        order_group_id: p.order_group_id,
        order_id: p.order_id,
        status: p.status,
        amount_vnd: p.amount_vnd,
        provider_tx_id: p.provider_tx_id,
        updated_at: p.updated_at,
    });
    let event_name = status_to_sse_event_name(&initial_evt.status);
    let initial_data = serde_json::to_string(&initial_evt).unwrap_or_default();
    let initial_event = Event::default().event(event_name).data(initial_data);

    let jwt_deadline = caller.exp.map(|exp| {
        let remaining_secs = (exp - Utc::now().timestamp()).max(0) as u64;
        tokio::time::Instant::now() + Duration::from_secs(remaining_secs)
    });

    let live_stream = stream::unfold((rx, initial_terminal), move |(mut rx, finished)| {
        let sse_projection = sse_projection.clone();
        async move {
            if finished {
                return None;
            }
            loop {
                let recv_res = if let Some(deadline) = jwt_deadline {
                    tokio::select! {
                        _ = tokio::time::sleep_until(deadline) => return None,
                        res = rx.recv() => res,
                    }
                } else {
                    rx.recv().await
                };
                match recv_res {
                    Ok(evt) if evt.payment_id == payment_id => {
                        let done_after = is_sse_terminal_status(&evt.status);
                        let projected = sse_projection.project(evt);
                        let event_name = status_to_sse_event_name(&projected.status);
                        let data = serde_json::to_string(&projected).unwrap_or_default();
                        let frame =
                            Ok::<Event, Infallible>(Event::default().event(event_name).data(data));
                        return Some((frame, (rx, done_after)));
                    }
                    Ok(_) => continue,
                    // Close cleanly on channel close or lag so clients reconnect and refresh snapshot.
                    Err(RecvError::Closed) | Err(RecvError::Lagged(_)) => return None,
                }
            }
        }
    });

    info!(
        payment_ref = %id,
        user_id = %caller.user_id,
        "client subscribed to payment status SSE"
    );

    let combined =
        stream::once(async move { Ok::<Event, Infallible>(initial_event) }).chain(live_stream);

    Ok(Sse::new(combined).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(15))
            .text("keep-alive"),
    ))
}

#[derive(Clone, Debug)]
struct SseEventProjection {
    seller_scope: Option<(i64, String)>,
}

impl SseEventProjection {
    fn from_scope(scope: &PaymentViewScope, pwa: &PaymentWithAllocations) -> Self {
        match scope {
            PaymentViewScope::Full | PaymentViewScope::BuyerOwner => Self { seller_scope: None },
            PaymentViewScope::SellerAllocation { shop_id } => Self {
                seller_scope: Some((
                    seller_scoped_amount_vnd(pwa, shop_id),
                    seller_scoped_order_id(pwa, shop_id),
                )),
            },
        }
    }

    fn project(&self, mut evt: PaymentSseEvent) -> PaymentSseEvent {
        if let Some((shop_amount_vnd, scoped_order_id)) = &self.seller_scope {
            evt.amount_vnd = *shop_amount_vnd;
            evt.order_id = scoped_order_id.clone();
            evt.provider_tx_id = None;
        }
        evt
    }
}

#[cfg(test)]
fn project_sse_event_for_caller(
    evt: PaymentSseEvent,
    caller: &Caller,
    pwa: &PaymentWithAllocations,
) -> PaymentSseEvent {
    let scope = resolve_payment_read_scope(caller, pwa).expect("caller must have read access");
    SseEventProjection::from_scope(&scope, pwa).project(evt)
}

fn is_sse_terminal_status(status: &str) -> bool {
    matches!(
        status,
        "succeeded" | "expired" | "failed" | "cancelled" | "superseded" | "refunded"
    )
}

fn status_to_sse_event_name(status: &str) -> &'static str {
    match status {
        "succeeded" => "payment.succeeded",
        "expired" => "payment.expired",
        "failed" | "cancelled" | "superseded" => "payment.failed",
        "refunded" => "payment.refunded",
        _ => "payment.pending",
    }
}

fn require_capability(
    state: &HttpState,
    headers: &HeaderMap,
    capability: &str,
    method: &str,
) -> Result<Caller, PaymentError> {
    let auth_header = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok());
    let caller = state.auth.authenticate_header(auth_header, method)?;
    if !caller.has_capability(capability) {
        return Err(PaymentError::Forbidden(format!(
            "{method} requires capability '{capability}'"
        )));
    }
    Ok(caller)
}

async fn internal_ledger_summary(
    State(state): State<HttpState>,
    headers: HeaderMap,
    Query(query): Query<LedgerSummaryQuery>,
) -> Result<impl IntoResponse, PaymentError> {
    require_capability(&state, &headers, CAP_LEDGER_READ, "InternalLedgerSummary")?;
    let channel_filter = SalesChannel::parse_filter(&query.sales_channel)?;
    let summary = state.service.get_ledger_summary(channel_filter).await?;
    Ok((StatusCode::OK, Json(summary)))
}

async fn internal_reconciliation_queue(
    State(state): State<HttpState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, PaymentError> {
    require_capability(
        &state,
        &headers,
        CAP_LEDGER_READ,
        "InternalReconciliationQueue",
    )?;
    let res = state
        .service
        .list_reconciliation_queue(None, 1, 100)
        .await?;
    Ok((
        StatusCode::OK,
        Json(json!({ "items": res.items, "total": res.total })),
    ))
}

async fn internal_reconciliation_run(
    State(state): State<HttpState>,
    headers: HeaderMap,
    Query(query): Query<ReconciliationQuery>,
) -> Result<impl IntoResponse, PaymentError> {
    let caller = require_capability(
        &state,
        &headers,
        CAP_RECONCILIATION_WRITE,
        "InternalReconciliationRun",
    )?;
    let run_date = if query.date.trim().is_empty() {
        vn_today(Utc::now())
    } else {
        NaiveDate::parse_from_str(query.date.trim(), "%Y-%m-%d").map_err(|_| {
            PaymentError::Validation("date must be formatted as YYYY-MM-DD".to_string())
        })?
    };
    let channel_filter = SalesChannel::parse_filter(&query.sales_channel)?;
    info!(
        user_id = %caller.user_id,
        run_date = %run_date,
        sales_channel = ?channel_filter,
        "admin triggered payment reconciliation"
    );
    let report = state
        .service
        .run_reconciliation(run_date, channel_filter)
        .await?;
    Ok((StatusCode::OK, Json(report)))
}

async fn internal_reconciliation_reports(
    State(state): State<HttpState>,
    headers: HeaderMap,
    Query(query): Query<ReconciliationReportsQuery>,
) -> Result<impl IntoResponse, PaymentError> {
    require_capability(
        &state,
        &headers,
        CAP_LEDGER_READ,
        "InternalReconciliationReports",
    )?;
    let channel_filter = SalesChannel::parse_filter(&query.sales_channel)?;
    let reports = state
        .service
        .list_reconciliation_reports(query.limit.unwrap_or(30), channel_filter)
        .await?;
    Ok((StatusCode::OK, Json(json!({ "reports": reports }))))
}

fn header_str<'a>(headers: &'a HeaderMap, key: &str) -> Option<&'a str> {
    headers.get(key).and_then(|v| v.to_str().ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::test_keys::{
        grpc_auth as test_grpc_auth, sign_raw_eddsa, sign_service_eddsa, sign_user_eddsa, USER_KID,
        WRONG_SEED,
    };
    use crate::auth::JWT_ISSUER;
    use crate::config::{Config, VietQrMode};
    use crate::metrics::Metrics;
    use crate::webhook_security::{
        compute_hmac_hex, compute_payos_webhook_signature, compute_timestamped_hmac_hex,
    };
    use axum::body::Body;
    use axum::http::{Method, Request};
    use http_body_util::BodyExt;
    use sqlx::postgres::PgPoolOptions;
    use tower::ServiceExt;

    fn test_router_with_config(mut cfg: Config) -> (Router, Config) {
        crate::telemetry::init_test_tracing();
        cfg.database_url = "postgres://unit:unit@127.0.0.1:1/unit_test_db".to_string();
        let pool = PgPoolOptions::new()
            .acquire_timeout(Duration::from_millis(200))
            .connect_lazy(&cfg.database_url)
            .expect("lazy pool");
        let svc = PaymentService::new(pool, cfg.clone(), Metrics::new());
        let auth = test_grpc_auth();
        (build_router(svc, auth), cfg)
    }

    fn test_router() -> (Router, Config) {
        let mut cfg = Config::from_env();
        cfg.app_env = crate::config::AppEnv::Development;
        cfg.webhook_secret = "unit-test-secret".to_string();
        cfg.vietqr_mode = VietQrMode::Mock;
        cfg.zalopay = crate::config::ZaloPayConfig::mock_default();
        test_router_with_config(cfg)
    }

    fn bearer_user(role: &str, user_id: &str, shop_id: &str) -> String {
        let tok = sign_user_eddsa(json!({
            "sub": user_id,
            "role": role,
            "shop_id": shop_id,
            "exp": Utc::now().timestamp() + 60,
        }));
        format!("Bearer {tok}")
    }

    fn bearer_service() -> String {
        let tok = sign_service_eddsa(
            "order-service",
            json!({
                "sub": "order-service",
                "role": "admin",
                "service": "order-service",
                "exp": Utc::now().timestamp() + 60,
            }),
        );
        format!("Bearer {tok}")
    }

    #[tokio::test]
    async fn test_internal_routes_require_admin_jwt() {
        let (app, _) = test_router();
        let now = Utc::now().timestamp();

        let buyer_tok =
            sign_user_eddsa(json!({"sub": "buyer-1", "role": "buyer", "exp": now + 60}));
        let seller_tok = sign_user_eddsa(
            json!({"sub": "seller-1", "role": "seller", "shop_id": "shop-1", "exp": now + 60}),
        );
        let expired_admin_tok =
            sign_user_eddsa(json!({"sub": "admin-1", "role": "admin", "exp": now - 60}));
        let svc_tok = sign_service_eddsa(
            "order-service",
            json!({"sub": "order-service", "role": "admin", "service": "order-service", "exp": now + 60}),
        );
        let admin_tok =
            sign_user_eddsa(json!({"sub": "admin-1", "role": "admin", "exp": now + 60}));
        let super_admin_tok =
            sign_user_eddsa(json!({"sub": "sadmin-1", "role": "super_admin", "exp": now + 60}));

        let routes = [
            (Method::GET, "/internal/ledger/summary"),
            (Method::GET, "/internal/reconciliation/queue"),
            (Method::GET, "/internal/reconciliation/reports"),
            (Method::POST, "/internal/reconciliation/run"),
        ];

        for (method, path) in routes {
            // Missing Authorization header (even with spoofed x-user-role) -> 401
            let resp_no_tok = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(method.clone())
                        .uri(path)
                        .header("x-user-role", "admin")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(resp_no_tok.status(), StatusCode::UNAUTHORIZED, "{path}");

            // Expired admin JWT -> 401
            let resp_expired = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(method.clone())
                        .uri(path)
                        .header(header::AUTHORIZATION, format!("Bearer {expired_admin_tok}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(resp_expired.status(), StatusCode::UNAUTHORIZED, "{path}");

            // Valid buyer / seller JWT -> 403
            for (role, tok) in [("buyer", &buyer_tok), ("seller", &seller_tok)] {
                let resp = app
                    .clone()
                    .oneshot(
                        Request::builder()
                            .method(method.clone())
                            .uri(path)
                            .header(header::AUTHORIZATION, format!("Bearer {tok}"))
                            .body(Body::empty())
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                assert_eq!(resp.status(), StatusCode::FORBIDDEN, "{path} role={role}");
            }

            // Valid service token -> 403
            let resp_svc = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(method.clone())
                        .uri(path)
                        .header(header::AUTHORIZATION, format!("Bearer {svc_tok}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(resp_svc.status(), StatusCode::FORBIDDEN, "{path} service");

            // Valid admin & super_admin JWT -> passes auth (hits lazy DB -> not 401/403)
            for (role, tok) in [("admin", &admin_tok), ("super_admin", &super_admin_tok)] {
                let resp = app
                    .clone()
                    .oneshot(
                        Request::builder()
                            .method(method.clone())
                            .uri(path)
                            .header(header::AUTHORIZATION, format!("Bearer {tok}"))
                            .body(Body::empty())
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                assert_ne!(
                    resp.status(),
                    StatusCode::UNAUTHORIZED,
                    "{path} role={role}"
                );
                assert_ne!(resp.status(), StatusCode::FORBIDDEN, "{path} role={role}");
            }
        }
    }

    #[tokio::test]
    async fn test_sse_rejects_missing_invalid_expired_garbage_and_service_tokens() {
        let (app, _) = test_router();
        let uri = format!("/payments/{}/events", Uuid::new_v4());
        let now = Utc::now().timestamp();

        // Missing Authorization header (even with spoofed x-user-* headers) -> 401
        let resp_missing = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(&uri)
                    .header("x-user-id", "attacker")
                    .header("x-user-role", "admin")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_missing.status(), StatusCode::UNAUTHORIZED);

        // Wrong signing key -> 401
        let wrong_key_tok = sign_raw_eddsa(
            &WRONG_SEED,
            USER_KID,
            json!({"sub": "buyer-1", "role": "buyer", "iss": JWT_ISSUER, "exp": now + 60}),
        );
        // Expired user JWT -> 401
        let expired_tok =
            sign_user_eddsa(json!({"sub": "buyer-1", "role": "buyer", "exp": now - 60}));
        // Garbage token -> 401
        for (case, auth_val) in [
            ("wrong key", format!("Bearer {wrong_key_tok}")),
            ("expired", format!("Bearer {expired_tok}")),
            ("garbage", "Bearer not-a-valid.jwt.token".to_string()),
            ("non-bearer", "Basic dXNlcjpwYXNz".to_string()),
        ] {
            let resp = app
                .clone()
                .oneshot(
                    Request::builder()
                        .uri(&uri)
                        .header(header::AUTHORIZATION, auth_val)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::UNAUTHORIZED, "case={case}");
        }

        // Valid internal service token -> 403 (PaymentEventsSse is not in SERVICE_METHOD_ALLOWLIST)
        let svc_tok = sign_service_eddsa(
            "order-service",
            json!({
                "sub": "order-service",
                "role": "admin",
                "service": "order-service",
                "exp": now + 60,
            }),
        );
        let resp_svc = app
            .oneshot(
                Request::builder()
                    .uri(&uri)
                    .header(header::AUTHORIZATION, format!("Bearer {svc_tok}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_svc.status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn test_healthz_and_red_metrics_no_permissive_cors() {
        let (app, _) = test_router();

        let resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/healthz")
                    .header("origin", "https://evil.example")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert!(resp.headers().get("access-control-allow-origin").is_none());
        assert!(resp.headers().get("x-trace-id").is_some());

        let metrics_resp = app
            .oneshot(
                Request::builder()
                    .uri("/metrics")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(metrics_resp.status(), StatusCode::OK);
        let bytes = metrics_resp.into_body().collect().await.unwrap().to_bytes();
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("http_requests_total"));
        assert!(text.contains("http_request_duration_seconds"));
        assert!(text.contains("route=\"/healthz\""));
    }

    #[tokio::test]
    async fn test_webhook_rejects_missing_sig_missing_timestamp_invalid_sig_and_stale_ts() {
        let (app, _cfg) = test_router();
        let body = r#"{"provider_tx_id":"TX1","order_group_id":"grp-1","amount_vnd":100000,"status":"SUCCEEDED"}"#;
        let fresh_ts = Utc::now().timestamp().to_string();
        let valid_sig =
            compute_timestamped_hmac_hex("unit-test-secret", &fresh_ts, body.as_bytes());
        let unbound_sig = compute_hmac_hex("unit-test-secret", body.as_bytes());

        // Missing X-Signature -> 401
        let resp_missing = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/payment")
                    .header("content-type", "application/json")
                    .header("x-timestamp", &fresh_ts)
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_missing.status(), StatusCode::UNAUTHORIZED);

        // H-09: Unbound raw_body-only X-Signature (without timestamp in HMAC) -> 401
        let resp_unbound = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/payment")
                    .header("content-type", "application/json")
                    .header("x-signature", &unbound_sig)
                    .header("x-timestamp", &fresh_ts)
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_unbound.status(), StatusCode::UNAUTHORIZED);

        // Valid X-Signature but missing X-Timestamp -> 401 (prevents replay bypass)
        let resp_missing_ts = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/payment")
                    .header("content-type", "application/json")
                    .header("x-signature", &valid_sig)
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_missing_ts.status(), StatusCode::UNAUTHORIZED);

        // Wrong X-Signature -> 401
        let wrong_sig = compute_timestamped_hmac_hex("wrong-secret", &fresh_ts, body.as_bytes());
        let resp_bad = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/vietqr")
                    .header("content-type", "application/json")
                    .header("x-signature", wrong_sig)
                    .header("x-timestamp", &fresh_ts)
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_bad.status(), StatusCode::UNAUTHORIZED);

        // Valid signature but stale X-Timestamp (> 5 min) -> 401
        let stale_ts = (Utc::now() - chrono::Duration::seconds(600))
            .timestamp()
            .to_string();
        let stale_sig =
            compute_timestamped_hmac_hex("unit-test-secret", &stale_ts, body.as_bytes());
        let resp_stale = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/payment")
                    .header("content-type", "application/json")
                    .header("x-signature", stale_sig)
                    .header("x-timestamp", stale_ts)
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_stale.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn test_h09_vietqr_webhook_payos_and_sepay_verifiers() {
        // 1. PayOS mode: verifies PayOS body HMAC signature using payos_checksum_key
        let mut payos_cfg = Config::from_env();
        payos_cfg.app_env = crate::config::AppEnv::Development;
        payos_cfg.vietqr_mode = VietQrMode::PayOs;
        payos_cfg.payos_checksum_key = "payos-test-checksum-key-999".to_string();
        payos_cfg.webhook_secret = "unit-test-hmac-secret".to_string();
        let (payos_app, _) = test_router_with_config(payos_cfg);

        // Valid PayOS signature with amount=0 reaches payload validation (400 BAD_REQUEST -> auth passed!)
        let data = serde_json::json!({
            "orderCode": 123456,
            "amount": 0,
            "description": "NM1A2B3C4D5E",
            "reference": "PAYOS-REF-001",
            "code": "00"
        });
        let valid_payos_sig = compute_payos_webhook_signature(
            "payos-test-checksum-key-999",
            data.as_object().unwrap(),
        );
        let valid_payos_body = serde_json::to_string(&serde_json::json!({
            "code": "00",
            "desc": "success",
            "success": true,
            "data": data,
            "signature": valid_payos_sig
        }))
        .unwrap();
        let ok_resp = payos_app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/vietqr")
                    .header("content-type", "application/json")
                    .body(Body::from(valid_payos_body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ok_resp.status(), StatusCode::BAD_REQUEST);

        // Forged PayOS signature -> 401
        let bad_payos_body = serde_json::to_string(&serde_json::json!({
            "code": "00",
            "success": true,
            "data": data,
            "signature": "00".repeat(32)
        }))
        .unwrap();
        let bad_resp = payos_app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/vietqr")
                    .header("content-type", "application/json")
                    .body(Body::from(bad_payos_body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(bad_resp.status(), StatusCode::UNAUTHORIZED);

        // Fallback to timestamp-bound X-Signature + X-Timestamp when X-Signature is sent without PayOS signature
        let fresh_ts = Utc::now().timestamp().to_string();
        let fallback_body = r#"{"provider_tx_id":"TX-FB","amount_vnd":0,"status":"SUCCEEDED"}"#;
        let fallback_sig = compute_timestamped_hmac_hex(
            "unit-test-hmac-secret",
            &fresh_ts,
            fallback_body.as_bytes(),
        );
        let fb_resp = payos_app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/vietqr")
                    .header("content-type", "application/json")
                    .header("x-signature", fallback_sig)
                    .header("x-timestamp", &fresh_ts)
                    .body(Body::from(fallback_body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(fb_resp.status(), StatusCode::BAD_REQUEST);

        // 2. SePay mode: verifies Authorization: Apikey <token> in constant time
        let mut sepay_cfg = Config::from_env();
        sepay_cfg.app_env = crate::config::AppEnv::Development;
        sepay_cfg.vietqr_mode = VietQrMode::Sepay;
        sepay_cfg.sepay_api_token = "sepay-secret-token-777".to_string();
        sepay_cfg.webhook_secret = "unit-test-hmac-secret".to_string();
        let (sepay_app, _) = test_router_with_config(sepay_cfg);

        // Valid SePay Apikey with transferAmount=0 -> reaches validation (400 BAD_REQUEST -> auth passed!)
        let sepay_body = r#"{"id":101,"referenceCode":"SP-REF-1","transferType":"in","transferAmount":0,"content":"NM1A2B3C4D5E"}"#;
        let sp_ok = sepay_app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/vietqr")
                    .header("content-type", "application/json")
                    .header("authorization", "Apikey sepay-secret-token-777")
                    .body(Body::from(sepay_body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(sp_ok.status(), StatusCode::BAD_REQUEST);

        // Wrong SePay Apikey -> 401
        let sp_bad = sepay_app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/vietqr")
                    .header("content-type", "application/json")
                    .header("authorization", "Apikey wrong-sepay-token")
                    .body(Body::from(sepay_body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(sp_bad.status(), StatusCode::UNAUTHORIZED);

        // SePay Apikey MUST NOT be accepted on /webhooks/payment (generic route requires HMAC!)
        let sp_wrong_route = sepay_app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/payment")
                    .header("content-type", "application/json")
                    .header("authorization", "Apikey sepay-secret-token-777")
                    .body(Body::from(sepay_body))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(sp_wrong_route.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn test_http_trace_middleware_echoes_x_trace_id_from_traceparent() {
        let (app, _) = test_router();
        const TRACE_ID: &str = "aa11bb22cc33dd44ee55ff6677889900";
        let tp = format!("00-{TRACE_ID}-1122334455667788-01");

        let resp = app
            .oneshot(
                Request::builder()
                    .uri("/healthz")
                    .header("traceparent", tp)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(
            resp.headers()
                .get("x-trace-id")
                .and_then(|v| v.to_str().ok()),
            Some(TRACE_ID)
        );
    }

    #[tokio::test]
    async fn test_w2b_r3_webhook_without_traceparent_reuses_middleware_trace_id() {
        crate::telemetry::init_test_tracing();

        use std::io;
        use std::sync::{Arc, Mutex};
        use tracing::instrument::WithSubscriber;
        use tracing_subscriber::layer::SubscriberExt;

        #[derive(Clone, Default)]
        struct BufWriter(Arc<Mutex<Vec<u8>>>);

        struct BufGuard(Arc<Mutex<Vec<u8>>>);
        impl io::Write for BufGuard {
            fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
                self.0.lock().unwrap().extend_from_slice(buf);
                Ok(buf.len())
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }
        impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for BufWriter {
            type Writer = BufGuard;
            fn make_writer(&'a self) -> Self::Writer {
                BufGuard(self.0.clone())
            }
        }

        let buf = BufWriter::default();
        let captured = buf.0.clone();
        let subscriber = tracing_subscriber::registry().with(
            tracing_subscriber::fmt::layer()
                .json()
                .flatten_event(true)
                .with_writer(buf),
        );

        let (app, _) = test_router();
        // No traceparent and no x-trace-id -> middleware generates one; webhook handler MUST reuse it.
        let resp = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/vietqr")
                    .header("content-type", "application/json")
                    .body(Body::from(r#"{"provider_tx_id":"TX-TRACE"}"#))
                    .unwrap(),
            )
            .with_subscriber(subscriber)
            .await
            .unwrap();

        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
        let resp_tid = resp
            .headers()
            .get("x-trace-id")
            .and_then(|v| v.to_str().ok())
            .expect("middleware must echo x-trace-id")
            .to_string();
        assert!(!resp_tid.is_empty());

        let raw_logs = String::from_utf8(captured.lock().unwrap().clone()).unwrap();
        let webhook_tid = raw_logs
            .lines()
            .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
            .find(|v| {
                v.get("message")
                    .and_then(|m| m.as_str())
                    .map(|m| m.contains("rejected webhook"))
                    .unwrap_or(false)
            })
            .and_then(|v| v.get("trace_id").and_then(|t| t.as_str()).map(String::from))
            .expect("expected webhook rejection log line with trace_id");

        assert_eq!(
            webhook_tid, resp_tid,
            "process_webhook_http must reuse http_trace_middleware trace_id"
        );
    }

    #[tokio::test]
    async fn test_w2b_r3_http_errors_total_counts_only_5xx_not_4xx() {
        let (app, _) = test_router();

        // Trigger 401 client errors (must NOT increment http_errors_total)
        let r401 = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/internal/ledger/summary")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r401.status(), StatusCode::UNAUTHORIZED);

        // Trigger 503 server error (/readyz against unreachable lazy DB -> MUST increment http_errors_total)
        let r503 = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/readyz")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(r503.status(), StatusCode::SERVICE_UNAVAILABLE);

        let metrics_resp = app
            .oneshot(
                Request::builder()
                    .uri("/metrics")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let bytes = metrics_resp.into_body().collect().await.unwrap().to_bytes();
        let text = String::from_utf8_lossy(&bytes);

        assert!(
            text.contains(r#"http_requests_total{method="GET",route="/internal/ledger/summary",service="payment",status="401"} 1"#),
            "401 should be counted in http_requests_total:\n{text}"
        );
        assert!(
            !text.contains(r#"http_errors_total{method="GET",route="/internal/ledger/summary",service="payment",status="401"}"#),
            "4xx must NOT be counted in http_errors_total:\n{text}"
        );
        assert!(
            text.contains(r#"http_errors_total{method="GET",route="/readyz",service="payment",status="503"} 1"#),
            "5xx MUST be counted in http_errors_total:\n{text}"
        );
    }

    #[test]
    fn test_w2b_r4_sse_event_projection_redacts_seller_allocation_only() {
        use crate::domain::{
            PaymentRecord, PaymentSseEvent, PaymentWithAllocations, ShopAllocationRecord,
        };

        let now = Utc::now();
        let payment_id = Uuid::new_v4();
        let pwa = PaymentWithAllocations {
            payment: PaymentRecord {
                id: payment_id,
                order_group_id: "grp-sse-1".into(),
                order_id: "ord-shop-b".into(),
                user_id: "buyer-owner".into(),
                method: "VIETQR".into(),
                provider: "vietqr_mock".into(),
                amount_vnd: 740_000,
                status: "succeeded".into(),
                provider_tx_id: Some("TX-SSE-SECRET".into()),
                provider_order_code: "NM-SSE-1".into(),
                qr_code: None,
                qr_url: None,
                pay_url: None,
                idempotency_key: None,
                expires_at: None,
                paid_at: Some(now),
                trace_id: "trace-sse".into(),
                sales_channel: "MARKETPLACE".into(),
                storefront_shop_id: String::new(),
                created_at: now,
                updated_at: now,
            },
            allocations: vec![
                ShopAllocationRecord {
                    id: Uuid::new_v4(),
                    payment_id,
                    order_id: "ord-shop-a".into(),
                    shop_id: "shop-a".into(),
                    subtotal_vnd: 200_000,
                    commission_vnd: 12_000,
                    shipping_fee_vnd: 20_000,
                    platform_discount_vnd: 10_000,
                    escrow_status: "held".into(),
                    settled_at: Some(now),
                    released_at: None,
                    tracking_code: None,
                    carrier_code: None,
                    order_code: None,
                    cod_reconciled_at: None,
                    cod_reconciliation_run_id: None,
                    sales_channel: "MARKETPLACE".into(),
                    storefront_shop_id: String::new(),
                    buyer_return_fee_vnd: 0,
                    created_at: now,
                },
                ShopAllocationRecord {
                    id: Uuid::new_v4(),
                    payment_id,
                    order_id: "ord-shop-b".into(),
                    shop_id: "shop-b".into(),
                    subtotal_vnd: 500_000,
                    commission_vnd: 35_000,
                    shipping_fee_vnd: 30_000,
                    platform_discount_vnd: 0,
                    escrow_status: "held".into(),
                    settled_at: Some(now),
                    released_at: None,
                    tracking_code: None,
                    carrier_code: None,
                    order_code: None,
                    cod_reconciled_at: None,
                    cod_reconciliation_run_id: None,
                    sales_channel: "MARKETPLACE".into(),
                    storefront_shop_id: String::new(),
                    buyer_return_fee_vnd: 0,
                    created_at: now,
                },
            ],
            awaiting_topup: None,
        };
        let base_evt = PaymentSseEvent {
            payment_id,
            order_group_id: "grp-sse-1".into(),
            order_id: "ord-shop-b".into(),
            status: "succeeded".into(),
            amount_vnd: 740_000,
            provider_tx_id: Some("TX-SSE-SECRET".into()),
            updated_at: now,
        };

        // Admin, buyer owner, seller-as-buyer, and moderator-as-buyer see full buyer SSE payload.
        for caller in [
            Caller {
                role: "admin".into(),
                user_id: "admin-1".into(),
                ..Default::default()
            },
            Caller {
                role: "buyer".into(),
                user_id: "buyer-owner".into(),
                ..Default::default()
            },
            Caller {
                role: "seller".into(),
                user_id: "buyer-owner".into(),
                shop_id: "shop-other".into(),
                ..Default::default()
            },
            Caller {
                role: "moderator".into(),
                user_id: "buyer-owner".into(),
                ..Default::default()
            },
        ] {
            let out = project_sse_event_for_caller(base_evt.clone(), &caller, &pwa);
            assert_eq!(out.amount_vnd, 740_000);
            assert_eq!(out.provider_tx_id.as_deref(), Some("TX-SSE-SECRET"));
            assert_eq!(out.order_id, "ord-shop-b");
        }

        // Seller owning only shop-a allocation MUST NOT receive provider_tx_id,
        // cross-shop total amount_vnd, or shop-b's order_id.
        let seller_a = Caller {
            role: "seller".into(),
            user_id: "seller-u1".into(),
            shop_id: "shop-a".into(),
            ..Default::default()
        };
        let out_seller = project_sse_event_for_caller(base_evt, &seller_a, &pwa);
        assert_eq!(out_seller.amount_vnd, 210_000);
        assert!(out_seller.provider_tx_id.is_none());
        assert_eq!(out_seller.order_id, "ord-shop-a");
    }

    #[tokio::test]
    async fn test_w3a_sse_non_uuid_returns_400_without_db_query() {
        let (app, _) = test_router();
        let now = Utc::now().timestamp();
        let buyer_tok =
            sign_user_eddsa(json!({"sub": "buyer-1", "role": "buyer", "exp": now + 60}));
        let admin_tok =
            sign_user_eddsa(json!({"sub": "admin-1", "role": "admin", "exp": now + 60}));

        // Missing auth still gets 401 even for non-UUID id
        let unauth_resp = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/payments/not-a-uuid/events")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(unauth_resp.status(), StatusCode::UNAUTHORIZED);

        // Authenticated buyer & admin with non-UUID ids MUST get 400 (not 500 from lazy DB!)
        for bad_id in ["not-a-uuid", "12345", "ord-sub-1", "zzzz-invalid"] {
            for (role, tok) in [("buyer", &buyer_tok), ("admin", &admin_tok)] {
                let resp = app
                    .clone()
                    .oneshot(
                        Request::builder()
                            .uri(format!("/payments/{bad_id}/events"))
                            .header(header::AUTHORIZATION, format!("Bearer {tok}"))
                            .body(Body::empty())
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                let status = resp.status();
                let body = resp.into_body().collect().await.unwrap().to_bytes();
                let body_str = String::from_utf8_lossy(&body);
                assert_eq!(
                    status,
                    StatusCode::BAD_REQUEST,
                    "role={role} bad_id={bad_id} body={body_str}"
                );
                let parsed: serde_json::Value =
                    serde_json::from_slice(&body).expect("clean JSON 400 body");
                assert_eq!(parsed["error"], "VALIDATION_ERROR");
            }
        }
    }

    #[tokio::test]
    async fn test_w3b2_zalopay_webhook_rejects_bad_mac_and_bad_json_without_db_and_no_simulate_endpoint(
    ) {
        let (app, _cfg) = test_router();

        // 1. Invalid JSON -> 400 with return_code = -1
        let bad_json = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/zalopay")
                    .header("content-type", "application/json")
                    .body(Body::from("{not-json"))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(bad_json.status(), StatusCode::BAD_REQUEST);
        let bytes = bad_json.into_body().collect().await.unwrap().to_bytes();
        let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(val["return_code"], -1);

        // 2. Tampered MAC / wrong key2 -> 401 with return_code = -1 (0 DB calls, does not hit lazy DB!)
        let raw_data = r#"{"app_id":1,"app_trans_id":"261124_abc","app_time":1795478400000,"app_user":"u1","amount":100000,"embed_data":"{}","item":"[]","zp_trans_id":12345,"server_time":1795478410000,"channel":38,"merchant_user_id":"m1","user_fee_amount":0,"discount_amount":0}"#;
        let valid_mac = crate::zalopay::compute_callback_mac(
            crate::config::DEV_ONLY_ZALOPAY_MOCK_KEY2,
            raw_data,
        );
        // Tamper 1 byte of data while keeping original MAC
        let tampered_data = raw_data.replacen("100000", "100001", 1);
        let payload = json!({
            "data": tampered_data,
            "mac": valid_mac,
            "type": 1
        });
        let resp_bad_mac = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/zalopay")
                    .header("content-type", "application/json")
                    .body(Body::from(payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(resp_bad_mac.status(), StatusCode::UNAUTHORIZED);
        let bytes = resp_bad_mac.into_body().collect().await.unwrap().to_bytes();
        let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(val["return_code"], -1);
        assert_eq!(val["return_message"], "mac not equal");

        // 3. No browser "simulate payment" endpoint exists.
        let sim_resp = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/zalopay/simulate")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(sim_resp.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn test_w3b2_f9_internal_http_routes_enforce_capabilities_across_all_6_staff_roles() {
        let (app, _) = test_router();
        let now = Utc::now().timestamp();

        let roles = [
            "super_admin",
            "admin",
            "moderator",
            "cskh",
            "accountant",
            "ops",
        ];
        for role in roles {
            let tok =
                sign_user_eddsa(json!({"sub": format!("u-{role}"), "role": role, "exp": now + 60}));

            // ledger.read routes
            for path in [
                "/internal/ledger/summary",
                "/internal/reconciliation/queue",
                "/internal/reconciliation/reports",
            ] {
                let allowed = matches!(role, "super_admin" | "admin" | "accountant" | "ops");
                let resp = app
                    .clone()
                    .oneshot(
                        Request::builder()
                            .method(Method::GET)
                            .uri(path)
                            .header(header::AUTHORIZATION, format!("Bearer {tok}"))
                            .body(Body::empty())
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                if allowed {
                    assert_ne!(resp.status(), StatusCode::UNAUTHORIZED, "{path} {role}");
                    assert_ne!(resp.status(), StatusCode::FORBIDDEN, "{path} {role}");
                } else {
                    assert_eq!(resp.status(), StatusCode::FORBIDDEN, "{path} {role}");
                }
            }

            // reconciliation.write route (`ops` MUST be denied!)
            let allowed_recon = matches!(role, "super_admin" | "admin" | "accountant");
            let resp = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(Method::POST)
                        .uri("/internal/reconciliation/run")
                        .header(header::AUTHORIZATION, format!("Bearer {tok}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            if allowed_recon {
                assert_ne!(resp.status(), StatusCode::UNAUTHORIZED, "recon {role}");
                assert_ne!(resp.status(), StatusCode::FORBIDDEN, "recon {role}");
            } else {
                assert_eq!(resp.status(), StatusCode::FORBIDDEN, "recon {role}");
            }
        }
    }

    #[tokio::test]
    async fn test_b1_http_internal_sales_channel_validation_and_reports_rbac() {
        let (app, _) = test_router();

        // Buyer JWT, Seller JWT, and service token -> 403 on /internal/reconciliation/reports
        for auth_header in [
            bearer_user("buyer", "u-1", ""),
            bearer_user("seller", "u-2", "shop-1"),
            bearer_service(),
        ] {
            let resp = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(Method::GET)
                        .uri("/internal/reconciliation/reports")
                        .header("authorization", &auth_header)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        }

        // Admin JWT with invalid sales_channel filter -> 400 Bad Request across all 3 filtered routes
        let admin = bearer_user("admin", "admin-1", "");
        for (method, uri) in [
            (
                Method::GET,
                "/internal/ledger/summary?sales_channel=INVALID",
            ),
            (
                Method::POST,
                "/internal/reconciliation/run?sales_channel=INVALID",
            ),
            (
                Method::GET,
                "/internal/reconciliation/reports?sales_channel=INVALID",
            ),
        ] {
            let resp = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(method)
                        .uri(uri)
                        .header("authorization", &admin)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::BAD_REQUEST, "{uri}");
        }
    }

    #[tokio::test]
    async fn test_production_http_webhooks_reject_repo_mock_keys_while_dev_accepts() {
        use crate::config::{
            AppEnv, ZaloPayConfig, ZaloPayMode, DEFAULT_WEBHOOK_SECRET, DEFAULT_ZALOPAY_MOCK_KEY2,
            DEV_ONLY_ZALOPAY_MOCK_KEY2,
        };
        use crate::zalopay::{MockZaloPay, ZaloPayCallbackData};

        let now = Utc::now();
        let fresh_ts = now.timestamp().to_string();

        let make_zp_cb = |key2: &str, amount: i64| {
            let payload = ZaloPayCallbackData {
                app_id: 2554,
                app_trans_id: "261124_NMATTACK0001".to_string(),
                app_time: now.timestamp_millis(),
                app_user: "buyer-1".to_string(),
                amount,
                embed_data: "{}".to_string(),
                item: "[]".to_string(),
                zp_trans_id: 261_124_000_001,
                server_time: now.timestamp_millis(),
                channel: 38,
                merchant_user_id: "mu-1".to_string(),
                user_fee_amount: 0,
                discount_amount: 0,
            };
            serde_json::to_vec(&MockZaloPay::build_signed_callback(key2, &payload).unwrap())
                .unwrap()
        };

        let forged_zp_dev_key = make_zp_cb(DEV_ONLY_ZALOPAY_MOCK_KEY2, 250_000);
        let forged_zp_p0b_key = make_zp_cb(DEFAULT_ZALOPAY_MOCK_KEY2, 250_000);

        // 1a. Production with real Sandbox keys rejects callbacks signed with repo mock keys (401).
        let mut prod_cfg = Config::from_env();
        prod_cfg.app_env = AppEnv::Production;
        prod_cfg.zalopay = ZaloPayConfig::mock_default();
        prod_cfg.zalopay.mode = ZaloPayMode::Sandbox;
        prod_cfg.zalopay.app_id = Some(2554);
        prod_cfg.zalopay.key1 = "prod-real-key1-987654321".to_string();
        prod_cfg.zalopay.key2 = "prod-real-key2-abcdef123".to_string();
        prod_cfg.vietqr_mode = VietQrMode::PayOs;
        prod_cfg.webhook_secret = "prod-real-webhook-secret-998877".to_string();
        let (prod_app, _) = test_router_with_config(prod_cfg);

        for forged in [&forged_zp_dev_key, &forged_zp_p0b_key] {
            let zp_resp = prod_app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(Method::POST)
                        .uri("/webhooks/zalopay")
                        .header("content-type", "application/json")
                        .body(Body::from(forged.clone()))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(zp_resp.status(), StatusCode::UNAUTHORIZED);
        }

        // 1b. Production rejects /webhooks/payment and /webhooks/vietqr signed with repo secrets (401).
        let wh_body = r#"{"provider_tx_id":"TX-ATK","order_group_id":"grp-1","amount_vnd":100000,"status":"SUCCEEDED"}"#;
        for repo_secret in [
            DEFAULT_WEBHOOK_SECRET,
            "dev-only-payment-webhook-hmac-secret",
        ] {
            let forged_sig =
                compute_timestamped_hmac_hex(repo_secret, &fresh_ts, wh_body.as_bytes());
            for uri in ["/webhooks/payment", "/webhooks/vietqr"] {
                let resp = prod_app
                    .clone()
                    .oneshot(
                        Request::builder()
                            .method(Method::POST)
                            .uri(uri)
                            .header("content-type", "application/json")
                            .header("x-signature", &forged_sig)
                            .header("x-timestamp", &fresh_ts)
                            .body(Body::from(wh_body))
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                assert_eq!(
                    resp.status(),
                    StatusCode::UNAUTHORIZED,
                    "{uri} {repo_secret}"
                );
            }
        }

        // 2. Misconfigured production router (mock mode / placeholder secrets) returns 503.
        let mut mis_prod = Config::from_env();
        mis_prod.app_env = AppEnv::Production;
        mis_prod.zalopay = ZaloPayConfig::mock_default();
        mis_prod.vietqr_mode = VietQrMode::Mock;
        mis_prod.webhook_secret = "dev-only-payment-webhook-hmac-secret".to_string();
        let (mis_app, _) = test_router_with_config(mis_prod);

        let zp_mis_resp = mis_app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/zalopay")
                    .header("content-type", "application/json")
                    .body(Body::from(forged_zp_dev_key))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(zp_mis_resp.status(), StatusCode::SERVICE_UNAVAILABLE);

        // Production with Sandbox mode but placeholder key2 also returns 503.
        let mut mis_sandbox = Config::from_env();
        mis_sandbox.app_env = AppEnv::Production;
        mis_sandbox.zalopay = ZaloPayConfig::mock_default();
        mis_sandbox.zalopay.mode = ZaloPayMode::Sandbox;
        mis_sandbox.zalopay.app_id = Some(2554);
        mis_sandbox.zalopay.key1 = "prod-real-key1-987654321".to_string();
        mis_sandbox.zalopay.key2 = DEFAULT_ZALOPAY_MOCK_KEY2.to_string();
        let (mis_sandbox_app, _) = test_router_with_config(mis_sandbox);
        let zp_mis_sandbox_resp = mis_sandbox_app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/zalopay")
                    .header("content-type", "application/json")
                    .body(Body::from(forged_zp_p0b_key))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(
            zp_mis_sandbox_resp.status(),
            StatusCode::SERVICE_UNAVAILABLE
        );

        let dev_sig = compute_timestamped_hmac_hex(
            "dev-only-payment-webhook-hmac-secret",
            &fresh_ts,
            wh_body.as_bytes(),
        );
        for uri in ["/webhooks/payment", "/webhooks/vietqr"] {
            let resp = mis_app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(Method::POST)
                        .uri(uri)
                        .header("content-type", "application/json")
                        .header("x-signature", &dev_sig)
                        .header("x-timestamp", &fresh_ts)
                        .body(Body::from(wh_body))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::SERVICE_UNAVAILABLE, "{uri}");
        }

        // 3. Dev config still accepts signatures made with DEV_ONLY_ZALOPAY_MOCK_KEY2 and dev webhook secret
        //    (reaches payload validation -> 400 BAD_REQUEST on amount=0, proving HMAC passed).
        let mut dev_cfg = Config::from_env();
        dev_cfg.app_env = AppEnv::Development;
        dev_cfg.zalopay = ZaloPayConfig::mock_default();
        dev_cfg.vietqr_mode = VietQrMode::Mock;
        dev_cfg.webhook_secret = "dev-only-payment-webhook-hmac-secret".to_string();
        let (dev_app, _) = test_router_with_config(dev_cfg);

        let dev_zp_zero_amt = make_zp_cb(DEV_ONLY_ZALOPAY_MOCK_KEY2, 0);
        let dev_zp_resp = dev_app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/zalopay")
                    .header("content-type", "application/json")
                    .body(Body::from(dev_zp_zero_amt))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(dev_zp_resp.status(), StatusCode::BAD_REQUEST);

        let dev_wh_invalid_schema =
            r#"{"provider_tx_id":"TX-DEV","amount_vnd":0,"status":"SUCCEEDED"}"#;
        let dev_wh_sig = compute_timestamped_hmac_hex(
            "dev-only-payment-webhook-hmac-secret",
            &fresh_ts,
            dev_wh_invalid_schema.as_bytes(),
        );
        let dev_vq_resp = dev_app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/webhooks/vietqr")
                    .header("content-type", "application/json")
                    .header("x-signature", &dev_wh_sig)
                    .header("x-timestamp", &fresh_ts)
                    .body(Body::from(dev_wh_invalid_schema))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(dev_vq_resp.status(), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn test_sse_event_names() {
        assert_eq!(status_to_sse_event_name("succeeded"), "payment.succeeded");
        assert_eq!(status_to_sse_event_name("expired"), "payment.expired");
        assert_eq!(status_to_sse_event_name("failed"), "payment.failed");
        assert_eq!(status_to_sse_event_name("cancelled"), "payment.failed");
        assert_eq!(status_to_sse_event_name("superseded"), "payment.failed");
        assert_eq!(status_to_sse_event_name("refunded"), "payment.refunded");
        assert_eq!(status_to_sse_event_name("pending"), "payment.pending");
    }
}
