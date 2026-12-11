#!/usr/bin/env bash
# Safe Helm rollback for NexusMart microservices (single service or atomic pre-flight 'all').
# Usage:
#   SERVICE=order REV=1 [NAMESPACE=nexusmart-staging] ./deploy/k8s/scripts/rollback.sh [--force]
#   ./deploy/k8s/scripts/rollback.sh [--force] [--check-only] <all|service> [--revision <rev>] [namespace]
#   ./deploy/k8s/scripts/rollback.sh [--force] <all|service> [revision] [namespace]
# When REV is omitted or 0, Helm rolls back to the immediately preceding revision.
set -euo pipefail

export PATH="${HOME}/.local/bin:${PATH}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Reverse dependency order matching deploy.sh for 'all' rollbacks.
ALL_ROLLBACK_SERVICES=(
  aiops
  web
  gateway
  assistant
  chat
  search
  order
  notification
  shipping
  payment
  promotion
  cart
  product
  user
)

VALID_SERVICES=(
  gateway
  user
  product
  cart
  promotion
  order
  payment
  shipping
  notification
  search
  chat
  assistant
  aiops
  web
)

FORCE="false"
CHECK_ONLY="false"
AUTO_ON_METRICS="${AUTO_ROLLBACK_ON_METRICS:-false}"
REV_FROM_FLAG="false"
NS_FROM_FLAG="false"
FLAG_REV=""
FLAG_NS=""
FLAG_PROM_URL=""
FLAG_WINDOW=""
FLAG_ERR_THRESHOLD=""
FLAG_P95_THRESHOLD=""
FLAG_WATCH_SECS=""
FLAG_DEPLOY_ID=""
POSITIONAL=()

usage() {
  cat >&2 <<EOF
Usage:
  make rollback SERVICE=<service> [REV=<revision>] [NAMESPACE=nexusmart-staging]
  $0 [--force] [--check-only] [--auto-on-metrics] <all|service> [--revision <rev>] [namespace]
  $0 [--force] [--check-only] [--auto-on-metrics] <all|service> [revision] [namespace]

Options:
  --revision <rev>            Target Helm revision to roll back to (checks all revisions in (rev, current])
  --namespace <ns>            Target Kubernetes namespace (default: nexusmart-staging)
  --check-only                Run rollback pre-flight checks only without mutating any release
  --force                     Override migration-breaking=true rollback safety guard (use with caution)
  --auto-on-metrics           Watch Prometheus error rate & p95; auto-rollback on threshold breach (exits 2 on breach+recovery)
  --prometheus-url <url>      Prometheus base URL (overrides PROMETHEUS_URL)
  --window <dur>              PromQL rate window (default: 5m)
  --error-rate-threshold <n>  Max 5xx/gRPC error ratio before rollback (default: 0.05)
  --p95-threshold <sec>       Max p95 latency in seconds before rollback (default: 1.5)
  --watch-seconds <sec>       Observation duration in seconds for --auto-on-metrics (default: 0)
  --deploy-id <id>            Explicit AIOps deploy ID to mark bad on rollback

Valid services:
  all ${VALID_SERVICES[*]}
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --force)
      FORCE="true"
      shift
      ;;
    --check-only)
      CHECK_ONLY="true"
      shift
      ;;
    --auto-on-metrics)
      AUTO_ON_METRICS="true"
      shift
      ;;
    --prometheus-url)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --prometheus-url requires a URL argument." >&2
        usage
        exit 1
      fi
      FLAG_PROM_URL="$2"
      shift 2
      ;;
    --prometheus-url=*)
      FLAG_PROM_URL="${1#*=}"
      shift
      ;;
    --window)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --window requires a duration argument (e.g. 5m)." >&2
        usage
        exit 1
      fi
      FLAG_WINDOW="$2"
      shift 2
      ;;
    --window=*)
      FLAG_WINDOW="${1#*=}"
      shift
      ;;
    --error-rate-threshold)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --error-rate-threshold requires a numeric argument." >&2
        usage
        exit 1
      fi
      FLAG_ERR_THRESHOLD="$2"
      shift 2
      ;;
    --error-rate-threshold=*)
      FLAG_ERR_THRESHOLD="${1#*=}"
      shift
      ;;
    --p95-threshold)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --p95-threshold requires a numeric argument." >&2
        usage
        exit 1
      fi
      FLAG_P95_THRESHOLD="$2"
      shift 2
      ;;
    --p95-threshold=*)
      FLAG_P95_THRESHOLD="${1#*=}"
      shift
      ;;
    --watch-seconds)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --watch-seconds requires a non-negative integer argument." >&2
        usage
        exit 1
      fi
      FLAG_WATCH_SECS="$2"
      shift 2
      ;;
    --watch-seconds=*)
      FLAG_WATCH_SECS="${1#*=}"
      shift
      ;;
    --deploy-id)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --deploy-id requires a deploy ID argument." >&2
        usage
        exit 1
      fi
      FLAG_DEPLOY_ID="$2"
      shift 2
      ;;
    --deploy-id=*)
      FLAG_DEPLOY_ID="${1#*=}"
      shift
      ;;
    --revision)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --revision requires a numeric revision argument." >&2
        usage
        exit 1
      fi
      FLAG_REV="$2"
      REV_FROM_FLAG="true"
      shift 2
      ;;
    --revision=*)
      FLAG_REV="${1#*=}"
      REV_FROM_FLAG="true"
      shift
      ;;
    --namespace|-n)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: $1 requires a namespace argument." >&2
        usage
        exit 1
      fi
      FLAG_NS="$2"
      NS_FROM_FLAG="true"
      shift 2
      ;;
    --namespace=*)
      FLAG_NS="${1#*=}"
      NS_FROM_FLAG="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "ERROR: unknown option '$1'." >&2
      usage
      exit 1
      ;;
    *)
      POSITIONAL+=("$1")
      shift
      ;;
  esac
