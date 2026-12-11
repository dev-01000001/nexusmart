use std::sync::OnceLock;
use std::time::Duration;

use opentelemetry::global;
use opentelemetry::propagation::{Extractor, TextMapPropagator};
use opentelemetry::trace::{TraceContextExt, TracerProvider as _};
use opentelemetry_otlp::WithTonicConfig;
use opentelemetry_sdk::propagation::TraceContextPropagator;
use opentelemetry_sdk::trace::TracerProvider;
use opentelemetry_sdk::Resource;
use regex::Regex;
use tracing_opentelemetry::OpenTelemetrySpanExt;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::EnvFilter;
use uuid::Uuid;

/// Normalizes an OTLP gRPC endpoint for Tonic (`http://` or `https://` scheme required).
pub fn normalize_otlp_endpoint(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("OTLP endpoint is empty".to_string());
    }
    let normalized = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    };
    let uri: tonic::transport::Uri = normalized
        .parse()
        .map_err(|_| "invalid OTLP endpoint URI".to_string())?;
    match uri.scheme_str() {
        Some("http") | Some("https") => {}
        other => {
            return Err(format!(
                "unsupported OTLP endpoint scheme: {}",
                other.unwrap_or("<none>")
            ));
        }
    }
    if uri.host().is_none() {
        return Err("OTLP endpoint URI missing host".to_string());
    }
    Ok(normalized)
}

