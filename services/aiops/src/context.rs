use std::collections::HashMap;
use std::sync::OnceLock;

use chrono::{Duration as ChronoDuration, Utc};
use regex::Regex;
use serde::Deserialize;
use url::Url;

use crate::config::Config;
use crate::http_client::ResilientHttpClient;
use crate::models::{DeployRecord, GatheredContext, LokiLogEntry, TempoTraceSummary};

/// Redacts PII and secrets (PEM blocks, Telegram bot tokens, JWTs, Bearer/Basic tokens,
/// DSN credentials, API/Voyage keys, password/secret/OTP/session/DB/Redis/Meili key-value fields,
/// bank/account/ID/name/address PII, emails, and VN mobile/02x landline/international phone numbers)
/// from telemetry data before storing or forwarding to any LLM.
pub fn redact_pii_and_secrets(input: &str) -> String {
    static PEM_FULL_RE: OnceLock<Regex> = OnceLock::new();
    static PEM_PARTIAL_RE: OnceLock<Regex> = OnceLock::new();
    static TELEGRAM_BOT_RE: OnceLock<Regex> = OnceLock::new();
    static JWT_RE: OnceLock<Regex> = OnceLock::new();
    static BEARER_RE: OnceLock<Regex> = OnceLock::new();
    static DSN_RE: OnceLock<Regex> = OnceLock::new();
    static API_KEY_RE: OnceLock<Regex> = OnceLock::new();
    static SECRET_KV_RE: OnceLock<Regex> = OnceLock::new();
    static PHONE_KV_RE: OnceLock<Regex> = OnceLock::new();
    static PII_ID_QUOTED_RE: OnceLock<Regex> = OnceLock::new();
    static PII_ID_ESCAPED_RE: OnceLock<Regex> = OnceLock::new();
    static PII_ID_UNQUOTED_RE: OnceLock<Regex> = OnceLock::new();
    static PII_TEXT_QUOTED_RE: OnceLock<Regex> = OnceLock::new();
    static PII_TEXT_ESCAPED_RE: OnceLock<Regex> = OnceLock::new();
    static PII_TEXT_SINGLE_RE: OnceLock<Regex> = OnceLock::new();
    static PII_TEXT_UNQUOTED_RE: OnceLock<Regex> = OnceLock::new();
    static EMAIL_RE: OnceLock<Regex> = OnceLock::new();
    static PHONE_RE: OnceLock<Regex> = OnceLock::new();

    let pem_full = PEM_FULL_RE.get_or_init(|| {
        Regex::new(
            r"(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----",
        )
        .expect("pem full regex")
    });
    let pem_partial = PEM_PARTIAL_RE.get_or_init(|| {
        Regex::new(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----(?:\\n|\\r|[A-Za-z0-9+/=\r\n\s])*")
            .expect("pem partial regex")
    });
    let telegram_bot = TELEGRAM_BOT_RE
        .get_or_init(|| Regex::new(r"/bot\d+:[A-Za-z0-9_-]+").expect("telegram bot regex"));
    let jwt = JWT_RE.get_or_init(|| {
        Regex::new(r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}")
            .expect("jwt regex")
    });
    let bearer = BEARER_RE.get_or_init(|| {
        Regex::new(r"(?i)(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}").expect("bearer regex")
    });
    let dsn = DSN_RE.get_or_init(|| {
        Regex::new(r"(?i)(postgres(?:ql)?|mysql|redis|amqp|nats|mongodb|https?)://[^@\s/]+@")
            .expect("dsn regex")
    });
    let api_key = API_KEY_RE.get_or_init(|| {
        Regex::new(r"(?:sk-ant-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|\bpa-[A-Za-z0-9_-]{10,})")
            .expect("api key regex")
    });
    let secret_kv = SECRET_KV_RE.get_or_init(|| {
        Regex::new(r#"(?i)((?:\\?")?\b(?:password|passwd|pwd|secret|api[_-]?key|api[_-]?token|access[_-]?token|refresh[_-]?token|auth[_-]?token|reset[_-]?token|ws[_-]?token|session[_-]?id|otp|database[_-]?url|redis[_-]?password|meili[_-]?master[_-]?key|webhook[_-]?secret|client[_-]?secret|private[_-]?key|x-signature|signature|x-api-key|x-aiops-token|cookie|authorization)\b(?:\\?")?\s*[:=]\s*(?:\\?")?)([^"\\\s,;}{]+)"#)
            .expect("secret kv regex")
    });
    let phone_kv = PHONE_KV_RE.get_or_init(|| {
        Regex::new(
            r#"(?i)((?:\\?")?\b(?:phone|recipient_phone|mobile|tel)\b(?:\\?")?\s*[:=]\s*(?:\\?")?)([+\d][\d\s().-]{6,18})"#,
        )
        .expect("phone kv regex")
    });
    let pii_id_quoted = PII_ID_QUOTED_RE.get_or_init(|| {
        Regex::new(r#"(?i)("(?:bank_account(?:_number)?|account_number|card_number|id_card|cccd|cmnd|tax_code)"\s*[:=]\s*"|\b(?:bank_account(?:_number)?|account_number|card_number|id_card|cccd|cmnd|tax_code)\s*[:=]\s*")([^"]+)"#)
            .expect("pii id quoted regex")
    });
    let pii_id_escaped = PII_ID_ESCAPED_RE.get_or_init(|| {
        Regex::new(r#"(?i)(\\"(?:bank_account(?:_number)?|account_number|card_number|id_card|cccd|cmnd|tax_code)\\"\s*[:=]\s*\\")((?:[^"\\]|\\[^"])+)"#)
            .expect("pii id escaped regex")
    });
    let pii_id_unquoted = PII_ID_UNQUOTED_RE.get_or_init(|| {
        Regex::new(r#"(?i)(\b(?:bank_account(?:_number)?|account_number|card_number|id_card|cccd|cmnd|tax_code)\s*[:=]\s*)([A-Za-z0-9-]{4,32})"#)
            .expect("pii id unquoted regex")
    });
    let pii_text_quoted = PII_TEXT_QUOTED_RE.get_or_init(|| {
        Regex::new(r#"(?i)("(?:full_name|recipient_name|street_address|address)"\s*[:=]\s*"|\b(?:full_name|recipient_name|street_address|address)\s*[:=]\s*")([^"]+)"#)
            .expect("pii text quoted regex")
    });
    let pii_text_escaped = PII_TEXT_ESCAPED_RE.get_or_init(|| {
        Regex::new(r#"(?i)(\\"(?:full_name|recipient_name|street_address|address)\\"\s*[:=]\s*\\")((?:[^"\\]|\\[^"])+)"#)
            .expect("pii text escaped regex")
    });
    let pii_text_single = PII_TEXT_SINGLE_RE.get_or_init(|| {
        Regex::new(
            r#"(?i)(\b(?:full_name|recipient_name|street_address|address)\s*[:=]\s*')([^']+)'"#,
        )
        .expect("pii text single regex")
    });
    let pii_text_unquoted = PII_TEXT_UNQUOTED_RE.get_or_init(|| {
        Regex::new(r#"(?i)(\b(?:full_name|recipient_name|street_address|address)\s*[:=]\s*)([^"'\\\s,;}{]+)"#)
            .expect("pii text unquoted regex")
    });
    let email = EMAIL_RE.get_or_init(|| {
        Regex::new(r"(?i)\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b").expect("email regex")
    });
    let phone = PHONE_RE.get_or_init(|| {
        Regex::new(
            r"(?i)(?:(?:\+84[-.\s]?|\b84[-.\s]?|\b0)(?:3|5|7|8|9)\d(?:[-.\s]?\d){7}\b|(?:\+84[-.\s]?|\b84[-.\s]?|\b0)2\d(?:[-.\s]?\d){7,8}\b|\(02\d{1,2}\)[-.\s]?\d{3,4}[-.\s]?\d{3,4}\b|\+\d{1,3}[-.\s]?\(?\d{2,4}\)?[-.\s]?\d{3,4}[-.\s]?\d{3,4}\b)",
        )
        .expect("phone regex")
    });

    let s = pem_full.replace_all(input, "[REDACTED_PRIVATE_KEY]");
    let s = pem_partial.replace_all(&s, "[REDACTED_PRIVATE_KEY]");
    let s = telegram_bot.replace_all(&s, "/bot[REDACTED_TELEGRAM_TOKEN]");
    let s = jwt.replace_all(&s, "[REDACTED_JWT]");
    let s = bearer.replace_all(&s, "$1 [REDACTED_TOKEN]");
    let s = dsn.replace_all(&s, "$1://[REDACTED_CREDENTIALS]@");
    let s = api_key.replace_all(&s, "[REDACTED_API_KEY]");
    let s = secret_kv.replace_all(&s, "${1}[REDACTED]");
    let s = phone_kv.replace_all(&s, "${1}[REDACTED_PHONE]");
    let s = pii_id_quoted.replace_all(&s, "${1}[REDACTED_PII]");
    let s = pii_id_escaped.replace_all(&s, "${1}[REDACTED_PII]");
    let s = pii_id_unquoted.replace_all(&s, "${1}[REDACTED_PII]");
    let s = pii_text_quoted.replace_all(&s, "${1}[REDACTED_PII]");
    let s = pii_text_escaped.replace_all(&s, "${1}[REDACTED_PII]");
    let s = pii_text_single.replace_all(&s, "${1}[REDACTED_PII]'");
    let s = pii_text_unquoted.replace_all(&s, "${1}[REDACTED_PII]");
    let s = email.replace_all(&s, "[REDACTED_EMAIL]");
    let s = phone.replace_all(&s, "[REDACTED_PHONE]");
    s.into_owned()
}

pub fn redact_deploy_record(deploy: &DeployRecord) -> DeployRecord {
    DeployRecord {
        id: deploy.id,
        service: redact_pii_and_secrets(&deploy.service),
        version: redact_pii_and_secrets(&deploy.version),
        image: redact_pii_and_secrets(&deploy.image),
        deployed_at: deploy.deployed_at,
        commit: deploy.commit.as_deref().map(redact_pii_and_secrets),
        has_db_migration: deploy.has_db_migration,
        marked_bad: deploy.marked_bad,
        bad_reason: deploy.bad_reason.as_deref().map(redact_pii_and_secrets),
        marked_bad_at: deploy.marked_bad_at,
        bad_incident_id: deploy.bad_incident_id,
    }
}

#[derive(Debug, Deserialize)]
struct LokiQueryResponse {
    data: Option<LokiData>,
}

#[derive(Debug, Deserialize)]
struct LokiData {
    #[serde(default)]
    result: Vec<LokiStream>,
}

#[derive(Debug, Deserialize)]
struct LokiStream {
    #[serde(default)]
    stream: HashMap<String, String>,
    #[serde(default)]
    values: Vec<(String, String)>,
}

#[derive(Debug, Deserialize)]
struct TempoSearchResponse {
    #[serde(default)]
    traces: Vec<TempoTraceRaw>,
}

#[derive(Debug, Deserialize)]
struct TempoTraceRaw {
    #[serde(rename = "traceID", default)]
    trace_id: String,
    #[serde(rename = "rootServiceName", default)]
    root_service_name: String,
    #[serde(rename = "rootTraceName", default)]
    root_trace_name: String,
    #[serde(rename = "durationMs", default)]
    duration_ms: u64,
    #[serde(rename = "startTimeUnixNano", default)]
    start_time_unix_nano: Option<String>,
}

#[derive(Clone)]
pub struct ContextCollector {
    config: Config,
    http: ResilientHttpClient,
}

impl ContextCollector {
    pub fn new(config: Config, http: ResilientHttpClient) -> Self {
        Self { config, http }
    }

    pub async fn gather(
        &self,
        service: &str,
        all_deploys: &[DeployRecord],
        dependencies: HashMap<String, bool>,
        service_up: HashMap<String, bool>,
    ) -> GatheredContext {
        let mut ctx = GatheredContext {
            dependencies,
            service_up,
            ..Default::default()
        };

        let cutoff = Utc::now() - ChronoDuration::minutes(30);
        ctx.recent_deploys = all_deploys
            .iter()
            .filter(|d| d.service == service && d.deployed_at >= cutoff)
            .map(redact_deploy_record)
            .collect();

        let (logs_res, traces_res) = tokio::join!(
            self.fetch_loki_logs(service),
            self.fetch_tempo_traces(service)
        );

        match logs_res {
            Ok(logs) => ctx.logs = logs,
            Err(e) => ctx
                .errors
                .push(redact_pii_and_secrets(&format!("loki: {e}"))),
        }

        match traces_res {
            Ok(mut traces) => {
                // Prioritize traces involving the affected service, keeping up to 10.
                traces.sort_by_key(|t| {
                    let matches_svc = t.root_service_name == service;
                    (!matches_svc, std::cmp::Reverse(t.duration_ms))
                });
                traces.truncate(10);
                ctx.slow_traces = traces;
            }
            Err(e) => ctx
                .errors
                .push(redact_pii_and_secrets(&format!("tempo: {e}"))),
        }

        ctx
    }

    async fn fetch_loki_logs(&self, service: &str) -> Result<Vec<LokiLogEntry>, String> {
        let now = Utc::now();
        let start_ns = (now - ChronoDuration::minutes(5))
            .timestamp_nanos_opt()
            .unwrap_or(0);
        let end_ns = now.timestamp_nanos_opt().unwrap_or(0);

        let sanitized_svc: String = service
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        let logql = if sanitized_svc == "nats" || sanitized_svc.is_empty() {
            r#"{service=~".+"} |~ "(?i)(nats|jetstream|disconnect|broker|error|fail)""#.to_string()
        } else {
            format!(
                r#"{{service=~"{sanitized_svc}|gateway"}} |~ "(?i)(error|warn|fail|panic|timeout|disconnect|refused|503|unavailable|postgres|sqlstate|pgx|database|nats)""#
            )
        };

        let base = format!("{}/loki/api/v1/query_range", self.config.loki_url);
        let url = Url::parse_with_params(
            &base,
            &[
                ("query", logql.as_str()),
                ("start", &start_ns.to_string()),
                ("end", &end_ns.to_string()),
                ("limit", "30"),
                ("direction", "backward"),
            ],
        )
        .map_err(|e| e.to_string())?
        .to_string();

        let resp: LokiQueryResponse = self
            .http
            .get_json("loki", &url, &[])
            .await
            .map_err(|e| e.to_string())?;

        let mut entries = Vec::new();
        if let Some(data) = resp.data {
            for stream in data.result {
                let svc = stream
                    .stream
                    .get("service")
                    .cloned()
                    .unwrap_or_else(|| sanitized_svc.clone());
                for (ts, line) in stream.values {
                    entries.push(LokiLogEntry {
                        timestamp: ts,
                        service: svc.clone(),
                        line: redact_pii_and_secrets(&line),
                    });
                    if entries.len() >= 30 {
                        return Ok(entries);
                    }
                }
            }
        }
        Ok(entries)
    }

    async fn fetch_tempo_traces(&self, service: &str) -> Result<Vec<TempoTraceSummary>, String> {
        let now = Utc::now();
        let start = (now - ChronoDuration::minutes(5)).timestamp();
        let end = now.timestamp();

        let sanitized_svc = sanitize_service_label(service);
        let base = format!("{}/api/search", self.config.tempo_url);
        let start_s = start.to_string();
        let end_s = end.to_string();
        let mut query_params: Vec<(&str, String)> = vec![
            ("minDuration", "200ms".to_string()),
            ("limit", "10".to_string()),
            ("start", start_s),
            ("end", end_s),
        ];
        if !sanitized_svc.is_empty() && sanitized_svc != "nats" {
            query_params.push((
                "q",
                format!(r#"{{resource.service.name="{sanitized_svc}"}}"#),
            ));
        }

        let url = Url::parse_with_params(&base, &query_params)
            .map_err(|e| e.to_string())?
            .to_string();

        let resp: TempoSearchResponse = self
            .http
            .get_json("tempo", &url, &[])
            .await
            .map_err(|e| e.to_string())?;

        Ok(resp
            .traces
            .into_iter()
            .map(|t| TempoTraceSummary {
                trace_id: t.trace_id,
                root_service_name: redact_pii_and_secrets(&t.root_service_name),
                root_trace_name: redact_pii_and_secrets(&t.root_trace_name),
                duration_ms: t.duration_ms,
                start_time_unix_nano: t.start_time_unix_nano,
            })
            .collect())
    }
}

fn sanitize_service_label(service: &str) -> String {
    service
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect()
}

/// Builds Grafana Explore deep links for Loki logs and Tempo traces scoped to `service`
/// and a 20-minute window around `center_time` (`-15m` to `+5m`). Returns `(None, None)` when
/// `grafana_base_url` is unset or empty.
pub fn build_grafana_explore_links(
    grafana_base_url: Option<&str>,
    service: &str,
    center_time: chrono::DateTime<Utc>,
) -> (Option<String>, Option<String>) {
    let Some(raw_base) = grafana_base_url.map(str::trim).filter(|s| !s.is_empty()) else {
        return (None, None);
    };
    let explore_base = format!("{}/explore", raw_base.trim_end_matches('/'));
    let from_ms = (center_time - ChronoDuration::minutes(15))
        .timestamp_millis()
        .to_string();
    let to_ms = (center_time + ChronoDuration::minutes(5))
        .timestamp_millis()
        .to_string();
    let svc = sanitize_service_label(service);

    let loki_expr = if svc.is_empty() || svc == "nats" {
        r#"{service=~".+"} |~ "(?i)(error|warn|nats|fail)""#.to_string()
    } else {
        format!(r#"{{service="{svc}"}}"#)
    };
    let loki_panes = serde_json::json!({
        "a": {
            "datasource": "loki",
            "queries": [{ "refId": "A", "expr": loki_expr, "queryType": "range" }],
            "range": { "from": from_ms, "to": to_ms }
        }
    })
    .to_string();
    let loki_url = Url::parse_with_params(
        &explore_base,
        &[("schemaVersion", "1"), ("panes", loki_panes.as_str())],
    )
    .ok()
    .map(|u| u.to_string());

    let tempo_query = if svc.is_empty() || svc == "nats" {
        "{}".to_string()
    } else {
        format!(r#"{{resource.service.name="{svc}"}}"#)
    };
    let tempo_panes = serde_json::json!({
        "a": {
            "datasource": "tempo",
            "queries": [{ "refId": "A", "query": tempo_query, "queryType": "traceql" }],
            "range": { "from": from_ms, "to": to_ms }
        }
    })
    .to_string();
    let tempo_url = Url::parse_with_params(
        &explore_base,
        &[("schemaVersion", "1"), ("panes", tempo_panes.as_str())],
    )
    .ok()
    .map(|u| u.to_string());

    (loki_url, tempo_url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_redact_pii_and_secrets_comprehensive() {
        let raw = r#"{"time":"2026-11-21T14:51:12Z","trace_id":"4bf92f3577b34da6a3ce929d0e0e4736","msg":"failed auth for buyer.test@nexusmart.vn phone=0901234567 mobile=+84912345678 Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c dsn=postgres://nexus:SuperPass123@postgres:5432/promotion_db api_key=sk-ant-api03-abcdef1234567890 password=mySecret99 bank_account=19034567890123 host=172.18.0.5:8084"}"#;

        let clean = redact_pii_and_secrets(raw);
        assert!(!clean.contains("buyer.test@nexusmart.vn"));
        assert!(!clean.contains("0901234567"));
        assert!(!clean.contains("+84912345678"));
        assert!(!clean.contains("eyJhbGciOi"));
        assert!(!clean.contains("SuperPass123"));
        assert!(!clean.contains("sk-ant-api03-abcdef1234567890"));
        assert!(!clean.contains("mySecret99"));
        assert!(!clean.contains("19034567890123"));

        // Ensure operational metadata (timestamp, trace_id, host:port) is preserved.
        assert!(clean.contains("2026-11-21T14:51:12Z"));
        assert!(clean.contains("4bf92f3577b34da6a3ce929d0e0e4736"));
        assert!(clean.contains("172.18.0.5:8084"));
        assert!(clean.contains("[REDACTED_EMAIL]"));
        assert!(clean.contains("[REDACTED_PHONE]"));
        assert!(clean.contains("[REDACTED_JWT]"));
        assert!(clean.contains("postgres://[REDACTED_CREDENTIALS]@postgres:5432/promotion_db"));
    }

    #[test]
    fn test_redact_pii_and_secrets_extended_patterns() {
        let raw = concat!(
            r#"{"bank_account_number":"1903 4567 8901 23","account_number":"987654321012","#,
            r#""otp":"482910","reset_token":"rst_secret_9911","ws_token":"ws_live_778899","#,
            r#""session_id":"sess_abc123xyz","database_url":"postgres://admin:DbPass123@pg:5432/app","#,
            r#""redis_password":"RedisSecret99","meili_master_key":"MeiliMasterKeySecret","#,
            r#""full_name":"Nguyễn Văn An","recipient_name":"Trần Thị B","#,
            r#""street_address":"123 Lê Lợi, Quận 1, TP.HCM","address":"456 Nguyễn Huệ, Hà Nội","#,
            r#""voyage":"pa-1234567890abcdefXYZ","telegram":"https://api.telegram.org/bot123456789:AAH_BotTokenSecret-99/sendMessage","#,
            r#""pem":"-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEAsecretbody==\n-----END RSA PRIVATE KEY-----","#,
            r#""landline1":"028-3822-1234","landline2":"02438251234","landline3":"+842838221234","landline4":"(028) 3822 5678"}"#,
        );

        let clean = redact_pii_and_secrets(raw);
        for secret in [
            "1903 4567 8901 23",
            "987654321012",
            "482910",
            "rst_secret_9911",
            "ws_live_778899",
            "sess_abc123xyz",
            "DbPass123",
            "RedisSecret99",
            "MeiliMasterKeySecret",
            "Nguyễn Văn An",
            "Trần Thị B",
            "123 Lê Lợi",
            "456 Nguyễn Huệ",
            "pa-1234567890abcdefXYZ",
            "AAH_BotTokenSecret-99",
            "MIIEpAIBAAKCAQEAsecretbody==",
            "028-3822-1234",
            "02438251234",
            "+842838221234",
            "(028) 3822 5678",
        ] {
            assert!(
                !clean.contains(secret),
                "expected '{secret}' to be redacted, got: {clean}"
            );
        }
        assert!(clean.contains("[REDACTED_PRIVATE_KEY]"));
        assert!(clean.contains("/bot[REDACTED_TELEGRAM_TOKEN]/sendMessage"));
        assert!(clean.contains("[REDACTED_API_KEY]"));
        assert!(clean.contains("[REDACTED_PII]"));
        assert!(clean.contains("[REDACTED_PHONE]"));
    }

    #[test]
    fn test_redact_deploy_record() {
        let deploy = DeployRecord {
            id: uuid::Uuid::new_v4(),
            service: "payment".to_string(),
            version: "v2.0.0 otp=123456".to_string(),
            image: "https://user:RegistrySecret@registry.internal/payment:v2".to_string(),
            deployed_at: Utc::now(),
            commit: Some("fix by dev@nexusmart.vn pa-1234567890abcdef".to_string()),
            has_db_migration: false,
            marked_bad: false,
            bad_reason: None,
            marked_bad_at: None,
            bad_incident_id: None,
        };
        let clean = redact_deploy_record(&deploy);
        assert_eq!(clean.service, "payment");
        assert!(!clean.version.contains("123456"));
        assert!(!clean.image.contains("RegistrySecret"));
        let commit = clean.commit.unwrap();
        assert!(!commit.contains("dev@nexusmart.vn"));
        assert!(!commit.contains("pa-1234567890abcdef"));
    }
}