done

SERVICE="${POSITIONAL[0]:-${SERVICE:-}}"
if [[ "${REV_FROM_FLAG}" == "true" ]]; then
  REV="${FLAG_REV}"
  if [[ "${NS_FROM_FLAG}" == "true" ]]; then
    NAMESPACE="${FLAG_NS}"
  else
    NAMESPACE="${POSITIONAL[1]:-${NAMESPACE:-nexusmart-staging}}"
  fi
else
  REV="${POSITIONAL[1]:-${REV:-}}"
  if [[ "${NS_FROM_FLAG}" == "true" ]]; then
    NAMESPACE="${FLAG_NS}"
  else
    NAMESPACE="${POSITIONAL[2]:-${NAMESPACE:-nexusmart-staging}}"
  fi
fi

TIMEOUT="${ROLLBACK_TIMEOUT:-180s}"
WAIT_FOR_ROLLOUT="${ROLLBACK_WAIT:-true}"
RUN_SMOKE="${ROLLBACK_RUN_SMOKE:-true}"
PROMETHEUS_URL="${FLAG_PROM_URL:-${PROMETHEUS_URL:-}}"
PROMETHEUS_WINDOW="${FLAG_WINDOW:-${PROMETHEUS_WINDOW:-5m}}"
PROMETHEUS_ERROR_RATE_THRESHOLD="${FLAG_ERR_THRESHOLD:-${PROMETHEUS_ERROR_RATE_THRESHOLD:-0.05}}"
PROMETHEUS_P95_LATENCY_THRESHOLD="${FLAG_P95_THRESHOLD:-${PROMETHEUS_P95_LATENCY_THRESHOLD:-1.5}}"
PROMETHEUS_WATCH_SECONDS="${FLAG_WATCH_SECS:-${PROMETHEUS_WATCH_SECONDS:-0}}"
PROMETHEUS_POLL_INTERVAL="${PROMETHEUS_POLL_INTERVAL:-15}"
PROMETHEUS_TIMEOUT="${PROMETHEUS_TIMEOUT:-5}"
PROMETHEUS_RECOVERY_RETRIES="${PROMETHEUS_RECOVERY_RETRIES:-3}"
PROMETHEUS_RECOVERY_INTERVAL="${PROMETHEUS_RECOVERY_INTERVAL:-5}"
ROLLBACK_VERIFY_METRICS="${ROLLBACK_VERIFY_METRICS:-true}"
AIOPS_URL="${AIOPS_URL:-}"
AIOPS_API_TOKEN="${AIOPS_API_TOKEN:-}"
AIOPS_NOTIFY_TIMEOUT="${AIOPS_NOTIFY_TIMEOUT:-5}"
AIOPS_NOTIFY_RETRIES="${AIOPS_NOTIFY_RETRIES:-2}"
AIOPS_NOTIFY_RETRY_DELAY="${AIOPS_NOTIFY_RETRY_DELAY:-1}"
DEPLOY_ID="${FLAG_DEPLOY_ID:-${DEPLOY_ID:-}}"
ROLLBACK_REASON="${ROLLBACK_REASON:-rollback_triggered}"

