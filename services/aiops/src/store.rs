use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use sqlx::postgres::PgPoolOptions;
use sqlx::types::Json as SqlxJson;
use sqlx::{PgPool, Postgres, Transaction};
use tracing::error;
use uuid::Uuid;

use crate::models::{
    AnomalySignal, CorrelatedAlert, DeployRecord, FeedbackRecord, GatheredContext, Incident,
    IncidentStatus, MaintenanceWindow, RcaAccuracyReport, RcaResult, RecommendedAction,
    RemediationRecord, ServiceRcaAccuracy,
};

pub const MAX_INCIDENTS_RETAINED: usize = 500;
pub const MAX_DEPLOYS_RETAINED: usize = 500;
pub const MAX_MAINTENANCE_WINDOWS: usize = 256;
pub const MAX_FEEDBACK_PER_INCIDENT: usize = 50;

const INCIDENT_SELECT_SQL: &str = r#"
SELECT
    i.id,
    i.service,
    i.root_cause_service,
    i.category,
    i.status,
    i.opened_at,
    i.updated_at,
    i.resolved_at,
    i.deploy_id,
    i.anomalies,
    i.metrics_snapshot,
    i.context,
    i.rca_error,
    i.remediations,
    i.correlated_alerts,
    i.healthy_polls,
    r.has_rca AS rca_has_rca,
    r.root_cause_service AS rca_root_cause_service,
    r.category AS rca_category,
    r.summary AS rca_summary,
    r.confidence AS rca_confidence,
    r.evidence AS rca_evidence,
    r.recommended_action AS rca_recommended_action,
    r.insufficient_data AS rca_insufficient_data,
    r.loki_url AS rca_loki_url,
    r.tempo_url AS rca_tempo_url,
    r.feedback_history AS rca_feedback_history
FROM incidents i
LEFT JOIN rca_reports r ON r.incident_id = i.id
"#;

#[derive(Default)]
struct MemoryStore {
    incidents: Arc<RwLock<Vec<Incident>>>,
    deploys: RwLock<Vec<DeployRecord>>,
    maintenance: RwLock<HashMap<String, MaintenanceWindow>>,
}

#[derive(Clone)]
enum StoreBackend {
    Memory(Arc<MemoryStore>),
    Postgres(PgPool),
}

#[derive(Clone)]
pub struct AiopsStore(StoreBackend);

impl AiopsStore {
    pub fn in_memory() -> Self {
        Self(StoreBackend::Memory(Arc::new(MemoryStore::default())))
    }

    pub async fn connect_postgres(database_url: &str) -> Result<Self, sqlx::Error> {
        let pool = PgPoolOptions::new()
            .max_connections(10)
            .acquire_timeout(Duration::from_secs(10))
            .connect(database_url)
            .await?;
        sqlx::migrate!("./migrations").run(&pool).await?;
        Ok(Self(StoreBackend::Postgres(pool)))
    }

    pub fn from_pool(pool: PgPool) -> Self {
        Self(StoreBackend::Postgres(pool))
    }

    pub fn is_persistent(&self) -> bool {
        matches!(self.0, StoreBackend::Postgres(_))
    }

    pub async fn ping(&self) -> Result<(), String> {
        match &self.0 {
            StoreBackend::Memory(_) => Ok(()),
            StoreBackend::Postgres(pool) => sqlx::query("SELECT 1")
                .execute(pool)
                .await
                .map(|_| ())
                .map_err(|e| format!("database not ready: {e}")),
        }
    }

    pub async fn close(&self) {
        if let StoreBackend::Postgres(pool) = &self.0 {
            pool.close().await;
        }
    }

    #[cfg(test)]
    pub(crate) fn memory_incidents_lock(&self) -> Option<Arc<RwLock<Vec<Incident>>>> {
        match &self.0 {
            StoreBackend::Memory(mem) => Some(mem.incidents.clone()),
            StoreBackend::Postgres(_) => None,
        }
    }

    pub async fn save_incident(&self, incident: &Incident) {
        match &self.0 {
            StoreBackend::Memory(mem) => {
                let mut guard = mem.incidents.write().unwrap_or_else(|e| e.into_inner());
                if let Some(existing) = guard.iter_mut().find(|i| i.id == incident.id) {
                    *existing = incident.clone();
                } else {
                    guard.push(incident.clone());
                    trim_incidents(&mut guard);
                }
            }
            StoreBackend::Postgres(pool) => {
                if let Err(err) = pg_save_incident(pool, incident).await {
                    error!(
                        service = "aiops",
                        incident_id = %incident.id,
                        error = %err,
                        "failed to persist incident to aiops_db"
                    );
                }
            }
        }
    }

    pub async fn list_incidents(
        &self,
        service: Option<&str>,
        status: Option<&str>,
    ) -> Vec<Incident> {
        match &self.0 {
            StoreBackend::Memory(mem) => {
                let guard = mem.incidents.read().unwrap_or_else(|e| e.into_inner());
                let mut items: Vec<Incident> = guard
                    .iter()
                    .filter(|i| {
                        service.is_none_or(|s| {
                            i.service.eq_ignore_ascii_case(s)
                                || i.root_cause_service.eq_ignore_ascii_case(s)
                        })
                    })
                    .filter(|i| {
                        status.is_none_or(|st| match st.to_ascii_lowercase().as_str() {
                            "open" => i.status == IncidentStatus::Open,
                            "resolved" => i.status == IncidentStatus::Resolved,
                            _ => true,
                        })
                    })
                    .cloned()
                    .collect();
                items.sort_by_key(|a| std::cmp::Reverse(a.opened_at));
                items
            }
            StoreBackend::Postgres(pool) => match pg_list_incidents(pool, service, status).await {
                Ok(items) => items,
                Err(err) => {
                    error!(service = "aiops", error = %err, "failed to list incidents from aiops_db");
                    Vec::new()
                }
            },
        }
    }

