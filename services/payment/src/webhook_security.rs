use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Deserializer, Serialize};
use sha2::Sha256;
use uuid::Uuid;

use crate::config::is_placeholder_secret;
use crate::domain::normalize_provider_tx_id;
use crate::error::{PaymentError, Result};
use crate::vietqr::parse_integer_vnd_amount;

type HmacSha256 = Hmac<Sha256>;

/// Rejects empty secrets everywhere, and rejects any placeholder or repo-committed
/// dev/mock secret when running in production.
pub fn ensure_webhook_secret_usable(secret: &str, is_production: bool) -> Result<()> {
    if is_production && is_placeholder_secret(secret) {
        return Err(PaymentError::ServiceUnavailable(
            "webhook verification disabled: production secret is missing or placeholder"
                .to_string(),
        ));
    }
    if secret.trim().is_empty() {
        return Err(PaymentError::Unauthorized(
            "webhook verification secret is not configured".to_string(),
        ));
    }
    Ok(())
}

/// Computes lowercase hex HMAC-SHA256 digest of `payload` using `secret`.
pub fn compute_hmac_hex(secret: &str, payload: &[u8]) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts key of any length");
    mac.update(payload);
    hex::encode(mac.finalize().into_bytes())
}

/// Computes lowercase hex HMAC-SHA256 digest of `"{timestamp}.{raw_body}"` using `secret` (H-09).
pub fn compute_timestamped_hmac_hex(secret: &str, timestamp: &str, raw_body: &[u8]) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts key of any length");
    mac.update(timestamp.trim().as_bytes());
    mac.update(b".");
    mac.update(raw_body);
    hex::encode(mac.finalize().into_bytes())
}

/// Constant-time HMAC-SHA256 signature verification using `hmac::Mac::verify_slice`.
/// Supports either raw hex (`<hex>`) or prefixed (`sha256=<hex>`).
/// Strictly requires `X-Timestamp` (per `docs/contracts.md:92`), rejects requests whose
/// timestamp skew exceeds `replay_window_secs` (default 300s), and binds the timestamp into
/// the HMAC input as `"{timestamp}.{raw_body}"` (H-09 — unbound raw-body signatures are rejected).
pub fn verify_webhook_request(
    secret: &str,
    raw_body: &[u8],
    signature_header: Option<&str>,
    timestamp_header: Option<&str>,
    replay_window_secs: i64,
    now: DateTime<Utc>,
) -> Result<()> {
    if secret.trim().is_empty() {
        return Err(PaymentError::Unauthorized(
            "webhook verification secret is not configured".to_string(),
        ));
    }

    let raw_sig = signature_header
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| PaymentError::Unauthorized("missing X-Signature header".to_string()))?;

    let hex_sig = raw_sig
        .strip_prefix("sha256=")
        .or_else(|| raw_sig.strip_prefix("SHA256="))
        .unwrap_or(raw_sig);

    let provided_bytes = hex::decode(hex_sig)
        .map_err(|_| PaymentError::Unauthorized("malformed X-Signature hex".to_string()))?;

    // Strict replay window check: X-Timestamp is REQUIRED so attackers cannot bypass
    // replay protection by omitting the header.
    let ts_raw = timestamp_header
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| PaymentError::Unauthorized("missing X-Timestamp header".to_string()))?;

    let ts = parse_timestamp(ts_raw)?;
    let drift_secs = (now - ts).num_seconds().abs();
    if drift_secs > replay_window_secs {
        return Err(PaymentError::Unauthorized(format!(
            "stale or skewed X-Timestamp (drift={drift_secs}s, max={replay_window_secs}s)"
        )));
    }

    // Timestamp-bound HMAC-SHA256(secret, "{ts}.{raw_body}") verified in constant time (H-09).
    let mut mac_ts =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts key of any length");
    mac_ts.update(ts_raw.as_bytes());
    mac_ts.update(b".");
    mac_ts.update(raw_body);
    if mac_ts.verify_slice(&provided_bytes).is_ok() {
        return Ok(());
    }

    Err(PaymentError::Unauthorized(
        "invalid webhook HMAC signature".to_string(),
    ))
}

fn canonicalize_payos_json_value(val: &serde_json::Value) -> String {
    match val {
        serde_json::Value::Null => String::new(),
        serde_json::Value::String(s) => {
            if s == "null" || s == "undefined" {
                String::new()
            } else {
                s.clone()
            }
        }
        serde_json::Value::Bool(b) => b.to_string(),
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::Array(items) => {
            let sorted: Vec<serde_json::Value> = items.iter().map(sort_json_value_keys).collect();
            serde_json::to_string(&sorted).unwrap_or_default()
        }
        serde_json::Value::Object(_) => {
            serde_json::to_string(&sort_json_value_keys(val)).unwrap_or_default()
        }
    }
}

fn sort_json_value_keys(val: &serde_json::Value) -> serde_json::Value {
    match val {
        serde_json::Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let mut sorted = serde_json::Map::with_capacity(map.len());
            for k in keys {
                sorted.insert(k.clone(), sort_json_value_keys(&map[k]));
            }
            serde_json::Value::Object(sorted)
        }
        serde_json::Value::Array(items) => {
            serde_json::Value::Array(items.iter().map(sort_json_value_keys).collect())
        }
        other => other.clone(),
    }
}

/// Canonicalizes a PayOS webhook `data` object into sorted `k1=v1&k2=v2...` format
/// per PayOS v2 webhook HMAC-SHA256 signing rules.
pub fn build_payos_webhook_sign_data(data: &serde_json::Map<String, serde_json::Value>) -> String {
    let mut keys: Vec<&String> = data.keys().collect();
    keys.sort();
    keys.into_iter()
        .map(|k| format!("{k}={}", canonicalize_payos_json_value(&data[k])))
        .collect::<Vec<_>>()
        .join("&")
}