if [[ -z "${SERVICE}" ]]; then
  echo "ERROR: SERVICE is required." >&2
  usage
  exit 1
fi

declare -a TARGET_SERVICES=()
if [[ "${SERVICE}" == "all" ]]; then
  if [[ -n "${REV}" && "${REV}" != "0" ]]; then
    echo "ERROR: explicit revision '${REV}' cannot be used with SERVICE=all (revisions differ per service)." >&2
    exit 1
  fi
  TARGET_SERVICES=("${ALL_ROLLBACK_SERVICES[@]}")
else
  valid=false
  for s in "${VALID_SERVICES[@]}"; do
    if [[ "${s}" == "${SERVICE}" ]]; then
      valid=true
      break
    fi
  done
  if [[ "${valid}" != "true" ]]; then
    echo "ERROR: unknown service '${SERVICE}'." >&2
    usage
    exit 1
  fi
  TARGET_SERVICES=("${SERVICE}")
fi

if [[ -n "${REV}" ]] && ! [[ "${REV}" =~ ^[0-9]+$ ]]; then
  echo "ERROR: REV must be a non-negative integer (got '${REV}')." >&2
  exit 1
fi

if ! [[ "${PROMETHEUS_WINDOW}" =~ ^[0-9]+[smhd]$ ]]; then
  echo "ERROR: PROMETHEUS_WINDOW must be a PromQL duration like '5m' (got '${PROMETHEUS_WINDOW}')." >&2
  exit 1
fi

if ! [[ "${PROMETHEUS_WATCH_SECONDS}" =~ ^[0-9]+$ ]]; then
  echo "ERROR: PROMETHEUS_WATCH_SECONDS must be a non-negative integer (got '${PROMETHEUS_WATCH_SECONDS}')." >&2
  exit 1
fi

if ! [[ "${PROMETHEUS_ERROR_RATE_THRESHOLD}" =~ ^[0-9]+(\.[0-9]+)?$ ]]; then
  echo "ERROR: PROMETHEUS_ERROR_RATE_THRESHOLD must be a non-negative number (got '${PROMETHEUS_ERROR_RATE_THRESHOLD}')." >&2
  exit 1
fi

if ! [[ "${PROMETHEUS_P95_LATENCY_THRESHOLD}" =~ ^[0-9]+(\.[0-9]+)?$ ]]; then
  echo "ERROR: PROMETHEUS_P95_LATENCY_THRESHOLD must be a non-negative number (got '${PROMETHEUS_P95_LATENCY_THRESHOLD}')." >&2
  exit 1
fi

if [[ "${AUTO_ON_METRICS}" == "true" && -z "${PROMETHEUS_URL}" ]]; then
  echo "ERROR: PROMETHEUS_URL (or --prometheus-url) is required with --auto-on-metrics." >&2
  exit 1
fi

for bin in helm kubectl; do
  if ! command -v "${bin}" >/dev/null 2>&1; then
    echo "ERROR: required tool '${bin}' not found in PATH" >&2
    exit 1
  fi
done

PROM_EVAL_STATUS=""
PROM_EVAL_ERR_RATE="0"
PROM_EVAL_P95="0"
PROM_EVAL_DETAIL=""

query_prometheus_instant_max() {
  local promql="$1"
  local endpoint="${PROMETHEUS_URL%/}/api/v1/query"
  local body_file
  body_file="$(mktemp)"
  local http_code
  http_code="$(curl -sS -G \
    -o "${body_file}" \
    -w '%{http_code}' \
    --connect-timeout 3 \
    --max-time "${PROMETHEUS_TIMEOUT}" \
    --data-urlencode "query=${promql}" \
    "${endpoint}" 2>/dev/null || true)"
  http_code="${http_code:-000}"

  if [[ "${http_code}" != "200" ]]; then
    rm -f "${body_file}"
    echo "ERROR: Prometheus query to ${endpoint} failed (HTTP ${http_code})." >&2
    return 1
  fi

  local val=""
  if ! val="$(python3 -I - "${body_file}" <<'PY'
import json, math, sys
with open(sys.argv[1], "r", encoding="utf-8") as fh:
    data = json.load(fh)
if data.get("status") != "success":
    sys.stderr.write(f"Prometheus API returned status={data.get('status')!r}\n")
    sys.exit(1)
results = data.get("data", {}).get("result", [])
max_val = 0.0
for item in results:
    pair = item.get("value")
    if not isinstance(pair, list) or len(pair) < 2:
        continue
    try:
        v = float(pair[1])
    except (TypeError, ValueError):
        continue
    if math.isfinite(v) and v > max_val:
        max_val = v
print(f"{max_val:.6f}")
PY
)"; then
    rm -f "${body_file}"
    return 1
  fi
  rm -f "${body_file}"
  printf '%s' "${val}"
  return 0
}