    pub async fn get_incident(&self, id: Uuid) -> Option<Incident> {
        match &self.0 {
            StoreBackend::Memory(mem) => {
                let guard = mem.incidents.read().unwrap_or_else(|e| e.into_inner());
                guard.iter().find(|i| i.id == id).cloned()
            }
            StoreBackend::Postgres(pool) => match pg_get_incident(pool, id).await {
                Ok(inc) => inc,
                Err(err) => {
                    error!(service = "aiops", incident_id = %id, error = %err, "failed to get incident from aiops_db");
                    None
                }
            },
        }
    }

    pub async fn list_open_incidents(&self) -> Vec<Incident> {
        self.list_incidents(None, Some("open")).await
    }

    pub async fn count_open_incidents(&self) -> i64 {
        match &self.0 {
            StoreBackend::Memory(mem) => {
                let guard = mem.incidents.read().unwrap_or_else(|e| e.into_inner());
                guard
                    .iter()
                    .filter(|i| i.status == IncidentStatus::Open)
                    .count() as i64
            }
            StoreBackend::Postgres(pool) => {
                match sqlx::query_scalar::<_, i64>(
                    "SELECT COUNT(*)::BIGINT FROM incidents WHERE status = 'open'",
                )
                .fetch_one(pool)
                .await
                {
                    Ok(cnt) => cnt,
                    Err(err) => {
                        error!(service = "aiops", error = %err, "failed to count open incidents in aiops_db");
                        0
                    }
                }
            }
        }
    }

    pub async fn submit_feedback(
        &self,
        id: Uuid,
        correct: bool,
        note: String,
        now: DateTime<Utc>,
    ) -> Option<Incident> {
        match &self.0 {
            StoreBackend::Memory(mem) => {
                let mut guard = mem.incidents.write().unwrap_or_else(|e| e.into_inner());
                let inc = guard.iter_mut().find(|i| i.id == id)?;
                push_bounded_vec(
                    &mut inc.feedback,
                    FeedbackRecord {
                        correct,
                        note,
                        submitted_at: now,
                    },
                    MAX_FEEDBACK_PER_INCIDENT,
                );
                inc.updated_at = now;
                Some(inc.clone())
            }
            StoreBackend::Postgres(pool) => {
                match pg_submit_feedback(pool, id, correct, note, now).await {
                    Ok(inc) => inc,
                    Err(err) => {
                        error!(service = "aiops", incident_id = %id, error = %err, "failed to persist RCA feedback to aiops_db");
                        None
                    }
                }
            }
        }
    }

    pub async fn rca_accuracy(
        &self,
        window_days: i64,
        service: Option<&str>,
        now: DateTime<Utc>,
    ) -> RcaAccuracyReport {
        let clamped_days = window_days.clamp(1, 365);
        let cutoff = now - ChronoDuration::days(clamped_days);
        let service_filter = service.map(|s| s.trim()).filter(|s| !s.is_empty());

        match &self.0 {
            StoreBackend::Memory(mem) => {
                let guard = mem.incidents.read().unwrap_or_else(|e| e.into_inner());
                let mut verdicts: Vec<(String, bool)> = Vec::new();
                for inc in guard.iter() {
                    let Some(latest) = inc.feedback.last() else {
                        continue;
                    };
                    if latest.submitted_at < cutoff {
                        continue;
                    }
                    let svc = effective_rca_service(&inc.root_cause_service, &inc.service);
                    if let Some(filter) = service_filter {
                        if !svc.eq_ignore_ascii_case(filter) {
                            continue;
                        }
                    }
                    verdicts.push((svc, latest.correct));
                }
                compute_rca_accuracy_from_verdicts(clamped_days, &verdicts)
            }
            StoreBackend::Postgres(pool) => {
                match pg_rca_accuracy(pool, clamped_days, cutoff, service_filter).await {
                    Ok(report) => report,
                    Err(err) => {
                        error!(service = "aiops", error = %err, "failed to compute RCA accuracy from aiops_db");
                        build_rca_accuracy_report(clamped_days, Vec::new())
                    }
                }
            }
        }
    }

    pub async fn save_deploy(&self, deploy: &DeployRecord) {
        match &self.0 {
            StoreBackend::Memory(mem) => {
                let mut guard = mem.deploys.write().unwrap_or_else(|e| e.into_inner());
                if let Some(existing) = guard.iter_mut().find(|d| d.id == deploy.id) {
                    *existing = deploy.clone();
                } else {
                    guard.push(deploy.clone());
                    if guard.len() > MAX_DEPLOYS_RETAINED {
                        let excess = guard.len() - MAX_DEPLOYS_RETAINED;
                        guard.drain(0..excess);
                    }
                }
            }
            StoreBackend::Postgres(pool) => {
                if let Err(err) = pg_save_deploy(pool, deploy).await {
                    error!(
                        service = "aiops",
                        deploy_id = %deploy.id,
                        error = %err,
                        "failed to persist deploy event to aiops_db"
                    );
                }
            }
        }
    }

