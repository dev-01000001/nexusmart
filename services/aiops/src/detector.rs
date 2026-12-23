use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::time::Duration;

use chrono::Utc;
use serde::Deserialize;
use tokio::net::TcpStream;
use tracing::{info, warn};
use url::Url;

use crate::config::Config;
use crate::http_client::ResilientHttpClient;
use crate::metrics::Metrics;
use crate::models::AnomalySignal;

pub const METRIC_SERVICE_UP: &str = "service_up";
pub const METRIC_DEPENDENCY_UP: &str = "dependency_up";
pub const METRIC_ERROR_RATE: &str = "error_rate";
pub const METRIC_HTTP_503_RATE: &str = "http_503_rate";
pub const METRIC_LATENCY_P95: &str = "latency_p95";
pub const METRIC_CPU_CORES: &str = "cpu_cores";
pub const METRIC_MEMORY_BYTES: &str = "memory_bytes";

const MIB: f64 = 1024.0 * 1024.0;

// At or above these a value is an anomaly whatever its baseline is.
pub const HARD_ERROR_RATE: f64 = 0.20;
pub const HARD_HTTP_503_RATE: f64 = 0.05;
pub const HARD_LATENCY_P95: f64 = 0.85;
pub const HARD_CPU_CORES: f64 = 0.70;
pub const HARD_MEMORY_BYTES: f64 = 512.0 * MIB;

const MAX_BASELINE_POINTS_PER_QUERY: u64 = 10_000;

const PROMQL_UP: &str = r#"up{job="nexusmart-services"}"#;
const PROMQL_HTTP_ERR: &str = r#"sum by (service) (rate(http_requests_total{job="nexusmart-services",status=~"5.."}[1m])) / clamp_min(sum by (service) (rate(http_requests_total{job="nexusmart-services"}[1m])), 0.001)"#;
const PROMQL_GRPC_ERR: &str = r#"sum by (service) (rate(grpc_errors_total{job="nexusmart-services",code=~"Internal|Unavailable|DeadlineExceeded|Unknown|Aborted|ResourceExhausted"}[1m])) / clamp_min(sum by (service) (rate(grpc_requests_total{job="nexusmart-services"}[1m])), 0.001)"#;
const PROMQL_HTTP_503: &str =
    r#"sum by (service) (rate(http_requests_total{job="nexusmart-services",status="503"}[1m]))"#;
const PROMQL_HTTP_P95: &str = r#"max by (service) (histogram_quantile(0.95, sum by (service, le) (rate(http_request_duration_seconds_bucket{job="nexusmart-services"}[1m])))) and (sum by (service) (rate(http_request_duration_seconds_count{job="nexusmart-services"}[1m])) > 0.35)"#;
const PROMQL_GRPC_P95: &str = r#"max by (service) (histogram_quantile(0.95, sum by (service, le) (rate(grpc_request_duration_seconds_bucket{job="nexusmart-services"}[1m])))) and (sum by (service) (rate(grpc_request_duration_seconds_count{job="nexusmart-services"}[1m])) > 0.35)"#;
const PROMQL_CPU_CADV: &str = r#"sum by (service) (rate(container_cpu_usage_seconds_total{job!="otel-collector",service!=""}[1m]))"#;
const PROMQL_CPU_PROC: &str =
    r#"sum by (service) (rate(process_cpu_seconds_total{job="nexusmart-services"}[1m]))"#;
const PROMQL_MEM_CADV: &str =
    r#"sum by (service) (container_memory_working_set_bytes{job!="otel-collector",service!=""})"#;
const PROMQL_MEM_PROC: &str =
    r#"sum by (service) (process_resident_memory_bytes{job="nexusmart-services"})"#;
const PROMQL_DEP_UP: &str = r#"nexusmart_dependency_up{job="nexusmart-services"}"#;

#[derive(Debug, Clone)]
pub struct SeriesStats {
    pub mean: f64,
    pub std_dev: f64,
    pub z_score: f64,
    pub prev_ewma: f64,
    pub ewma: f64,
    pub ewma_deviation: f64,
    pub prior_count: usize,
}

#[derive(Debug, Clone)]
pub struct RollingSeries {
    samples: VecDeque<f64>,
    max_len: usize,
    alpha: f64,
    ewma: Option<f64>,
}

impl RollingSeries {
    pub fn new(max_len: usize, alpha: f64) -> Self {
        Self {
            samples: VecDeque::with_capacity(max_len),
            max_len: max_len.max(5),
            alpha: alpha.clamp(0.01, 1.0),
            ewma: None,
        }
    }