evaluate_prometheus_health() {
  local target_svc="$1"
  local selector='job="nexusmart-services"'
  if [[ "${target_svc}" != "all" ]]; then
    selector="job=\"nexusmart-services\",service=\"${target_svc}\""
  fi

  local err_q="max((sum by (service) (rate(http_requests_total{${selector},status=~\"5..\"}[${PROMETHEUS_WINDOW}])) / clamp_min(sum by (service) (rate(http_requests_total{${selector}}[${PROMETHEUS_WINDOW}])), 0.001)) or (sum by (service) (rate(grpc_errors_total{${selector},code=~\"Internal|Unavailable|DeadlineExceeded|Unknown|Aborted|ResourceExhausted\"}[${PROMETHEUS_WINDOW}])) / clamp_min(sum by (service) (rate(grpc_requests_total{${selector}}[${PROMETHEUS_WINDOW}])), 0.001)))"
  local p95_q="max(histogram_quantile(0.95, sum by (le, service) (rate(http_request_duration_seconds_bucket{${selector}}[${PROMETHEUS_WINDOW}]))) or histogram_quantile(0.95, sum by (le, service) (rate(grpc_request_duration_seconds_bucket{${selector}}[${PROMETHEUS_WINDOW}]))))"

  local err_val p95_val
  if ! err_val="$(query_prometheus_instant_max "${err_q}")"; then
    PROM_EVAL_STATUS="error"
    PROM_EVAL_DETAIL="failed querying Prometheus error rate"
    return 2
  fi
  if ! p95_val="$(query_prometheus_instant_max "${p95_q}")"; then
    PROM_EVAL_STATUS="error"
    PROM_EVAL_DETAIL="failed querying Prometheus p95 latency"
    return 2
  fi

  PROM_EVAL_ERR_RATE="${err_val}"
  PROM_EVAL_P95="${p95_val}"

  local verdict
  verdict="$(python3 -I - "${err_val}" "${PROMETHEUS_ERROR_RATE_THRESHOLD}" "${p95_val}" "${PROMETHEUS_P95_LATENCY_THRESHOLD}" <<'PY'
import sys
err, err_thr, p95, p95_thr = (float(x) for x in sys.argv[1:5])
breaches = []
if err > err_thr:
    breaches.append(f"error_rate={err:.4f}>{err_thr:.4f}")
if p95 > p95_thr:
    breaches.append(f"p95_latency={p95:.3f}s>{p95_thr:.3f}s")
if breaches:
    print("breach " + ",".join(breaches))
else:
    print(f"ok error_rate={err:.4f}<={err_thr:.4f},p95_latency={p95:.3f}s<={p95_thr:.3f}s")
PY
)"
  PROM_EVAL_STATUS="${verdict%% *}"
  PROM_EVAL_DETAIL="${verdict#* }"
  if [[ "${PROM_EVAL_STATUS}" == "breach" ]]; then
    return 1
  fi
  return 0
}

resolve_aiops_deploy_id() {
  local svc="$1"
  if [[ -n "${DEPLOY_ID}" && "${SERVICE}" != "all" ]]; then
    printf '%s' "${DEPLOY_ID}"
    return 0
  fi
  local list_url="${AIOPS_URL%/}/api/v1/deploys?service=${svc}"
  local body_file
  body_file="$(mktemp)"
  local http_code
  http_code="$({
    printf 'header = "Accept: application/json"\n'
    if [[ -n "${AIOPS_API_TOKEN}" ]]; then
      printf 'header = "Authorization: Bearer %s"\n' "${AIOPS_API_TOKEN}"
    fi
  } | curl -sS -o "${body_file}" -w '%{http_code}' \
    -K - \
    --connect-timeout 3 \
    --max-time "${AIOPS_NOTIFY_TIMEOUT}" \
    "${list_url}" 2>/dev/null || true)"
  http_code="${http_code:-000}"

  if [[ ! "${http_code}" =~ ^2[0-9][0-9]$ ]]; then
    rm -f "${body_file}"
    return 1
  fi

  local found_id=""
  found_id="$(python3 -I - "${body_file}" "${svc}" <<'PY' 2>/dev/null || true
