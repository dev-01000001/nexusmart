use std::collections::HashSet;
use std::env;
use std::fmt;

use crate::telemetry::{mask_secret, redact_url};

pub const DEV_DEFAULT_API_TOKEN: &str = "dev-only-aiops-api-token";
pub const MIN_PROD_TOKEN_LEN: usize = 16;
pub const DEFAULT_BASELINE_DAYS: u32 = 3;
pub const DEFAULT_GRAFANA_URL: &str = "http://localhost:3400";

pub const DEFAULT_MONITORED_SERVICES: &[&str] = &[
    "gateway",
    "user",
    "product",
    "cart",
    "promotion",
    "order",
    "payment",
    "shipping",
    "notification",
    "search",
    "chat",
    "assistant",
];

#[derive(Clone, PartialEq, Eq)]
pub enum LlmMode {
    Mock,
    Anthropic,
}

impl fmt::Debug for LlmMode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Mock => write!(f, "mock"),
            Self::Anthropic => write!(f, "anthropic"),
        }
    }
}

#[derive(Clone, PartialEq, Eq)]
pub enum AdapterKind {
    Docker,
    Kubernetes,
}

impl fmt::Debug for AdapterKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Docker => write!(f, "docker"),
            Self::Kubernetes => write!(f, "kubernetes"),
        }
    }
}

#[derive(Clone)]
pub struct Config {
    pub app_env: String,
    pub api_token: String,
    pub alert_webhook_token: String,

    pub service_name: String,
    pub http_port: u16,
    pub database_url: Option<String>,
    pub prometheus_url: String,
    pub alertmanager_url: Option<String>,
    pub loki_url: String,
    pub tempo_url: String,
    pub grafana_url: Option<String>,
    pub nats_monitor_url: Option<String>,
    pub postgres_tcp_addr: Option<String>,
    pub redis_tcp_addr: Option<String>,
    pub telegram_webhook_url: Option<String>,
    pub otel_endpoint: Option<String>,

    pub poll_interval_secs: u64,
    pub baseline_days: u32,
    pub monitored_services: Vec<String>,
    pub zscore_threshold: f64,
    pub ewma_alpha: f64,
    pub ewma_dev_threshold: f64,
    pub rolling_window: usize,
    pub warmup_samples: usize,
    pub ignore_initially_down: bool,
    pub http_timeout_secs: u64,

    pub llm_mode: LlmMode,
    pub llm_model: String,
    pub anthropic_api_key: Option<String>,
    pub anthropic_base_url: String,
    pub llm_daily_max_calls: u32,
    pub llm_daily_budget_usd: f64,
    pub llm_cache_ttl_secs: u64,

    pub dry_run: bool,
    pub auto_remediate: bool,
    pub adapter_kind: AdapterKind,
    pub allowed_services: HashSet<String>,
    pub max_actions_per_hour: u32,
    pub max_global_actions_per_hour: u32,

    pub docker_socket: String,
    pub docker_host: Option<String>,
    pub docker_swarm_mode: bool,

    pub kube_api_url: String,
    pub kube_token: Option<String>,
    pub kube_namespace: String,
}