    pub async fn get_deploy(&self, id: Uuid) -> Option<DeployRecord> {
        match &self.0 {
            StoreBackend::Memory(mem) => {
                let guard = mem.deploys.read().unwrap_or_else(|e| e.into_inner());
                guard.iter().find(|d| d.id == id).cloned()
            }
            StoreBackend::Postgres(pool) => match pg_get_deploy(pool, id).await {
                Ok(dep) => dep,
                Err(err) => {
                    error!(service = "aiops", deploy_id = %id, error = %err, "failed to get deploy from aiops_db");
                    None
                }
            },
        }
    }

    pub async fn list_deploys(&self, service: Option<&str>) -> Vec<DeployRecord> {
        match &self.0 {
            StoreBackend::Memory(mem) => {
                let guard = mem.deploys.read().unwrap_or_else(|e| e.into_inner());
                let mut out: Vec<DeployRecord> = guard
                    .iter()
                    .filter(|d| service.is_none_or(|s| d.service.eq_ignore_ascii_case(s)))
                    .cloned()
                    .collect();
                out.sort_by_key(|a| std::cmp::Reverse(a.deployed_at));
                out
            }
            StoreBackend::Postgres(pool) => match pg_list_deploys(pool, service).await {
                Ok(items) => items,
                Err(err) => {
                    error!(service = "aiops", error = %err, "failed to list deploys from aiops_db");
                    Vec::new()
                }
            },
        }
    }

    pub async fn mark_deploy_bad(&self, deploy: &DeployRecord, incident: &Incident) {
        match &self.0 {
            StoreBackend::Memory(mem) => {
                {
                    let mut d_guard = mem.deploys.write().unwrap_or_else(|e| e.into_inner());
                    if let Some(existing) = d_guard.iter_mut().find(|d| d.id == deploy.id) {
                        *existing = deploy.clone();
                    } else {
                        d_guard.push(deploy.clone());
                    }
                }
                {
                    let mut i_guard = mem.incidents.write().unwrap_or_else(|e| e.into_inner());
                    if let Some(existing) = i_guard.iter_mut().find(|i| i.id == incident.id) {
                        *existing = incident.clone();
                    } else {
                        i_guard.push(incident.clone());
                        trim_incidents(&mut i_guard);
                    }
                }
            }
            StoreBackend::Postgres(pool) => {
                if let Err(err) = pg_mark_deploy_bad(pool, deploy, incident).await {
                    error!(
                        service = "aiops",
                        deploy_id = %deploy.id,
                        incident_id = %incident.id,
                        error = %err,
                        "failed to mark deploy bad in aiops_db"
                    );
                }
            }
        }
    }

    pub async fn set_maintenance(
        &self,
        window: &MaintenanceWindow,
        now: DateTime<Utc>,
    ) -> Vec<(String, String)> {
        match &self.0 {
            StoreBackend::Memory(mem) => {
                let mut stale_silences: Vec<(String, String)> = Vec::new();
                let mut guard = mem.maintenance.write().unwrap_or_else(|e| e.into_inner());
                if window.active {
                    guard.retain(|_, w| w.active && w.until.is_none_or(|u| u > now));
                    if !guard.contains_key(&window.service)
                        && guard.len() >= MAX_MAINTENANCE_WINDOWS
                    {
                        if let Some(oldest_key) = guard
                            .iter()
                            .min_by_key(|(_, w)| w.set_at)
                            .map(|(k, _)| k.clone())
                        {
                            if let Some(evicted) = guard.remove(&oldest_key) {
                                if let Some(sid) = evicted.silence_id {
                                    stale_silences.push((evicted.service, sid));
                                }
                            }
                        }
                    }
                    if let Some(prev) = guard.insert(window.service.clone(), window.clone()) {
                        if let Some(old_sid) = prev.silence_id {
                            if window.silence_id.as_deref() != Some(old_sid.as_str()) {
                                stale_silences.push((prev.service, old_sid));
                            }
                        }
                    }
                } else if let Some(prev) = guard.remove(&window.service) {
                    if let Some(old_sid) = prev.silence_id {
                        stale_silences.push((prev.service, old_sid));
                    }
                }
                stale_silences
            }
            StoreBackend::Postgres(pool) => match pg_set_maintenance(pool, window, now).await {
                Ok(stale) => stale,
                Err(err) => {
                    error!(
                        service = "aiops",
                        target = %window.service,
                        error = %err,
                        "failed to persist maintenance window to aiops_db"
                    );
                    Vec::new()
                }
            },
        }
    }

    pub async fn list_maintenance(&self, now: DateTime<Utc>) -> Vec<MaintenanceWindow> {
        match &self.0 {
            StoreBackend::Memory(mem) => {
                let mut guard = mem.maintenance.write().unwrap_or_else(|e| e.into_inner());
                guard.retain(|_, w| w.active && w.until.is_none_or(|u| u > now));
                guard.values().cloned().collect()
            }
            StoreBackend::Postgres(pool) => match pg_list_maintenance(pool, now).await {
                Ok(items) => items,
                Err(err) => {
                    error!(service = "aiops", error = %err, "failed to list maintenance windows from aiops_db");
                    Vec::new()
                }
            },
        }
    }