import json, sys
with open(sys.argv[1], "r", encoding="utf-8") as fh:
    data = json.load(fh)
deploys = data.get("deploys") if isinstance(data, dict) else data
if not isinstance(deploys, list):
    sys.exit(0)
svc = sys.argv[2].lower()
matching = [d for d in deploys if isinstance(d, dict) and str(d.get("service", "")).lower() == svc and d.get("id")]
if not matching:
    sys.exit(0)
matching.sort(key=lambda d: str(d.get("deployed_at", "")))
print(str(matching[-1]["id"]))
PY
)"
  rm -f "${body_file}"
  if [[ -z "${found_id}" ]]; then
    return 1
  fi
  printf '%s' "${found_id}"
  return 0
}

mark_aiops_deploy_bad() {
  local svc="$1"
  local target_rev="$2"
  local reason="$3"

  if [[ -z "${AIOPS_URL}" ]]; then
    return 0
  fi
  if ! command -v curl >/dev/null 2>&1; then
    echo "WARN: curl not found; skipping AIOps mark-bad notification for '${svc}'." >&2
    return 0
  fi

  local deploy_id=""
  if ! deploy_id="$(resolve_aiops_deploy_id "${svc}")" || [[ -z "${deploy_id}" ]]; then
    echo "WARN: Could not resolve AIOps deploy ID for '${svc}'; skipping mark-bad call." >&2
    return 0
  fi
  if ! [[ "${deploy_id}" =~ ^[A-Za-z0-9._-]+$ ]]; then
    echo "WARN: Unsafe AIOps deploy ID '${deploy_id}' for '${svc}'; skipping mark-bad call." >&2
    return 0
  fi

  local payload
  payload="$(python3 -I - "${svc}" "${NAMESPACE}" "${target_rev}" "${reason}" <<'PY'
import json, sys
print(json.dumps({
    "service": sys.argv[1],
    "namespace": sys.argv[2],
    "rollback_revision": str(sys.argv[3]),
    "triggered_by": "rollback.sh",
    "reason": sys.argv[4],
}))
PY
)"

  local endpoint="${AIOPS_URL%/}/api/v1/deploys/${deploy_id}/mark-bad"
  local safe_endpoint
  safe_endpoint="$(printf '%s' "${endpoint}" | sed -E 's#(https?://)[^/@]+@#\1***@#; s#\?.*$##')"
  local max_attempts=$((AIOPS_NOTIFY_RETRIES + 1))
  local attempt=1
  local http_code="000"

  while [[ "${attempt}" -le "${max_attempts}" ]]; do
    http_code="$({
      printf 'header = "Content-Type: application/json"\n'
      if [[ -n "${AIOPS_API_TOKEN}" ]]; then
        printf 'header = "Authorization: Bearer %s"\n' "${AIOPS_API_TOKEN}"
      fi
    } | curl -sS -o /dev/null -w '%{http_code}' \
      -K - \
      --connect-timeout 3 \
      --max-time "${AIOPS_NOTIFY_TIMEOUT}" \
      -X POST \
      -d "${payload}" \
      "${endpoint}" 2>/dev/null || true)"
    http_code="${http_code:-000}"

    if [[ "${http_code}" =~ ^2[0-9][0-9]$ ]]; then
      echo "OK: Marked deploy '${deploy_id}' bad in AIOps for '${svc}' -> HTTP ${http_code}."
      return 0
    fi

    if [[ "${attempt}" -lt "${max_attempts}" ]] && [[ "${http_code}" == "000" || "${http_code}" == "429" || "${http_code}" =~ ^5[0-9][0-9]$ ]]; then
      if [[ "${AIOPS_NOTIFY_RETRY_DELAY}" -gt 0 ]]; then
        sleep "${AIOPS_NOTIFY_RETRY_DELAY}"
      fi
      attempt=$((attempt + 1))
      continue
    fi
    break
  done

  echo "WARN: AIOps mark-bad notification to ${safe_endpoint} failed for '${svc}' (HTTP ${http_code})." >&2
  return 0
}

