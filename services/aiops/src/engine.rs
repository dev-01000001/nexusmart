use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use tokio::sync::{watch, Mutex as AsyncMutex};
use tracing::{info, info_span, warn, Instrument};
use uuid::Uuid;

use crate::adapter::build_runtime_adapter;
use crate::config::Config;
use crate::context::{
    build_grafana_explore_links, redact_deploy_record, redact_pii_and_secrets, ContextCollector,
};
use crate::detector::{
    BaselineLoadReport, Detector, PollSnapshot, METRIC_DEPENDENCY_UP, METRIC_ERROR_RATE,
    METRIC_HTTP_503_RATE, METRIC_LATENCY_P95, METRIC_SERVICE_UP,
};
use crate::http_client::ResilientHttpClient;
use crate::llm::{
    build_llm_provider, build_telegram_action_payload, build_telegram_alert_payload,
    notify_telegram_async, LlmError, LlmProvider, RcaRequest,
};
use crate::metrics::Metrics;
use crate::models::{
    AlertmanagerWebhook, AnomalySignal, AuditEntry, CorrelatedAlert, DeployRecord, GatheredContext,
    Incident, IncidentStatus, MaintenanceWindow, RcaAccuracyReport, RcaResult, RemediationRecord,
    ScanResult,
};
use crate::remediator::{RemediationPolicyError, Remediator};
use crate::store::AiopsStore;

pub const MIN_MAINTENANCE_DURATION_MINUTES: i64 = 1;
pub const MAX_MAINTENANCE_DURATION_MINUTES: i64 = 43_200;
pub const DEFAULT_RCA_ACCURACY_DAYS: i64 = 30;

const MAX_CORRELATED_ALERTS_PER_INCIDENT: usize = 100;
const MAX_REMEDIATIONS_PER_INCIDENT: usize = 50;
const MAX_ANOMALIES_PER_INCIDENT: usize = 100;
const MIN_AUTO_SCALE_REPLICAS: u32 = 2;
const HEALTHY_POLLS_TO_RESOLVE: u32 = 2;
/// A symptom that comes back within this time is flapping and sends no new message ...
const FLAPPING_MINUTES: i64 = 30;
/// ... unless the new incident lasts this long: a service that stays down must not stay silent.
const LASTING_MINUTES: i64 = 10;

/// What the owner was told. In memory: after a restart of aiops the worst case is one repeated message.
#[derive(Default)]
struct Notices {
    sent: HashMap<String, DateTime<Utc>>,
    muted: HashSet<Uuid>,
}

#[derive(Clone)]
pub struct AiopsEngine {
    pub config: Config,
    pub metrics: Metrics,
    http: ResilientHttpClient,
    detector: Arc<AsyncMutex<Detector>>,
    collector: ContextCollector,
    llm: Arc<dyn LlmProvider>,
    remediator: Arc<Remediator>,
    store: AiopsStore,
    notices: Arc<Mutex<Notices>>,
}

impl AiopsEngine {
    pub fn new(config: Config, metrics: Metrics) -> Self {
        Self::with_store(config, metrics, AiopsStore::in_memory())
    }

    pub fn with_store(config: Config, metrics: Metrics, store: AiopsStore) -> Self {
        let http = ResilientHttpClient::new(Duration::from_secs(config.http_timeout_secs));
        let llm = build_llm_provider(&config);
        let adapter = build_runtime_adapter(&config, http.clone());
        Self::with_components_and_store(config, metrics, http, llm, adapter, store)
    }

    /// Initializes the engine with PostgreSQL persistence when `AIOPS_DATABASE_URL` is set,
    /// or falls back to volatile RAM-only mode with a warning when unset/empty.
    pub async fn connect(config: Config, metrics: Metrics) -> anyhow::Result<Self> {
        let store = match config.database_url.as_deref() {
            Some(db_url) => {
                let s = AiopsStore::connect_postgres(db_url).await?;
                info!(
                    service = "aiops",
                    "connected to aiops_db and applied SQLx migrations"
                );
                s
            }
            None => {
                warn!(
                    service = "aiops",
                    "AIOPS_DATABASE_URL is empty; running in RAM-only mode (incidents, RCA feedback, deploys, and maintenance windows will not persist across restarts)"
                );
                AiopsStore::in_memory()
            }
        };
        let engine = Self::with_store(config, metrics, store);
        engine.refresh_open_incidents_metric().await;
        Ok(engine)
    }

    pub fn with_components(
        config: Config,
        metrics: Metrics,
        http: ResilientHttpClient,
        llm: Arc<dyn LlmProvider>,
        adapter: Arc<dyn crate::adapter::RuntimeAdapter>,
    ) -> Self {
        Self::with_components_and_store(
            config,
            metrics,
            http,
            llm,
            adapter,
            AiopsStore::in_memory(),
        )
    }

    pub fn with_components_and_store(
        config: Config,
        metrics: Metrics,
        http: ResilientHttpClient,
        llm: Arc<dyn LlmProvider>,
        adapter: Arc<dyn crate::adapter::RuntimeAdapter>,
        store: AiopsStore,
    ) -> Self {
        let detector = Detector::new(config.clone(), http.clone(), metrics.clone());
        let collector = ContextCollector::new(config.clone(), http.clone());
        let remediator = Arc::new(Remediator::new(config.clone(), adapter, metrics.clone()));

        Self {
            config,
            metrics,
            http,
            detector: Arc::new(AsyncMutex::new(detector)),
            collector,
            llm,
            remediator,
            store,
            notices: Arc::default(),
        }
    }

    pub fn is_persistent(&self) -> bool {
        self.store.is_persistent()
    }

    pub async fn shutdown(&self) {
        self.store.close().await;
    }

    /// Loads multi-day historical baseline from Prometheus `query_range` at startup.
    pub async fn load_baseline(&self) -> BaselineLoadReport {
        let mut det = self.detector.lock().await;
        det.load_baseline().await
    }

    pub async fn check_ready(&self) -> Result<(), String> {
        self.store.ping().await?;
        let det = self.detector.lock().await;
        det.check_prometheus_ready().await
    }

    /// Runs the periodic background polling loop until shutdown is signaled.
    pub async fn run_background_poller(self, mut shutdown: watch::Receiver<bool>) {
        let interval_secs = self.config.poll_interval_secs.max(1);
        info!(
            service = "aiops",
            poll_interval_secs = interval_secs,
            "starting AIOps background anomaly detector loop"
        );
        let mut ticker = tokio::time::interval(Duration::from_secs(interval_secs));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

        loop {
            tokio::select! {
                _ = ticker.tick() => {
                    let span = info_span!("aiops_poll_cycle", service = "aiops");
                    let _ = self.scan_once().instrument(span).await;
                }
                _ = shutdown.changed() => {
                    if *shutdown.borrow() {
                        info!(service = "aiops", "stopping AIOps background poller");
                        break;
                    }
                }
            }
        }
    }

