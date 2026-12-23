use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use chrono::Utc;
use thiserror::Error;
use tracing::{info, warn};
use uuid::Uuid;

use crate::adapter::{RuntimeAdapter, MAX_REPLICAS, MIN_REPLICAS};
use crate::config::Config;
use crate::metrics::Metrics;
use crate::models::{AuditEntry, RemediationRecord};

const RATE_WINDOW: Duration = Duration::from_secs(3600);
const MAX_AUDIT_ENTRIES: usize = 500;

#[derive(Debug, Error)]
pub enum RemediationPolicyError {
    #[error("blocked by allowlist: {0}")]
    BlockedAllowlist(String),
    #[error("invalid remediation input: {0}")]
    BlockedInvalidInput(String),
    #[error("incident already resolved: {0}")]
    BlockedIncidentResolved(String),
    #[error("blocked by hourly rate limit: {0}")]
    BlockedRateLimit(String),
    #[error("remediation execution failed: {0}")]
    ExecutionFailed(String),
}

#[derive(Default)]
struct RateLimitState {
    global: VecDeque<Instant>,
    per_service: HashMap<String, VecDeque<Instant>>,
}

impl RateLimitState {
    fn prune(queue: &mut VecDeque<Instant>, now: Instant) {
        while let Some(&front) = queue.front() {
            if now.saturating_duration_since(front) >= RATE_WINDOW {
                queue.pop_front();
            } else {
                break;
            }
        }
    }

    fn prune_all(&mut self, now: Instant) {
        Self::prune(&mut self.global, now);
        self.per_service.retain(|_, q| {
            Self::prune(q, now);
            !q.is_empty()
        });
    }

    fn check_and_record(
        &mut self,
        service: &str,
        per_service_limit: u32,
        global_limit: u32,
    ) -> Result<(), String> {
        let now = Instant::now();
        self.prune_all(now);

        let svc_limit = per_service_limit as usize;
        let glob_limit = global_limit as usize;
        let svc_count = self.per_service.get(service).map_or(0, VecDeque::len);

        if svc_count >= svc_limit {
            return Err(format!(
                "service '{service}' reached per-service hourly remediation limit ({svc_count}/{svc_limit})"
            ));
        }
        if self.global.len() >= glob_limit {
            return Err(format!(
                "global hourly remediation limit reached ({}/{glob_limit})",
                self.global.len()
            ));
        }

        self.per_service
            .entry(service.to_string())
            .or_default()
            .push_back(now);
        self.global.push_back(now);
        Ok(())
    }
}

pub struct Remediator {
    config: Config,
    adapter: Arc<dyn RuntimeAdapter>,
    metrics: Metrics,
    rate_state: Mutex<RateLimitState>,
    audit: RwLock<VecDeque<AuditEntry>>,
}

impl Remediator {
    pub fn new(config: Config, adapter: Arc<dyn RuntimeAdapter>, metrics: Metrics) -> Self {
        Self {
            config,
            adapter,
            metrics,
            rate_state: Mutex::new(RateLimitState::default()),
            audit: RwLock::new(VecDeque::new()),
        }
    }

    pub fn is_dry_run(&self) -> bool {
        self.config.dry_run
    }