    pub async fn is_in_maintenance(&self, service: &str, now: DateTime<Utc>) -> bool {
        let key = service.trim().to_ascii_lowercase();
        match &self.0 {
            StoreBackend::Memory(mem) => {
                let guard = mem.maintenance.read().unwrap_or_else(|e| e.into_inner());
                guard
                    .get(&key)
                    .is_some_and(|w| w.active && w.until.is_none_or(|u| u > now))
            }
            StoreBackend::Postgres(pool) => {
                match sqlx::query_scalar::<_, bool>(
                    r#"
                    SELECT EXISTS(
                        SELECT 1 FROM maintenance_windows
                        WHERE service = $1 AND active = TRUE AND (until IS NULL OR until > $2)
                    )
                    "#,
                )
                .bind(&key)
                .bind(now)
                .fetch_one(pool)
                .await
                {
                    Ok(active) => active,
                    Err(err) => {
                        error!(service = "aiops", target = %key, error = %err, "failed to query maintenance window in aiops_db");
                        false
                    }
                }
            }
        }
    }
}

pub fn effective_rca_service(root_cause_service: &str, incident_service: &str) -> String {
    let rc = root_cause_service.trim();
    if !rc.is_empty() {
        rc.to_ascii_lowercase()
    } else {
        incident_service.trim().to_ascii_lowercase()
    }
}

/// Pure accuracy aggregation used by both in-memory store and unit tests.
pub fn compute_rca_accuracy_from_verdicts(
    window_days: i64,
    verdicts: &[(String, bool)],
) -> RcaAccuracyReport {
    let mut by_svc: BTreeMap<String, (u64, u64)> = BTreeMap::new();
    for (svc, correct) in verdicts {
        let key = svc.trim().to_ascii_lowercase();
        let entry = by_svc.entry(key).or_insert((0, 0));
        if *correct {
            entry.0 += 1;
        } else {
            entry.1 += 1;
        }
    }
    let rows = by_svc
        .into_iter()
        .map(|(service, (correct, incorrect))| (service, correct, incorrect))
        .collect();
    build_rca_accuracy_report(window_days, rows)
}

pub fn build_rca_accuracy_report(
    window_days: i64,
    per_service_counts: Vec<(String, u64, u64)>,
) -> RcaAccuracyReport {
    let mut total_correct = 0u64;
    let mut total_incorrect = 0u64;
    let mut by_service = Vec::with_capacity(per_service_counts.len());

    for (service, correct, incorrect) in per_service_counts {
        let total = correct.saturating_add(incorrect);
        total_correct = total_correct.saturating_add(correct);
        total_incorrect = total_incorrect.saturating_add(incorrect);
        by_service.push(ServiceRcaAccuracy {
            service,
            total,
            correct,
            incorrect,
            accuracy_rate: if total > 0 {
                Some(correct as f64 / total as f64)
            } else {
                None
            },
        });
    }

    let total = total_correct.saturating_add(total_incorrect);
    RcaAccuracyReport {
        window_days,
        total,
        correct: total_correct,
        incorrect: total_incorrect,
        accuracy_rate: if total > 0 {
            Some(total_correct as f64 / total as f64)
        } else {
            None
        },
        by_service,
    }
}

pub(crate) fn trim_incidents(incidents: &mut Vec<Incident>) {
    if incidents.len() <= MAX_INCIDENTS_RETAINED {
        return;
    }
    let excess = incidents.len() - MAX_INCIDENTS_RETAINED;
    let mut removed = 0usize;
    incidents.retain(|inc| {
        if removed < excess && inc.status == IncidentStatus::Resolved {
            removed += 1;
            false
        } else {
            true
        }
    });
    if incidents.len() > MAX_INCIDENTS_RETAINED {
        let remaining_excess = incidents.len() - MAX_INCIDENTS_RETAINED;
        incidents.drain(0..remaining_excess);
    }
}

fn push_bounded_vec<T>(vec: &mut Vec<T>, item: T, max_len: usize) {
    vec.push(item);
    if vec.len() > max_len {
        let excess = vec.len() - max_len;
        vec.drain(0..excess);
    }
}

fn status_to_str(status: IncidentStatus) -> &'static str {
    match status {
        IncidentStatus::Open => "open",
        IncidentStatus::Resolved => "resolved",
    }
}

fn str_to_status(s: &str) -> IncidentStatus {
    match s {
        "resolved" => IncidentStatus::Resolved,
        _ => IncidentStatus::Open,
    }
}

#[derive(sqlx::FromRow)]
struct IncidentRow {
    id: Uuid,
    service: String,
    root_cause_service: String,
    category: String,
    status: String,
    opened_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    resolved_at: Option<DateTime<Utc>>,
    deploy_id: Option<Uuid>,
    anomalies: SqlxJson<Vec<AnomalySignal>>,
    metrics_snapshot: SqlxJson<HashMap<String, f64>>,
    context: SqlxJson<GatheredContext>,
    rca_error: Option<String>,
    remediations: SqlxJson<Vec<RemediationRecord>>,
    correlated_alerts: SqlxJson<Vec<CorrelatedAlert>>,
    healthy_polls: i32,
    rca_has_rca: Option<bool>,
    rca_root_cause_service: Option<String>,
    rca_category: Option<String>,
    rca_summary: Option<String>,
    rca_confidence: Option<f64>,
    rca_evidence: Option<SqlxJson<Vec<String>>>,
    rca_recommended_action: Option<SqlxJson<RecommendedAction>>,
    rca_insufficient_data: Option<bool>,
    rca_loki_url: Option<String>,
    rca_tempo_url: Option<String>,
    rca_feedback_history: Option<SqlxJson<Vec<FeedbackRecord>>>,
}