    /// Evaluates `value` against prior rolling mean/std_dev and EWMA, then updates state.
    pub fn observe(&mut self, value: f64, min_std_floor: f64, ewma_floor: f64) -> SeriesStats {
        let prior_count = self.samples.len();
        let (mean, std_dev) = if prior_count == 0 {
            (value, 0.0)
        } else {
            let sum: f64 = self.samples.iter().sum();
            let mean = sum / (prior_count as f64);
            let var = self
                .samples
                .iter()
                .map(|x| {
                    let d = x - mean;
                    d * d
                })
                .sum::<f64>()
                / (prior_count as f64);
            (mean, var.sqrt())
        };

        let z_score = if prior_count == 0 {
            0.0
        } else {
            (value - mean) / std_dev.max(min_std_floor)
        };

        let prev_ewma = self.ewma.unwrap_or(value);
        let ewma_deviation = if self.ewma.is_none() {
            0.0
        } else {
            (value - prev_ewma) / prev_ewma.abs().max(ewma_floor)
        };

        let next_ewma = match self.ewma {
            Some(prev) => self.alpha * value + (1.0 - self.alpha) * prev,
            None => value,
        };
        self.ewma = Some(next_ewma);

        if self.samples.len() >= self.max_len {
            self.samples.pop_front();
        }
        self.samples.push_back(value);

        SeriesStats {
            mean,
            std_dev,
            z_score,
            prev_ewma,
            ewma: next_ewma,
            ewma_deviation,
            prior_count,
        }
    }

    pub fn current_ewma(&self) -> Option<f64> {
        self.ewma
    }

    pub fn len(&self) -> usize {
        self.samples.len()
    }

    pub fn is_empty(&self) -> bool {
        self.samples.is_empty()
    }