/// Computes lowercase hex PayOS webhook HMAC-SHA256 signature for `data` using `checksum_key`.
pub fn compute_payos_webhook_signature(
    checksum_key: &str,
    data: &serde_json::Map<String, serde_json::Value>,
) -> String {
    let sign_data = build_payos_webhook_sign_data(data);
    compute_hmac_hex(checksum_key, sign_data.as_bytes())
}

/// Constant-time verification of a PayOS webhook JSON payload's `signature` field against
/// `HMAC-SHA256(checksum_key, canonical_sorted_data)` (H-09).
pub fn verify_payos_webhook_signature(
    checksum_key: &str,
    raw_json: &serde_json::Value,
) -> Result<()> {
    let key = checksum_key.trim();
    if key.is_empty() {
        return Err(PaymentError::Unauthorized(
            "PayOS checksum key is not configured".to_string(),
        ));
    }
    let provided_sig = raw_json
        .get("signature")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| PaymentError::Unauthorized("missing PayOS webhook signature".to_string()))?;

    let provided_bytes = hex::decode(provided_sig).map_err(|_| {
        PaymentError::Unauthorized("malformed PayOS webhook signature hex".to_string())
    })?;

    let data = raw_json
        .get("data")
        .and_then(|v| v.as_object())
        .ok_or_else(|| {
            PaymentError::Unauthorized("missing PayOS webhook data object".to_string())
        })?;

    let sign_data = build_payos_webhook_sign_data(data);
    let mut mac =
        HmacSha256::new_from_slice(key.as_bytes()).expect("HMAC accepts key of any length");
    mac.update(sign_data.as_bytes());
    mac.verify_slice(&provided_bytes)
        .map_err(|_| PaymentError::Unauthorized("invalid PayOS webhook signature".to_string()))
}