impl IncidentRow {
    fn into_incident(self) -> Incident {
        let rca = if self.rca_has_rca == Some(true) {
            Some(RcaResult {
                root_cause_service: self
                    .rca_root_cause_service
                    .unwrap_or_else(|| self.root_cause_service.clone()),
                category: self.rca_category.unwrap_or_else(|| self.category.clone()),
                summary: self.rca_summary.unwrap_or_default(),
                confidence: self.rca_confidence.unwrap_or(0.0),
                evidence: self.rca_evidence.map(|j| j.0).unwrap_or_default(),
                recommended_action: self.rca_recommended_action.map(|j| j.0),
                insufficient_data: self.rca_insufficient_data.unwrap_or(false),
                loki_url: self.rca_loki_url,
                tempo_url: self.rca_tempo_url,
            })
        } else {
            None
        };

        Incident {
            id: self.id,
            service: self.service,
            root_cause_service: self.root_cause_service,
            category: self.category,
            status: str_to_status(&self.status),
            opened_at: self.opened_at,
            updated_at: self.updated_at,
            resolved_at: self.resolved_at,
            deploy_id: self.deploy_id,
            anomalies: self.anomalies.0,
            metrics_snapshot: self.metrics_snapshot.0,
            context: self.context.0,
            rca,
            rca_error: self.rca_error,
            feedback: self.rca_feedback_history.map(|j| j.0).unwrap_or_default(),
            remediations: self.remediations.0,
            correlated_alerts: self.correlated_alerts.0,
            healthy_polls: u32::try_from(self.healthy_polls).unwrap_or(0),
        }
    }
}

#[derive(sqlx::FromRow)]
struct DeployRow {
    id: Uuid,
    service: String,
    version: String,
    image: String,
    deployed_at: DateTime<Utc>,
    commit: Option<String>,
    has_db_migration: bool,
    marked_bad: bool,
    bad_reason: Option<String>,
    marked_bad_at: Option<DateTime<Utc>>,
    bad_incident_id: Option<Uuid>,
}

impl From<DeployRow> for DeployRecord {
    fn from(r: DeployRow) -> Self {
        Self {
            id: r.id,
            service: r.service,
            version: r.version,
            image: r.image,
            deployed_at: r.deployed_at,
            commit: r.commit,
            has_db_migration: r.has_db_migration,
            marked_bad: r.marked_bad,
            bad_reason: r.bad_reason,
            marked_bad_at: r.marked_bad_at,
            bad_incident_id: r.bad_incident_id,
        }
    }
}

#[derive(sqlx::FromRow)]
struct MaintenanceRow {
    service: String,
    active: bool,
    reason: String,
    set_at: DateTime<Utc>,
    until: Option<DateTime<Utc>>,
    silence_id: Option<String>,
}

impl From<MaintenanceRow> for MaintenanceWindow {
    fn from(r: MaintenanceRow) -> Self {
        Self {
            service: r.service,
            active: r.active,
            reason: r.reason,
            set_at: r.set_at,
            until: r.until,
            silence_id: r.silence_id,
        }
    }
}

#[derive(sqlx::FromRow)]
struct AccuracyAggRow {
    svc: String,
    correct: i64,
    incorrect: i64,
}