    /// Seeds historical baseline samples in chronological order, expanding capacity up to
    /// `MAX_BASELINE_POINTS_PER_QUERY` so multi-day baselines are retained beyond the short RAM window.
    pub fn seed_baseline(&mut self, values: &[f64]) {
        let finite: Vec<f64> = values.iter().copied().filter(|v| v.is_finite()).collect();
        if finite.is_empty() {
            return;
        }
        let cap = finite.len().min(MAX_BASELINE_POINTS_PER_QUERY as usize);
        if cap > self.max_len {
            self.max_len = cap;
        }
        let start = finite.len().saturating_sub(self.max_len);
        for &v in &finite[start..] {
            self.ewma = Some(match self.ewma {
                Some(prev) => self.alpha * v + (1.0 - self.alpha) * prev,
                None => v,
            });
            if self.samples.len() >= self.max_len {
                self.samples.pop_front();
            }
            self.samples.push_back(v);
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct BaselineLoadReport {
    pub baseline_days: u32,
    pub step_secs: u64,
    pub loaded_series: usize,
    pub loaded_samples: usize,
    pub errors: Vec<String>,
}

/// Computes a Prometheus `query_range` step aligned with `poll_interval_secs` while staying
/// within Prometheus's 11,000 points-per-series resolution limit.
pub fn compute_baseline_step_secs(range_secs: u64, poll_interval_secs: u64) -> u64 {
    let poll = poll_interval_secs.max(1);
    if range_secs == 0 {
        return poll;
    }
    let min_step = range_secs.div_ceil(MAX_BASELINE_POINTS_PER_QUERY).max(1);
    if min_step <= poll {
        poll
    } else {
        min_step.div_ceil(poll).saturating_mul(poll)
    }
}

#[derive(Debug, Clone, Default)]
pub struct PollSnapshot {
    pub service_up: HashMap<String, bool>,
    pub dependencies: HashMap<String, bool>,
    pub service_metrics: HashMap<String, HashMap<String, f64>>,
    pub anomalies: Vec<AnomalySignal>,
    pub prometheus_ok: bool,
    pub errors: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct PromQueryResponse {
    status: String,
    data: Option<PromData>,
}

#[derive(Debug, Deserialize)]
struct PromData {
    #[serde(default)]
    result: Vec<PromSample>,
}

#[derive(Debug, Deserialize)]
struct PromSample {
    metric: HashMap<String, String>,
    value: Option<(f64, String)>,
}

#[derive(Debug, Deserialize)]
struct PromRangeResponse {
    status: String,
    data: Option<PromRangeData>,
}

#[derive(Debug, Deserialize)]
struct PromRangeData {
    #[serde(default)]
    result: Vec<PromMatrixSeries>,
}

#[derive(Debug, Deserialize)]
struct PromMatrixSeries {
    metric: HashMap<String, String>,
    #[serde(default)]
    values: Vec<(f64, String)>,
}

pub struct Detector {
    config: Config,
    http: ResilientHttpClient,
    metrics: Metrics,
    series: HashMap<(String, String), RollingSeries>,
    seen_up: HashSet<String>,
    initially_down: HashSet<String>,
    poll_count: u64,
}

impl Detector {
    pub fn new(config: Config, http: ResilientHttpClient, metrics: Metrics) -> Self {
        Self {
            config,
            http,
            metrics,
            series: HashMap::new(),
            seen_up: HashSet::new(),
            initially_down: HashSet::new(),
            poll_count: 0,
        }
    }

    pub fn series_len(&self, service: &str, metric: &str) -> usize {
        self.series
            .get(&(service.to_string(), metric.to_string()))
            .map_or(0, RollingSeries::len)
    }

    /// Loads multi-day historical baseline samples from Prometheus `/api/v1/query_range` at startup.
    /// Prometheus failures are logged and result in an empty baseline without aborting startup.
    pub async fn load_baseline(&mut self) -> BaselineLoadReport {
        let baseline_days = self.config.baseline_days;
        if baseline_days == 0 {
            return BaselineLoadReport::default();
        }

        let range_secs = u64::from(baseline_days).saturating_mul(86_400);
        let step_secs = compute_baseline_step_secs(range_secs, self.config.poll_interval_secs);
        let end = Utc::now().timestamp();
        let start = end.saturating_sub(range_secs as i64);

        let mut report = BaselineLoadReport {
            baseline_days,
            step_secs,
            loaded_series: 0,
            loaded_samples: 0,
            errors: Vec::new(),
        };

        let (
            r_http_err,
            r_grpc_err,
            r_http_503,
            r_http_p95,
            r_grpc_p95,
            r_cpu_cadv,
            r_cpu_proc,
            r_mem_cadv,
            r_mem_proc,
        ) = tokio::join!(
            self.query_range_by_service(PROMQL_HTTP_ERR, start, end, step_secs),
            self.query_range_by_service(PROMQL_GRPC_ERR, start, end, step_secs),
            self.query_range_by_service(PROMQL_HTTP_503, start, end, step_secs),
            self.query_range_by_service(PROMQL_HTTP_P95, start, end, step_secs),
            self.query_range_by_service(PROMQL_GRPC_P95, start, end, step_secs),
            self.query_range_by_service(PROMQL_CPU_CADV, start, end, step_secs),
            self.query_range_by_service(PROMQL_CPU_PROC, start, end, step_secs),
            self.query_range_by_service(PROMQL_MEM_CADV, start, end, step_secs),
            self.query_range_by_service(PROMQL_MEM_PROC, start, end, step_secs),
        );

        let http_err = unwrap_range("http_error_rate", r_http_err, &mut report.errors);
        let grpc_err = unwrap_range("grpc_error_rate", r_grpc_err, &mut report.errors);
        let http_503 = unwrap_range("http_503_rate", r_http_503, &mut report.errors);
        let http_p95 = unwrap_range("http_latency_p95", r_http_p95, &mut report.errors);
        let grpc_p95 = unwrap_range("grpc_latency_p95", r_grpc_p95, &mut report.errors);
        let cpu_cadv = unwrap_range("container_cpu", r_cpu_cadv, &mut report.errors);
        let cpu_proc = unwrap_range("process_cpu", r_cpu_proc, &mut report.errors);
        let mem_cadv = unwrap_range("container_memory", r_mem_cadv, &mut report.errors);
        let mem_proc = unwrap_range("process_memory", r_mem_proc, &mut report.errors);

        let services = self.config.monitored_services.clone();
        for svc in &services {
            let err_vals =
                merge_range_max(http_err.get(svc), grpc_err.get(svc), |v| v.clamp(0.0, 1.0));
            self.seed_series(svc, METRIC_ERROR_RATE, &err_vals, &mut report);

            if let Some(m) = http_503.get(svc) {
                let vals: Vec<f64> = m.values().map(|v| v.max(0.0)).collect();
                self.seed_series(svc, METRIC_HTTP_503_RATE, &vals, &mut report);
            }

            let p95_vals = merge_range_max(http_p95.get(svc), grpc_p95.get(svc), |v| v);
            self.seed_series(svc, METRIC_LATENCY_P95, &p95_vals, &mut report);

            let cpu_vals = merge_range_fallback(cpu_cadv.get(svc), cpu_proc.get(svc));
            self.seed_series(svc, METRIC_CPU_CORES, &cpu_vals, &mut report);

            let mem_vals = merge_range_fallback(mem_cadv.get(svc), mem_proc.get(svc));
            self.seed_series(svc, METRIC_MEMORY_BYTES, &mem_vals, &mut report);
        }

        if !report.errors.is_empty() {
            warn!(
                service = "aiops",
                baseline_days,
                step_secs,
                loaded_series = report.loaded_series,
                loaded_samples = report.loaded_samples,
                error_count = report.errors.len(),
                first_error = %report.errors[0],
                "Prometheus baseline query_range encountered errors; starting with available/empty baseline"
            );
        } else {
            info!(
                service = "aiops",
                baseline_days,
                step_secs,
                loaded_series = report.loaded_series,
                loaded_samples = report.loaded_samples,
                "loaded multi-day Prometheus baseline"
            );
        }

        report
    }

    fn seed_series(
        &mut self,
        service: &str,
        metric: &str,
        values: &[f64],
        report: &mut BaselineLoadReport,
    ) {
        if values.is_empty() {
            return;
        }
        let key = (service.to_string(), metric.to_string());
        let rolling = self.series.entry(key).or_insert_with(|| {
            RollingSeries::new(self.config.rolling_window, self.config.ewma_alpha)
        });
        let before = rolling.len();
        rolling.seed_baseline(values);
        let added = rolling.len().saturating_sub(before);
        if added > 0 {
            report.loaded_series += 1;
            report.loaded_samples += added;
        }
    }

    pub async fn check_prometheus_ready(&self) -> Result<(), String> {
        let ready_url = format!("{}/-/ready", self.config.prometheus_url);
        match self.http.probe_http(&ready_url).await {
            Ok(true) => Ok(()),
            Ok(false) => {
                // Fallback for mock servers that only expose /api/v1/query.
                self.query_prom_instant("up")
                    .await
                    .map(|_| ())
                    .map_err(|e| format!("prometheus not ready: {e}"))
            }
            Err(e) => Err(e),
        }
    }

    pub async fn poll_once(&mut self) -> PollSnapshot {
        self.poll_count = self.poll_count.saturating_add(1);
        let mut snapshot = PollSnapshot::default();

        // 1. Direct dependency probes (NATS HTTP healthz, optional Postgres/Redis TCP)
        let nats_probe = self.probe_nats().await;
        if let Some(up) = nats_probe {
            snapshot.dependencies.insert("nats".to_string(), up);
            self.metrics.set_dependency_up("nats", up);
        }
        if let Some(ref addr) = self.config.postgres_tcp_addr {
            let up = probe_tcp(addr).await;
            snapshot.dependencies.insert("postgres".to_string(), up);
            self.metrics.set_dependency_up("postgres", up);
        }
        if let Some(ref addr) = self.config.redis_tcp_addr {
            let up = probe_tcp(addr).await;
            snapshot.dependencies.insert("redis".to_string(), up);
            self.metrics.set_dependency_up("redis", up);
        }

        // 2. Query Prometheus concurrently (filter job="nexusmart-services" to prevent double-counting)
        let (
            r_up,
            r_http_err,
            r_grpc_err,
            r_http_503,
            r_http_p95,
            r_grpc_p95,
            r_cpu_cadv,
            r_cpu_proc,
            r_mem_cadv,
            r_mem_proc,
            r_dep_up,
        ) = tokio::join!(
            self.query_by_label(PROMQL_UP, "service"),
            self.query_by_label(PROMQL_HTTP_ERR, "service"),
            self.query_by_label(PROMQL_GRPC_ERR, "service"),
            self.query_by_label(PROMQL_HTTP_503, "service"),
            self.query_by_label(PROMQL_HTTP_P95, "service"),
            self.query_by_label(PROMQL_GRPC_P95, "service"),
            self.query_by_label(PROMQL_CPU_CADV, "service"),
            self.query_by_label(PROMQL_CPU_PROC, "service"),
            self.query_by_label(PROMQL_MEM_CADV, "service"),
            self.query_by_label(PROMQL_MEM_PROC, "service"),
            self.query_by_label(PROMQL_DEP_UP, "dependency"),
        );

        let mut prom_succeeded = false;
        let up_map = unwrap_query("up", r_up, &mut prom_succeeded, &mut snapshot.errors);
        let http_err_map = unwrap_query(
            "http_error_rate",
            r_http_err,
            &mut prom_succeeded,
            &mut snapshot.errors,
        );
        let grpc_err_map = unwrap_query(
            "grpc_error_rate",
            r_grpc_err,
            &mut prom_succeeded,
            &mut snapshot.errors,
        );
        let http_503_map = unwrap_query(
            "http_503_rate",
            r_http_503,
            &mut prom_succeeded,
            &mut snapshot.errors,
        );
        let http_p95_map = unwrap_query(
            "http_latency_p95",
            r_http_p95,
            &mut prom_succeeded,
            &mut snapshot.errors,
        );
        let grpc_p95_map = unwrap_query(
            "grpc_latency_p95",
            r_grpc_p95,
            &mut prom_succeeded,
            &mut snapshot.errors,
        );
        let mut cpu_map = unwrap_query(
            "container_cpu",
            r_cpu_cadv,
            &mut prom_succeeded,
            &mut snapshot.errors,
        );
        let cpu_proc_map = unwrap_query(
            "process_cpu",
            r_cpu_proc,
            &mut prom_succeeded,
            &mut snapshot.errors,
        );
        for (svc, val) in cpu_proc_map {
            cpu_map.entry(svc).or_insert(val);
        }

        let mut mem_map = unwrap_query(
            "container_memory",
            r_mem_cadv,
            &mut prom_succeeded,
            &mut snapshot.errors,
        );
        let mem_proc_map = unwrap_query(
            "process_memory",
            r_mem_proc,
            &mut prom_succeeded,
            &mut snapshot.errors,
        );
        for (svc, val) in mem_proc_map {
            mem_map.entry(svc).or_insert(val);
        }

        let prom_dep_map = unwrap_query(
            "dependency_up",
            r_dep_up,
            &mut prom_succeeded,
            &mut snapshot.errors,
        );
        for (dep, val) in prom_dep_map {
            snapshot.dependencies.entry(dep).or_insert(val >= 0.5);
        }

        snapshot.prometheus_ok = prom_succeeded;

        // 3. Evaluate dependency anomalies (e.g. NATS outage)
        let now = Utc::now();
        for (dep, is_up) in &snapshot.dependencies {
            let val = if *is_up { 1.0 } else { 0.0 };
            snapshot
                .service_metrics
                .entry(dep.clone())
                .or_default()
                .insert(METRIC_DEPENDENCY_UP.to_string(), val);
            if !*is_up {
                self.metrics.record_anomaly(dep, METRIC_DEPENDENCY_UP);
                snapshot.anomalies.push(AnomalySignal {
                    service: dep.clone(),
                    metric: METRIC_DEPENDENCY_UP.to_string(),
                    value: 0.0,
                    mean: 1.0,
                    std_dev: 0.0,
                    z_score: -10.0,
                    ewma: 0.0,
                    ewma_deviation: -1.0,
                    threshold_breached: true,
                    statistical_breached: false,
                    reason: format!("dependency '{dep}' health probe is DOWN (up=0)"),
                    observed_at: now,
                });
            }
        }

        // 4. Evaluate each monitored service
        let services = self.config.monitored_services.clone();
        for svc in &services {
            let entry = snapshot.service_metrics.entry(svc.clone()).or_default();

            // 4a. Service availability (up)
            if let Some(&up_val) = up_map.get(svc) {
                let is_up = up_val >= 0.5;
                entry.insert(METRIC_SERVICE_UP.to_string(), up_val);

                if is_up {
                    snapshot.service_up.insert(svc.clone(), true);
                    self.seen_up.insert(svc.clone());
                    self.initially_down.remove(svc);
                } else {
                    let should_ignore = self.config.ignore_initially_down
                        && !self.seen_up.contains(svc)
                        && (self.poll_count == 1 || self.initially_down.contains(svc));
                    if should_ignore {
                        if self.initially_down.insert(svc.clone()) {
                            warn!(
                                service = "aiops",
                                target = svc,
                                "monitored target is down at startup; deferring service_up alert until target is observed healthy"
                            );
                        }
                    } else {
                        snapshot.service_up.insert(svc.clone(), false);
                        self.metrics.record_anomaly(svc, METRIC_SERVICE_UP);
                        snapshot.anomalies.push(AnomalySignal {
                            service: svc.clone(),
                            metric: METRIC_SERVICE_UP.to_string(),
                            value: 0.0,
                            mean: 1.0,
                            std_dev: 0.0,
                            z_score: -10.0,
                            ewma: 0.0,
                            ewma_deviation: -1.0,
                            threshold_breached: true,
                            statistical_breached: false,
                            reason: format!("service '{svc}' scrape target is DOWN (up=0)"),
                            observed_at: now,
                        });
                    }
                }
            }

            // 4b. Error rate (max of HTTP 5xx ratio and gRPC server error ratio)
            let http_err = http_err_map
                .get(svc)
                .copied()
                .unwrap_or(0.0)
                .clamp(0.0, 1.0);
            let grpc_err = grpc_err_map
                .get(svc)
                .copied()
                .unwrap_or(0.0)
                .clamp(0.0, 1.0);
            let err_rate = http_err.max(grpc_err);
            let http_503 = http_503_map.get(svc).copied().unwrap_or(0.0).max(0.0);

            if http_err_map.contains_key(svc)
                || grpc_err_map.contains_key(svc)
                || up_map.get(svc).copied().unwrap_or(0.0) >= 0.5
            {
                entry.insert("http_error_rate".to_string(), http_err);
                entry.insert("grpc_error_rate".to_string(), grpc_err);
                entry.insert(METRIC_ERROR_RATE.to_string(), err_rate);
                if let Some(sig) = self.evaluate_metric(
                    svc,
                    METRIC_ERROR_RATE,
                    err_rate,
                    0.01,
                    0.01,
                    0.05,
                    HARD_ERROR_RATE,
                    now,
                ) {
                    snapshot.anomalies.push(sig);
                }
            }

            if http_503 > 0.0 || http_503_map.contains_key(svc) {
                entry.insert(METRIC_HTTP_503_RATE.to_string(), http_503);
                if let Some(sig) = self.evaluate_metric(
                    svc,
                    METRIC_HTTP_503_RATE,
                    http_503,
                    0.01,
                    0.01,
                    0.03,
                    HARD_HTTP_503_RATE,
                    now,
                ) {
                    snapshot.anomalies.push(sig);
                }
            }

            // 4c. Latency p95 (max of HTTP p95 and gRPC p95)
            let http_p95 = http_p95_map.get(svc).copied();
            let grpc_p95 = grpc_p95_map.get(svc).copied();
            if let Some(v) = http_p95 {
                entry.insert("http_latency_p95".to_string(), v);
            }
            if let Some(v) = grpc_p95 {
                entry.insert("grpc_latency_p95".to_string(), v);
            }
            let combined_p95 = match (http_p95, grpc_p95) {
                (Some(a), Some(b)) => Some(a.max(b)),
                (Some(a), None) => Some(a),
                (None, Some(b)) => Some(b),
                (None, None) => None,
            };
            if let Some(p95) = combined_p95 {
                entry.insert(METRIC_LATENCY_P95.to_string(), p95);
                if let Some(sig) = self.evaluate_metric(
                    svc,
                    METRIC_LATENCY_P95,
                    p95,
                    0.02,
                    0.05,
                    0.45,
                    HARD_LATENCY_P95,
                    now,
                ) {
                    snapshot.anomalies.push(sig);
                }
            }

            // 4d. CPU cores
            if let Some(&cpu) = cpu_map.get(svc) {
                entry.insert(METRIC_CPU_CORES.to_string(), cpu);
                if let Some(sig) = self.evaluate_metric(
                    svc,
                    METRIC_CPU_CORES,
                    cpu,
                    0.05,
                    0.05,
                    0.30,
                    HARD_CPU_CORES,
                    now,
                ) {
                    snapshot.anomalies.push(sig);
                }
            }

            // 4e. Memory bytes
            if let Some(&mem) = mem_map.get(svc) {
                entry.insert(METRIC_MEMORY_BYTES.to_string(), mem);
                if let Some(sig) = self.evaluate_metric(
                    svc,
                    METRIC_MEMORY_BYTES,
                    mem,
                    16.0 * MIB,
                    32.0 * MIB,
                    256.0 * MIB,
                    HARD_MEMORY_BYTES,
                    now,
                ) {
                    snapshot.anomalies.push(sig);
                }
            }
        }

        snapshot
    }

    #[allow(clippy::too_many_arguments)]
    pub fn evaluate_metric(
        &mut self,
        service: &str,
        metric: &str,
        value: f64,
        min_std_floor: f64,
        ewma_floor: f64,
        min_stat_value: f64,
        hard_threshold: f64,
        observed_at: chrono::DateTime<Utc>,
    ) -> Option<AnomalySignal> {
        if !value.is_finite() {
            return None;
        }
        let key = (service.to_string(), metric.to_string());
        let rolling = self.series.entry(key).or_insert_with(|| {
            RollingSeries::new(self.config.rolling_window, self.config.ewma_alpha)
        });
        let stats = rolling.observe(value, min_std_floor, ewma_floor);

        let threshold_breached = value >= hard_threshold;
        let statistical_breached = stats.prior_count >= self.config.warmup_samples
            && value >= min_stat_value
            && (stats.z_score >= self.config.zscore_threshold
                || stats.ewma_deviation >= self.config.ewma_dev_threshold);

        if threshold_breached || statistical_breached {
            self.metrics.record_anomaly(service, metric);
            let reason = match (threshold_breached, statistical_breached) {
                (true, true) => format!(
                    "{metric}={value:.4} breached hard threshold ({hard_threshold:.4}) and statistical baseline (z={:.2}, ewma_dev={:.2})",
                    stats.z_score, stats.ewma_deviation
                ),
                (true, false) => format!(
                    "{metric}={value:.4} breached safety threshold ({hard_threshold:.4})"
                ),
                (false, true) => format!(
                    "{metric}={value:.4} breached statistical baseline (z={:.2}, ewma_dev={:.2}, mean={:.4}, prev_ewma={:.4})",
                    stats.z_score, stats.ewma_deviation, stats.mean, stats.prev_ewma
                ),
                (false, false) => unreachable!(),
            };
            Some(AnomalySignal {
                service: service.to_string(),
                metric: metric.to_string(),
                value,
                mean: stats.mean,
                std_dev: stats.std_dev,
                z_score: stats.z_score,
                ewma: stats.ewma,
                ewma_deviation: stats.ewma_deviation,
                threshold_breached,
                statistical_breached,
                reason,
                observed_at,
            })
        } else {
            None
        }
    }

    async fn probe_nats(&self) -> Option<bool> {
        let url = self.config.nats_monitor_url.as_deref()?;
        match self.http.probe_http(url).await {
            Ok(up) => Some(up),
            Err(_) => Some(false),
        }
    }

    async fn query_prom_instant(&self, promql: &str) -> Result<Vec<PromSample>, String> {
        let base = format!("{}/api/v1/query", self.config.prometheus_url);
        let url = Url::parse_with_params(&base, &[("query", promql)])
            .map_err(|e| e.to_string())?
            .to_string();
        let resp: PromQueryResponse = self
            .http
            .get_json("prometheus", &url, &[])
            .await
            .map_err(|e| e.to_string())?;
        if resp.status != "success" {
            return Err(format!("prometheus returned status '{}'", resp.status));
        }
        Ok(resp.data.map(|d| d.result).unwrap_or_default())
    }

    async fn query_by_label(
        &self,
        promql: &str,
        label: &str,
    ) -> Result<HashMap<String, f64>, String> {
        let samples = self.query_prom_instant(promql).await?;
        let mut out = HashMap::new();
        for s in samples {
            let Some(lbl) = s.metric.get(label) else {
                continue;
            };
            let Some((_, raw_val)) = s.value else {
                continue;
            };
            if let Ok(val) = raw_val.parse::<f64>() {
                if val.is_finite() {
                    out.insert(lbl.clone(), val);
                }
            }
        }
        Ok(out)
    }

    async fn query_range_by_service(
        &self,
        promql: &str,
        start_ts: i64,
        end_ts: i64,
        step_secs: u64,
    ) -> Result<HashMap<String, BTreeMap<i64, f64>>, String> {
        let base = format!("{}/api/v1/query_range", self.config.prometheus_url);
        let start_s = start_ts.to_string();
        let end_s = end_ts.to_string();
        let step_s = format!("{step_secs}s");
        let url = Url::parse_with_params(
            &base,
            &[
                ("query", promql),
                ("start", start_s.as_str()),
                ("end", end_s.as_str()),
                ("step", step_s.as_str()),
            ],
        )
        .map_err(|e| e.to_string())?
        .to_string();

        let resp: PromRangeResponse = self
            .http
            .get_json("prometheus", &url, &[])
            .await
            .map_err(|e| e.to_string())?;
        if resp.status != "success" {
            return Err(format!("prometheus returned status '{}'", resp.status));
        }

        let mut out: HashMap<String, BTreeMap<i64, f64>> = HashMap::new();
        for series in resp.data.map(|d| d.result).unwrap_or_default() {
            let Some(svc) = series.metric.get("service") else {
                continue;
            };
            let entry = out.entry(svc.clone()).or_default();
            for (ts, raw_val) in series.values {
                if !ts.is_finite() {
                    continue;
                }
                if let Ok(val) = raw_val.parse::<f64>() {
                    if val.is_finite() {
                        entry.insert(ts.round() as i64, val);
                    }
                }
            }
        }
        Ok(out)
    }
}

fn unwrap_range(
    name: &str,
    res: Result<HashMap<String, BTreeMap<i64, f64>>, String>,
    errors: &mut Vec<String>,
) -> HashMap<String, BTreeMap<i64, f64>> {
    match res {
        Ok(map) => map,
        Err(e) => {
            errors.push(format!("prometheus query_range '{name}': {e}"));
            HashMap::new()
        }
    }
}

fn merge_range_max(
    a: Option<&BTreeMap<i64, f64>>,
    b: Option<&BTreeMap<i64, f64>>,
    transform: impl Fn(f64) -> f64,
) -> Vec<f64> {
    let mut merged: BTreeMap<i64, f64> = BTreeMap::new();
    if let Some(ma) = a {
        for (&ts, &val) in ma {
            merged.insert(ts, transform(val));
        }
    }
    if let Some(mb) = b {
        for (&ts, &val) in mb {
            let v = transform(val);
            merged
                .entry(ts)
                .and_modify(|cur| *cur = cur.max(v))
                .or_insert(v);
        }
    }
    merged.into_values().collect()
}

fn merge_range_fallback(
    primary: Option<&BTreeMap<i64, f64>>,
    fallback: Option<&BTreeMap<i64, f64>>,
) -> Vec<f64> {
    let mut merged: BTreeMap<i64, f64> = BTreeMap::new();
    if let Some(p) = primary {
        for (&ts, &val) in p {
            merged.insert(ts, val);
        }
    }
    if let Some(f) = fallback {
        for (&ts, &val) in f {
            merged.entry(ts).or_insert(val);
        }
    }
    merged.into_values().collect()
}

fn unwrap_query(
    name: &str,
    res: Result<HashMap<String, f64>, String>,
    prom_ok: &mut bool,
    errors: &mut Vec<String>,
) -> HashMap<String, f64> {
    match res {
        Ok(map) => {
            *prom_ok = true;
            map
        }
        Err(e) => {
            errors.push(format!("prometheus query '{name}': {e}"));
            HashMap::new()
        }
    }
}

async fn probe_tcp(addr: &str) -> bool {
    tokio::time::timeout(Duration::from_secs(2), TcpStream::connect(addr))
        .await
        .map(|r| r.is_ok())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rolling_series_zscore_and_ewma_math() {
        let mut series = RollingSeries::new(60, 0.3);
        let baseline = [0.02, 0.022, 0.018, 0.021, 0.019];
        for v in baseline {
            let st = series.observe(v, 0.02, 0.05);
            assert!(st.z_score.abs() < 1.0);
        }
        let prev_ewma = series.current_ewma().unwrap();
        let spike = 0.35;
        let st = series.observe(spike, 0.02, 0.05);
        // Mean of baseline is 0.02; std_dev ~ 0.0014 < min_floor 0.02 -> z = (0.35 - 0.02) / 0.02 = 16.5
        assert!((st.mean - 0.02).abs() < 1e-6);
        assert!((st.z_score - 16.5).abs() < 1e-3);
        let expected_ewma = 0.3 * spike + 0.7 * prev_ewma;
        assert!((st.ewma - expected_ewma).abs() < 1e-6);
        let expected_dev = (spike - prev_ewma) / prev_ewma.abs().max(0.05);
        assert!((st.ewma_deviation - expected_dev).abs() < 1e-6);
    }

    #[test]
    fn test_detector_statistical_and_threshold_triggers() {
        let cfg = Config::default();
        let http = ResilientHttpClient::new(Duration::from_secs(2));
        let metrics = Metrics::new();
        let mut det = Detector::new(cfg, http, metrics);
        let now = Utc::now();

        // Warmup with healthy latency 20ms
        for _ in 0..4 {
            assert!(det
                .evaluate_metric(
                    "payment",
                    METRIC_LATENCY_P95,
                    0.02,
                    0.02,
                    0.05,
                    0.15,
                    0.50,
                    now
                )
                .is_none());
        }
        // Moderate spike 0.25s (< hard threshold 0.50s) triggers statistically
        let sig = det
            .evaluate_metric(
                "payment",
                METRIC_LATENCY_P95,
                0.25,
                0.02,
                0.05,
                0.15,
                0.50,
                now,
            )
            .expect("statistical anomaly expected");
        assert!(sig.statistical_breached);
        assert!(!sig.threshold_breached);
        assert!(sig.z_score > 3.0);

        // Cold-start hard threshold breach for CPU (0.85 cores >= 0.70) triggers on sample #1
        let cpu_sig = det
            .evaluate_metric(
                "search",
                METRIC_CPU_CORES,
                0.85,
                0.05,
                0.05,
                0.30,
                0.70,
                now,
            )
            .expect("hard threshold anomaly expected");
        assert!(cpu_sig.threshold_breached);

        // Memory pressure breach (600 MiB >= 512 MiB)
        let mem_sig = det
            .evaluate_metric(
                "order",
                METRIC_MEMORY_BYTES,
                600.0 * MIB,
                16.0 * MIB,
                32.0 * MIB,
                256.0 * MIB,
                512.0 * MIB,
                now,
            )
            .expect("memory anomaly expected");
        assert!(mem_sig.threshold_breached);
    }

    #[test]
    fn test_compute_baseline_step_secs_and_seed_baseline_capacity() {
        // 1 day @ 10s = 8,640 pts <= 10,000 -> exact poll_interval
        assert_eq!(compute_baseline_step_secs(86_400, 10), 10);
        // 3 days @ 30s = 8,640 pts <= 10,000 -> exact poll_interval
        assert_eq!(compute_baseline_step_secs(3 * 86_400, 30), 30);
        // 3 days @ 10s = 25,920 pts > 10,000 -> multiple of poll_interval staying under Prometheus limit
        let step = compute_baseline_step_secs(3 * 86_400, 10);
        assert_eq!(step, 30);
        assert!((3 * 86_400) / step <= MAX_BASELINE_POINTS_PER_QUERY);

        // RollingSeries expands beyond 60 samples when seeded from multi-day baseline
        let mut rs = RollingSeries::new(60, 0.3);
        let history = vec![0.02; 180];
        rs.seed_baseline(&history);
        assert_eq!(rs.len(), 180);
        assert!((rs.current_ewma().unwrap() - 0.02).abs() < 1e-9);
    }
}