/// Normalizes a verified PayOS v2 webhook envelope (`{ code, desc, success, data, signature }`)
/// into `IncomingWebhookPayload`.
pub fn parse_payos_webhook_payload(raw_json: &serde_json::Value) -> Result<IncomingWebhookPayload> {
    let data = raw_json
        .get("data")
        .and_then(|v| v.as_object())
        .ok_or_else(|| PaymentError::Validation("PayOS webhook missing data object".to_string()))?;

    let provider_tx_id = [
        "reference",
        "paymentLinkId",
        "provider_tx_id",
        "transaction_id",
        "tx_id",
    ]
    .iter()
    .find_map(|field| {
        data.get(*field)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    })
    .ok_or_else(|| {
        PaymentError::Validation("PayOS webhook missing transaction reference".to_string())
    })?;

    let amount_vnd = data.get("amount").and_then(|v| v.as_i64()).unwrap_or(0);
    let reference = data
        .get("description")
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
    let provider_order_code = data
        .get("provider_order_code")
        .or_else(|| data.get("order_code"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let order_id = data
        .get("orderCode")
        .and_then(|v| match v {
            serde_json::Value::String(s) => Some(s.trim().to_string()),
            serde_json::Value::Number(n) => Some(n.to_string()),
            _ => None,
        })
        .filter(|s| !s.is_empty());
    let payment_id = data
        .get("payment_id")
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
    let order_group_id = data
        .get("order_group_id")
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
    let occurred_at = data
        .get("transactionDateTime")
        .or_else(|| data.get("occurred_at"))
        .and_then(|v| v.as_str())
        .map(ToString::to_string);

    let top_code_ok = raw_json
        .get("code")
        .and_then(|v| v.as_str())
        .map(|c| c.trim() == "00")
        .unwrap_or(true);
    let data_code_ok = data
        .get("code")
        .and_then(|v| v.as_str())
        .map(|c| c.trim() == "00")
        .unwrap_or(true);
    let success_ok = raw_json
        .get("success")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let status = if top_code_ok && data_code_ok && success_ok {
        "SUCCEEDED".to_string()
    } else {
        "FAILED".to_string()
    };

    Ok(IncomingWebhookPayload {
        provider_tx_id,
        payment_id,
        order_group_id,
        order_id,
        provider_order_code,
        reference,
        amount_vnd,
        status,
        provider: Some("payos".to_string()),
        occurred_at,
    })
}

/// Extracts the token from an `Authorization: Apikey <token>` header (case-insensitive scheme).
pub fn extract_sepay_apikey(authorization_header: Option<&str>) -> Option<&str> {
    let raw = authorization_header?.trim();
    let (scheme, rest) = raw.split_once(char::is_whitespace)?;
    if scheme.eq_ignore_ascii_case("apikey") {
        Some(rest.trim())
    } else {
        None
    }
}

/// Constant-time verification of SePay's `Authorization: Apikey <token>` header against
/// `expected_token` using fixed-length HMAC-SHA256 digest comparison via `verify_slice` (H-09).
pub fn verify_sepay_apikey(expected_token: &str, authorization_header: Option<&str>) -> Result<()> {
    let expected = expected_token.trim();
    if expected.is_empty() {
        return Err(PaymentError::Unauthorized(
            "SePay API token is not configured".to_string(),
        ));
    }
    let provided = extract_sepay_apikey(authorization_header).ok_or_else(|| {
        PaymentError::Unauthorized("missing or malformed Authorization Apikey header".to_string())
    })?;
    if provided.is_empty() {
        return Err(PaymentError::Unauthorized(
            "empty SePay Apikey token".to_string(),
        ));
    }
    const DOMAIN_KEY: &[u8] = b"nexusmart-payment-sepay-apikey-v1";
    let mut expected_mac =
        HmacSha256::new_from_slice(DOMAIN_KEY).expect("HMAC accepts key of any length");
    expected_mac.update(expected.as_bytes());
    let expected_digest = expected_mac.finalize().into_bytes();

    let mut provided_mac =
        HmacSha256::new_from_slice(DOMAIN_KEY).expect("HMAC accepts key of any length");
    provided_mac.update(provided.as_bytes());
    provided_mac
        .verify_slice(&expected_digest)
        .map_err(|_| PaymentError::Unauthorized("invalid SePay Apikey token".to_string()))
}

/// Parses either a canonical `IncomingWebhookPayload` or a native SePay webhook JSON payload
/// (`{ id, referenceCode, transferType, transferAmount, content, transactionDate }`).
pub fn parse_sepay_webhook_payload(raw_json: &serde_json::Value) -> Result<IncomingWebhookPayload> {
    if let Some(transfer_type) = raw_json.get("transferType").and_then(|v| v.as_str()) {
        if !transfer_type.trim().eq_ignore_ascii_case("in") {
            return Err(PaymentError::Validation(format!(
                "unsupported SePay transferType '{}': only incoming transfers are accepted",
                transfer_type.trim()
            )));
        }
    }
    if let Ok(mut payload) = serde_json::from_value::<IncomingWebhookPayload>(raw_json.clone()) {
        if payload.provider.is_none() {
            payload.provider = Some("sepay".to_string());
        }
        return Ok(payload);
    }

    let obj = raw_json.as_object().ok_or_else(|| {
        PaymentError::Validation("SePay webhook body must be a JSON object".to_string())
    })?;
    let provider_tx_id = obj
        .get("referenceCode")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or_else(|| {
            obj.get("id").and_then(|v| match v {
                serde_json::Value::String(s) => {
                    let t = s.trim();
                    (!t.is_empty()).then(|| t.to_string())
                }
                serde_json::Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
        })
        .ok_or_else(|| {
            PaymentError::Validation("SePay webhook missing transaction identifier".to_string())
        })?;

    let amount_vnd = obj
        .get("transferAmount")
        .or_else(|| obj.get("amount"))
        .or_else(|| obj.get("amount_vnd"))
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let reference = obj
        .get("content")
        .or_else(|| obj.get("description"))
        .or_else(|| obj.get("reference"))
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
    let provider_order_code = obj
        .get("code")
        .or_else(|| obj.get("provider_order_code"))
        .or_else(|| obj.get("order_code"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let occurred_at = obj
        .get("transactionDate")
        .or_else(|| obj.get("transaction_date"))
        .or_else(|| obj.get("occurred_at"))
        .and_then(|v| v.as_str())
        .map(ToString::to_string);

    Ok(IncomingWebhookPayload {
        provider_tx_id,
        payment_id: None,
        order_group_id: None,
        order_id: None,
        provider_order_code,
        reference,
        amount_vnd,
        status: "SUCCEEDED".to_string(),
        provider: Some("sepay".to_string()),
        occurred_at,
    })
}

/// Incoming transfer that SePay saw on a shop's own bank account (`VIETQR_MODE=shop`, ADR-0013).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShopTransfer {
    /// SePay transaction id: the same on every retry and replay, unlike `referenceCode`.
    pub sepay_id: String,
    pub order_code: String,
    pub account_number: String,
    pub amount_vnd: i64,
    pub transaction_date: Option<String>,
}

/// Finds a transfer code (`VietQrAdapter::generate_order_code`: `NM` + 10 hex digits) anywhere in a
/// bank memo, because banks add their own text right next to it.
fn find_transfer_code(memo: &str) -> Option<String> {
    let memo = memo.to_ascii_uppercase();
    memo.as_bytes()
        .windows(12)
        .find(|w| w.starts_with(b"NM") && w[2..].iter().all(u8::is_ascii_hexdigit))
        .map(|w| String::from_utf8_lossy(w).into_owned())
}

/// Parses a SePay webhook for a shop account. `None` means the transfer has nothing to do with an
/// order (outgoing, or no transfer code); it is the account owner's private business, so callers
/// must not store or log it.
pub fn parse_shop_transfer(raw_json: &serde_json::Value) -> Result<Option<ShopTransfer>> {
    let text = |key: &str| {
        raw_json
            .get(key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    if !text("transferType").is_some_and(|t| t.eq_ignore_ascii_case("in")) {
        return Ok(None);
    }
    let Some(order_code) = ["content", "code"]
        .into_iter()
        .find_map(|key| text(key).and_then(find_transfer_code))
    else {
        return Ok(None);
    };
    let sepay_id = match raw_json.get("id") {
        Some(serde_json::Value::Number(n)) => n.to_string(),
        _ => text("id").map(ToString::to_string).ok_or_else(|| {
            PaymentError::Validation("SePay webhook missing transaction id".to_string())
        })?,
    };
    let amount_vnd = raw_json
        .get("transferAmount")
        .and_then(parse_integer_vnd_amount)
        .filter(|v| *v > 0)
        .ok_or_else(|| {
            PaymentError::Validation(
                "SePay transferAmount must be a positive integer VND".to_string(),
            )
        })?;
    Ok(Some(ShopTransfer {
        sepay_id,
        order_code,
        account_number: text("accountNumber").unwrap_or_default().to_string(),
        amount_vnd,
        transaction_date: text("transactionDate").map(ToString::to_string),
    }))
}

fn parse_timestamp(raw: &str) -> Result<DateTime<Utc>> {
    if let Ok(secs) = raw.parse::<i64>() {
        if secs <= 0 {
            return Err(PaymentError::Unauthorized(
                "invalid non-positive X-Timestamp value".to_string(),
            ));
        }
        // Handle both Unix seconds and Unix milliseconds
        let dt = if secs > 10_000_000_000 {
            DateTime::from_timestamp_millis(secs)
        } else {
            DateTime::from_timestamp(secs, 0)
        };
        return dt.ok_or_else(|| {
            PaymentError::Unauthorized("out-of-range X-Timestamp value".to_string())
        });
    }
    DateTime::parse_from_rfc3339(raw)
        .map(|dt| dt.with_timezone(&Utc))
        .map_err(|_| PaymentError::Unauthorized("invalid X-Timestamp format".to_string()))
}

fn deserialize_trimmed_string<'de, D>(deserializer: D) -> std::result::Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    let raw = String::deserialize(deserializer)?;
    Ok(raw.trim().to_string())
}

/// Incoming webhook JSON payload aligned with `docs/contracts.md` section 4.9,
/// plus payOS / SePay field aliases.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IncomingWebhookPayload {
    #[serde(
        alias = "transaction_id",
        alias = "tx_id",
        deserialize_with = "deserialize_trimmed_string"
    )]
    pub provider_tx_id: String,
    #[serde(default)]
    pub payment_id: Option<String>,
    #[serde(default)]
    pub order_group_id: Option<String>,
    #[serde(default, alias = "order_ref", alias = "orderCode")]
    pub order_id: Option<String>,
    #[serde(default, alias = "order_code")]
    pub provider_order_code: Option<String>,
    #[serde(default, alias = "content", alias = "description")]
    pub reference: Option<String>,
    #[serde(default, alias = "amount", alias = "transferAmount")]
    pub amount_vnd: i64,
    #[serde(default = "default_succeeded")]
    pub status: String,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(
        default,
        alias = "transactionDate",
        alias = "transaction_date",
        alias = "transactionDateTime"
    )]
    pub occurred_at: Option<String>,
}

fn default_succeeded() -> String {
    "SUCCEEDED".to_string()
}

impl IncomingWebhookPayload {
    /// Normalizes `provider_tx_id` (trim + reject empty) and validates amount invariants once at ingress.
    pub fn normalize_and_validate(&mut self) -> Result<()> {
        self.provider_tx_id = normalize_provider_tx_id(&self.provider_tx_id)?;
        if self.is_succeeded_event() && self.amount_vnd <= 0 {
            return Err(PaymentError::Validation(
                "amount_vnd must be positive integer VND".to_string(),
            ));
        }
        if self.amount_vnd < 0 {
            return Err(PaymentError::Validation(
                "amount_vnd must not be negative".to_string(),
            ));
        }
        Ok(())
    }

    pub fn parsed_payment_id(&self) -> Option<Uuid> {
        self.payment_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .and_then(|s| Uuid::parse_str(s).ok())
    }

    /// Returns the preferred order reference (`order_id` or `order_group_id`).
    pub fn effective_order_ref(&self) -> Option<&str> {
        self.order_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                self.order_group_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
            })
    }

    /// Extracts NexusMart provider order code (`NM<HEX>`) from explicit field or bank transfer reference.
    pub fn extracted_order_code(&self) -> Option<String> {
        if let Some(ref code) = self.provider_order_code {
            let trimmed = code.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
        if let Some(ref content) = self.reference {
            for token in content.split(|c: char| !c.is_ascii_alphanumeric()) {
                let upper = token.to_ascii_uppercase();
                if upper.starts_with("NM") && upper.len() >= 8 {
                    return Some(upper);
                }
            }
        }
        None
    }

    pub fn classify_status(&self) -> WebhookEventStatus {
        match self.status.trim().to_ascii_lowercase().as_str() {
            "succeeded" | "success" | "paid" | "completed" => WebhookEventStatus::Succeeded,
            "failed" | "cancelled" | "canceled" | "expired" => WebhookEventStatus::Failed,
            "pending" | "processing" => WebhookEventStatus::NonFinal,
            _ => WebhookEventStatus::Unexpected,
        }
    }

    pub fn is_succeeded_event(&self) -> bool {
        self.classify_status() == WebhookEventStatus::Succeeded
    }

    pub fn is_failed_event(&self) -> bool {
        self.classify_status() == WebhookEventStatus::Failed
    }
}

/// Allowlist classification for incoming webhook `status` strings (P1-1).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WebhookEventStatus {
    Succeeded,
    Failed,
    NonFinal,
    Unexpected,
}