    /// Runs a single poll + anomaly detection + context gathering + RCA + auto-resolve cycle.
    pub async fn scan_once(&self) -> ScanResult {
        let scanned_at = Utc::now();
        let snapshot = {
            let mut det = self.detector.lock().await;
            det.poll_once().await
        };

        let raw_anomaly_count = snapshot.anomalies.len();
        let mut touched_ids: Vec<Uuid> = Vec::new();
        let mut active_services: HashSet<String> = HashSet::new();

        // Filter maintenance-suppressed services
        let mut filtered_anomalies: Vec<AnomalySignal> = Vec::new();
        let mut suppressed_services: HashSet<String> = HashSet::new();
        for sig in &snapshot.anomalies {
            if self.is_in_maintenance(&sig.service).await {
                if suppressed_services.insert(sig.service.clone()) {
                    self.remediator.record_audit_event(
                        "maintenance_suppressed",
                        &sig.service,
                        None,
                        None,
                        "suppressed",
                        format!(
                            "suppressed anomaly {}={:.4} during maintenance window",
                            sig.metric, sig.value
                        ),
                        None,
                    );
                }
                continue;
            }
            filtered_anomalies.push(sig.clone());
        }

        // Correlate anomalies into root-cause candidate buckets
        let buckets = correlate_anomalies(&filtered_anomalies);
        let all_deploys = self.list_deploys(None).await;

        for (bucket_svc, signals) in buckets {
            active_services.insert(bucket_svc.clone());
            let mut metrics_snap = snapshot
                .service_metrics
                .get(&bucket_svc)
                .cloned()
                .unwrap_or_default();
            for sig in &signals {
                metrics_snap
                    .entry(format!("{}.{}", sig.service, sig.metric))
                    .or_insert(sig.value);
                if sig.service == bucket_svc {
                    metrics_snap.insert(sig.metric.clone(), sig.value);
                }
            }

            // Check if an open incident already exists for this bucket service
            let existing = self.find_open_incident_for(&bucket_svc, &signals).await;
            if let Some((existing_id, needs_reanalysis)) = existing {
                if needs_reanalysis {
                    let context = self
                        .collector
                        .gather(
                            &bucket_svc,
                            &all_deploys,
                            snapshot.dependencies.clone(),
                            snapshot.service_up.clone(),
                        )
                        .await;
                    let rca_req = RcaRequest {
                        service: bucket_svc.clone(),
                        anomalies: signals.clone(),
                        metrics_snapshot: metrics_snap.clone(),
                        context: context.clone(),
                    };
                    let rca_eval = self.run_rca(&rca_req).await;
                    if let Some(mut inc) = self.store.get_incident(existing_id).await {
                        inc.updated_at = scanned_at;
                        inc.healthy_polls = 0;
                        inc.anomalies = signals;
                        inc.metrics_snapshot.extend(metrics_snap);
                        inc.context = context;
                        match rca_eval {
                            Ok(rca) => {
                                inc.root_cause_service = rca.root_cause_service.clone();
                                inc.category = rca.category.clone();
                                inc.rca = Some(rca);
                                inc.rca_error = None;
                            }
                            Err(err) => {
                                inc.rca_error = Some(err);
                            }
                        }
                        active_services.insert(inc.root_cause_service.clone());
                        self.store.save_incident(&inc).await;
                    }
                } else if let Some(mut inc) = self.store.get_incident(existing_id).await {
                    inc.updated_at = scanned_at;
                    inc.healthy_polls = 0;
                    inc.anomalies = signals;
                    inc.metrics_snapshot.extend(metrics_snap);
                    active_services.insert(inc.root_cause_service.clone());
                    self.store.save_incident(&inc).await;
                }
                if self.notices().muted.contains(&existing_id) {
                    if let Some(inc) = self.store.get_incident(existing_id).await {
                        self.announce_incident(&inc, &[]).await;
                    }
                }
                touched_ids.push(existing_id);
                continue;
            }

            // Gather full context + run RCA for new incident
            let context = self
                .collector
                .gather(
                    &bucket_svc,
                    &all_deploys,
                    snapshot.dependencies.clone(),
                    snapshot.service_up.clone(),
                )
                .await;
            let rca_req = RcaRequest {
                service: bucket_svc.clone(),
                anomalies: signals.clone(),
                metrics_snapshot: metrics_snap.clone(),
                context: context.clone(),
            };

            let (rca_opt, rca_err, root_cause_service, category) =
                match self.run_rca(&rca_req).await {
                    Ok(rca) => {
                        let rc_svc = rca.root_cause_service.clone();
                        let cat = rca.category.clone();
                        (Some(rca), None, rc_svc, cat)
                    }
                    Err(err) => (None, Some(err), bucket_svc.clone(), "rca_error".to_string()),
                };

            active_services.insert(root_cause_service.clone());

            // Secondary deduplication if RCA resolved to a root_cause_service that already has an open incident
            if let Some((dedup_id, _)) = self
                .find_open_incident_for(&root_cause_service, &signals)
                .await
            {
                if let Some(mut inc) = self.store.get_incident(dedup_id).await {
                    inc.updated_at = scanned_at;
                    inc.healthy_polls = 0;
                    for s in signals {
                        if !inc
                            .anomalies
                            .iter()
                            .any(|e| e.service == s.service && e.metric == s.metric)
                        {
                            push_bounded(&mut inc.anomalies, s, MAX_ANOMALIES_PER_INCIDENT);
                        }
                    }
                    inc.metrics_snapshot.extend(metrics_snap);
                    self.store.save_incident(&inc).await;
                }
                touched_ids.push(dedup_id);
                continue;
            }

            let incident_id = Uuid::new_v4();
            let auto_action = if self.config.auto_remediate {
                rca_opt
                    .as_ref()
                    .and_then(|r| r.recommended_action.as_ref())
                    .filter(|a| a.auto_executable)
                    .cloned()
            } else {
                None
            };

            let mut incident = Incident {
                id: incident_id,
                service: bucket_svc.clone(),
                root_cause_service: root_cause_service.clone(),
                category: category.clone(),
                status: IncidentStatus::Open,
                opened_at: scanned_at,
                updated_at: scanned_at,
                resolved_at: None,
                deploy_id: None,
                anomalies: signals,
                metrics_snapshot: metrics_snap,
                context,
                rca: rca_opt,
                rca_error: rca_err,
                feedback: Vec::new(),
                remediations: Vec::new(),
                correlated_alerts: Vec::new(),
                healthy_polls: 0,
            };

            if let Some(rec_act) = auto_action {
                let target_svc = rec_act.service.trim().to_ascii_lowercase();
                let target_action = rec_act.action.trim().to_ascii_lowercase();
                let in_scope = incident.service.eq_ignore_ascii_case(&target_svc)
                    || incident
                        .anomalies
                        .iter()
                        .any(|a| a.service.eq_ignore_ascii_case(&target_svc));
                let min_replicas = if in_scope && target_action == "scale" {
                    let current = self.remediator.replicas(&target_svc).await;
                    current.unwrap_or(0).max(MIN_AUTO_SCALE_REPLICAS)
                } else {
                    MIN_AUTO_SCALE_REPLICAS
                };

                if !in_scope {
                    let msg = format!(
                        "auto-remediation blocked: recommended service '{target_svc}' is outside incident '{incident_id}' affected service/anomalies ('{}')",
                        incident.service
                    );
                    warn!(
                        service = "aiops",
                        incident_id = %incident_id,
                        incident_service = %incident.service,
                        recommended_service = %target_svc,
                        "{msg}"
                    );
                    let record = self.remediator.record_policy_rejection(
                        Some(incident_id),
                        &target_svc,
                        &target_action,
                        rec_act.replicas,
                        "blocked_scope",
                        &msg,
                    );
                    push_bounded(
                        &mut incident.remediations,
                        record,
                        MAX_REMEDIATIONS_PER_INCIDENT,
                    );
                } else if target_action == "scale" && rec_act.replicas.unwrap_or(0) < min_replicas {
                    let msg = format!(
                        "auto-remediation blocked: automatic scale-down to {:?} replicas is forbidden without manual approval (minimum auto-scale replicas: {min_replicas})",
                        rec_act.replicas
                    );
                    warn!(
                        service = "aiops",
                        incident_id = %incident_id,
                        target_service = %target_svc,
                        replicas = ?rec_act.replicas,
                        "{msg}"
                    );
                    let record = self.remediator.record_policy_rejection(
                        Some(incident_id),
                        &target_svc,
                        &target_action,
                        rec_act.replicas,
                        "blocked_scale_down",
                        &msg,
                    );
                    push_bounded(
                        &mut incident.remediations,
                        record,
                        MAX_REMEDIATIONS_PER_INCIDENT,
                    );
                } else {
                    let (record, _) = self
                        .remediator
                        .remediate(
                            Some(incident_id),
                            &target_svc,
                            &target_action,
                            rec_act.replicas,
                        )
                        .await;
                    push_bounded(
                        &mut incident.remediations,
                        record,
                        MAX_REMEDIATIONS_PER_INCIDENT,
                    );
                }
            }

            info!(
                service = "aiops",
                incident_id = %incident.id,
                target_service = %incident.service,
                root_cause_service = %incident.root_cause_service,
                category = %incident.category,
                "opened new AIOps incident"
            );

            self.announce_incident(&incident, &incident.remediations)
                .await;
            self.store.save_incident(&incident).await;
            touched_ids.push(incident_id);
        }

        // Auto-resolve open incidents whose services remained healthy for 2 consecutive polls
        self.evaluate_auto_resolve(&snapshot, &active_services, scanned_at)
            .await;
        self.refresh_open_incidents_metric().await;

        let mut touched_incidents = Vec::with_capacity(touched_ids.len());
        for id in &touched_ids {
            if let Some(inc) = self.store.get_incident(*id).await {
                touched_incidents.push(inc);
            }
        }

        ScanResult {
            scanned_at,
            anomalies_detected: raw_anomaly_count,
            dependencies: snapshot.dependencies,
            incidents: touched_incidents,
        }
    }

