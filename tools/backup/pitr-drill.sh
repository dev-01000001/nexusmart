#!/usr/bin/env bash
# CloudNativePG Point-in-Time Recovery (PITR) restore drill into isolated namespace `restore-drill` (UC-OPS09).
# Measures exact RTO (seconds from apply to verified post-recovery query) and cleans up via trap.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"

TEMPLATE_FILE="${PITR_TEMPLATE_FILE:-${REPO_ROOT}/deploy/k8s/cnpg/pitr-restore-template.yaml}"
DRILL_NAMESPACE="${PITR_NAMESPACE:-restore-drill}"
DRILL_CLUSTER="${PITR_CLUSTER_NAME:-nexusmart-postgres-pitr-drill}"
SOURCE_CLUSTER="${PITR_SOURCE_CLUSTER:-nexusmart-postgres}"
S3_DESTINATION="${PITR_S3_DESTINATION:-s3://nexusmart-backups/cnpg/}"
S3_ENDPOINT="${PITR_S3_ENDPOINT:-http://seaweedfs.nexusmart-production.svc.cluster.local:8333}"
TARGET_TIME="${PITR_TARGET_TIME:-}"
TIMEOUT_SECS="${PITR_TIMEOUT_SECS:-600}"
VERIFY_DB="${PITR_VERIFY_DB:-order_db}"
VERIFY_SQL="${PITR_VERIFY_SQL:-SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';}"
KEEP_CLUSTER="false"
DRY_RUN="false"
REPORT_FILE="${PITR_REPORT_FILE:-}"