/// Pure decision engine for webhook reconciliation rules so every edge case is unit-testable.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WebhookDecision {
    IgnoreNonFinal,
    QueueReconciliation { reason: &'static str },
    MarkFailed,
    ConfirmPayment,
    LatePaymentRefund { reason: &'static str },
}

pub fn decide_webhook_action(
    payment_status: Option<&str>,
    expected_amount_vnd: Option<i64>,
    paid_amount_vnd: i64,
    webhook_status: WebhookEventStatus,
    order_already_has_succeeded_payment: bool,
    payment_has_cancelled_allocation: bool,
) -> WebhookDecision {
    match webhook_status {
        WebhookEventStatus::NonFinal => return WebhookDecision::IgnoreNonFinal,
        WebhookEventStatus::Unexpected => {
            return WebhookDecision::QueueReconciliation {
                reason: "unexpected_webhook_status",
            };
        }
        WebhookEventStatus::Succeeded | WebhookEventStatus::Failed => {}
    }

    let (Some(status), Some(expected)) = (payment_status, expected_amount_vnd) else {
        return WebhookDecision::QueueReconciliation {
            reason: "order_not_found",
        };
    };

    if webhook_status == WebhookEventStatus::Failed {
        return WebhookDecision::MarkFailed;
    }

    // UC-PAY01 / UC-A14: amount mismatch MUST NOT auto-confirm; send to reconciliation queue
    if paid_amount_vnd != expected {
        return WebhookDecision::QueueReconciliation {
            reason: "amount_mismatch",
        };
    }

    // UC-PAY01 / UC-B25 / review-B P0-3:
    // payment expired/cancelled/superseded/failed, order already succeeded, or any allocation
    // already cancelled -> book to refund_payable instead of confirming.
    match status {
        "expired" | "cancelled" | "superseded" | "failed" => WebhookDecision::LatePaymentRefund {
            reason: "late_payment_after_expired_or_cancelled",
        },
        "succeeded" | "refunded" => WebhookDecision::LatePaymentRefund {
            reason: "duplicate_payment_for_already_succeeded_intent",
        },
        "pending" if order_already_has_succeeded_payment => WebhookDecision::LatePaymentRefund {
            reason: "order_already_has_succeeded_payment",
        },
        "pending" if payment_has_cancelled_allocation => WebhookDecision::LatePaymentRefund {
            reason: "payment_has_cancelled_allocation",
        },
        "pending" => WebhookDecision::ConfirmPayment,
        _ => WebhookDecision::QueueReconciliation {
            reason: "unexpected_payment_status",
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;
    use std::collections::HashSet;

    #[test]
    fn test_contracts_canonical_webhook_payload_deserializes() {
        let json_str = r#"{
            "provider": "vietqr_mock",
            "provider_tx_id": "TXN-20261120-0001",
            "payment_id": "11111111-2222-3333-4444-555555555555",
            "order_group_id": "grp-uuid",
            "amount_vnd": 250000,
            "status": "SUCCEEDED",
            "reference": "NEXUSMART GRP-UUID",
            "occurred_at": "2026-11-20T02:35:00Z"
        }"#;
        let payload: IncomingWebhookPayload = serde_json::from_str(json_str).unwrap();
        assert_eq!(payload.provider_tx_id, "TXN-20261120-0001");
        assert_eq!(payload.amount_vnd, 250_000);
        assert_eq!(payload.effective_order_ref(), Some("grp-uuid"));
        assert!(payload.parsed_payment_id().is_some());
        assert!(!payload.is_failed_event());
    }

    #[test]
    fn test_parse_shop_transfer() {
        let parse = |patch: serde_json::Value| {
            let mut body = serde_json::json!({
                "id": 92704, "accountNumber": "19001234567016", "code": null,
                "content": "NM0123ABCDEF chuyen tien", "transferType": "in",
                "transferAmount": 530000, "transactionDate": "2026-12-23 11:08:33",
                "referenceCode": ""
            });
            for (k, v) in patch.as_object().unwrap() {
                body[k] = v.clone();
            }
            parse_shop_transfer(&body)
        };
        let code = |patch| parse(patch).unwrap().map(|t| t.order_code);

        let ok = parse(serde_json::json!({})).unwrap().unwrap();
        assert_eq!(ok.sepay_id, "92704");
        assert_eq!(ok.order_code, "NM0123ABCDEF");
        assert_eq!(ok.amount_vnd, 530_000);
        for memo in [
            "MBVCB.123.nm0123abcdef.CT tu 001",
            "NGUYEN VAN A CKNM0123ABCDEFFT2612345",
            "NMNM0123ABCDEF",
        ] {
            assert_eq!(
                code(serde_json::json!({ "content": memo })).as_deref(),
                Some("NM0123ABCDEF"),
                "{memo}"
            );
        }
        assert_eq!(
            code(serde_json::json!({ "content": "tra tien", "code": "NM0123ABCDEF" })).as_deref(),
            Some("NM0123ABCDEF")
        );

        // Private traffic of the account owner is ignored, not refused.
        assert_eq!(code(serde_json::json!({ "transferType": "out" })), None);
        for memo in [
            "tien an trua",
            "NM0123ABCDE",
            "NM0123ABCXYZ",
            "Tiền nhà tháng 12",
        ] {
            assert_eq!(code(serde_json::json!({ "content": memo })), None, "{memo}");
        }

        for bad in [
            serde_json::json!({ "id": null }),
            serde_json::json!({ "transferAmount": 0 }),
            serde_json::json!({ "transferAmount": 1000.5 }),
            serde_json::json!({ "transferAmount": null }),
        ] {
            assert!(parse(bad.clone()).is_err(), "{bad}");
        }
    }

    #[test]
    fn test_hmac_verification_valid_and_invalid() {
        let secret = "test-webhook-secret-999";
        let body = br#"{"provider_tx_id":"TX001","order_id":"ord-1","amount_vnd":150000}"#;
        let now = Utc::now();
        let ts = now.timestamp().to_string();
        let sig = compute_timestamped_hmac_hex(secret, &ts, body);

        assert!(verify_webhook_request(secret, body, Some(&sig), Some(&ts), 300, now).is_ok());
        let prefixed = format!("sha256={sig}");
        assert!(verify_webhook_request(secret, body, Some(&prefixed), Some(&ts), 300, now).is_ok());
        // H-09: Unbound raw_body-only HMAC MUST be rejected even with a fresh timestamp!
        let unbound_sig = compute_hmac_hex(secret, body);
        assert!(matches!(
            verify_webhook_request(secret, body, Some(&unbound_sig), Some(&ts), 300, now),
            Err(PaymentError::Unauthorized(_))
        ));
        // Missing X-Timestamp MUST fail (prevents replay bypass)
        assert!(matches!(
            verify_webhook_request(secret, body, Some(&sig), None, 300, now),
            Err(PaymentError::Unauthorized(_))
        ));
        assert!(matches!(
            verify_webhook_request(secret, body, Some(&sig), Some("  "), 300, now),
            Err(PaymentError::Unauthorized(_))
        ));
        let bad_sig = compute_timestamped_hmac_hex("wrong-secret", &ts, body);
        assert!(matches!(
            verify_webhook_request(secret, body, Some(&bad_sig), Some(&ts), 300, now),
            Err(PaymentError::Unauthorized(_))
        ));
        assert!(matches!(
            verify_webhook_request(secret, body, None, Some(&ts), 300, now),
            Err(PaymentError::Unauthorized(_))
        ));
        let tampered = br#"{"provider_tx_id":"TX001","order_id":"ord-1","amount_vnd":1}"#;
        assert!(matches!(
            verify_webhook_request(secret, tampered, Some(&sig), Some(&ts), 300, now),
            Err(PaymentError::Unauthorized(_))
        ));
    }

    #[test]
    fn test_replay_protection_timestamp_window() {
        let secret = "test-secret";
        let body = br#"{"provider_tx_id":"TX002","amount_vnd":50000}"#;
        let now = Utc::now();

        let fresh_ts = (now - Duration::seconds(10)).timestamp().to_string();
        let sig_ts = compute_timestamped_hmac_hex(secret, &fresh_ts, body);
        assert!(
            verify_webhook_request(secret, body, Some(&sig_ts), Some(&fresh_ts), 300, now).is_ok()
        );

        // H-09: Swapping X-Timestamp to another fresh timestamp MUST fail (prevents replay!).
        let other_fresh_ts = (now - Duration::seconds(5)).timestamp().to_string();
        assert!(matches!(
            verify_webhook_request(secret, body, Some(&sig_ts), Some(&other_fresh_ts), 300, now),
            Err(PaymentError::Unauthorized(_))
        ));

        // H-09: Unbound body-only signature MUST fail even with a fresh timestamp.
        let sig_body = compute_hmac_hex(secret, body);
        assert!(matches!(
            verify_webhook_request(secret, body, Some(&sig_body), Some(&fresh_ts), 300, now),
            Err(PaymentError::Unauthorized(_))
        ));

        let stale_ts = (now - Duration::seconds(301)).timestamp().to_string();
        let stale_sig = compute_timestamped_hmac_hex(secret, &stale_ts, body);
        assert!(matches!(
            verify_webhook_request(secret, body, Some(&stale_sig), Some(&stale_ts), 300, now),
            Err(PaymentError::Unauthorized(_))
        ));

        let future_ts = (now + Duration::seconds(305)).timestamp().to_string();
        let future_sig = compute_timestamped_hmac_hex(secret, &future_ts, body);
        assert!(matches!(
            verify_webhook_request(secret, body, Some(&future_sig), Some(&future_ts), 300, now),
            Err(PaymentError::Unauthorized(_))
        ));
    }

    #[test]
    fn test_h09_payos_and_sepay_webhook_verifiers() {
        let checksum_key = "payos-live-checksum-secret-123";
        let data = serde_json::json!({
            "orderCode": 439041101,
            "amount": 250000,
            "description": "NM1A2B3C4D5E",
            "accountNumber": "0001234567890",
            "reference": "TF20261208001",
            "transactionDateTime": "2026-12-08 10:15:00",
            "currency": "VND",
            "paymentLinkId": "pl-123456",
            "code": "00",
            "desc": "success",
            "counterAccountBankId": null
        });
        let sig = compute_payos_webhook_signature(checksum_key, data.as_object().unwrap());
        let envelope = serde_json::json!({
            "code": "00",
            "desc": "success",
            "success": true,
            "data": data,
            "signature": sig
        });
        assert!(verify_payos_webhook_signature(checksum_key, &envelope).is_ok());

        let parsed = parse_payos_webhook_payload(&envelope).unwrap();
        assert_eq!(parsed.provider_tx_id, "TF20261208001");
        assert_eq!(parsed.amount_vnd, 250_000);
        assert_eq!(
            parsed.extracted_order_code().as_deref(),
            Some("NM1A2B3C4D5E")
        );
        assert!(parsed.is_succeeded_event());

        // Tampered amount fails verification
        let mut tampered = envelope.clone();
        tampered["data"]["amount"] = serde_json::json!(1);
        assert!(matches!(
            verify_payos_webhook_signature(checksum_key, &tampered),
            Err(PaymentError::Unauthorized(_))
        ));
        // Missing signature fails
        let mut no_sig = envelope.clone();
        no_sig.as_object_mut().unwrap().remove("signature");
        assert!(matches!(
            verify_payos_webhook_signature(checksum_key, &no_sig),
            Err(PaymentError::Unauthorized(_))
        ));

        // SePay constant-time Authorization: Apikey verification
        let token = "sepay-live-token-xyz-987654";
        assert!(verify_sepay_apikey(token, Some("Apikey sepay-live-token-xyz-987654")).is_ok());
        assert!(verify_sepay_apikey(token, Some("apikey  sepay-live-token-xyz-987654 ")).is_ok());
        assert!(matches!(
            verify_sepay_apikey(token, Some("Apikey wrong-token")),
            Err(PaymentError::Unauthorized(_))
        ));
        assert!(matches!(
            verify_sepay_apikey(token, Some("Bearer sepay-live-token-xyz-987654")),
            Err(PaymentError::Unauthorized(_))
        ));
        assert!(matches!(
            verify_sepay_apikey(token, None),
            Err(PaymentError::Unauthorized(_))
        ));

        // Native SePay payload parsing + reject outgoing transfer
        let sepay_in = serde_json::json!({
            "id": 92704,
            "referenceCode": "MBVCB.3278907687",
            "transferType": "in",
            "transferAmount": 180000,
            "content": "CK NM1A2B3C4D5E NEXUSMART",
            "transactionDate": "2026-12-08 11:00:00"
        });
        let sp = parse_sepay_webhook_payload(&sepay_in).unwrap();
        assert_eq!(sp.provider_tx_id, "MBVCB.3278907687");
        assert_eq!(sp.amount_vnd, 180_000);
        assert_eq!(sp.extracted_order_code().as_deref(), Some("NM1A2B3C4D5E"));

        let sepay_out = serde_json::json!({
            "id": 92705,
            "transferType": "out",
            "transferAmount": 50000,
            "content": "OUTGOING"
        });
        assert!(matches!(
            parse_sepay_webhook_payload(&sepay_out),
            Err(PaymentError::Validation(_))
        ));
    }

    #[test]
    fn test_webhook_10x_idempotency_simulation() {
        let mut processed_tx_ids: HashSet<String> = HashSet::new();
        let mut ledger_post_count = 0;

        for _ in 0..10 {
            let tx_id = "SEPAY-TX-99887766".to_string();
            if processed_tx_ids.insert(tx_id) {
                let decision = decide_webhook_action(
                    Some("pending"),
                    Some(250_000),
                    250_000,
                    WebhookEventStatus::Succeeded,
                    false,
                    false,
                );
                assert_eq!(decision, WebhookDecision::ConfirmPayment);
                ledger_post_count += 1;
            }
        }
        assert_eq!(ledger_post_count, 1);
    }

    #[test]
    fn test_webhook_amount_mismatch_and_late_payment_decisions() {
        assert_eq!(
            decide_webhook_action(
                Some("pending"),
                Some(100_000),
                99_000,
                WebhookEventStatus::Succeeded,
                false,
                false,
            ),
            WebhookDecision::QueueReconciliation {
                reason: "amount_mismatch"
            }
        );
        assert_eq!(
            decide_webhook_action(
                Some("pending"),
                Some(100_000),
                150_000,
                WebhookEventStatus::Succeeded,
                false,
                false,
            ),
            WebhookDecision::QueueReconciliation {
                reason: "amount_mismatch"
            }
        );
        assert_eq!(
            decide_webhook_action(
                None,
                None,
                100_000,
                WebhookEventStatus::Succeeded,
                false,
                false
            ),
            WebhookDecision::QueueReconciliation {
                reason: "order_not_found"
            }
        );
        assert_eq!(
            decide_webhook_action(
                Some("expired"),
                Some(100_000),
                100_000,
                WebhookEventStatus::Succeeded,
                false,
                false,
            ),
            WebhookDecision::LatePaymentRefund {
                reason: "late_payment_after_expired_or_cancelled"
            }
        );
        assert_eq!(
            decide_webhook_action(
                Some("superseded"),
                Some(100_000),
                100_000,
                WebhookEventStatus::Succeeded,
                true,
                false
            ),
            WebhookDecision::LatePaymentRefund {
                reason: "late_payment_after_expired_or_cancelled"
            }
        );
        // Another intent already succeeded for same order -> automatic refund
        assert_eq!(
            decide_webhook_action(
                Some("pending"),
                Some(100_000),
                100_000,
                WebhookEventStatus::Succeeded,
                true,
                false,
            ),
            WebhookDecision::LatePaymentRefund {
                reason: "order_already_has_succeeded_payment"
            }
        );
        // Failed webhook (even with amount_vnd=0) marks payment failed for saga compensation
        assert_eq!(
            decide_webhook_action(
                Some("pending"),
                Some(100_000),
                0,
                WebhookEventStatus::Failed,
                false,
                false,
            ),
            WebhookDecision::MarkFailed
        );
    }

    #[test]
    fn test_p1_1_webhook_status_allowlist_non_final_and_unexpected() {
        for raw in ["SUCCEEDED", "success", "Paid", " COMPLETED "] {
            let p: IncomingWebhookPayload = serde_json::from_value(serde_json::json!({
                "provider_tx_id": "TX-OK",
                "amount_vnd": 100_000,
                "status": raw
            }))
            .unwrap();
            assert_eq!(p.classify_status(), WebhookEventStatus::Succeeded, "{raw}");
            assert!(p.is_succeeded_event());
        }
        // Omitted status defaults to SUCCEEDED (SePay compatibility).
        let omitted: IncomingWebhookPayload = serde_json::from_value(serde_json::json!({
            "provider_tx_id": "TX-SEPAY",
            "transferAmount": 100_000
        }))
        .unwrap();
        assert_eq!(omitted.classify_status(), WebhookEventStatus::Succeeded);

        for raw in ["PENDING", "processing", " Pending "] {
            let mut p: IncomingWebhookPayload = serde_json::from_value(serde_json::json!({
                "provider_tx_id": "TX-PEND",
                "amount_vnd": 0,
                "status": raw
            }))
            .unwrap();
            assert_eq!(p.classify_status(), WebhookEventStatus::NonFinal, "{raw}");
            assert!(p.normalize_and_validate().is_ok());
            assert_eq!(
                decide_webhook_action(
                    Some("pending"),
                    Some(100_000),
                    100_000,
                    p.classify_status(),
                    false,
                    false
                ),
                WebhookDecision::IgnoreNonFinal
            );
        }

        for raw in ["REVERSED", "chargeback", "refunded", "unknown", ""] {
            let mut p: IncomingWebhookPayload = serde_json::from_value(serde_json::json!({
                "provider_tx_id": "TX-ODD",
                "amount_vnd": 100_000,
                "status": raw
            }))
            .unwrap();
            assert_eq!(p.classify_status(), WebhookEventStatus::Unexpected, "{raw}");
            assert!(p.normalize_and_validate().is_ok());
            assert_eq!(
                decide_webhook_action(
                    Some("pending"),
                    Some(100_000),
                    100_000,
                    p.classify_status(),
                    false,
                    false
                ),
                WebhookDecision::QueueReconciliation {
                    reason: "unexpected_webhook_status"
                }
            );
        }
    }

    #[test]
    fn test_p0_3_pending_payment_with_cancelled_allocation_triggers_late_refund() {
        assert_eq!(
            decide_webhook_action(
                Some("pending"),
                Some(500_000),
                500_000,
                WebhookEventStatus::Succeeded,
                false,
                true,
            ),
            WebhookDecision::LatePaymentRefund {
                reason: "payment_has_cancelled_allocation"
            }
        );
    }

    #[test]
    fn test_extract_order_code_from_sepay_transfer_content() {
        let payload = IncomingWebhookPayload {
            provider_tx_id: "SP-1001".into(),
            payment_id: None,
            order_group_id: None,
            order_id: None,
            provider_order_code: None,
            reference: Some("CHUYEN KHOAN THANH TOAN NM1A2B3C4D5E NEXUSMART".into()),
            amount_vnd: 120_000,
            status: "SUCCEEDED".into(),
            provider: Some("sepay".into()),
            occurred_at: None,
        };
        assert_eq!(
            payload.extracted_order_code().as_deref(),
            Some("NM1A2B3C4D5E")
        );
    }

    #[test]
    fn test_failed_payment_late_success_webhook_queues_refund() {
        assert!(matches!(
            decide_webhook_action(
                Some("failed"),
                Some(255_000),
                255_000,
                WebhookEventStatus::Succeeded,
                false,
                false,
            ),
            WebhookDecision::LatePaymentRefund { .. }
        ));
    }

    #[test]
    fn test_p0_1_and_p3_2_webhook_trims_provider_tx_id_and_parses_occurred_at_aliases() {
        // P0-1: whitespace around provider_tx_id must be normalized at parse boundary
        let sepay_json = r#"{
            "provider_tx_id": "  TX-TRIM-99  ",
            "transferAmount": 200000,
            "content": "NM1234567890",
            "transactionDate": "2026-11-23 00:05:00"
        }"#;
        let payload: IncomingWebhookPayload = serde_json::from_str(sepay_json).unwrap();
        assert_eq!(
            payload.provider_tx_id, "TX-TRIM-99",
            "P0-1: provider_tx_id must be trimmed at webhook parse boundary"
        );
        assert_eq!(
            payload.occurred_at.as_deref(),
            Some("2026-11-23 00:05:00"),
            "P3-2: transactionDate alias must deserialize into occurred_at"
        );

        let payos_json = r#"{
            "tx_id": "PAYOS-1",
            "amount": 150000,
            "transactionDateTime": "2026-11-22T23:58:00+07:00"
        }"#;
        let payos_payload: IncomingWebhookPayload = serde_json::from_str(payos_json).unwrap();
        assert_eq!(
            payos_payload.occurred_at.as_deref(),
            Some("2026-11-22T23:58:00+07:00"),
            "P3-2: transactionDateTime alias must deserialize into occurred_at"
        );

        let snake_json = r#"{
            "provider_tx_id": "SNAKE-1",
            "amount_vnd": 150000,
            "transaction_date": "2026-11-23 01:02:03"
        }"#;
        let snake_payload: IncomingWebhookPayload = serde_json::from_str(snake_json).unwrap();
        assert_eq!(
            snake_payload.occurred_at.as_deref(),
            Some("2026-11-23 01:02:03"),
            "P3-2: transaction_date alias must deserialize into occurred_at"
        );
    }

    #[test]
    fn test_empty_secret_and_production_placeholder_guard() {
        let body = br#"{"provider_tx_id":"TX-EMPTY","amount_vnd":50000}"#;
        let now = Utc::now();
        let ts = now.timestamp().to_string();
        let empty_sig = compute_timestamped_hmac_hex("", &ts, body);

        assert!(matches!(
            verify_webhook_request("", body, Some(&empty_sig), Some(&ts), 300, now),
            Err(PaymentError::Unauthorized(_))
        ));
        assert!(matches!(
            verify_webhook_request("   ", body, Some(&empty_sig), Some(&ts), 300, now),
            Err(PaymentError::Unauthorized(_))
        ));

        for repo_secret in [
            "",
            "dev-webhook-secret-change-me",
            "dev-only-payment-webhook-hmac-secret",
            "dev-only-zalopay-mock-key2",
            "zalopay-mock-key2-dev",
            "sandbox-zalopay-key2-placeholder",
        ] {
            assert!(
                matches!(
                    ensure_webhook_secret_usable(repo_secret, true),
                    Err(PaymentError::ServiceUnavailable(_))
                ),
                "production must reject {repo_secret:?}"
            );
        }

        // Dev still permits non-empty dev secrets, while empty secret is always rejected.
        assert!(matches!(
            ensure_webhook_secret_usable("", false),
            Err(PaymentError::Unauthorized(_))
        ));
        assert!(
            ensure_webhook_secret_usable("dev-only-payment-webhook-hmac-secret", false).is_ok()
        );
        assert!(ensure_webhook_secret_usable("zalopay-mock-key2-dev", false).is_ok());
        assert!(ensure_webhook_secret_usable("real-prod-hmac-secret-9f8e7d6c", true).is_ok());
    }
}