    fn notices(&self) -> std::sync::MutexGuard<'_, Notices> {
        self.notices.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn is_news(&self, incident: &Incident) -> bool {
        let symptoms = incident
            .anomalies
            .iter()
            .map(|a| format!("{}|{}", a.service, a.metric));
        // A refusal matters too: aiops gave up and the owner has to act.
        let refusals = incident
            .remediations
            .iter()
            .filter(|r| r.outcome.starts_with("blocked_"))
            .map(|r| format!("{}|{}", incident.service, r.outcome));
        let keys: Vec<String> = symptoms.chain(refusals).collect();

        let now = incident.updated_at;
        let mut notices = self.notices();
        notices
            .sent
            .retain(|_, at| now - *at < ChronoDuration::minutes(FLAPPING_MINUTES));
        let news = now - incident.opened_at >= ChronoDuration::minutes(LASTING_MINUTES)
            || keys.iter().any(|k| !notices.sent.contains_key(k));
        if news {
            notices.sent.extend(keys.into_iter().map(|k| (k, now)));
        }
        news
    }

    /// Runs after the analysis (or its failure) and any automatic action. Sends one message about the incident
    /// and one per automatic action that really ran. A flapping incident is muted; scan_once offers it again while it stays open.
    async fn announce_incident(&self, incident: &Incident, auto_actions: &[RemediationRecord]) {
        let mut payloads = Vec::new();
        if self.is_news(incident) {
            let day_ago = incident.updated_at - ChronoDuration::hours(24);
            let earlier = self
                .store
                .list_incidents(Some(&incident.service), None)
                .await
                .iter()
                .filter(|i| i.id != incident.id && i.opened_at >= day_ago)
                .count();
            payloads.push(build_telegram_alert_payload(incident, earlier));
        }
        let ran = auto_actions
            .iter()
            .filter(|r| r.mode == "live" && matches!(r.outcome.as_str(), "executed" | "failed"));
        payloads.extend(ran.map(|r| build_telegram_action_payload(incident, r)));

        if payloads.is_empty() {
            self.notices().muted.insert(incident.id);
        } else {
            self.notices().muted.remove(&incident.id);
        }
        notify_telegram_async(self.config.telegram_webhook_url.clone(), payloads);
    }

    async fn announce_resolved(&self, incident: &Incident) {
        let muted = self.notices().muted.remove(&incident.id);
        if self.is_in_maintenance(&incident.service).await {
            // Closed because its signals are suppressed, not because it is over. If it comes back, that is news.
            self.notices().sent.clear();
        } else if !muted {
            notify_telegram_async(
                self.config.telegram_webhook_url.clone(),
                vec![build_telegram_alert_payload(incident, 0)],
            );
        }
    }

    async fn run_rca(&self, req: &RcaRequest) -> Result<RcaResult, String> {
        let mode = self.llm.mode();
        match self.llm.analyze(req).await {
            Ok(mut outcome) => {
                self.metrics.record_llm_call(mode, outcome.cached, "ok");
                let target_svc = if outcome.result.root_cause_service.trim().is_empty() {
                    req.service.as_str()
                } else {
                    outcome.result.root_cause_service.as_str()
                };
                let (loki_url, tempo_url) = build_grafana_explore_links(
                    self.config.grafana_url.as_deref(),
                    target_svc,
                    Utc::now(),
                );
                outcome.result.loki_url = loki_url;
                outcome.result.tempo_url = tempo_url;
                Ok(outcome.result)
            }
            Err(LlmError::BudgetExceeded(msg)) => {
                self.metrics.record_llm_call(mode, false, "budget_exceeded");
                warn!(service = "aiops", mode, error = %msg, "LLM daily budget exceeded; preserving raw incident data");
                Err(format!("LLM budget exceeded: {msg}"))
            }
            Err(e) => {
                self.metrics.record_llm_call(mode, false, "error");
                warn!(service = "aiops", mode, error = %e, "LLM RCA failed; preserving raw incident data");
                Err(e.to_string())
            }
        }
    }