verify_prometheus_recovery() {
  local target_svc="$1"
  if [[ -z "${PROMETHEUS_URL}" || "${ROLLBACK_VERIFY_METRICS}" != "true" ]]; then
    return 0
  fi

  local attempt=1
  local max_attempts="${PROMETHEUS_RECOVERY_RETRIES}"
  if [[ "${max_attempts}" -lt 1 ]]; then
    max_attempts=1
  fi

  while [[ "${attempt}" -le "${max_attempts}" ]]; do
    local eval_rc=0
    evaluate_prometheus_health "${target_svc}" || eval_rc=$?
    if [[ "${eval_rc}" -eq 0 ]]; then
      echo "OK: Post-rollback Prometheus metrics recovered for '${target_svc}' (${PROM_EVAL_DETAIL})."
      return 0
    fi
    if [[ "${eval_rc}" -eq 2 ]]; then
      echo "WARN: Post-rollback Prometheus query error on attempt ${attempt}/${max_attempts}: ${PROM_EVAL_DETAIL}" >&2
    else
      echo "WARN: Post-rollback metrics still elevated on attempt ${attempt}/${max_attempts}: ${PROM_EVAL_DETAIL}" >&2
    fi
    if [[ "${attempt}" -lt "${max_attempts}" && "${PROMETHEUS_RECOVERY_INTERVAL}" -gt 0 ]]; then
      sleep "${PROMETHEUS_RECOVERY_INTERVAL}"
    fi
    attempt=$((attempt + 1))
  done

  echo "ERROR: Post-rollback Prometheus recovery verification FAILED for '${target_svc}' (${PROM_EVAL_DETAIL})." >&2
  return 1
}

if [[ "${AUTO_ON_METRICS}" == "true" ]]; then
  echo "==> Monitoring Prometheus (${PROMETHEUS_WINDOW} window, watch=${PROMETHEUS_WATCH_SECONDS}s) for '${SERVICE}' in '${NAMESPACE}'"
  watch_start="$(date +%s)"
  breached="false"
  while true; do
    eval_rc=0
    evaluate_prometheus_health "${SERVICE}" || eval_rc=$?
    if [[ "${eval_rc}" -eq 2 ]]; then
      echo "ERROR: Unable to evaluate post-deploy Prometheus metrics for '${SERVICE}': ${PROM_EVAL_DETAIL}" >&2
      exit 1
    fi
    if [[ "${eval_rc}" -eq 1 ]]; then
      echo "WARN: Post-deploy Prometheus threshold BREACHED for '${SERVICE}': ${PROM_EVAL_DETAIL}; triggering auto-rollback." >&2
      ROLLBACK_REASON="prometheus_auto_rollback:${PROM_EVAL_DETAIL}"
      breached="true"
      break
    fi
    echo "INFO: Prometheus metrics healthy for '${SERVICE}' (${PROM_EVAL_DETAIL})."
    now_ts="$(date +%s)"
    elapsed=$((now_ts - watch_start))
    if [[ "${elapsed}" -ge "${PROMETHEUS_WATCH_SECONDS}" ]]; then
      break
    fi
    remaining=$((PROMETHEUS_WATCH_SECONDS - elapsed))
    sleep_for="${PROMETHEUS_POLL_INTERVAL}"
    if [[ "${remaining}" -lt "${sleep_for}" ]]; then
      sleep_for="${remaining}"
    fi
    if [[ "${sleep_for}" -gt 0 ]]; then
      sleep "${sleep_for}"
    fi
  done

  if [[ "${breached}" != "true" ]]; then
    echo "OK: Post-deploy Prometheus metrics stayed within thresholds for '${SERVICE}' (${PROM_EVAL_DETAIL}); no rollback needed."
    exit 0
  fi
fi