async fn pg_upsert_incident_tx(
    tx: &mut Transaction<'_, Postgres>,
    incident: &Incident,
) -> Result<(), sqlx::Error> {
    let healthy_polls = i32::try_from(incident.healthy_polls).unwrap_or(i32::MAX);
    sqlx::query(
        r#"
        INSERT INTO incidents (
            id, service, root_cause_service, category, status,
            opened_at, updated_at, resolved_at, deploy_id,
            anomalies, metrics_snapshot, context, rca_error,
            remediations, correlated_alerts, healthy_polls
        ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9,
            $10, $11, $12, $13,
            $14, $15, $16
        )
        ON CONFLICT (id) DO UPDATE SET
            service = EXCLUDED.service,
            root_cause_service = EXCLUDED.root_cause_service,
            category = EXCLUDED.category,
            status = EXCLUDED.status,
            updated_at = EXCLUDED.updated_at,
            resolved_at = EXCLUDED.resolved_at,
            deploy_id = EXCLUDED.deploy_id,
            anomalies = EXCLUDED.anomalies,
            metrics_snapshot = EXCLUDED.metrics_snapshot,
            context = EXCLUDED.context,
            rca_error = EXCLUDED.rca_error,
            remediations = EXCLUDED.remediations,
            correlated_alerts = EXCLUDED.correlated_alerts,
            healthy_polls = EXCLUDED.healthy_polls
        "#,
    )
    .bind(incident.id)
    .bind(&incident.service)
    .bind(&incident.root_cause_service)
    .bind(&incident.category)
    .bind(status_to_str(incident.status))
    .bind(incident.opened_at)
    .bind(incident.updated_at)
    .bind(incident.resolved_at)
    .bind(incident.deploy_id)
    .bind(SqlxJson(&incident.anomalies))
    .bind(SqlxJson(&incident.metrics_snapshot))
    .bind(SqlxJson(&incident.context))
    .bind(&incident.rca_error)
    .bind(SqlxJson(&incident.remediations))
    .bind(SqlxJson(&incident.correlated_alerts))
    .bind(healthy_polls)
    .execute(&mut **tx)
    .await?;

    if incident.rca.is_some() || !incident.feedback.is_empty() {
        let latest_fb = incident.feedback.last();
        let (
            has_rca,
            rc_svc,
            cat,
            summary,
            confidence,
            evidence,
            rec_action,
            insuff,
            loki_url,
            tempo_url,
        ) = match &incident.rca {
            Some(r) => (
                true,
                r.root_cause_service.as_str(),
                r.category.as_str(),
                r.summary.as_str(),
                r.confidence,
                r.evidence.as_slice(),
                r.recommended_action.as_ref(),
                r.insufficient_data,
                r.loki_url.as_deref(),
                r.tempo_url.as_deref(),
            ),
            None => (
                false,
                incident.root_cause_service.as_str(),
                incident.category.as_str(),
                "",
                0.0,
                &[][..],
                None,
                false,
                None,
                None,
            ),
        };

        sqlx::query(
            r#"
            INSERT INTO rca_reports (
                id, incident_id, service, root_cause_service, category,
                has_rca, summary, confidence, evidence, recommended_action,
                insufficient_data, loki_url, tempo_url,
                feedback_correct, feedback_note, feedback_submitted_at, feedback_history,
                created_at, updated_at
            ) VALUES (
                $1, $2, $3, $4, $5,
                $6, $7, $8, $9, $10,
                $11, $12, $13,
                $14, $15, $16, $17,
                $18, $19
            )
            ON CONFLICT (incident_id) DO UPDATE SET
                service = EXCLUDED.service,
                root_cause_service = EXCLUDED.root_cause_service,
                category = EXCLUDED.category,
                has_rca = EXCLUDED.has_rca,
                summary = EXCLUDED.summary,
                confidence = EXCLUDED.confidence,
                evidence = EXCLUDED.evidence,
                recommended_action = EXCLUDED.recommended_action,
                insufficient_data = EXCLUDED.insufficient_data,
                loki_url = EXCLUDED.loki_url,
                tempo_url = EXCLUDED.tempo_url,
                feedback_correct = COALESCE(EXCLUDED.feedback_correct, rca_reports.feedback_correct),
                feedback_note = COALESCE(EXCLUDED.feedback_note, rca_reports.feedback_note),
                feedback_submitted_at = COALESCE(EXCLUDED.feedback_submitted_at, rca_reports.feedback_submitted_at),
                feedback_history = CASE
                    WHEN jsonb_array_length(EXCLUDED.feedback_history) > 0 THEN EXCLUDED.feedback_history
                    ELSE rca_reports.feedback_history
                END,
                updated_at = EXCLUDED.updated_at
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(incident.id)
        .bind(&incident.service)
        .bind(rc_svc)
        .bind(cat)
        .bind(has_rca)
        .bind(summary)
        .bind(confidence)
        .bind(SqlxJson(evidence))
        .bind(rec_action.map(SqlxJson))
        .bind(insuff)
        .bind(loki_url)
        .bind(tempo_url)
        .bind(latest_fb.map(|f| f.correct))
        .bind(latest_fb.map(|f| f.note.as_str()))
        .bind(latest_fb.map(|f| f.submitted_at))
        .bind(SqlxJson(&incident.feedback))
        .bind(incident.opened_at)
        .bind(incident.updated_at)
        .execute(&mut **tx)
        .await?;
    }

    Ok(())
}

async fn pg_save_incident(pool: &PgPool, incident: &Incident) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    pg_upsert_incident_tx(&mut tx, incident).await?;
    tx.commit().await
}

async fn pg_list_incidents(
    pool: &PgPool,
    service: Option<&str>,
    status: Option<&str>,
) -> Result<Vec<Incident>, sqlx::Error> {
    let service_filter = service.map(|s| s.trim()).filter(|s| !s.is_empty());
    let status_filter = status.and_then(|st| match st.to_ascii_lowercase().as_str() {
        "open" => Some("open"),
        "resolved" => Some("resolved"),
        _ => None,
    });
    let sql = format!(
        "{INCIDENT_SELECT_SQL}
        WHERE ($1::TEXT IS NULL OR LOWER(i.service) = LOWER($1) OR LOWER(i.root_cause_service) = LOWER($1))
          AND ($2::TEXT IS NULL OR i.status = $2)
        ORDER BY i.opened_at DESC
        LIMIT $3"
    );
    let rows: Vec<IncidentRow> = sqlx::query_as(&sql)
        .bind(service_filter)
        .bind(status_filter)
        .bind(MAX_INCIDENTS_RETAINED as i64)
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().map(IncidentRow::into_incident).collect())
}

async fn pg_get_incident(pool: &PgPool, id: Uuid) -> Result<Option<Incident>, sqlx::Error> {
    let sql = format!("{INCIDENT_SELECT_SQL} WHERE i.id = $1");
    let row: Option<IncidentRow> = sqlx::query_as(&sql).bind(id).fetch_optional(pool).await?;
    Ok(row.map(IncidentRow::into_incident))
}