    async fn evaluate_auto_resolve(
        &self,
        snapshot: &PollSnapshot,
        active_services: &HashSet<String>,
        now: chrono::DateTime<Utc>,
    ) {
        // No data is not good health, and the owner is told when an incident is over.
        if !snapshot.prometheus_ok {
            return;
        }
        let open_incidents = self.store.list_open_incidents().await;
        for mut inc in open_incidents {
            if inc.status != IncidentStatus::Open {
                continue;
            }
            // Manually recorded bad-release incidents remain open for post-mortem tracking.
            if inc.deploy_id.is_some() && inc.anomalies.is_empty() {
                continue;
            }
            let still_anomalous = active_services.contains(&inc.service)
                || active_services.contains(&inc.root_cause_service);
            let dep_still_down = snapshot
                .dependencies
                .get(&inc.root_cause_service)
                .is_some_and(|up| !*up);
            let svc_still_down = snapshot
                .service_up
                .get(&inc.root_cause_service)
                .is_some_and(|up| !*up);

            let prev_polls = inc.healthy_polls;
            if still_anomalous || dep_still_down || svc_still_down {
                inc.healthy_polls = 0;
            } else {
                inc.healthy_polls = inc.healthy_polls.saturating_add(1);
                if inc.healthy_polls >= HEALTHY_POLLS_TO_RESOLVE {
                    inc.status = IncidentStatus::Resolved;
                    inc.resolved_at = Some(now);
                    inc.updated_at = now;
                    info!(
                        service = "aiops",
                        incident_id = %inc.id,
                        root_cause_service = %inc.root_cause_service,
                        "auto-resolved incident after consecutive healthy polls"
                    );
                }
            }
            if inc.healthy_polls != prev_polls || inc.status == IncidentStatus::Resolved {
                self.store.save_incident(&inc).await;
            }
            if inc.status == IncidentStatus::Resolved {
                self.announce_resolved(&inc).await;
            }
        }
    }

    async fn find_open_incident_for(
        &self,
        service: &str,
        incoming_signals: &[AnomalySignal],
    ) -> Option<(Uuid, bool)> {
        let open = self.store.list_open_incidents().await;
        open.into_iter()
            .find(|i| {
                i.status == IncidentStatus::Open
                    && i.deploy_id.is_none()
                    && (i.service == service || i.root_cause_service == service)
            })
            .map(|i| {
                let has_new_metric = incoming_signals.iter().any(|s| {
                    !i.anomalies
                        .iter()
                        .any(|e| e.service == s.service && e.metric == s.metric)
                });
                let needs_reanalysis = has_new_metric
                    || i.rca.is_none()
                    || i.rca.as_ref().is_some_and(|r| r.insufficient_data)
                    || i.category == "unknown"
                    || i.category == "rca_error";
                (i.id, needs_reanalysis)
            })
    }

    async fn refresh_open_incidents_metric(&self) {
        let open = self.store.count_open_incidents().await;
        self.metrics.set_open_incidents(open);
    }

    pub async fn list_incidents(
        &self,
        service: Option<&str>,
        status: Option<&str>,
    ) -> Vec<Incident> {
        self.store.list_incidents(service, status).await
    }

    pub async fn get_incident(&self, id: Uuid) -> Option<Incident> {
        self.store.get_incident(id).await
    }

    pub async fn submit_feedback(&self, id: Uuid, correct: bool, note: String) -> Option<Incident> {
        let clean_note = redact_pii_and_secrets(&note);
        let now = Utc::now();
        let updated = self
            .store
            .submit_feedback(id, correct, clean_note.clone(), now)
            .await?;

        self.remediator.record_audit_event(
            "rca_feedback",
            &updated.root_cause_service,
            None,
            None,
            if correct {
                "confirmed_correct"
            } else {
                "marked_incorrect"
            },
            clean_note,
            Some(id),
        );
        Some(updated)
    }

    pub async fn rca_accuracy(&self, window_days: i64, service: Option<&str>) -> RcaAccuracyReport {
        self.store
            .rca_accuracy(window_days, service, Utc::now())
            .await
    }

    pub async fn remediate_incident(
        &self,
        id: Uuid,
        service_override: Option<String>,
        action: &str,
        replicas: Option<u32>,
    ) -> Option<(RemediationRecord, Result<(), RemediationPolicyError>)> {
        let inc = self.store.get_incident(id).await?;
        let mut affected_services = HashSet::new();
        affected_services.insert(inc.service.trim().to_ascii_lowercase());
        affected_services.insert(inc.root_cause_service.trim().to_ascii_lowercase());
        for sig in &inc.anomalies {
            affected_services.insert(sig.service.trim().to_ascii_lowercase());
        }
        let inc_status = inc.status;
        let inc_root_cause = inc.root_cause_service.clone();

        if inc_status == IncidentStatus::Resolved {
            let target_svc = service_override
                .as_deref()
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| inc_root_cause.clone());
            let msg = format!("cannot remediate resolved incident '{id}'");
            let record = self.remediator.record_policy_rejection(
                Some(id),
                &target_svc,
                action,
                replicas,
                "blocked_incident_resolved",
                &msg,
            );
            return Some((
                record,
                Err(RemediationPolicyError::BlockedIncidentResolved(msg)),
            ));
        }

        let target_service = match service_override {
            Some(raw_svc) => {
                let normalized = raw_svc.trim().to_ascii_lowercase();
                if normalized.is_empty() {
                    let msg = "service override must not be empty".to_string();
                    let record = self.remediator.record_policy_rejection(
                        Some(id),
                        &inc_root_cause,
                        action,
                        replicas,
                        "blocked_invalid_input",
                        &msg,
                    );
                    return Some((
                        record,
                        Err(RemediationPolicyError::BlockedInvalidInput(msg)),
                    ));
                }
                if !self.config.allowed_services.contains(&normalized) {
                    let msg = format!("service '{normalized}' is not in remediation allowlist");
                    let record = self.remediator.record_policy_rejection(
                        Some(id),
                        &normalized,
                        action,
                        replicas,
                        "blocked_allowlist",
                        &msg,
                    );
                    return Some((record, Err(RemediationPolicyError::BlockedAllowlist(msg))));
                }
                if !affected_services.contains(&normalized) {
                    let msg = format!(
                        "service '{normalized}' is outside incident '{id}' affected services"
                    );
                    let record = self.remediator.record_policy_rejection(
                        Some(id),
                        &normalized,
                        action,
                        replicas,
                        "blocked_scope",
                        &msg,
                    );
                    return Some((record, Err(RemediationPolicyError::BlockedAllowlist(msg))));
                }
                normalized
            }
            None => inc_root_cause,
        };

