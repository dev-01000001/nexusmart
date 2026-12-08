use std::sync::OnceLock;

use opentelemetry::global;
use opentelemetry::propagation::Extractor;
use opentelemetry::trace::TracerProvider as _;
use opentelemetry_otlp::WithExportConfig;
use opentelemetry_sdk::propagation::TraceContextPropagator;
use opentelemetry_sdk::trace::TracerProvider;
use opentelemetry_sdk::Resource;
use regex::Regex;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::EnvFilter;
use uuid::Uuid;

/// Initializes JSON structured logging and OpenTelemetry tracing.
/// If OTLP endpoint is configured, wires OTLP gRPC exporter with graceful fallback.
pub fn init_telemetry(service_name: &str, otel_endpoint: Option<&str>) -> Option<TracerProvider> {
    global::set_text_map_propagator(TraceContextPropagator::new());

    let env_filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,nexusmart_aiops=info"));

    let fmt_layer = tracing_subscriber::fmt::layer()
        .json()
        .with_current_span(true)
        .with_span_list(false)
        .with_target(true)
        .flatten_event(true);

    let provider = otel_endpoint.and_then(|endpoint| {
        let normalized = if endpoint.starts_with("http://") || endpoint.starts_with("https://") {
            endpoint.to_string()
        } else {
            format!("http://{endpoint}")
        };
        match opentelemetry_otlp::SpanExporter::builder()
            .with_tonic()
            .with_endpoint(normalized)
            .build()
        {
            Ok(exporter) => {
                let resource = Resource::new(vec![opentelemetry::KeyValue::new(
                    "service.name",
                    service_name.to_string(),
                )]);
                let tp = TracerProvider::builder()
                    .with_batch_exporter(exporter, opentelemetry_sdk::runtime::Tokio)
                    .with_resource(resource)
                    .build();
                global::set_tracer_provider(tp.clone());
                Some(tp)
            }
            Err(_) => None,
        }
    });

    if let Some(ref tp) = provider {
        let tracer = tp.tracer(service_name.to_string());
        let otel_layer = tracing_opentelemetry::layer().with_tracer(tracer);
        let _ = tracing_subscriber::registry()
            .with(env_filter)
            .with(fmt_layer)
            .with(otel_layer)
            .try_init();
    } else {
        let _ = tracing_subscriber::registry()
            .with(env_filter)
            .with(fmt_layer)
            .try_init();
    }

    provider
}

/// Extracts W3C OpenTelemetry parent context from HTTP headers.
pub fn extract_otel_context(headers: &axum::http::HeaderMap) -> opentelemetry::Context {
    struct HeaderExtractor<'a>(&'a axum::http::HeaderMap);

    impl<'a> Extractor for HeaderExtractor<'a> {
        fn get(&self, key: &str) -> Option<&str> {
            self.0.get(key).and_then(|v| v.to_str().ok())
        }

        fn keys(&self) -> Vec<&str> {
            self.0.keys().map(|k| k.as_str()).collect()
        }
    }

    global::get_text_map_propagator(|prop| prop.extract(&HeaderExtractor(headers)))
}

/// Extracts a trace ID from W3C `traceparent` or `x-trace-id` header, generating a new 32-hex ID if absent.
pub fn extract_or_generate_trace_id(traceparent: Option<&str>, x_trace_id: Option<&str>) -> String {
    if let Some(tp) = traceparent {
        let parts: Vec<&str> = tp.trim().split('-').collect();
        if parts.len() == 4
            && parts[1].len() == 32
            && parts[1].chars().all(|c| c.is_ascii_hexdigit())
        {
            return parts[1].to_ascii_lowercase();
        }
    }
    if let Some(tid) = x_trace_id {
        let trimmed = tid.trim();
        if !trimmed.is_empty() && trimmed.len() <= 64 {
            return trimmed.to_string();
        }
    }
    Uuid::new_v4().simple().to_string()
}

/// Masks secrets/tokens before logging. UTF-8 safe.
pub fn mask_secret(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return "[EMPTY]".to_string();
    }
    if trimmed.chars().count() <= 8 {
        return "[REDACTED]".to_string();
    }
    let prefix: String = trimmed.chars().take(4).collect();
    format!("{prefix}***[REDACTED]")
}