async fn pg_submit_feedback(
    pool: &PgPool,
    id: Uuid,
    correct: bool,
    note: String,
    now: DateTime<Utc>,
) -> Result<Option<Incident>, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let inc_meta: Option<(String, String, String)> = sqlx::query_as(
        "SELECT service, root_cause_service, category FROM incidents WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;

    let Some((service, root_cause_service, category)) = inc_meta else {
        tx.rollback().await?;
        return Ok(None);
    };

    let existing_history: Option<SqlxJson<Vec<FeedbackRecord>>> = sqlx::query_scalar(
        "SELECT feedback_history FROM rca_reports WHERE incident_id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?;

    let mut history = existing_history.map(|j| j.0).unwrap_or_default();
    push_bounded_vec(
        &mut history,
        FeedbackRecord {
            correct,
            note: note.clone(),
            submitted_at: now,
        },
        MAX_FEEDBACK_PER_INCIDENT,
    );

    sqlx::query(
        r#"
        INSERT INTO rca_reports (
            id, incident_id, service, root_cause_service, category,
            has_rca, feedback_correct, feedback_note, feedback_submitted_at, feedback_history,
            created_at, updated_at
        ) VALUES (
            $1, $2, $3, $4, $5,
            FALSE, $6, $7, $8, $9,
            $8, $8
        )
        ON CONFLICT (incident_id) DO UPDATE SET
            feedback_correct = EXCLUDED.feedback_correct,
            feedback_note = EXCLUDED.feedback_note,
            feedback_submitted_at = EXCLUDED.feedback_submitted_at,
            feedback_history = EXCLUDED.feedback_history,
            updated_at = EXCLUDED.updated_at
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(id)
    .bind(&service)
    .bind(&root_cause_service)
    .bind(&category)
    .bind(correct)
    .bind(&note)
    .bind(now)
    .bind(SqlxJson(&history))
    .execute(&mut *tx)
    .await?;

    sqlx::query("UPDATE incidents SET updated_at = $2 WHERE id = $1")
        .bind(id)
        .bind(now)
        .execute(&mut *tx)
        .await?;

    let sql = format!("{INCIDENT_SELECT_SQL} WHERE i.id = $1");
    let row: Option<IncidentRow> = sqlx::query_as(&sql)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(row.map(IncidentRow::into_incident))
}

async fn pg_rca_accuracy(
    pool: &PgPool,
    window_days: i64,
    cutoff: DateTime<Utc>,
    service: Option<&str>,
) -> Result<RcaAccuracyReport, sqlx::Error> {
    let rows: Vec<AccuracyAggRow> = sqlx::query_as(
        r#"
        SELECT
            LOWER(CASE WHEN TRIM(root_cause_service) <> '' THEN root_cause_service ELSE service END) AS svc,
            COUNT(*) FILTER (WHERE feedback_correct IS TRUE)::BIGINT AS correct,
            COUNT(*) FILTER (WHERE feedback_correct IS FALSE)::BIGINT AS incorrect
        FROM rca_reports
        WHERE feedback_correct IS NOT NULL
          AND feedback_submitted_at >= $1
          AND ($2::TEXT IS NULL OR LOWER(CASE WHEN TRIM(root_cause_service) <> '' THEN root_cause_service ELSE service END) = LOWER($2))
        GROUP BY 1
        ORDER BY 1 ASC
        "#,
    )
    .bind(cutoff)
    .bind(service)
    .fetch_all(pool)
    .await?;

    let per_service = rows
        .into_iter()
        .map(|r| {
            (
                r.svc,
                u64::try_from(r.correct).unwrap_or(0),
                u64::try_from(r.incorrect).unwrap_or(0),
            )
        })
        .collect();
    Ok(build_rca_accuracy_report(window_days, per_service))
}

async fn pg_upsert_deploy_tx(
    tx: &mut Transaction<'_, Postgres>,
    deploy: &DeployRecord,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        r#"
        INSERT INTO deploy_events (
            id, service, version, image, deployed_at, commit, has_db_migration,
            marked_bad, bad_reason, marked_bad_at, bad_incident_id
        ) VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            $8, $9, $10, $11
        )
        ON CONFLICT (id) DO UPDATE SET
            service = EXCLUDED.service,
            version = EXCLUDED.version,
            image = EXCLUDED.image,
            deployed_at = EXCLUDED.deployed_at,
            commit = EXCLUDED.commit,
            has_db_migration = EXCLUDED.has_db_migration,
            marked_bad = EXCLUDED.marked_bad,
            bad_reason = EXCLUDED.bad_reason,
            marked_bad_at = EXCLUDED.marked_bad_at,
            bad_incident_id = EXCLUDED.bad_incident_id
        "#,
    )
    .bind(deploy.id)
    .bind(&deploy.service)
    .bind(&deploy.version)
    .bind(&deploy.image)
    .bind(deploy.deployed_at)
    .bind(&deploy.commit)
    .bind(deploy.has_db_migration)
    .bind(deploy.marked_bad)
    .bind(&deploy.bad_reason)
    .bind(deploy.marked_bad_at)
    .bind(deploy.bad_incident_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn pg_save_deploy(pool: &PgPool, deploy: &DeployRecord) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    pg_upsert_deploy_tx(&mut tx, deploy).await?;
    tx.commit().await
}

async fn pg_get_deploy(pool: &PgPool, id: Uuid) -> Result<Option<DeployRecord>, sqlx::Error> {
    let row: Option<DeployRow> = sqlx::query_as(
        r#"
        SELECT id, service, version, image, deployed_at, commit, has_db_migration,
               marked_bad, bad_reason, marked_bad_at, bad_incident_id
        FROM deploy_events
        WHERE id = $1
        "#,
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(DeployRecord::from))
}

async fn pg_list_deploys(
    pool: &PgPool,
    service: Option<&str>,
) -> Result<Vec<DeployRecord>, sqlx::Error> {
    let service_filter = service.map(|s| s.trim()).filter(|s| !s.is_empty());
    let rows: Vec<DeployRow> = sqlx::query_as(
        r#"
        SELECT id, service, version, image, deployed_at, commit, has_db_migration,
               marked_bad, bad_reason, marked_bad_at, bad_incident_id
        FROM deploy_events
        WHERE ($1::TEXT IS NULL OR LOWER(service) = LOWER($1))
        ORDER BY deployed_at DESC
        LIMIT $2
        "#,
    )
    .bind(service_filter)
    .bind(MAX_DEPLOYS_RETAINED as i64)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(DeployRecord::from).collect())
}