        let (record, res) = self
            .remediator
            .remediate(Some(id), &target_service, action, replicas)
            .await;

        if let Some(mut latest) = self.store.get_incident(id).await {
            push_bounded(
                &mut latest.remediations,
                record.clone(),
                MAX_REMEDIATIONS_PER_INCIDENT,
            );
            latest.updated_at = Utc::now();
            self.store.save_incident(&latest).await;
        }

        Some((record, res))
    }

    pub async fn record_deploy(&self, deploy: DeployRecord) -> DeployRecord {
        let deploy = redact_deploy_record(&deploy);
        self.store.save_deploy(&deploy).await;
        self.remediator.record_audit_event(
            "deploy_recorded",
            &deploy.service,
            None,
            None,
            "recorded",
            format!(
                "version={} image={} has_db_migration={}",
                deploy.version, deploy.image, deploy.has_db_migration
            ),
            None,
        );
        deploy
    }

    pub async fn list_deploys(&self, service: Option<&str>) -> Vec<DeployRecord> {
        self.store.list_deploys(service).await
    }

    /// Marks a deploy event as a bad release and records a linked incident (OPS06).
    /// Idempotent when the deploy was already marked bad and its incident exists.
    pub async fn mark_deploy_bad(
        &self,
        deploy_id: Uuid,
        reason: String,
        rollback_revision: Option<String>,
        triggered_by: Option<String>,
    ) -> Option<(DeployRecord, Incident)> {
        let mut deploy = self.store.get_deploy(deploy_id).await?;
        if deploy.marked_bad {
            if let Some(existing_inc_id) = deploy.bad_incident_id {
                if let Some(existing_inc) = self.store.get_incident(existing_inc_id).await {
                    return Some((deploy, existing_inc));
                }
            }
        }

        let now = Utc::now();
        let clean_reason = {
            let redacted = redact_pii_and_secrets(reason.trim());
            if redacted.is_empty() {
                format!(
                    "Deploy {} ({}) for service '{}' marked bad",
                    deploy.version, deploy.id, deploy.service
                )
            } else {
                redacted
            }
        };
        let clean_rollback = rollback_revision
            .as_deref()
            .map(|s| redact_pii_and_secrets(s.trim()))
            .filter(|s| !s.is_empty());
        let clean_actor = triggered_by
            .as_deref()
            .map(|s| redact_pii_and_secrets(s.trim()))
            .filter(|s| !s.is_empty());

        let incident_id = Uuid::new_v4();
        deploy.marked_bad = true;
        deploy.bad_reason = Some(clean_reason.clone());
        deploy.marked_bad_at = Some(now);
        deploy.bad_incident_id = Some(incident_id);

        let mut evidence = vec![
            format!(
                "bad deploy id={} service={} version={} image={}",
                deploy.id, deploy.service, deploy.version, deploy.image
            ),
            format!("reason={clean_reason}"),
        ];
        if let Some(ref commit) = deploy.commit {
            evidence.push(format!("commit={commit}"));
        }
        if let Some(ref rev) = clean_rollback {
            evidence.push(format!("rollback_revision={rev}"));
        }
        if let Some(ref actor) = clean_actor {
            evidence.push(format!("triggered_by={actor}"));
        }

        let (loki_url, tempo_url) =
            build_grafana_explore_links(self.config.grafana_url.as_deref(), &deploy.service, now);

        let incident = Incident {
            id: incident_id,
            service: deploy.service.clone(),
            root_cause_service: deploy.service.clone(),
            category: "bad_release".to_string(),
            status: IncidentStatus::Open,
            opened_at: now,
            updated_at: now,
            resolved_at: None,
            deploy_id: Some(deploy.id),
            anomalies: Vec::new(),
            metrics_snapshot: HashMap::new(),
            context: GatheredContext {
                recent_deploys: vec![deploy.clone()],
                ..Default::default()
            },
            rca: Some(RcaResult {
                root_cause_service: deploy.service.clone(),
                category: "bad_release".to_string(),
                summary: format!(
                    "Release {} of service '{}' marked bad: {}",
                    deploy.version, deploy.service, clean_reason
                ),
                confidence: 1.0,
                evidence,
                recommended_action: None,
                insufficient_data: false,
                loki_url,
                tempo_url,
            }),
            rca_error: None,
            feedback: Vec::new(),
            remediations: Vec::new(),
            correlated_alerts: Vec::new(),
            healthy_polls: 0,
        };

        self.store.mark_deploy_bad(&deploy, &incident).await;
        self.refresh_open_incidents_metric().await;
        self.remediator.record_audit_event(
            "deploy_marked_bad",
            &deploy.service,
            None,
            None,
            "marked_bad",
            format!(
                "deploy_id={} version={} reason={}",
                deploy.id, deploy.version, clean_reason
            ),
            Some(incident.id),
        );
        info!(
            service = "aiops",
            deploy_id = %deploy.id,
            incident_id = %incident.id,
            target_service = %deploy.service,
            version = %deploy.version,
            "marked deploy bad and opened linked release incident"
        );
        Some((deploy, incident))
    }

    pub fn list_audit(&self, service: Option<&str>, outcome: Option<&str>) -> Vec<AuditEntry> {
        self.remediator.list_audit(service, outcome)
    }

    pub async fn set_maintenance(
        &self,
        service: String,
        active: bool,
        reason: String,
        duration_minutes: Option<i64>,
        until: Option<chrono::DateTime<Utc>>,
    ) -> Result<MaintenanceWindow, String> {
        if let Some(mins) = duration_minutes {
            if !(MIN_MAINTENANCE_DURATION_MINUTES..=MAX_MAINTENANCE_DURATION_MINUTES)
                .contains(&mins)
            {
                return Err(format!(
                    "duration_minutes must be between {MIN_MAINTENANCE_DURATION_MINUTES} and {MAX_MAINTENANCE_DURATION_MINUTES}"
                ));
            }
        }

        let service_key = service.trim().to_ascii_lowercase();
        let now = Utc::now();
        let effective_until = if active {
            match until {
                Some(ts) => Some(ts),
                None => match duration_minutes {
                    Some(mins) => {
                        let ts = ChronoDuration::try_minutes(mins)
                            .and_then(|d| now.checked_add_signed(d))
                            .ok_or_else(|| {
                                "duration_minutes overflowed valid timestamp range".to_string()
                            })?;
                        Some(ts)
                    }
                    None => None,
                },
            }
        } else {
            None
        };

        let silence_id = if active {
            if let Some(ref am_url) = self.config.alertmanager_url {
                let ends_at = effective_until
                    .filter(|ts| *ts > now)
                    .unwrap_or_else(|| now + ChronoDuration::hours(24));
                self.create_alertmanager_silence(am_url, &service_key, &reason, now, ends_at)
                    .await
            } else {
                None
            }
        } else {
            None
        };

        let window = MaintenanceWindow {
            service: service_key.clone(),
            active,
            reason: reason.clone(),
            set_at: now,
            until: effective_until,
            silence_id: silence_id.clone(),
        };

        let stale_silences = self.store.set_maintenance(&window, now).await;

        if let Some(ref am_url) = self.config.alertmanager_url {
            for (svc, sid) in stale_silences {
                self.delete_alertmanager_silence(am_url, &sid, &svc).await;
            }
        }

        self.remediator.record_audit_event(
            "maintenance_window",
            &window.service,
            None,
            None,
            if active { "enabled" } else { "cleared" },
            reason,
            None,
        );
        Ok(window)
    }

    async fn create_alertmanager_silence(
        &self,
        alertmanager_url: &str,
        service: &str,
        reason: &str,
        starts_at: chrono::DateTime<Utc>,
        ends_at: chrono::DateTime<Utc>,
    ) -> Option<String> {
        #[derive(serde::Deserialize)]
        struct SilenceCreateResponse {
            #[serde(rename = "silenceID")]
            silence_id: String,
        }

        let comment = if reason.trim().is_empty() {
            format!("AIOps maintenance window for service '{service}'")
        } else {
            format!("AIOps maintenance window: {}", reason.trim())
        };
        let payload = serde_json::json!({
            "matchers": [
                {
                    "name": "service",
                    "value": service,
                    "isRegex": false,
                    "isEqual": true,
                }
            ],
            "startsAt": starts_at.to_rfc3339(),
            "endsAt": ends_at.to_rfc3339(),
            "createdBy": "aiops",
            "comment": comment,
        });
        let bytes = match serde_json::to_vec(&payload) {
            Ok(b) => b,
            Err(e) => {
                warn!(
                    service = "aiops",
                    target = service,
                    error = %e,
                    "failed to serialize Alertmanager silence request"
                );
                return None;
            }
        };
        let url = format!("{}/api/v2/silences", alertmanager_url.trim_end_matches('/'));
        match self
            .http
            .post_json_raw("alertmanager", &url, &[], &bytes)
            .await
        {
            Ok((status, body)) if (200..300).contains(&status) => {
                match serde_json::from_slice::<SilenceCreateResponse>(&body) {
                    Ok(resp) if !resp.silence_id.trim().is_empty() => {
                        let sid = resp.silence_id.trim().to_string();
                        self.remediator.record_audit_event(
                            "alertmanager_silence",
                            service,
                            None,
                            None,
                            "created",
                            format!("silence_id={sid}"),
                            None,
                        );
                        Some(sid)
                    }
                    Ok(_) | Err(_) => {
                        warn!(
                            service = "aiops",
                            target = service,
                            status,
                            "Alertmanager returned invalid silence create response"
                        );
                        None
                    }
                }
            }
            Ok((status, _)) => {
                warn!(
                    service = "aiops",
                    target = service,
                    status,
                    "Alertmanager rejected silence creation"
                );
                self.remediator.record_audit_event(
                    "alertmanager_silence",
                    service,
                    None,
                    None,
                    "failed",
                    format!("create silence HTTP {status}"),
                    None,
                );
                None
            }
            Err(e) => {
                warn!(
                    service = "aiops",
                    target = service,
                    error = %e,
                    "failed to create Alertmanager silence"
                );
                self.remediator.record_audit_event(
                    "alertmanager_silence",
                    service,
                    None,
                    None,
                    "failed",
                    format!("create silence error: {e}"),
                    None,
                );
                None
            }
        }
    }

    async fn delete_alertmanager_silence(
        &self,
        alertmanager_url: &str,
        silence_id: &str,
        service: &str,
    ) {
        let sid = silence_id.trim();
        if sid.is_empty()
            || sid.contains('/')
            || sid.contains('?')
            || sid.contains('#')
            || sid.contains("..")
            || sid.chars().any(char::is_whitespace)
        {
            warn!(
                service = "aiops",
                target = service,
                "skipping Alertmanager silence deletion for invalid silence_id"
            );
            return;
        }
        let url = format!(
            "{}/api/v2/silence/{sid}",
            alertmanager_url.trim_end_matches('/')
        );
        match self.http.delete_raw("alertmanager", &url, &[]).await {
            Ok((status, _)) if (200..300).contains(&status) || status == 404 => {
                self.remediator.record_audit_event(
                    "alertmanager_silence",
                    service,
                    None,
                    None,
                    "deleted",
                    format!("silence_id={sid}"),
                    None,
                );
            }
            Ok((status, _)) => {
                warn!(
                    service = "aiops",
                    target = service,
                    silence_id = sid,
                    status,
                    "Alertmanager failed to expire silence"
                );
                self.remediator.record_audit_event(
                    "alertmanager_silence",
                    service,
                    None,
                    None,
                    "failed",
                    format!("delete silence {sid} HTTP {status}"),
                    None,
                );
            }
            Err(e) => {
                warn!(
                    service = "aiops",
                    target = service,
                    silence_id = sid,
                    error = %e,
                    "failed to delete Alertmanager silence"
                );
                self.remediator.record_audit_event(
                    "alertmanager_silence",
                    service,
                    None,
                    None,
                    "failed",
                    format!("delete silence {sid} error: {e}"),
                    None,
                );
            }
        }
    }

    pub async fn list_maintenance(&self) -> Vec<MaintenanceWindow> {
        self.store.list_maintenance(Utc::now()).await
    }

    pub async fn is_in_maintenance(&self, service: &str) -> bool {
        self.store.is_in_maintenance(service, Utc::now()).await
    }

    pub async fn handle_alertmanager_webhook(
        &self,
        payload: AlertmanagerWebhook,
    ) -> (usize, Vec<Uuid>) {
        let now = Utc::now();
        let mut processed = 0usize;
        let mut incident_ids = Vec::new();

        for alert in payload.alerts {
            let alert_status = if alert.status.is_empty() {
                payload.status.clone()
            } else {
                alert.status.clone()
            };
            let service = alert
                .labels
                .get("service")
                .or_else(|| alert.labels.get("dependency"))
                .cloned()
                .unwrap_or_else(|| "unknown".to_string())
                .to_ascii_lowercase();
            let alertname = alert
                .labels
                .get("alertname")
                .cloned()
                .unwrap_or_else(|| "AlertmanagerAlert".to_string());
            let summary = alert
                .annotations
                .get("summary")
                .or_else(|| alert.annotations.get("description"))
                .cloned();

            if alert_status.eq_ignore_ascii_case("firing") && self.is_in_maintenance(&service).await
            {
                self.remediator.record_audit_event(
                    "maintenance_suppressed",
                    &service,
                    None,
                    None,
                    "suppressed",
                    format!("suppressed Alertmanager alert '{alertname}' during maintenance"),
                    None,
                );
                continue;
            }

            let correlated = CorrelatedAlert {
                alertname: alertname.clone(),
                status: alert_status.clone(),
                fingerprint: alert.fingerprint.clone(),
                summary: summary.clone(),
                received_at: now,
            };

            processed += 1;

            if alert_status.eq_ignore_ascii_case("resolved") {
                let open = self.store.list_open_incidents().await;
                if let Some(mut inc) = open.into_iter().find(|i| {
                    i.status == IncidentStatus::Open
                        && (i.service == service || i.root_cause_service == service)
                }) {
                    push_bounded(
                        &mut inc.correlated_alerts,
                        correlated,
                        MAX_CORRELATED_ALERTS_PER_INCIDENT,
                    );
                    inc.updated_at = now;
                    if inc.anomalies.is_empty() && inc.deploy_id.is_none() {
                        inc.status = IncidentStatus::Resolved;
                        inc.resolved_at = Some(now);
                    }
                    let id = inc.id;
                    self.store.save_incident(&inc).await;
                    incident_ids.push(id);
                }
                continue;
            }

            // Firing alert: correlate with existing open incident; do not open empty
            // `anomalies: []` phantom incidents without verified metric evidence.
            if let Some((existing_id, _)) = self.find_open_incident_for(&service, &[]).await {
                if let Some(mut inc) = self.store.get_incident(existing_id).await {
                    push_bounded(
                        &mut inc.correlated_alerts,
                        correlated,
                        MAX_CORRELATED_ALERTS_PER_INCIDENT,
                    );
                    inc.updated_at = now;
                    inc.healthy_polls = 0;
                    self.store.save_incident(&inc).await;
                }
                incident_ids.push(existing_id);
                continue;
            }

            self.remediator.record_audit_event(
                "alertmanager_webhook",
                &service,
                None,
                None,
                "recorded_no_open_incident",
                format!(
                    "alert={} status={} summary={}",
                    alertname,
                    alert_status,
                    summary.as_deref().unwrap_or("")
                ),
                None,
            );
        }

        self.refresh_open_incidents_metric().await;
        (processed, incident_ids)
    }
}