impl fmt::Debug for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Config")
            .field("app_env", &self.app_env)
            .field("api_token", &mask_secret(&self.api_token))
            .field(
                "alert_webhook_token",
                &mask_secret(&self.alert_webhook_token),
            )
            .field("service_name", &self.service_name)
            .field("http_port", &self.http_port)
            .field(
                "database_url",
                &self.database_url.as_deref().map(redact_url),
            )
            .field("prometheus_url", &redact_url(&self.prometheus_url))
            .field(
                "alertmanager_url",
                &self.alertmanager_url.as_deref().map(redact_url),
            )
            .field("loki_url", &redact_url(&self.loki_url))
            .field("tempo_url", &redact_url(&self.tempo_url))
            .field("grafana_url", &self.grafana_url.as_deref().map(redact_url))
            .field(
                "nats_monitor_url",
                &self.nats_monitor_url.as_deref().map(redact_url),
            )
            .field(
                "postgres_tcp_addr",
                &self.postgres_tcp_addr.as_deref().map(redact_url),
            )
            .field(
                "redis_tcp_addr",
                &self.redis_tcp_addr.as_deref().map(redact_url),
            )
            .field(
                "telegram_webhook_url",
                &self.telegram_webhook_url.as_deref().map(redact_url),
            )
            .field(
                "otel_endpoint",
                &self.otel_endpoint.as_deref().map(redact_url),
            )
            .field("poll_interval_secs", &self.poll_interval_secs)
            .field("baseline_days", &self.baseline_days)
            .field("monitored_services", &self.monitored_services)
            .field("zscore_threshold", &self.zscore_threshold)
            .field("ewma_alpha", &self.ewma_alpha)
            .field("ewma_dev_threshold", &self.ewma_dev_threshold)
            .field("rolling_window", &self.rolling_window)
            .field("warmup_samples", &self.warmup_samples)
            .field("ignore_initially_down", &self.ignore_initially_down)
            .field("http_timeout_secs", &self.http_timeout_secs)
            .field("llm_mode", &self.llm_mode)
            .field("llm_model", &self.llm_model)
            .field(
                "anthropic_api_key",
                &self.anthropic_api_key.as_deref().map(mask_secret),
            )
            .field("anthropic_base_url", &redact_url(&self.anthropic_base_url))
            .field("llm_daily_max_calls", &self.llm_daily_max_calls)
            .field("llm_daily_budget_usd", &self.llm_daily_budget_usd)
            .field("llm_cache_ttl_secs", &self.llm_cache_ttl_secs)
            .field("dry_run", &self.dry_run)
            .field("auto_remediate", &self.auto_remediate)
            .field("adapter_kind", &self.adapter_kind)
            .field("allowed_services", &self.allowed_services)
            .field("max_actions_per_hour", &self.max_actions_per_hour)
            .field(
                "max_global_actions_per_hour",
                &self.max_global_actions_per_hour,
            )
            .field("docker_socket", &self.docker_socket)
            .field("docker_host", &self.docker_host.as_deref().map(redact_url))
            .field("docker_swarm_mode", &self.docker_swarm_mode)
            .field("kube_api_url", &redact_url(&self.kube_api_url))
            .field("kube_token", &self.kube_token.as_deref().map(mask_secret))
            .field("kube_namespace", &self.kube_namespace)
            .finish()
    }
}

impl Default for Config {
    fn default() -> Self {
        let services: Vec<String> = DEFAULT_MONITORED_SERVICES
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        let allowed_services: HashSet<String> = services.iter().cloned().collect();
        Self {
            app_env: "development".to_string(),
            api_token: DEV_DEFAULT_API_TOKEN.to_string(),
            alert_webhook_token: DEV_DEFAULT_API_TOKEN.to_string(),

            service_name: "aiops".to_string(),
            http_port: 8092,
            database_url: None,
            prometheus_url: "http://prometheus:9090".to_string(),
            alertmanager_url: None,
            loki_url: "http://loki:3100".to_string(),
            tempo_url: "http://tempo:3200".to_string(),
            grafana_url: None,
            nats_monitor_url: Some("http://nats:8222/healthz".to_string()),
            postgres_tcp_addr: None,
            redis_tcp_addr: None,
            telegram_webhook_url: Some("http://telegram-relay:8099/webhook".to_string()),
            otel_endpoint: None,

            poll_interval_secs: 10,
            baseline_days: DEFAULT_BASELINE_DAYS,
            monitored_services: services,
            zscore_threshold: 3.0,
            ewma_alpha: 0.3,
            ewma_dev_threshold: 2.5,
            rolling_window: 60,
            warmup_samples: 3,
            ignore_initially_down: true,
            http_timeout_secs: 5,

            llm_mode: LlmMode::Mock,
            llm_model: "claude-opus-5-5".to_string(),
            anthropic_api_key: None,
            anthropic_base_url: "https://api.anthropic.com".to_string(),
            llm_daily_max_calls: 100,
            llm_daily_budget_usd: 5.0,
            llm_cache_ttl_secs: 300,

            dry_run: true,
            auto_remediate: false,
            adapter_kind: AdapterKind::Docker,
            allowed_services,
            max_actions_per_hour: 3,
            max_global_actions_per_hour: 9,

            docker_socket: "/var/run/docker.sock".to_string(),
            docker_host: None,
            docker_swarm_mode: false,

            kube_api_url: "https://kubernetes.default.svc".to_string(),
            kube_token: None,
            kube_namespace: "default".to_string(),
        }
    }
}

impl Config {
    pub fn is_production(&self) -> bool {
        matches!(
            self.app_env.trim().to_ascii_lowercase().as_str(),
            "production" | "prod"
        )
    }

    pub fn effective_alert_webhook_token(&self) -> &str {
        let tok = self.alert_webhook_token.trim();
        if !tok.is_empty() {
            tok
        } else {
            self.api_token.trim()
        }
    }