usage() {
  cat <<'EOF'
Usage: pitr-drill.sh --target-time <UTC timestamp> [options]

Options:
  --target-time <ts>       Required PITR recovery target timestamp (e.g. "2026-12-09 02:15:00+00" or "2026-12-09T02:15:00Z")
  --namespace <ns>         Isolated drill namespace (default: restore-drill; refuses prod/staging/default)
  --cluster-name <name>    Temporary CNPG Cluster name (default: nexusmart-postgres-pitr-drill)
  --source-cluster <name>  Source CNPG Cluster name in S3 barman archive (default: nexusmart-postgres)
  --s3-destination <uri>   S3 barman destinationPath (default: s3://nexusmart-backups/cnpg/)
  --s3-endpoint <url>      SeaweedFS/S3 endpoint URL
  --template <path>        CNPG PITR template YAML (default: deploy/k8s/cnpg/pitr-restore-template.yaml)
  --timeout <secs>         Max wait for CNPG Cluster Ready (default: 600)
  --verify-db <db>         Database to query after recovery (default: order_db)
  --verify-sql <sql>       Read-only SQL query to verify restored data
  --report-file <path>     Optional JSON file recording RTO and verification details
  --keep                   Keep drill Cluster after verification (default: delete on exit)
  --dry-run                Render PITR manifest to stdout without touching Kubernetes
  -h, --help               Show this help
EOF
}

log() {
  printf '[%s] [pitr-drill] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

die() {
  printf '[%s] [pitr-drill] ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target-time)
      [[ $# -ge 2 ]] || die "--target-time requires an argument"
      TARGET_TIME="$2"
      shift 2
      ;;
    --namespace|-n)
      [[ $# -ge 2 ]] || die "$1 requires an argument"
      DRILL_NAMESPACE="$2"
      shift 2
      ;;
    --cluster-name)
      [[ $# -ge 2 ]] || die "--cluster-name requires an argument"
      DRILL_CLUSTER="$2"
      shift 2
      ;;
    --source-cluster)
      [[ $# -ge 2 ]] || die "--source-cluster requires an argument"
      SOURCE_CLUSTER="$2"
      shift 2
      ;;
    --s3-destination)
      [[ $# -ge 2 ]] || die "--s3-destination requires an argument"
      S3_DESTINATION="$2"
      shift 2
      ;;
    --s3-endpoint)
      [[ $# -ge 2 ]] || die "--s3-endpoint requires an argument"
      S3_ENDPOINT="$2"
      shift 2
      ;;
    --template)
      [[ $# -ge 2 ]] || die "--template requires an argument"
      TEMPLATE_FILE="$2"
      shift 2
      ;;
    --timeout)
      [[ $# -ge 2 ]] || die "--timeout requires an argument"
      TIMEOUT_SECS="$2"
      shift 2
      ;;
    --verify-db)
      [[ $# -ge 2 ]] || die "--verify-db requires an argument"
      VERIFY_DB="$2"
      shift 2
      ;;
    --verify-sql)
      [[ $# -ge 2 ]] || die "--verify-sql requires an argument"
      VERIFY_SQL="$2"
      shift 2
      ;;
    --report-file)
      [[ $# -ge 2 ]] || die "--report-file requires an argument"
      REPORT_FILE="$2"
      shift 2
      ;;
    --keep)
      KEEP_CLUSTER="true"
      shift
      ;;
    --dry-run)
      DRY_RUN="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown argument: $1 (use --help)"
      ;;
  esac
done

[[ -n "${TARGET_TIME}" ]] || die "--target-time is required (e.g. '2026-12-09 02:15:00+00')"
if ! [[ "${TARGET_TIME}" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}[[:space:]T][0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}(:?[0-9]{2})?)$ ]]; then
  die "Invalid --target-time format '${TARGET_TIME}' (expected RFC3339 or PostgreSQL UTC timestamp)"
fi

# Normalize RFC3339 'T' / 'Z' to PostgreSQL recoveryTarget.targetTime format ("YYYY-MM-DD HH:MM:SS+00").
PG_TARGET_TIME="${TARGET_TIME/T/ }"
PG_TARGET_TIME="${PG_TARGET_TIME%Z}"
if [[ "${TARGET_TIME}" == *Z ]]; then
  PG_TARGET_TIME="${PG_TARGET_TIME}+00"
fi

# Hard safety guard: PITR drill MUST run in an isolated drill namespace, NEVER production/staging/system.
ns_lower="$(printf '%s' "${DRILL_NAMESPACE}" | tr '[:upper:]' '[:lower:]')"
case "${ns_lower}" in
  *prod*|*staging*|default|kube-system|kube-public|kube-node-lease)
    die "REFUSING to run PITR drill in non-isolated namespace '${DRILL_NAMESPACE}'. Use 'restore-drill' or another dedicated drill namespace."
    ;;
esac

if ! [[ "${DRILL_NAMESPACE}" =~ ^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$ ]]; then
  die "Invalid Kubernetes namespace name '${DRILL_NAMESPACE}'"
fi
if ! [[ "${DRILL_CLUSTER}" =~ ^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$ ]]; then
  die "Invalid CNPG cluster name '${DRILL_CLUSTER}'"
fi
if ! [[ "${SOURCE_CLUSTER}" =~ ^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$ ]]; then
  die "Invalid source cluster name '${SOURCE_CLUSTER}'"
fi
if ! [[ "${TIMEOUT_SECS}" =~ ^[0-9]+$ ]] || [[ "${TIMEOUT_SECS}" -lt 10 ]]; then
  die "--timeout must be an integer >= 10 (got '${TIMEOUT_SECS}')"
fi
if ! [[ "${VERIFY_DB}" =~ ^[A-Za-z0-9_.-]+$ ]]; then
  die "Unsafe --verify-db name '${VERIFY_DB}'"
fi
[[ -f "${TEMPLATE_FILE}" ]] || die "CNPG PITR template not found: ${TEMPLATE_FILE}"

TMP_DIR="$(mktemp -d -t nexusmart-pitr-drill.XXXXXX)"
chmod 700 "${TMP_DIR}"
RENDERED_MANIFEST="${TMP_DIR}/pitr-cluster.yaml"
APPLIED_CLUSTER="false"

cleanup() {
  local rc=$?
  if [[ "${APPLIED_CLUSTER}" == "true" && "${KEEP_CLUSTER}" != "true" ]]; then
    log "Cleaning up drill CNPG Cluster '${DRILL_CLUSTER}' in namespace '${DRILL_NAMESPACE}'..."
    kubectl -n "${DRILL_NAMESPACE}" delete cluster "${DRILL_CLUSTER}" --ignore-not-found=true >/dev/null 2>&1 || true
  fi
  if [[ -n "${TMP_DIR}" && -d "${TMP_DIR}" ]]; then
    rm -rf "${TMP_DIR}"
  fi
  exit "${rc}"
}
trap cleanup EXIT INT TERM

python3 -I - "${TEMPLATE_FILE}" "${RENDERED_MANIFEST}" \
  "${DRILL_NAMESPACE}" "${DRILL_CLUSTER}" "${SOURCE_CLUSTER}" \
  "${PG_TARGET_TIME}" "${S3_DESTINATION}" "${S3_ENDPOINT}" <<'PY'
import pathlib, sys
src, dst, ns, cluster, source_cluster, target_time, s3_dest, s3_ep = sys.argv[1:9]
text = pathlib.Path(src).read_text(encoding="utf-8")
replacements = {
    "__DRILL_NAMESPACE__": ns,
    "__DRILL_CLUSTER_NAME__": cluster,
    "__SOURCE_CLUSTER_NAME__": source_cluster,
    "__PITR_TARGET_TIME__": target_time,
    "__S3_DESTINATION__": s3_dest,
    "__S3_ENDPOINT__": s3_ep,
}
for k, v in replacements.items():
    text = text.replace(k, v)
pathlib.Path(dst).write_text(text, encoding="utf-8")
PY

if [[ "${DRY_RUN}" == "true" ]]; then
  cat "${RENDERED_MANIFEST}"
  exit 0
fi

command -v kubectl >/dev/null 2>&1 || die "kubectl not found in PATH"

log "Starting CNPG PITR restore drill (namespace=${DRILL_NAMESPACE}, cluster=${DRILL_CLUSTER}, target_time='${PG_TARGET_TIME}')"
START_EPOCH="$(date +%s)"

# Ensure isolated namespace exists and backup S3 Secret is present before creating recovery Cluster.
kubectl create namespace "${DRILL_NAMESPACE}" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
if ! kubectl -n "${DRILL_NAMESPACE}" get secret nexusmart-backup-s3 >/dev/null 2>&1; then
  die "Secret 'nexusmart-backup-s3' not found in namespace '${DRILL_NAMESPACE}'. Run './deploy/k8s/create-secrets.sh ${DRILL_NAMESPACE}' first."
fi

APPLIED_CLUSTER="true"
kubectl apply -f "${RENDERED_MANIFEST}" >/dev/null

log "Waiting up to ${TIMEOUT_SECS}s for CNPG Cluster '${DRILL_CLUSTER}' to finish WAL replay and become Ready..."
kubectl -n "${DRILL_NAMESPACE}" wait "cluster/${DRILL_CLUSTER}" \
  --for=condition=Ready \
  --timeout="${TIMEOUT_SECS}s" >/dev/null

PRIMARY_POD="$(kubectl -n "${DRILL_NAMESPACE}" get cluster "${DRILL_CLUSTER}" -o jsonpath='{.status.currentPrimary}')"
if [[ -z "${PRIMARY_POD}" ]]; then
  PRIMARY_POD="${DRILL_CLUSTER}-1"
fi

IN_RECOVERY="$(kubectl -n "${DRILL_NAMESPACE}" exec "${PRIMARY_POD}" -- \
  psql -U postgres -d postgres -X -Atc "SELECT pg_is_in_recovery();" | tr -d '[:space:]')"
if [[ "${IN_RECOVERY}" != "f" ]]; then
  die "Restored pod '${PRIMARY_POD}' is still in recovery mode (pg_is_in_recovery=${IN_RECOVERY})"
fi

VERIFY_OUTPUT="$(kubectl -n "${DRILL_NAMESPACE}" exec "${PRIMARY_POD}" -- \
  psql -U postgres -d "${VERIFY_DB}" -X -Atc "${VERIFY_SQL}" | tr -d '\r')"

END_EPOCH="$(date +%s)"
RTO_SECONDS=$((END_EPOCH - START_EPOCH))

log "PITR restore drill PASSED: cluster=${DRILL_CLUSTER} pod=${PRIMARY_POD} db=${VERIFY_DB} rto=${RTO_SECONDS}s verify_result='${VERIFY_OUTPUT}'"
printf 'PITR_STATUS=PASS\nNAMESPACE=%s\nCLUSTER=%s\nTARGET_TIME=%s\nVERIFY_DB=%s\nVERIFY_RESULT=%s\nRTO_SECONDS=%s\n' \
  "${DRILL_NAMESPACE}" "${DRILL_CLUSTER}" "${PG_TARGET_TIME}" "${VERIFY_DB}" "${VERIFY_OUTPUT}" "${RTO_SECONDS}"

if [[ -n "${REPORT_FILE}" ]]; then
  python3 -I - "${REPORT_FILE}" "${DRILL_NAMESPACE}" "${DRILL_CLUSTER}" "${SOURCE_CLUSTER}" \
    "${PG_TARGET_TIME}" "${VERIFY_DB}" "${VERIFY_OUTPUT}" "${RTO_SECONDS}" <<'PY'
import json, pathlib, sys
report_path, ns, cluster, src, target_time, db, verify_out, rto = sys.argv[1:9]
pathlib.Path(report_path).parent.mkdir(parents=True, exist_ok=True)
pathlib.Path(report_path).write_text(
    json.dumps(
        {
            "status": "PASS",
            "namespace": ns,
            "cluster": cluster,
            "source_cluster": src,
            "target_time": target_time,
            "verify_db": db,
            "verify_result": verify_out,
            "rto_seconds": int(rto),
        },
        indent=2,
    ) + "\n",
    encoding="utf-8",
)
PY
fi