parse_helm_history() {
  # Prints: "<current_rev> <space-separated sorted revisions>"
  local hist_raw="$1"
  if [[ -z "${hist_raw}" ]]; then
    return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    python3 - "${hist_raw}" <<'PY' 2>/dev/null || true
import json, re, sys
raw = sys.argv[1].strip()
if not raw:
    sys.exit(0)
try:
    entries = json.loads(raw)
    if isinstance(entries, list) and entries:
        revs = sorted({int(e["revision"]) for e in entries if "revision" in e})
        deployed = [int(e["revision"]) for e in entries if str(e.get("status", "")).lower() == "deployed"]
        curr = max(deployed) if deployed else (max(revs) if revs else 0)
        if curr > 0:
            print(f"{curr} {' '.join(str(r) for r in revs)}")
            sys.exit(0)
except Exception:
    pass
revs = []
for line in raw.splitlines():
    m = re.match(r"^\s*(\d+)\s+", line)
    if m:
        revs.append(int(m.group(1)))
if revs:
    revs = sorted(set(revs))
    print(f"{max(revs)} {' '.join(str(r) for r in revs)}")
PY
    return 0
  fi
  if command -v jq >/dev/null 2>&1; then
    printf '%s' "${hist_raw}" | jq -r '
      if (type == "array" and length > 0) then
        (([.[] | select((.status // "" | ascii_downcase) == "deployed") | .revision] | max) // ([.[].revision] | max)) as $curr |
        "\($curr) \(([.[].revision] | unique | sort | map(tostring) | join(" ")))"
      else empty end
    ' 2>/dev/null || true
  fi
}

manifest_has_migration_breaking() {
  local manifest="$1"
  [[ -n "${manifest}" ]] && printf '%s\n' "${manifest}" \
    | grep -Eq '(^|[[:space:]])(nexusmart\.io/)?migration-breaking:[[:space:]]*["'\'']?true["'\'']?([[:space:]]|$)'
}

live_deployment_has_migration_breaking() {
  local svc="$1"
  local ann_values
  ann_values="$(kubectl get deployment "${svc}" \
    --namespace "${NAMESPACE}" \
    -o 'jsonpath={.metadata.annotations.migration-breaking}{"\n"}{.spec.template.metadata.annotations.migration-breaking}{"\n"}{.metadata.annotations.nexusmart\.io/migration-breaking}{"\n"}{.spec.template.metadata.annotations.nexusmart\.io/migration-breaking}' \
    2>/dev/null || true)"
  printf '%s\n' "${ann_values}" | grep -Eq '^[[:space:]]*true[[:space:]]*$'
}

CHECK_ERROR=""
RESOLVED_TARGET_REV=""
CHECK_WARN=""

check_service_rollback_safety() {
  local svc="$1"
  local requested_rev="$2"
  CHECK_ERROR=""
  RESOLVED_TARGET_REV=""
  CHECK_WARN=""

  local hist_raw parsed current_rev available_revs
  hist_raw="$(helm history "${svc}" --namespace "${NAMESPACE}" -o json 2>/dev/null || true)"
  parsed="$(parse_helm_history "${hist_raw}")"

  if [[ -z "${parsed}" ]]; then
    CHECK_ERROR="release '${svc}' in '${NAMESPACE}' has no Helm history (cannot determine previous revision)"
    return 1
  fi

  read -r current_rev available_revs <<< "${parsed}"
  if ! [[ "${current_rev}" =~ ^[0-9]+$ ]] || [[ "${current_rev}" -lt 2 ]]; then
    CHECK_ERROR="release '${svc}' in '${NAMESPACE}' is at revision ${current_rev:-0} and has no previous revision to roll back to"
    return 1
  fi

  local target_rev
  if [[ -z "${requested_rev}" || "${requested_rev}" == "0" ]]; then
    target_rev=$((current_rev - 1))
  else
    target_rev="${requested_rev}"
  fi

  if [[ "${target_rev}" -lt 1 || "${target_rev}" -ge "${current_rev}" ]]; then
    CHECK_ERROR="invalid rollback target revision ${target_rev} for '${svc}' (current revision is ${current_rev}; target must be in [1, $((current_rev - 1))])"
    return 1
  fi

  if [[ -n "${available_revs}" ]] && ! [[ " ${available_revs} " == *" ${target_rev} "* ]]; then
    CHECK_ERROR="target revision ${target_rev} for '${svc}' not found in Helm history (${available_revs})"
    return 1
  fi

  # Inspect EVERY revision in (target_rev, current_rev] for migration-breaking=true (F-18).
  local -a breaking_revs=()
  local r manifest
  for (( r = target_rev + 1; r <= current_rev; r++ )); do
    manifest="$(helm get manifest "${svc}" --namespace "${NAMESPACE}" --revision "${r}" 2>/dev/null || true)"
    if manifest_has_migration_breaking "${manifest}"; then
      breaking_revs+=("${r}")
    elif [[ "${r}" -eq "${current_rev}" ]] && live_deployment_has_migration_breaking "${svc}"; then
      breaking_revs+=("${r}")
    fi
  done

  if [[ "${#breaking_revs[@]}" -gt 0 ]]; then
    if [[ "${FORCE}" != "true" ]]; then
      CHECK_ERROR="release '${svc}' in '${NAMESPACE}' has annotation migration-breaking=true on revision(s) [${breaking_revs[*]}] within rollback range (${target_rev}, ${current_rev}]"
      return 1
    fi
    CHECK_WARN="WARN: --force specified; overriding migration-breaking=true rollback guard on '${svc}' revision(s) [${breaking_revs[*]}] in '${NAMESPACE}'."
  fi

  RESOLVED_TARGET_REV="${target_rev}"
  return 0
}

# Phase 1: Pre-flight EVERY target service BEFORE mutating any release (prevents split-brain on SERVICE=all).
declare -a PREFLIGHT_ERRORS=()
declare -a PREFLIGHT_WARNS=()
declare -A TARGET_REV_MAP=()

for svc in "${TARGET_SERVICES[@]}"; do
  req_rev=""
  if [[ "${SERVICE}" != "all" ]]; then
    req_rev="${REV}"
  fi
  if check_service_rollback_safety "${svc}" "${req_rev}"; then
    TARGET_REV_MAP["${svc}"]="${RESOLVED_TARGET_REV}"
    if [[ -n "${CHECK_WARN}" ]]; then
      PREFLIGHT_WARNS+=("${CHECK_WARN}")
    fi
  else
    PREFLIGHT_ERRORS+=("${CHECK_ERROR}")
  fi
done

if [[ "${#PREFLIGHT_ERRORS[@]}" -gt 0 ]]; then
  echo "ERROR: Rollback pre-flight failed in namespace '${NAMESPACE}'; ZERO services were rolled back to avoid partial/split-brain state:" >&2
  for err in "${PREFLIGHT_ERRORS[@]}"; do
    echo "  - ${err}" >&2
  done
  cat >&2 <<EOF
Manual recovery guidance:
  1. Inspect affected release history: helm history <service> --namespace ${NAMESPACE}
  2. If a DB migration ran (e.g. payment sqlx::migrate!), deploy a forward-fix image instead of rolling back the binary.
  3. To roll back only safe services individually: $0 <service> "" ${NAMESPACE}
  4. Re-run with --force ONLY after verifying database schema backward compatibility.
EOF
  exit 1
fi

for warn_msg in "${PREFLIGHT_WARNS[@]}"; do
  echo "${warn_msg}" >&2
done

if [[ "${CHECK_ONLY}" == "true" ]]; then
  echo "OK: Rollback pre-flight passed for ${#TARGET_SERVICES[@]} service(s) in '${NAMESPACE}'."
  exit 0
fi

# Phase 2: Execute rollback across verified target service(s).
for svc in "${TARGET_SERVICES[@]}"; do
  target_rev="${TARGET_REV_MAP[${svc}]}"
  echo "==> Rolling back release '${svc}' in namespace '${NAMESPACE}' to revision ${target_rev}"

  helm_args=("${svc}" "${target_rev}" --namespace "${NAMESPACE}" --timeout "${TIMEOUT}")
  if [[ "${WAIT_FOR_ROLLOUT}" == "true" ]]; then
    helm_args+=(--wait)
  fi

  helm rollback "${helm_args[@]}"

  if [[ "${WAIT_FOR_ROLLOUT}" == "true" ]]; then
    echo "==> Verifying Deployment rollout status for deployment/${svc}"
    kubectl rollout status "deployment/${svc}" \
      --namespace "${NAMESPACE}" \
      --timeout="${TIMEOUT}"
  fi

  echo "==> Release history for '${svc}' in '${NAMESPACE}':"
  helm history "${svc}" --namespace "${NAMESPACE}" --max 5

  if [[ -n "${AIOPS_URL}" ]]; then
    mark_aiops_deploy_bad "${svc}" "${target_rev}" "${ROLLBACK_REASON}"
  fi
done

if [[ "${RUN_SMOKE}" == "true" ]]; then
  echo "==> Running post-rollback smoke test for '${SERVICE}' in '${NAMESPACE}'"
  if K8S_NAMESPACE="${NAMESPACE}" "${SCRIPT_DIR}/smoke-test.sh"; then
    echo "==> Post-rollback smoke test PASSED for '${SERVICE}' in '${NAMESPACE}'."
  else
    smoke_rc=$?
    echo "ERROR: Post-rollback smoke test FAILED for '${SERVICE}' in '${NAMESPACE}' (exit ${smoke_rc})." >&2
    exit "${smoke_rc}"
  fi
fi

if [[ -n "${PROMETHEUS_URL}" && "${ROLLBACK_VERIFY_METRICS}" == "true" ]]; then
  echo "==> Verifying post-rollback recovery via Prometheus for '${SERVICE}'"
  verify_prometheus_recovery "${SERVICE}"
fi

if [[ "${AUTO_ON_METRICS}" == "true" ]]; then
  echo "WARN: Auto-rollback completed and verified after Prometheus breach for '${SERVICE}' (${ROLLBACK_REASON}); exiting 2 to block promotion." >&2
  exit 2
fi