    /// Validates security-critical configuration invariants at startup.
    pub fn validate(&self) -> Result<(), String> {
        if self.is_production() {
            validate_prod_token("AIOPS_API_TOKEN", &self.api_token)?;
            let webhook_tok = self.effective_alert_webhook_token();
            validate_prod_token("AIOPS_ALERT_WEBHOOK_TOKEN", webhook_tok)?;
        }
        Ok(())
    }

    pub fn from_env() -> Self {
        let mut cfg = Self::default();

        if let Some(v) = env_non_empty("APP_ENV") {
            cfg.app_env = v.to_ascii_lowercase();
        }
        if let Some(v) = env_non_empty("AIOPS_API_TOKEN") {
            cfg.api_token = v;
        } else if cfg.is_production() {
            cfg.api_token = String::new();
        } else {
            cfg.api_token = DEV_DEFAULT_API_TOKEN.to_string();
        }
        if let Some(v) = env_non_empty("AIOPS_ALERT_WEBHOOK_TOKEN") {
            cfg.alert_webhook_token = v;
        } else {
            cfg.alert_webhook_token = cfg.api_token.clone();
        }

        if let Some(v) = env_non_empty("SERVICE_NAME") {
            cfg.service_name = v;
        }
        if let Some(v) = env_non_empty("AIOPS_HTTP_PORT").or_else(|| env_non_empty("HTTP_PORT")) {
            if let Ok(port) = v.parse() {
                cfg.http_port = port;
            }
        }
        cfg.database_url = env_non_empty("AIOPS_DATABASE_URL");
        if let Some(v) = env_non_empty("PROMETHEUS_URL") {
            cfg.prometheus_url = v.trim_end_matches('/').to_string();
        }
        cfg.alertmanager_url = match env::var("ALERTMANAGER_URL") {
            Ok(v) => {
                let trimmed = v.trim();
                if trimmed.is_empty() {
                    None
                } else {
                    Some(trimmed.trim_end_matches('/').to_string())
                }
            }
            Err(_) => Some("http://alertmanager:9093".to_string()),
        };
        if let Some(v) = env_non_empty("LOKI_URL") {
            cfg.loki_url = v.trim_end_matches('/').to_string();
        }
        if let Some(v) = env_non_empty("TEMPO_URL") {
            cfg.tempo_url = v.trim_end_matches('/').to_string();
        }
        cfg.grafana_url = match env::var("GRAFANA_URL") {
            Ok(v) => {
                let trimmed = v.trim();
                if trimmed.is_empty() {
                    None
                } else {
                    Some(trimmed.trim_end_matches('/').to_string())
                }
            }
            Err(_) => Some(DEFAULT_GRAFANA_URL.to_string()),
        };
        if let Ok(v) = env::var("NATS_MONITOR_URL") {
            let trimmed = v.trim();
            cfg.nats_monitor_url = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            };
        }
        cfg.postgres_tcp_addr = env_non_empty("POSTGRES_TCP_ADDR");
        cfg.redis_tcp_addr = env_non_empty("REDIS_TCP_ADDR");
        if let Ok(v) = env::var("TELEGRAM_WEBHOOK_URL").or_else(|_| env::var("TELEGRAM_RELAY_URL"))
        {
            let trimmed = v.trim();
            cfg.telegram_webhook_url = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            };
        }
        cfg.otel_endpoint = env_non_empty("OTEL_EXPORTER_OTLP_ENDPOINT");

        if let Some(v) = env_parse::<u64>("AIOPS_POLL_INTERVAL_SECS") {
            cfg.poll_interval_secs = v.max(1);
        }
        if let Some(v) = env_parse::<u32>("AIOPS_BASELINE_DAYS") {
            cfg.baseline_days = v.min(30);
        }
        if let Some(v) = env_non_empty("AIOPS_MONITORED_SERVICES") {
            let list = parse_csv(&v);
            if !list.is_empty() {
                cfg.monitored_services = list;
            }
        }
        if let Some(v) = env_parse::<f64>("AIOPS_ZSCORE_THRESHOLD") {
            if v.is_finite() && v > 0.0 {
                cfg.zscore_threshold = v;
            }
        }
        if let Some(v) = env_parse::<f64>("AIOPS_EWMA_ALPHA") {
            if v.is_finite() && v > 0.0 && v <= 1.0 {
                cfg.ewma_alpha = v;
            }
        }
        if let Some(v) = env_parse::<f64>("AIOPS_EWMA_DEV_THRESHOLD") {
            if v.is_finite() && v > 0.0 {
                cfg.ewma_dev_threshold = v;
            }
        }
        if let Some(v) = env_parse::<usize>("AIOPS_ROLLING_WINDOW") {
            cfg.rolling_window = v.clamp(5, 1000);
        }
        if let Some(v) = env_parse::<usize>("AIOPS_WARMUP_SAMPLES") {
            cfg.warmup_samples = v.clamp(1, 30);
        }
        if let Some(v) = env_bool("AIOPS_IGNORE_INITIALLY_DOWN") {
            cfg.ignore_initially_down = v;
        }
        if let Some(v) = env_parse::<u64>("AIOPS_HTTP_TIMEOUT_SECS") {
            cfg.http_timeout_secs = v.clamp(1, 60);
        }

        if let Some(v) = env_non_empty("LLM_MODE") {
            cfg.llm_mode = match v.to_ascii_lowercase().as_str() {
                "anthropic" => LlmMode::Anthropic,
                _ => LlmMode::Mock,
            };
        }
        if let Some(v) = env_non_empty("LLM_MODEL") {
            cfg.llm_model = v;
        }
        cfg.anthropic_api_key = env_non_empty("ANTHROPIC_API_KEY");
        if let Some(v) = env_non_empty("ANTHROPIC_BASE_URL") {
            cfg.anthropic_base_url = v.trim_end_matches('/').to_string();
        }
        if let Some(v) = env_parse::<u32>("LLM_DAILY_MAX_CALLS") {
            cfg.llm_daily_max_calls = v;
        }
        if let Some(v) = env_parse::<f64>("LLM_DAILY_BUDGET_USD") {
            if v.is_finite() && v >= 0.0 {
                cfg.llm_daily_budget_usd = v;
            }
        }
        if let Some(v) = env_parse::<u64>("LLM_CACHE_TTL_SECS") {
            cfg.llm_cache_ttl_secs = v;
        }

        if let Some(v) = env_bool("AIOPS_DRY_RUN") {
            cfg.dry_run = v;
        }
        if let Some(v) = env_bool("AIOPS_AUTO_REMEDIATE") {
            cfg.auto_remediate = v;
        }
        if let Some(v) = env_non_empty("AIOPS_ADAPTER") {
            cfg.adapter_kind = match v.to_ascii_lowercase().as_str() {
                "kubernetes" | "k8s" => AdapterKind::Kubernetes,
                _ => AdapterKind::Docker,
            };
        }
        if let Some(v) = env_non_empty("AIOPS_ALLOWED_SERVICES") {
            cfg.allowed_services = parse_csv(&v).into_iter().collect();
        }
        if let Some(v) = env_parse::<u32>("AIOPS_MAX_ACTIONS_PER_HOUR") {
            cfg.max_actions_per_hour = v;
        }
        if let Some(v) = env_parse::<u32>("AIOPS_MAX_GLOBAL_ACTIONS_PER_HOUR") {
            cfg.max_global_actions_per_hour = v;
        } else {
            cfg.max_global_actions_per_hour = cfg.max_actions_per_hour.saturating_mul(3);
        }

        if let Some(v) = env_non_empty("DOCKER_SOCKET") {
            cfg.docker_socket = v;
        }
        cfg.docker_host = env_non_empty("DOCKER_HOST")
            .filter(|h| h.starts_with("http://") || h.starts_with("https://"))
            .map(|h| h.trim_end_matches('/').to_string());
        if let Some(v) = env_bool("DOCKER_SWARM_MODE") {
            cfg.docker_swarm_mode = v;
        }

        if let Some(v) = env_non_empty("KUBE_API_URL") {
            cfg.kube_api_url = v.trim_end_matches('/').to_string();
        }
        cfg.kube_token = env_non_empty("KUBE_TOKEN");
        if let Some(v) = env_non_empty("KUBE_NAMESPACE") {
            cfg.kube_namespace = v;
        }

        cfg
    }
}