    pub fn adapter_name(&self) -> &'static str {
        self.adapter.name()
    }

    #[allow(clippy::too_many_arguments)]
    pub fn record_audit_event(
        &self,
        event_type: &str,
        service: &str,
        action: Option<&str>,
        mode: Option<&str>,
        outcome: &str,
        detail: impl Into<String>,
        incident_id: Option<Uuid>,
    ) {
        let entry = AuditEntry {
            id: Uuid::new_v4(),
            timestamp: Utc::now(),
            event_type: event_type.to_string(),
            service: service.to_string(),
            action: action.map(|s| s.to_string()),
            mode: mode.map(|s| s.to_string()),
            outcome: outcome.to_string(),
            detail: detail.into(),
            incident_id,
        };
        let mut guard = self.audit.write().unwrap_or_else(|e| e.into_inner());
        if guard.len() >= MAX_AUDIT_ENTRIES {
            guard.pop_back();
        }
        guard.push_front(entry);
    }

    pub fn list_audit(&self, service: Option<&str>, outcome: Option<&str>) -> Vec<AuditEntry> {
        let guard = self.audit.read().unwrap_or_else(|e| e.into_inner());
        guard
            .iter()
            .filter(|e| service.is_none_or(|s| e.service == s))
            .filter(|e| outcome.is_none_or(|o| e.outcome == o))
            .cloned()
            .collect()
    }

    fn metric_labels<'a>(
        &self,
        normalized_service: &'a str,
        normalized_action: &'a str,
    ) -> (&'a str, &'a str) {
        let metric_service = if self.config.allowed_services.contains(normalized_service) {
            normalized_service
        } else {
            "__disallowed__"
        };
        let metric_action = if normalized_action == "restart" || normalized_action == "scale" {
            normalized_action
        } else {
            "__disallowed__"
        };
        (metric_service, metric_action)
    }

    /// Records a remediation policy rejection decided before runtime execution (e.g. scope/state checks)
    /// while preserving bounded Prometheus metric labels and the audit log.
    #[allow(clippy::too_many_arguments)]
    pub fn record_policy_rejection(
        &self,
        incident_id: Option<Uuid>,
        service: &str,
        action: &str,
        replicas: Option<u32>,
        outcome: &str,
        msg: &str,
    ) -> RemediationRecord {
        let mode = if self.config.dry_run {
            "dry_run"
        } else {
            "live"
        };
        let normalized_service = service.trim().to_ascii_lowercase();
        let normalized_action = action.trim().to_ascii_lowercase();
        let (metric_service, metric_action) =
            self.metric_labels(&normalized_service, &normalized_action);
        self.metrics
            .record_remediation(metric_service, metric_action, mode, outcome);
        self.record_audit_event(
            "remediation",
            &normalized_service,
            Some(&normalized_action),
            Some(mode),
            outcome,
            msg.to_string(),
            incident_id,
        );
        self.build_record(
            incident_id,
            &normalized_service,
            &normalized_action,
            replicas,
            mode,
            outcome,
            msg,
        )
    }

    /// Desired replica count of a service now. None when the runtime cannot tell.
    pub async fn replicas(&self, service: &str) -> Option<u32> {
        self.adapter.replicas(service).await
    }

    pub async fn remediate(
        &self,
        incident_id: Option<Uuid>,
        service: &str,
        action: &str,
        replicas: Option<u32>,
    ) -> (RemediationRecord, Result<(), RemediationPolicyError>) {
        let mode = if self.config.dry_run {
            "dry_run"
        } else {
            "live"
        };
        let normalized_action = action.trim().to_ascii_lowercase();
        let normalized_service = service.trim().to_ascii_lowercase();
        let (metric_service, metric_action) =
            self.metric_labels(&normalized_service, &normalized_action);

        // 1. Strict action allowlist
        if normalized_action != "restart" && normalized_action != "scale" {
            let msg = format!(
                "action '{action}' is not in remediation allowlist (allowed: restart, scale)"
            );
            warn!(service = "aiops", target = %normalized_service, action = %action, "remediation blocked by action allowlist");
            self.metrics.record_remediation(
                metric_service,
                metric_action,
                mode,
                "blocked_allowlist",
            );
            self.record_audit_event(
                "remediation",
                &normalized_service,
                Some(action),
                Some(mode),
                "blocked_allowlist",
                msg.clone(),
                incident_id,
            );
            let rec = self.build_record(
                incident_id,
                &normalized_service,
                action,
                replicas,
                mode,
                "blocked_allowlist",
                &msg,
            );
            return (rec, Err(RemediationPolicyError::BlockedAllowlist(msg)));
        }

        // 2. Strict service allowlist
        if !self.config.allowed_services.contains(&normalized_service) {
            let msg = format!("service '{normalized_service}' is not in remediation allowlist");
            warn!(service = "aiops", target = %normalized_service, action = %normalized_action, "remediation blocked by service allowlist");
            self.metrics.record_remediation(
                metric_service,
                metric_action,
                mode,
                "blocked_allowlist",
            );
            self.record_audit_event(
                "remediation",
                &normalized_service,
                Some(&normalized_action),
                Some(mode),
                "blocked_allowlist",
                msg.clone(),
                incident_id,
            );
            let rec = self.build_record(
                incident_id,
                &normalized_service,
                &normalized_action,
                replicas,
                mode,
                "blocked_allowlist",
                &msg,
            );
            return (rec, Err(RemediationPolicyError::BlockedAllowlist(msg)));
        }

        // 3. Scale replica bounds check
        let target_replicas = if normalized_action == "scale" {
            let r = replicas.unwrap_or(0);
            if !(MIN_REPLICAS..=MAX_REPLICAS).contains(&r) {
                let msg = format!(
                    "scale replicas must be within {MIN_REPLICAS}..={MAX_REPLICAS}, got {r}"
                );
                self.metrics.record_remediation(
                    metric_service,
                    metric_action,
                    mode,
                    "blocked_invalid_input",
                );
                self.record_audit_event(
                    "remediation",
                    &normalized_service,
                    Some(&normalized_action),
                    Some(mode),
                    "blocked_invalid_input",
                    msg.clone(),
                    incident_id,
                );
                let rec = self.build_record(
                    incident_id,
                    &normalized_service,
                    &normalized_action,
                    replicas,
                    mode,
                    "blocked_invalid_input",
                    &msg,
                );
                return (rec, Err(RemediationPolicyError::BlockedInvalidInput(msg)));
            }
            Some(r)
        } else {
            None
        };

        // 4. Dry-run check (default true) — MUST NOT consume live hourly action slots
        if self.config.dry_run {
            let msg = match target_replicas {
                Some(r) => format!(
                    "dry-run: would scale '{normalized_service}' to {r} replicas via {} adapter",
                    self.adapter.name()
                ),
                None => format!(
                    "dry-run: would restart '{normalized_service}' via {} adapter",
                    self.adapter.name()
                ),
            };
            info!(
                service = "aiops",
                target = %normalized_service,
                action = %normalized_action,
                mode = "dry_run",
                adapter = self.adapter.name(),
                "{msg}"
            );
            self.metrics
                .record_remediation(metric_service, metric_action, mode, "ok");
            self.record_audit_event(
                "remediation",
                &normalized_service,
                Some(&normalized_action),
                Some(mode),
                "dry_run_skipped",
                msg.clone(),
                incident_id,
            );
            let rec = self.build_record(
                incident_id,
                &normalized_service,
                &normalized_action,
                target_replicas,
                mode,
                "dry_run_skipped",
                &msg,
            );
            return (rec, Ok(()));
        }

        // 5. Sliding 1-hour rate limit (separate per-service + global limits, live actions only)
        let rate_check = {
            let mut guard = self.rate_state.lock().unwrap_or_else(|e| e.into_inner());
            guard.check_and_record(
                &normalized_service,
                self.config.max_actions_per_hour,
                self.config.max_global_actions_per_hour,
            )
        };
        if let Err(msg) = rate_check {
            warn!(service = "aiops", target = %normalized_service, action = %normalized_action, "remediation blocked by hourly rate limit");
            self.metrics.record_remediation(
                metric_service,
                metric_action,
                mode,
                "blocked_rate_limit",
            );
            self.record_audit_event(
                "remediation",
                &normalized_service,
                Some(&normalized_action),
                Some(mode),
                "blocked_rate_limit",
                msg.clone(),
                incident_id,
            );
            let rec = self.build_record(
                incident_id,
                &normalized_service,
                &normalized_action,
                target_replicas,
                mode,
                "blocked_rate_limit",
                &msg,
            );
            return (rec, Err(RemediationPolicyError::BlockedRateLimit(msg)));
        }

        // 6. Live execution via selected RuntimeAdapter
        let previous_replicas = match target_replicas {
            Some(_) => self.adapter.replicas(&normalized_service).await,
            None => None,
        };
        let exec_res = match normalized_action.as_str() {
            "restart" => self.adapter.restart(&normalized_service).await,
            "scale" => {
                self.adapter
                    .scale(&normalized_service, target_replicas.unwrap_or(2))
                    .await
            }
            _ => unreachable!(),
        };

        match exec_res {
            Ok(detail) => {
                info!(
                    service = "aiops",
                    target = %normalized_service,
                    action = %normalized_action,
                    mode = "live",
                    adapter = self.adapter.name(),
                    detail = %detail,
                    "remediation executed"
                );
                self.metrics
                    .record_remediation(metric_service, metric_action, mode, "ok");
                self.record_audit_event(
                    "remediation",
                    &normalized_service,
                    Some(&normalized_action),
                    Some(mode),
                    "executed",
                    detail.clone(),
                    incident_id,
                );
                let mut rec = self.build_record(
                    incident_id,
                    &normalized_service,
                    &normalized_action,
                    target_replicas,
                    mode,
                    "executed",
                    &detail,
                );
                rec.previous_replicas = previous_replicas;
                (rec, Ok(()))
            }
            Err(e) => {
                let detail = e.to_string();
                warn!(
                    service = "aiops",
                    target = %normalized_service,
                    action = %normalized_action,
                    mode = "live",
                    adapter = self.adapter.name(),
                    error = %detail,
                    "remediation execution failed"
                );
                self.metrics
                    .record_remediation(metric_service, metric_action, mode, "error");
                self.record_audit_event(
                    "remediation",
                    &normalized_service,
                    Some(&normalized_action),
                    Some(mode),
                    "failed",
                    detail.clone(),
                    incident_id,
                );
                let rec = self.build_record(
                    incident_id,
                    &normalized_service,
                    &normalized_action,
                    target_replicas,
                    mode,
                    "failed",
                    &detail,
                );
                (rec, Err(RemediationPolicyError::ExecutionFailed(detail)))
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn build_record(
        &self,
        incident_id: Option<Uuid>,
        service: &str,
        action: &str,
        replicas: Option<u32>,
        mode: &str,
        outcome: &str,
        message: &str,
    ) -> RemediationRecord {
        RemediationRecord {
            id: Uuid::new_v4(),
            incident_id,
            service: service.to_string(),
            action: action.to_string(),
            replicas,
            previous_replicas: None,
            mode: mode.to_string(),
            adapter: self.adapter.name().to_string(),
            outcome: outcome.to_string(),
            message: message.to_string(),
            executed_at: Utc::now(),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use async_trait::async_trait;

    use super::*;
    use crate::adapter::AdapterError;

    struct CountingAdapter {
        restarts: AtomicUsize,
        scales: AtomicUsize,
    }

    impl CountingAdapter {
        fn new() -> Self {
            Self {
                restarts: AtomicUsize::new(0),
                scales: AtomicUsize::new(0),
            }
        }
    }

    #[async_trait]
    impl RuntimeAdapter for CountingAdapter {
        fn name(&self) -> &'static str {
            "mock-counting"
        }

        async fn restart(&self, service: &str) -> Result<String, AdapterError> {
            self.restarts.fetch_add(1, Ordering::SeqCst);
            Ok(format!("restarted {service}"))
        }

        async fn scale(&self, service: &str, replicas: u32) -> Result<String, AdapterError> {
            self.scales.fetch_add(1, Ordering::SeqCst);
            Ok(format!("scaled {service} to {replicas}"))
        }
    }

    #[tokio::test]
    async fn test_allowlist_disallowed_labels_and_dry_run_does_not_consume_live_quota() {
        let cfg = Config::default();
        assert!(cfg.dry_run, "dry_run must default to true");
        let adapter = Arc::new(CountingAdapter::new());
        let metrics = Metrics::new();
        let rem = Remediator::new(cfg, adapter.clone(), metrics.clone());

        // Blocked actions (including high-cardinality attacker strings)
        for bad_action in [
            "drop_db",
            "exec",
            "rollback_migration",
            "arbitrary-cmd-9999",
        ] {
            let (rec, res) = rem.remediate(None, "order", bad_action, None).await;
            assert!(matches!(
                res,
                Err(RemediationPolicyError::BlockedAllowlist(_))
            ));
            assert_eq!(rec.outcome, "blocked_allowlist");
        }

        // Blocked services (including arbitrary attacker strings)
        for bad_svc in ["postgres", "nats", "redis", "attacker-svc-12345"] {
            let (rec, res) = rem.remediate(None, bad_svc, "restart", None).await;
            assert!(matches!(
                res,
                Err(RemediationPolicyError::BlockedAllowlist(_))
            ));
            assert_eq!(rec.outcome, "blocked_allowlist");
        }

        // Prometheus labels must map non-allowlisted service/action to "__disallowed__"
        let rendered = metrics.render_prometheus();
        assert!(!rendered.contains("arbitrary-cmd-9999"));
        assert!(!rendered.contains("attacker-svc-12345"));
        assert!(!rendered.contains(r#"action="drop_db""#));
        assert!(!rendered.contains(r#"service="postgres""#));
        assert!(rendered.contains(r#"action="__disallowed__""#));
        assert!(rendered.contains(r#"service="__disallowed__""#));

        // Dry-run does NOT consume live hourly action slots (even > max_actions_per_hour calls succeed)
        for _ in 0..5 {
            let (rec, res) = rem.remediate(None, "order", "restart", None).await;
            assert!(res.is_ok());
            assert_eq!(rec.mode, "dry_run");
            assert_eq!(rec.outcome, "dry_run_skipped");
        }
        assert_eq!(adapter.restarts.load(Ordering::SeqCst), 0);
        {
            let state = rem.rate_state.lock().unwrap_or_else(|e| e.into_inner());
            assert!(
                state.global.is_empty(),
                "dry_run must not consume global slots"
            );
            assert!(
                state.per_service.is_empty(),
                "dry_run must not consume per-service slots"
            );
        }

        // All attempts recorded in audit log
        let audit = rem.list_audit(None, None);
        assert_eq!(audit.len(), 13);
    }

    #[tokio::test]
    async fn test_live_rate_limit_separates_per_service_and_global_limits() {
        let cfg = Config {
            dry_run: false,
            max_actions_per_hour: 2,
            max_global_actions_per_hour: 3,
            ..Default::default()
        };
        let adapter = Arc::new(CountingAdapter::new());
        let rem = Remediator::new(cfg, adapter.clone(), Metrics::new());

        // 2 actions on 'order' succeed
        for _ in 0..2 {
            let (rec, res) = rem.remediate(None, "order", "restart", None).await;
            assert!(res.is_ok());
            assert_eq!(rec.outcome, "executed");
        }

        // 3rd action on 'order' hits per-service limit (2/2), NOT global (2/3)
        let (rec, res) = rem.remediate(None, "order", "restart", None).await;
        match res {
            Err(RemediationPolicyError::BlockedRateLimit(msg)) => {
                assert!(
                    msg.contains("per-service"),
                    "expected per-service limit error: {msg}"
                );
            }
            other => panic!("expected BlockedRateLimit, got {other:?}"),
        }
        assert_eq!(rec.outcome, "blocked_rate_limit");

        // Another service ('payment') still has per-service quota (0/2) and global quota (2/3)
        let (rec, res) = rem.remediate(None, "payment", "restart", None).await;
        assert!(res.is_ok());
        assert_eq!(rec.outcome, "executed");

        // Next action on 'payment' (1/2) hits global limit (3/3)
        let (rec, res) = rem.remediate(None, "payment", "restart", None).await;
        match res {
            Err(RemediationPolicyError::BlockedRateLimit(msg)) => {
                assert!(msg.contains("global"), "expected global limit error: {msg}");
            }
            other => panic!("expected BlockedRateLimit, got {other:?}"),
        }
        assert_eq!(rec.outcome, "blocked_rate_limit");
        assert_eq!(adapter.restarts.load(Ordering::SeqCst), 3);
    }
}