/// Groups raw anomalies from a single poll cycle by likely root-cause service,
/// preventing gateway cascade symptoms from splitting away from backend faults.
fn correlate_anomalies(anomalies: &[AnomalySignal]) -> Vec<(String, Vec<AnomalySignal>)> {
    if anomalies.is_empty() {
        return Vec::new();
    }

    // Priority 1: NATS broker outage correlates downstream error/disconnect symptoms
    let has_nats_down = anomalies
        .iter()
        .any(|a| a.service == "nats" && a.metric == METRIC_DEPENDENCY_UP && a.value < 0.5);
    if has_nats_down {
        let mut nats_bucket = Vec::new();
        let mut others: HashMap<String, Vec<AnomalySignal>> = HashMap::new();
        for a in anomalies {
            if a.service == "nats"
                || a.metric == METRIC_ERROR_RATE
                || a.metric == METRIC_HTTP_503_RATE
            {
                nats_bucket.push(a.clone());
            } else {
                others.entry(a.service.clone()).or_default().push(a.clone());
            }
        }
        let mut res = vec![("nats".to_string(), nats_bucket)];
        for (svc, list) in others {
            res.push((svc, list));
        }
        return res;
    }

    // Separate gateway anomalies from backend anomalies
    let mut backend_buckets: HashMap<String, Vec<AnomalySignal>> = HashMap::new();
    let mut gateway_anomalies: Vec<AnomalySignal> = Vec::new();

    for a in anomalies {
        if a.service == "gateway" {
            gateway_anomalies.push(a.clone());
        } else {
            backend_buckets
                .entry(a.service.clone())
                .or_default()
                .push(a.clone());
        }
    }

    if !gateway_anomalies.is_empty() && !backend_buckets.is_empty() {
        // Prefer attaching gateway cascade errors/latency to a down backend service first.
        let down_backend = backend_buckets
            .iter()
            .find(|(_, list)| {
                list.iter()
                    .any(|a| a.metric == METRIC_SERVICE_UP && a.value < 0.5)
            })
            .map(|(svc, _)| svc.clone());

        let target = down_backend.or_else(|| {
            // Otherwise if there is a single backend experiencing errors or latency, correlate gateway with it.
            let err_or_lat_backends: Vec<String> = backend_buckets
                .iter()
                .filter(|(_, list)| {
                    list.iter().any(|a| {
                        matches!(
                            a.metric.as_str(),
                            METRIC_ERROR_RATE | METRIC_HTTP_503_RATE | METRIC_LATENCY_P95
                        )
                    })
                })
                .map(|(svc, _)| svc.clone())
                .collect();
            if err_or_lat_backends.len() == 1 {
                Some(err_or_lat_backends[0].clone())
            } else {
                None
            }
        });

        if let Some(svc) = target {
            if let Some(list) = backend_buckets.get_mut(&svc) {
                list.extend(gateway_anomalies);
                gateway_anomalies = Vec::new();
            }
        }
    }

    let mut out: Vec<(String, Vec<AnomalySignal>)> = backend_buckets.into_iter().collect();
    if !gateway_anomalies.is_empty() {
        out.push(("gateway".to_string(), gateway_anomalies));
    }
    // Sort deterministically so results are predictable
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

fn push_bounded<T>(vec: &mut Vec<T>, item: T, max_len: usize) {
    vec.push(item);
    if vec.len() > max_len {
        let excess = vec.len() - max_len;
        vec.drain(0..excess);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::metrics::Metrics;
    use crate::models::{AlertmanagerAlert, AlertmanagerWebhook, GatheredContext};
    use crate::store::{
        trim_incidents, MAX_FEEDBACK_PER_INCIDENT, MAX_INCIDENTS_RETAINED, MAX_MAINTENANCE_WINDOWS,
    };

    fn dummy_incident(service: &str, status: IncidentStatus) -> Incident {
        let now = Utc::now();
        Incident {
            id: Uuid::new_v4(),
            service: service.to_string(),
            root_cause_service: service.to_string(),
            category: "service_unavailable".to_string(),
            status,
            opened_at: now,
            updated_at: now,
            resolved_at: if status == IncidentStatus::Resolved {
                Some(now)
            } else {
                None
            },
            deploy_id: None,
            anomalies: Vec::new(),
            metrics_snapshot: HashMap::new(),
            context: GatheredContext::default(),
            rca: None,
            rca_error: None,
            feedback: Vec::new(),
            remediations: Vec::new(),
            correlated_alerts: Vec::new(),
            healthy_polls: 0,
        }
    }

    #[test]
    fn test_flapping_symptom_is_news_only_after_a_while_or_when_it_lasts() {
        let engine = AiopsEngine::new(Config::default(), Metrics::new());
        let start = Utc::now();
        let at = |metric: &str, opened: i64, now: i64| {
            let mut inc = dummy_incident("order", IncidentStatus::Open);
            inc.opened_at = start + ChronoDuration::minutes(opened);
            inc.updated_at = start + ChronoDuration::minutes(now);
            inc.anomalies = vec![AnomalySignal {
                service: "order".into(),
                metric: metric.into(),
                value: 1.0,
                mean: 0.0,
                std_dev: 0.0,
                z_score: 0.0,
                ewma: 0.0,
                ewma_deviation: 0.0,
                threshold_breached: true,
                statistical_breached: false,
                reason: String::new(),
                observed_at: start,
            }];
            inc
        };
        assert!(engine.is_news(&at(METRIC_LATENCY_P95, 0, 0)));
        assert!(!engine.is_news(&at(METRIC_LATENCY_P95, 5, 5)), "flapping");
        assert!(
            engine.is_news(&at(METRIC_SERVICE_UP, 6, 6)),
            "a new symptom"
        );
        assert!(!engine.is_news(&at(METRIC_LATENCY_P95, 8, 17)));
        assert!(
            engine.is_news(&at(METRIC_LATENCY_P95, 8, 18)),
            "it lasts 10 minutes"
        );
        assert!(!engine.is_news(&at(METRIC_LATENCY_P95, 47, 47)));
        assert!(
            engine.is_news(&at(METRIC_LATENCY_P95, 48, 48)),
            "30 minutes after the last message"
        );
    }

    #[tokio::test]
    async fn test_incident_stays_open_while_prometheus_gives_no_data() {
        let engine = AiopsEngine::new(Config::default(), Metrics::new());
        let inc = dummy_incident("order", IncidentStatus::Open);
        engine.store.save_incident(&inc).await;
        let mut snapshot = PollSnapshot::default();
        for (prometheus_ok, expected) in [
            (false, IncidentStatus::Open),
            (true, IncidentStatus::Resolved),
        ] {
            snapshot.prometheus_ok = prometheus_ok;
            for _ in 0..HEALTHY_POLLS_TO_RESOLVE {
                engine
                    .evaluate_auto_resolve(&snapshot, &HashSet::new(), Utc::now())
                    .await;
            }
            assert_eq!(engine.get_incident(inc.id).await.unwrap().status, expected);
        }
    }

    #[test]
    fn test_trim_incidents_bounds_open_incidents() {
        let mut list: Vec<Incident> = (0..(MAX_INCIDENTS_RETAINED + 25))
            .map(|i| dummy_incident(&format!("svc-{i}"), IncidentStatus::Open))
            .collect();
        trim_incidents(&mut list);
        assert_eq!(list.len(), MAX_INCIDENTS_RETAINED);
        // Oldest open incidents evicted; newest retained
        assert_eq!(list.first().unwrap().service, "svc-25");
    }

    #[tokio::test]
    async fn test_maintenance_duration_validation_and_bounds() {
        let engine = AiopsEngine::new(Config::default(), Metrics::new());

        // Invalid durations rejected without panicking
        for bad in [
            0,
            -10,
            MAX_MAINTENANCE_DURATION_MINUTES + 1,
            i64::MAX,
            i64::MIN,
        ] {
            assert!(
                engine
                    .set_maintenance("order".into(), true, "test".into(), Some(bad), None)
                    .await
                    .is_err(),
                "expected duration_minutes={bad} to be rejected"
            );
        }

        // Valid boundary values succeed
        assert!(engine
            .set_maintenance("order".into(), true, "min".into(), Some(1), None)
            .await
            .is_ok());
        assert!(engine
            .set_maintenance(
                "payment".into(),
                true,
                "max".into(),
                Some(MAX_MAINTENANCE_DURATION_MINUTES),
                None
            )
            .await
            .is_ok());

        // Map size is bounded to MAX_MAINTENANCE_WINDOWS
        for i in 0..(MAX_MAINTENANCE_WINDOWS + 20) {
            engine
                .set_maintenance(format!("svc-{i}"), true, "cap test".into(), Some(10), None)
                .await
                .unwrap();
        }
        assert!(engine.list_maintenance().await.len() <= MAX_MAINTENANCE_WINDOWS);
    }

    #[tokio::test]
    async fn test_feedback_correlated_alerts_bounds_and_poison_recovery() {
        let engine = AiopsEngine::new(Config::default(), Metrics::new());
        let inc = dummy_incident("order", IncidentStatus::Open);
        let inc_id = inc.id;
        engine.store.save_incident(&inc).await;

        // Feedback bounded to MAX_FEEDBACK_PER_INCIDENT
        for i in 0..(MAX_FEEDBACK_PER_INCIDENT + 15) {
            engine
                .submit_feedback(inc_id, true, format!("note-{i}"))
                .await
                .unwrap();
        }
        let updated = engine.get_incident(inc_id).await.unwrap();
        assert_eq!(updated.feedback.len(), MAX_FEEDBACK_PER_INCIDENT);
        assert_eq!(
            updated.feedback.last().unwrap().note,
            format!("note-{}", MAX_FEEDBACK_PER_INCIDENT + 14)
        );

        // Correlated alerts bounded to MAX_CORRELATED_ALERTS_PER_INCIDENT
        let mut alerts = Vec::new();
        for i in 0..(MAX_CORRELATED_ALERTS_PER_INCIDENT + 15) {
            let mut labels = HashMap::new();
            labels.insert("service".to_string(), "order".to_string());
            labels.insert("alertname".to_string(), format!("Alert{i}"));
            alerts.push(AlertmanagerAlert {
                status: "firing".to_string(),
                labels,
                annotations: HashMap::new(),
                starts_at: None,
                ends_at: None,
                fingerprint: Some(format!("fp-{i}")),
            });
        }
        let _ = engine
            .handle_alertmanager_webhook(AlertmanagerWebhook {
                status: "firing".to_string(),
                alerts,
            })
            .await;
        let updated = engine.get_incident(inc_id).await.unwrap();
        assert_eq!(
            updated.correlated_alerts.len(),
            MAX_CORRELATED_ALERTS_PER_INCIDENT
        );

        // Poison incidents RwLock in another thread and verify engine recovers without panicking
        let lock_clone = engine.store.memory_incidents_lock().unwrap();
        let _ = std::thread::spawn(move || {
            let _guard = lock_clone.write().unwrap();
            panic!("simulated lock poisoning");
        })
        .join();
        assert!(engine.store.memory_incidents_lock().unwrap().is_poisoned());
        assert_eq!(engine.list_incidents(None, None).await.len(), 1);
    }
}