fn env_non_empty(key: &str) -> Option<String> {
    env::var(key)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn env_parse<T: std::str::FromStr>(key: &str) -> Option<T> {
    env_non_empty(key).and_then(|s| s.parse::<T>().ok())
}

fn env_bool(key: &str) -> Option<bool> {
    env_non_empty(key).and_then(|s| match s.to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => Some(true),
        "0" | "false" | "no" | "off" => Some(false),
        _ => None,
    })
}

fn parse_csv(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn is_dev_default_token(token: &str) -> bool {
    let lower = token.trim().to_ascii_lowercase();
    lower == DEV_DEFAULT_API_TOKEN
        || lower.starts_with("dev-only-")
        || matches!(
            lower.as_str(),
            "changeme" | "change-me" | "dev-token" | "default" | "secret" | "test" | "password"
        )
}

fn validate_prod_token(name: &str, token: &str) -> Result<(), String> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return Err(format!("{name} must be configured when APP_ENV=production"));
    }
    if trimmed.chars().count() < MIN_PROD_TOKEN_LEN {
        return Err(format!(
            "{name} must be at least {MIN_PROD_TOKEN_LEN} characters when APP_ENV=production"
        ));
    }
    if is_dev_default_token(trimmed) {
        return Err(format!(
            "{name} must not use a development default value when APP_ENV=production"
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_config_validate_dev_vs_prod() {
        let dev_cfg = Config::default();
        assert!(!dev_cfg.is_production());
        assert_eq!(dev_cfg.api_token, DEV_DEFAULT_API_TOKEN);
        assert_eq!(dev_cfg.alert_webhook_token, DEV_DEFAULT_API_TOKEN);
        assert!(dev_cfg.validate().is_ok());

        // Production with empty token fails fast
        let prod_empty = Config {
            app_env: "production".to_string(),
            api_token: String::new(),
            alert_webhook_token: String::new(),
            ..Default::default()
        };
        assert!(prod_empty.validate().is_err());

        // Production with short token (< 16 chars) fails fast
        let prod_short = Config {
            app_env: "production".to_string(),
            api_token: "too-short-123".to_string(),
            alert_webhook_token: "too-short-123".to_string(),
            ..Default::default()
        };
        assert!(prod_short.validate().is_err());

        // Production with dev default token fails fast
        let prod_dev_default = Config {
            app_env: "production".to_string(),
            api_token: DEV_DEFAULT_API_TOKEN.to_string(),
            alert_webhook_token: DEV_DEFAULT_API_TOKEN.to_string(),
            ..Default::default()
        };
        assert!(prod_dev_default.validate().is_err());

        // Production with strong API token but leftover dev webhook token fails fast
        let prod_weak_webhook = Config {
            app_env: "production".to_string(),
            api_token: "prod-strong-random-token-9f8e7d6c".to_string(),
            ..Default::default()
        };
        assert!(prod_weak_webhook.validate().is_err());

        // Production with strong API token and matching/strong webhook token succeeds
        let prod_ok = Config {
            app_env: "production".to_string(),
            api_token: "prod-strong-random-token-9f8e7d6c".to_string(),
            alert_webhook_token: "prod-webhook-strong-token-1a2b3c4d".to_string(),
            ..Default::default()
        };
        assert!(prod_ok.validate().is_ok());

        // Empty alert_webhook_token falls back to validated api_token
        let prod_fallback = Config {
            app_env: "production".to_string(),
            api_token: "prod-strong-random-token-9f8e7d6c".to_string(),
            alert_webhook_token: String::new(),
            ..Default::default()
        };
        assert!(prod_fallback.validate().is_ok());
    }

    #[test]
    fn test_config_debug_scrubs_secrets_and_urls() {
        let cfg = Config {
            api_token: "super-secret-api-token-value".to_string(),
            alert_webhook_token: "super-secret-webhook-token-value".to_string(),
            database_url: Some(
                "postgres://aiops:SuperDbPass99@postgres:5432/aiops_db?sslmode=disable".to_string(),
            ),
            prometheus_url: "https://promuser:PromPass99@prometheus:9090/prom?token=leak1"
                .to_string(),
            loki_url: "https://lokiuser:LokiPass99@loki:3100?api_key=leak2".to_string(),
            tempo_url: "https://tempouser:TempoPass99@tempo:3200?sig=leak3".to_string(),
            telegram_webhook_url: Some(
                "https://api.telegram.org/bot123456789:AAH_SecretTelegramToken/sendMessage?chat_id=999"
                    .to_string(),
            ),
            anthropic_api_key: Some("sk-ant-api03-secretvalue".to_string()),
            kube_token: Some("k8s-secret-bearer-token".to_string()),
            ..Default::default()
        };

        let dbg = format!("{cfg:?}");
        for forbidden in [
            "super-secret-api-token-value",
            "super-secret-webhook-token-value",
            "SuperDbPass99",
            "PromPass99",
            "LokiPass99",
            "TempoPass99",
            "leak1",
            "leak2",
            "leak3",
            "AAH_SecretTelegramToken",
            "chat_id=999",
            "sk-ant-api03-secretvalue",
            "k8s-secret-bearer-token",
        ] {
            assert!(
                !dbg.contains(forbidden),
                "Config Debug output must not contain '{forbidden}': {dbg}"
            );
        }
        assert!(dbg.contains("/bot[REDACTED]/sendMessage"));
    }
}