/// Builds the Tonic OTLP span exporter using an explicit normalized `tonic::transport::Channel`
/// via `WithTonicConfig::with_channel`. This avoids `opentelemetry-otlp 0.27`'s `resolve_endpoint`
/// preferring a schemeless `OTEL_EXPORTER_OTLP_ENDPOINT` (used by Go services) over `with_endpoint`,
/// which otherwise fails every batch flush with `tonic::transport::Error(InvalidUri)`.
pub fn build_otlp_span_exporter(
    raw_endpoint: &str,
) -> Result<opentelemetry_otlp::SpanExporter, String> {
    let normalized = normalize_otlp_endpoint(raw_endpoint)?;
    let timeout_secs = std::env::var(opentelemetry_otlp::OTEL_EXPORTER_OTLP_TRACES_TIMEOUT)
        .ok()
        .or_else(|| std::env::var(opentelemetry_otlp::OTEL_EXPORTER_OTLP_TIMEOUT).ok())
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|&s| s > 0)
        .unwrap_or(10);
    let channel = tonic::transport::Channel::from_shared(normalized)
        .map_err(|_| "failed to construct OTLP tonic endpoint".to_string())?
        .timeout(Duration::from_secs(timeout_secs))
        .connect_lazy();
    opentelemetry_otlp::SpanExporter::builder()
        .with_tonic()
        .with_channel(channel)
        .build()
        .map_err(|e| format!("failed to build OTLP span exporter: {e}"))
}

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

    let (exporter, exporter_err) = match otel_endpoint {
        Some(endpoint) => match build_otlp_span_exporter(endpoint) {
            Ok(exp) => (Some(exp), None),
            Err(err) => (None, Some(err)),
        },
        None => (None, None),
    };

    let provider = exporter.map(|exp| {
        let resource = Resource::new(vec![opentelemetry::KeyValue::new(
            "service.name",
            service_name.to_string(),
        )]);
        let tp = TracerProvider::builder()
            .with_batch_exporter(exp, opentelemetry_sdk::runtime::Tokio)
            .with_resource(resource)
            .build();
        global::set_tracer_provider(tp.clone());
        tp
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

    if let Some(err) = exporter_err {
        tracing::warn!(
            service = service_name,
            error = %err,
            "failed to build OTLP span exporter; continuing without OTel export"
        );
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

    TraceContextPropagator::new().extract(&HeaderExtractor(headers))
}

/// Attaches an extracted W3C OTel parent context to `span` via `OpenTelemetrySpanExt::set_parent`
/// and returns the active OTel span's trace ID when available, falling back to `parent_cx` /
/// `x-trace-id` / generated UUID when no OTel subscriber layer is active.
pub fn attach_parent_context(
    span: &tracing::Span,
    parent_cx: opentelemetry::Context,
    x_trace_id: Option<&str>,
) -> String {
    let parent_tid = {
        let span_ref = parent_cx.span();
        let sc = span_ref.span_context();
        if sc.is_valid() {
            Some(sc.trace_id().to_string())
        } else {
            None
        }
    };

    if parent_tid.is_some() {
        span.set_parent(parent_cx);
    }

    let active_sc = span.context().span().span_context().clone();
    if active_sc.is_valid() {
        return active_sc.trace_id().to_string();
    }
    if let Some(tid) = parent_tid {
        return tid;
    }
    extract_or_generate_trace_id(None, x_trace_id)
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

    #[tokio::test]
    async fn test_otlp_endpoint_normalization_and_schemeless_env_override() {
        use opentelemetry_sdk::export::trace::SpanExporter as _;

        // 1. Normalization cases: with scheme, without scheme, whitespace, invalid inputs
        assert_eq!(
            normalize_otlp_endpoint("otel-collector:4317").unwrap(),
            "http://otel-collector:4317"
        );
        assert_eq!(
            normalize_otlp_endpoint("  127.0.0.1:4317  ").unwrap(),
            "http://127.0.0.1:4317"
        );
        assert_eq!(
            normalize_otlp_endpoint("http://otel-collector:4317").unwrap(),
            "http://otel-collector:4317"
        );
        assert_eq!(
            normalize_otlp_endpoint("https://otel.example.com:4317").unwrap(),
            "https://otel.example.com:4317"
        );
        assert!(normalize_otlp_endpoint("").is_err());
        assert!(normalize_otlp_endpoint("   ").is_err());
        assert!(normalize_otlp_endpoint("ftp://otel-collector:4317").is_err());
        assert!(normalize_otlp_endpoint("http://").is_err());
        assert!(normalize_otlp_endpoint("http://bad host:4317").is_err());

        // 2. Regression test: when OTEL_EXPORTER_OTLP_ENDPOINT is set WITHOUT scheme (as in
        //    docker-compose.yml: otel-collector:4317 + OTEL_EXPORTER_OTLP_INSECURE=true), the
        //    exporter MUST build cleanly and dial the normalized http:// target without InvalidUri.
        struct EnvGuard(&'static str, Option<String>);
        impl Drop for EnvGuard {
            fn drop(&mut self) {
                match &self.1 {
                    Some(v) => std::env::set_var(self.0, v),
                    None => std::env::remove_var(self.0),
                }
            }
        }

        let prev_endpoint = std::env::var(opentelemetry_otlp::OTEL_EXPORTER_OTLP_ENDPOINT).ok();
        let _endpoint_guard = EnvGuard(
            opentelemetry_otlp::OTEL_EXPORTER_OTLP_ENDPOINT,
            prev_endpoint,
        );
        let prev_insecure = std::env::var("OTEL_EXPORTER_OTLP_INSECURE").ok();
        let _insecure_guard = EnvGuard("OTEL_EXPORTER_OTLP_INSECURE", prev_insecure);

        std::env::set_var(
            opentelemetry_otlp::OTEL_EXPORTER_OTLP_ENDPOINT,
            "otel-collector:4317",
        );
        std::env::set_var("OTEL_EXPORTER_OTLP_INSECURE", "true");
        assert!(
            build_otlp_span_exporter("otel-collector:4317").is_ok(),
            "schemeless otel-collector:4317 with insecure=true must construct exporter cleanly"
        );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let schemeless = format!("127.0.0.1:{}", addr.port());
        std::env::set_var(opentelemetry_otlp::OTEL_EXPORTER_OTLP_ENDPOINT, &schemeless);

        let mut exporter = build_otlp_span_exporter(&schemeless).unwrap();
        let accept_task = tokio::spawn(async move {
            match tokio::time::timeout(Duration::from_secs(2), listener.accept()).await {
                Ok(Ok((sock, _))) => {
                    drop(sock);
                    true
                }
                _ => false,
            }
        });

        let export_res = exporter.export(vec![]).await;
        let accepted = accept_task.await.unwrap();
        let err_str = match &export_res {
            Ok(()) => String::new(),
            Err(e) => format!("{e:?}"),
        };
        assert!(
            !err_str.contains("InvalidUri"),
            "exporter hit InvalidUri from schemeless OTEL_EXPORTER_OTLP_ENDPOINT: {err_str}"
        );
        assert!(
            accepted,
            "exporter did not connect to normalized http://{schemeless} (export_res={export_res:?})"
        );
    }
}