/// Scrubs credentials (userinfo), query strings, fragments, and Telegram `/bot<token>` paths
/// from a URL string before logging or `Debug` formatting.
pub fn redact_url(raw: &str) -> String {
    static BOT_TOKEN_RE: OnceLock<Regex> = OnceLock::new();
    let bot_re = BOT_TOKEN_RE
        .get_or_init(|| Regex::new(r"/bot\d+:[A-Za-z0-9_-]+").expect("telegram bot regex"));

    let trimmed = raw.trim();
    if trimmed.contains("://") {
        if let Ok(mut parsed) = url::Url::parse(trimmed) {
            let had_creds = !parsed.username().is_empty() || parsed.password().is_some();
            let _ = parsed.set_username("");
            let _ = parsed.set_password(None);
            parsed.set_query(None);
            parsed.set_fragment(None);

            let cleaned_path = bot_re
                .replace_all(parsed.path(), "/bot[REDACTED]")
                .into_owned();

            let mut out = String::new();
            out.push_str(parsed.scheme());
            out.push_str("://");
            if had_creds {
                out.push_str("[REDACTED]@");
            }
            if let Some(host) = parsed.host_str() {
                out.push_str(host);
            }
            if let Some(port) = parsed.port() {
                out.push(':');
                out.push_str(&port.to_string());
            }
            if cleaned_path != "/" || trimmed.ends_with('/') {
                out.push_str(&cleaned_path);
            }
            return out;
        }
    }

    sanitize_urls_in_text(trimmed)
}

/// Scrubs credentials, query parameters, and Telegram `/bot<token>` segments from arbitrary
/// text/error messages containing embedded URLs.
pub fn sanitize_urls_in_text(raw: &str) -> String {
    static URL_CREDS_RE: OnceLock<Regex> = OnceLock::new();
    static BOT_TOKEN_RE: OnceLock<Regex> = OnceLock::new();
    static URL_QUERY_RE: OnceLock<Regex> = OnceLock::new();

    let creds_re = URL_CREDS_RE.get_or_init(|| {
        Regex::new(r"(?i)([a-z][a-z0-9+.-]*://)[^@\s/]+@").expect("url creds regex")
    });
    let bot_re = BOT_TOKEN_RE
        .get_or_init(|| Regex::new(r"/bot\d+:[A-Za-z0-9_-]+").expect("telegram bot regex"));
    let query_re = URL_QUERY_RE.get_or_init(|| {
        Regex::new(r#"(?i)([a-z][a-z0-9+.-]*://[^\s?#"')>]+)\?[^\s#"')>]*"#)
            .expect("url query regex")
    });

    let s = creds_re.replace_all(raw, "${1}[REDACTED]@");
    let s = bot_re.replace_all(&s, "/bot[REDACTED]");
    let s = query_re.replace_all(&s, "${1}");
    s.into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_trace_id() {
        let tp = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
        assert_eq!(
            extract_or_generate_trace_id(Some(tp), None),
            "4bf92f3577b34da6a3ce929d0e0e4736"
        );
        assert_eq!(
            extract_or_generate_trace_id(None, Some("custom-trace-123")),
            "custom-trace-123"
        );
        assert_eq!(extract_or_generate_trace_id(None, None).len(), 32);
    }

    #[test]
    fn test_mask_secret() {
        assert_eq!(mask_secret(""), "[EMPTY]");
        assert_eq!(mask_secret("short"), "[REDACTED]");
        assert_eq!(mask_secret("sk-ant-api03-secretvalue"), "sk-a***[REDACTED]");
    }

    #[test]
    fn test_redact_url_and_error_text() {
        assert_eq!(
            redact_url("http://prometheus:9090"),
            "http://prometheus:9090"
        );
        assert_eq!(redact_url("postgres:5432"), "postgres:5432");
        assert_eq!(
            redact_url(
                "https://alice:SuperSecret@prom.internal:9090/api/v1/query?query=up&token=abc#frag"
            ),
            "https://[REDACTED]@prom.internal:9090/api/v1/query"
        );
        assert_eq!(
            redact_url(
                "https://api.telegram.org/bot123456789:AAH_SecretToken-99/sendMessage?chat_id=42"
            ),
            "https://api.telegram.org/bot[REDACTED]/sendMessage"
        );
        let err = "error sending request for url (https://user:pw@api.telegram.org/bot998877:XyZ_Secret123/sendMessage?chat_id=1&token=leak): connect error";
        let scrubbed = sanitize_urls_in_text(err);
        assert!(!scrubbed.contains("user:pw"));
        assert!(!scrubbed.contains("XyZ_Secret123"));
        assert!(!scrubbed.contains("chat_id=1"));
        assert!(!scrubbed.contains("token=leak"));
        assert!(scrubbed.contains("https://[REDACTED]@api.telegram.org/bot[REDACTED]/sendMessage"));
    }
}