async fn pg_mark_deploy_bad(
    pool: &PgPool,
    deploy: &DeployRecord,
    incident: &Incident,
) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    pg_upsert_deploy_tx(&mut tx, deploy).await?;
    pg_upsert_incident_tx(&mut tx, incident).await?;
    tx.commit().await
}

async fn pg_set_maintenance(
    pool: &PgPool,
    window: &MaintenanceWindow,
    now: DateTime<Utc>,
) -> Result<Vec<(String, String)>, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let mut stale_silences: Vec<(String, String)> = Vec::new();

    if window.active {
        sqlx::query(
            "DELETE FROM maintenance_windows WHERE active = FALSE OR (until IS NOT NULL AND until <= $1)",
        )
        .bind(now)
        .execute(&mut *tx)
        .await?;

        let existing: Option<(Option<String>,)> = sqlx::query_as(
            "SELECT silence_id FROM maintenance_windows WHERE service = $1 FOR UPDATE",
        )
        .bind(&window.service)
        .fetch_optional(&mut *tx)
        .await?;

        if let Some((Some(old_sid),)) = existing {
            if window.silence_id.as_deref() != Some(old_sid.as_str()) {
                stale_silences.push((window.service.clone(), old_sid));
            }
        } else {
            let count: i64 = sqlx::query_scalar("SELECT COUNT(*)::BIGINT FROM maintenance_windows")
                .fetch_one(&mut *tx)
                .await?;
            if count as usize >= MAX_MAINTENANCE_WINDOWS {
                let evicted: Option<(String, Option<String>)> = sqlx::query_as(
                    r#"
                    DELETE FROM maintenance_windows
                    WHERE service = (
                        SELECT service FROM maintenance_windows ORDER BY set_at ASC LIMIT 1
                    )
                    RETURNING service, silence_id
                    "#,
                )
                .fetch_optional(&mut *tx)
                .await?;
                if let Some((ev_svc, Some(ev_sid))) = evicted {
                    stale_silences.push((ev_svc, ev_sid));
                }
            }
        }

        sqlx::query(
            r#"
            INSERT INTO maintenance_windows (service, active, reason, set_at, until, silence_id)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (service) DO UPDATE SET
                active = EXCLUDED.active,
                reason = EXCLUDED.reason,
                set_at = EXCLUDED.set_at,
                until = EXCLUDED.until,
                silence_id = EXCLUDED.silence_id
            "#,
        )
        .bind(&window.service)
        .bind(window.active)
        .bind(&window.reason)
        .bind(window.set_at)
        .bind(window.until)
        .bind(&window.silence_id)
        .execute(&mut *tx)
        .await?;
    } else {
        let removed: Option<(Option<String>,)> = sqlx::query_as(
            "DELETE FROM maintenance_windows WHERE service = $1 RETURNING silence_id",
        )
        .bind(&window.service)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some((Some(old_sid),)) = removed {
            stale_silences.push((window.service.clone(), old_sid));
        }
    }

    tx.commit().await?;
    Ok(stale_silences)
}

async fn pg_list_maintenance(
    pool: &PgPool,
    now: DateTime<Utc>,
) -> Result<Vec<MaintenanceWindow>, sqlx::Error> {
    sqlx::query(
        "DELETE FROM maintenance_windows WHERE active = FALSE OR (until IS NOT NULL AND until <= $1)",
    )
    .bind(now)
    .execute(pool)
    .await?;

    let rows: Vec<MaintenanceRow> = sqlx::query_as(
        r#"
        SELECT service, active, reason, set_at, until, silence_id
        FROM maintenance_windows
        WHERE active = TRUE AND (until IS NULL OR until > $1)
        ORDER BY service ASC
        "#,
    )
    .bind(now)
    .fetch_all(pool)
    .await?;

    Ok(rows.into_iter().map(MaintenanceWindow::from).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_compute_rca_accuracy_from_verdicts_pure_math() {
        let empty = compute_rca_accuracy_from_verdicts(30, &[]);
        assert_eq!(empty.window_days, 30);
        assert_eq!(empty.total, 0);
        assert_eq!(empty.correct, 0);
        assert_eq!(empty.incorrect, 0);
        assert_eq!(empty.accuracy_rate, None);
        assert!(empty.by_service.is_empty());

        let verdicts = vec![
            ("payment".to_string(), true),
            ("PAYMENT".to_string(), true),
            ("payment".to_string(), false),
            ("order".to_string(), true),
            ("order".to_string(), true),
        ];
        let report = compute_rca_accuracy_from_verdicts(30, &verdicts);
        assert_eq!(report.total, 5);
        assert_eq!(report.correct, 4);
        assert_eq!(report.incorrect, 1);
        assert!((report.accuracy_rate.unwrap() - 0.8).abs() < 1e-9);
        assert_eq!(report.by_service.len(), 2);
        assert_eq!(report.by_service[0].service, "order");
        assert_eq!(report.by_service[0].correct, 2);
        assert_eq!(report.by_service[0].incorrect, 0);
        assert!((report.by_service[0].accuracy_rate.unwrap() - 1.0).abs() < 1e-9);
        assert_eq!(report.by_service[1].service, "payment");
        assert_eq!(report.by_service[1].correct, 2);
        assert_eq!(report.by_service[1].incorrect, 1);
        assert!((report.by_service[1].accuracy_rate.unwrap() - (2.0 / 3.0)).abs() < 1e-9);
    }

    #[test]
    fn test_effective_rca_service_falls_back_to_incident_service() {
        assert_eq!(effective_rca_service("Payment", "gateway"), "payment");
        assert_eq!(effective_rca_service("   ", "Order"), "order");
    }
}
