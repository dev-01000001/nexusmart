#!/usr/bin/env bash
# NexusMart PostgreSQL daily backup script.
# Dynamically discovers all application databases, dumps them using an MVCC
# synchronized snapshot (pg_export_snapshot + pg_dump --snapshot), records
# exact per-table row counts in manifest.tsv, writes SHA256SUMS, and applies
# retention pruning.
set -euo pipefail
umask 077

if [[ "${BASH_VERSINFO[0]:-0}" -lt 4 ]]; then
  printf 'ERROR: backup.sh cần bash >= 4 (coproc); trên macOS dùng /opt/homebrew/bin/bash (hiện tại: %s)\n' "${BASH_VERSION:-unknown}" >&2
  exit 2
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-nexusmart}"
# KUBE_NAMESPACE set: the datastores run as pods on the k3s cluster (deploy/k3s), so reach them with kubectl instead of docker.
KUBE_NAMESPACE="${KUBE_NAMESPACE:-}"
MEDIA_NETWORK="${MEDIA_NETWORK:-}"
SOURCE_KIND="docker"
if [[ -n "$KUBE_NAMESPACE" ]]; then
  SOURCE_KIND="k8s"
  PG_CONTAINER="${PG_CONTAINER:-postgres-0}"
  SEARCH_PG_CONTAINER="${SEARCH_PG_CONTAINER:-search-postgres-0}"
  MEDIA_CONTAINER="${MEDIA_CONTAINER:-seaweedfs-0}"
  MEDIA_NETWORK="${MEDIA_NETWORK:-k3d-nexusmart}"
  MEDIA_S3_ENDPOINT="${MEDIA_S3_ENDPOINT:-http://k3d-nexusmart-server-0:30333}"
fi
PG_CONTAINER="${PG_CONTAINER:-${COMPOSE_PROJECT_NAME}-postgres-1}"
PG_HOST="${PG_HOST:-}"
PG_PORT="${PG_PORT:-5432}"
PG_USER="${PG_USER:-nexusmart}"
PG_DATABASES="${PG_DATABASES:-}"
SEARCH_PG_CONTAINER="${SEARCH_PG_CONTAINER:-${COMPOSE_PROJECT_NAME}-search-postgres-1}"
SEARCH_PG_CONTAINER_EXPLICIT="false"
SEARCH_PG_HOST="${SEARCH_PG_HOST:-}"
SEARCH_PG_PORT="${SEARCH_PG_PORT:-5432}"
SEARCH_PG_DB="${SEARCH_PG_DB:-search_db}"
INCLUDE_SEARCH_DB="${INCLUDE_SEARCH_DB:-true}"
REQUIRE_SEARCH_DB="${REQUIRE_SEARCH_DB:-false}"
MEDIA_CONTAINER="${MEDIA_CONTAINER:-${COMPOSE_PROJECT_NAME}-seaweedfs-1}"
MEDIA_CONTAINER_EXPLICIT="false"
INCLUDE_MEDIA="${INCLUDE_MEDIA:-true}"
REQUIRE_MEDIA="${REQUIRE_MEDIA:-false}"
MEDIA_BUCKETS="${MEDIA_BUCKETS:-nexusmart-media-public nexusmart-media-private}"
MEDIA_S3_ENDPOINT="${MEDIA_S3_ENDPOINT:-http://seaweedfs:8333}"
MEDIA_AWS_CLI_IMAGE="${MEDIA_AWS_CLI_IMAGE:-amazon/aws-cli}"
BACKUP_DIR="${BACKUP_DIR:-/tmp/nexusmart-backups}"
RETENTION_DAYS="${RETENTION_DAYS:-7}"
DUMP_FORMAT="${DUMP_FORMAT:-custom}"
INCLUDE_GLOBALS="${INCLUDE_GLOBALS:-true}"
VERIFY_AFTER_BACKUP="false"
UPLOAD_S3="${UPLOAD_S3:-false}"
BACKUP_S3_BUCKET="${BACKUP_S3_BUCKET:-}"
BACKUP_S3_ENDPOINT="${BACKUP_S3_ENDPOINT:-}"
BACKUP_S3_PREFIX="${BACKUP_S3_PREFIX:-postgres-backups}"
BACKUP_ENCRYPTION_KEY_FILE="${BACKUP_ENCRYPTION_KEY_FILE:-}"
BACKUP_ALERT_WEBHOOK_URL="${BACKUP_ALERT_WEBHOOK_URL:-}"
BACKUP_ALERT_TIMEOUT="${BACKUP_ALERT_TIMEOUT:-5}"
ALERT_SENT="false"
LAST_ERROR_MSG=""

usage() {
  cat <<'EOF'
Usage: backup.sh [options]

Options:
  --container <name>       Target Postgres Docker container (default: ${COMPOSE_PROJECT_NAME:-nexusmart}-postgres-1)
  --search-container <n>   Dedicated pgvector Postgres container for search_db (default: ${COMPOSE_PROJECT_NAME:-nexusmart}-search-postgres-1)
  --search-host <host>     Direct host for search_db Postgres (overrides --search-container)
  --search-port <port>     Direct port for search_db Postgres (default: 5432)
  --no-search-db           Skip dedicated search-postgres backup
  --media-container <name> SeaweedFS media container (default: ${COMPOSE_PROJECT_NAME:-nexusmart}-seaweedfs-1)
  --no-media               Skip SeaweedFS media buckets backup
  --direct                 Use local psql/pg_dump over PGHOST/PGPORT instead of docker exec
  --user <user>            PostgreSQL role (default: nexusmart)
  --databases "<db1 db2>"  Space-separated DB list override (default: discover all non-system DBs)
  --backup-dir <dir>       Backup root directory (default: /tmp/nexusmart-backups)
  --format <custom|sql>    Dump format: custom (.dump, default) or sql (.sql.gz)
  --retention-days <days>  Delete snapshots older than N days; 0 disables pruning (default: 7)
  --no-globals             Skip pg_dumpall --globals-only
  --verify                 Run restore-drill.sh on the newly created snapshot
  --upload-s3              Upload completed snapshot to S3-compatible storage (SeaweedFS/S3)
  --s3-bucket <bucket>     Target S3 bucket (implies --upload-s3; env: BACKUP_S3_BUCKET)
  --s3-endpoint <url>      Custom S3 endpoint URL, e.g. http://127.0.0.1:8333 (env: BACKUP_S3_ENDPOINT)
  --s3-prefix <prefix>     Object key prefix inside bucket (default: postgres-backups)
  --encrypt-key-file <f>   Encrypt archive with AES-256-CBC (PBKDF2) using passphrase file before S3 upload
  --alert-webhook-url <u>  Optional webhook URL notified on backup failure (env: BACKUP_ALERT_WEBHOOK_URL)
  -h, --help               Show this help

Environment variables:
  KUBE_NAMESPACE (back up the pods of a k3s namespace; uses KUBECONFIG), MEDIA_NETWORK,
  COMPOSE_PROJECT_NAME, PG_CONTAINER, PG_HOST, PG_PORT, PG_USER, PGPASSWORD, PG_DATABASES,
  SEARCH_PG_CONTAINER, SEARCH_PG_HOST, SEARCH_PG_PORT, SEARCH_PG_DB, INCLUDE_SEARCH_DB, REQUIRE_SEARCH_DB,
  MEDIA_CONTAINER, INCLUDE_MEDIA, REQUIRE_MEDIA, MEDIA_BUCKETS, MEDIA_S3_ENDPOINT, MEDIA_AWS_CLI_IMAGE,
  BACKUP_DIR, RETENTION_DAYS, DUMP_FORMAT, INCLUDE_GLOBALS,
  UPLOAD_S3, BACKUP_S3_BUCKET, BACKUP_S3_ENDPOINT, BACKUP_S3_PREFIX,
  BACKUP_ENCRYPTION_KEY_FILE, BACKUP_ALERT_WEBHOOK_URL, BACKUP_ALERT_TIMEOUT
EOF
}

log() {
  printf '[%s] [backup] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

sanitize_url_for_log() {
  printf '%s' "$1" | sed -E 's|(https?://)[^/@]+@|\1***@|; s|/bot[^/?#]+|/bot[REDACTED]|g; s|\?.*$|?[REDACTED]|; s|#.*$||'
}

scrub_secrets() {
  local text="$1"
  if [[ -n "${PGPASSWORD:-}" ]]; then
    text="${text//"${PGPASSWORD}"/[REDACTED]}"
  fi
  if [[ -n "${BACKUP_ALERT_WEBHOOK_URL:-}" ]]; then
    text="${text//"${BACKUP_ALERT_WEBHOOK_URL}"/[REDACTED]}"
  fi
  printf '%s' "$text"
}

notify_backup_failure() {
  local raw_reason="$1"
  if [[ "$ALERT_SENT" == "true" || -z "${BACKUP_ALERT_WEBHOOK_URL:-}" ]]; then
    return 0
  fi
  ALERT_SENT="true"

  if ! command -v curl >/dev/null 2>&1; then
    printf '[%s] [backup] WARN: curl not found; skipping failure webhook alert\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
    return 0
  fi

  local reason
  reason="$(scrub_secrets "$raw_reason")"
  local now_iso
  now_iso="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  local payload=""
  if command -v python3 >/dev/null 2>&1; then
    payload="$(python3 -c '
import json, sys
reason, ts, target = sys.argv[1], sys.argv[2], sys.argv[3]
print(json.dumps({
    "status": "firing",
    "alerts": [{
        "status": "firing",
        "labels": {
            "alertname": "NexusMartPostgresBackupFailed",
            "service": "postgres-backup",
            "severity": "critical",
            "target": target,
        },
        "annotations": {
            "summary": "PostgreSQL backup failed",
            "description": reason,
        },
        "startsAt": ts,
    }],
}))
' "$reason" "$now_iso" "${PG_HOST:-${PG_CONTAINER:-postgres}}")"
  elif command -v jq >/dev/null 2>&1; then
    payload="$(jq -nc \
      --arg reason "$reason" \
      --arg ts "$now_iso" \
      --arg target "${PG_HOST:-${PG_CONTAINER:-postgres}}" \
      '{status:"firing",alerts:[{status:"firing",labels:{alertname:"NexusMartPostgresBackupFailed",service:"postgres-backup",severity:"critical",target:$target},annotations:{summary:"PostgreSQL backup failed",description:$reason},startsAt:$ts}]}')"
  else
    payload="{\"status\":\"firing\",\"alerts\":[{\"status\":\"firing\",\"labels\":{\"alertname\":\"NexusMartPostgresBackupFailed\",\"service\":\"postgres-backup\",\"severity\":\"critical\"},\"annotations\":{\"summary\":\"PostgreSQL backup failed\",\"description\":\"backup failed\"},\"startsAt\":\"${now_iso}\"}]}"
  fi

  local escaped_url="${BACKUP_ALERT_WEBHOOK_URL//\\/\\\\}"
  escaped_url="${escaped_url//\"/\\\"}"
  if ! {
    printf 'url = "%s"\n' "$escaped_url"
    printf 'header = "Content-Type: application/json"\n'
  } | curl -fsS -o /dev/null -K - \
      --connect-timeout 3 \
      --max-time "${BACKUP_ALERT_TIMEOUT}" \
      -X POST \
      -d "$payload" >/dev/null 2>&1; then
    local safe_url
    safe_url="$(sanitize_url_for_log "$BACKUP_ALERT_WEBHOOK_URL")"
    printf '[%s] [backup] WARN: failed to send backup failure alert to %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$safe_url" >&2
  fi
  return 0
}

die() {
  local safe_msg
  safe_msg="$(scrub_secrets "$*")"
  LAST_ERROR_MSG="$safe_msg"
  printf '[%s] [backup] ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$safe_msg" >&2
  notify_backup_failure "$safe_msg"
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --container)
      [[ $# -ge 2 ]] || die "--container requires an argument"
      PG_CONTAINER="$2"
      shift 2
      ;;
    --search-container)
      [[ $# -ge 2 ]] || die "--search-container requires an argument"
      SEARCH_PG_CONTAINER="$2"
      SEARCH_PG_CONTAINER_EXPLICIT="true"
      shift 2
      ;;
    --search-host)
      [[ $# -ge 2 ]] || die "--search-host requires an argument"
      SEARCH_PG_HOST="$2"
      shift 2
      ;;
    --search-port)
      [[ $# -ge 2 ]] || die "--search-port requires an argument"
      SEARCH_PG_PORT="$2"
      shift 2
      ;;
    --no-search-db)
      INCLUDE_SEARCH_DB="false"
      shift
      ;;
    --media-container)
      [[ $# -ge 2 ]] || die "--media-container requires an argument"
      MEDIA_CONTAINER="$2"
      MEDIA_CONTAINER_EXPLICIT="true"
      shift 2
      ;;
    --no-media)
      INCLUDE_MEDIA="false"
      shift
      ;;
    --direct)
      PG_CONTAINER=""
      PG_HOST="${PG_HOST:-127.0.0.1}"
      shift
      ;;
    --user)
      [[ $# -ge 2 ]] || die "--user requires an argument"
      PG_USER="$2"
      shift 2
      ;;
    --databases)
      [[ $# -ge 2 ]] || die "--databases requires an argument"
      PG_DATABASES="$2"
      shift 2
      ;;
    --backup-dir)
      [[ $# -ge 2 ]] || die "--backup-dir requires an argument"
      BACKUP_DIR="$2"
      shift 2
      ;;
    --format)
      [[ $# -ge 2 ]] || die "--format requires an argument"
      DUMP_FORMAT="$2"
      shift 2
      ;;
    --format=*)
      DUMP_FORMAT="${1#*=}"
      shift
      ;;
    --retention-days)
      [[ $# -ge 2 ]] || die "--retention-days requires an argument"
      RETENTION_DAYS="$2"
      shift 2
      ;;
    --no-globals)
      INCLUDE_GLOBALS="false"
      shift
      ;;
    --verify)
      VERIFY_AFTER_BACKUP="true"
      shift
      ;;
    --upload-s3)
      UPLOAD_S3="true"
      shift
      ;;
    --s3-bucket)
      [[ $# -ge 2 ]] || die "--s3-bucket requires an argument"
      BACKUP_S3_BUCKET="$2"
      UPLOAD_S3="true"
      shift 2
      ;;
    --s3-endpoint)
      [[ $# -ge 2 ]] || die "--s3-endpoint requires an argument"
      BACKUP_S3_ENDPOINT="$2"
      shift 2
      ;;
    --s3-prefix)
      [[ $# -ge 2 ]] || die "--s3-prefix requires an argument"
      BACKUP_S3_PREFIX="$2"
      shift 2
      ;;
    --encrypt-key-file)
      [[ $# -ge 2 ]] || die "--encrypt-key-file requires an argument"
      BACKUP_ENCRYPTION_KEY_FILE="$2"
      shift 2
      ;;
    --alert-webhook-url)
      [[ $# -ge 2 ]] || die "--alert-webhook-url requires an argument"
      BACKUP_ALERT_WEBHOOK_URL="$2"
      shift 2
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

case "$DUMP_FORMAT" in
  custom|sql) ;;
  *) die "Unsupported --format '$DUMP_FORMAT' (expected 'custom' or 'sql')" ;;
esac

if ! [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]]; then
  die "RETENTION_DAYS must be a non-negative integer, got '$RETENTION_DAYS'"
fi

if [[ -n "$BACKUP_S3_BUCKET" && "$UPLOAD_S3" == "false" ]]; then
  UPLOAD_S3="true"
fi
if [[ "$UPLOAD_S3" == "true" ]]; then
  [[ -n "$BACKUP_S3_BUCKET" ]] || die "--upload-s3 requires --s3-bucket or BACKUP_S3_BUCKET"
  [[ "$BACKUP_S3_BUCKET" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || die "Invalid S3 bucket name '$BACKUP_S3_BUCKET'"
  BACKUP_S3_PREFIX="${BACKUP_S3_PREFIX#/}"
  BACKUP_S3_PREFIX="${BACKUP_S3_PREFIX%/}"
  if [[ -n "$BACKUP_S3_PREFIX" ]] && ! [[ "$BACKUP_S3_PREFIX" =~ ^[A-Za-z0-9._/-]+$ ]]; then
    die "Invalid S3 prefix '$BACKUP_S3_PREFIX'"
  fi
fi
if [[ -n "$BACKUP_ENCRYPTION_KEY_FILE" && ! -r "$BACKUP_ENCRYPTION_KEY_FILE" ]]; then
  die "Encryption key file not readable: '$BACKUP_ENCRYPTION_KEY_FILE'"
fi

USE_DOCKER="true"
if [[ -n "$PG_HOST" || -z "$PG_CONTAINER" ]]; then
  USE_DOCKER="false"
  PG_HOST="${PG_HOST:-127.0.0.1}"
fi

# A "container" is a Docker container, or a pod when KUBE_NAMESPACE is set.
container_exec() {
  local -a stdin=()
  if [[ "$1" == "-i" ]]; then stdin=(-i); shift; fi
  local name="$1"
  shift
  if [[ -n "$KUBE_NAMESPACE" ]]; then
    kubectl -n "$KUBE_NAMESPACE" exec ${stdin[@]+"${stdin[@]}"} "$name" -- "$@"
  else
    docker exec ${stdin[@]+"${stdin[@]}"} "$name" "$@"
  fi
}

container_running() {
  if [[ -n "$KUBE_NAMESPACE" ]]; then
    [[ "$(kubectl -n "$KUBE_NAMESPACE" get pod "$1" -o jsonpath='{.status.phase}' 2>/dev/null || true)" == "Running" ]]
  else
    [[ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null || true)" == "true" ]]
  fi
}

container_env() {
  if [[ -n "$KUBE_NAMESPACE" ]]; then
    kubectl -n "$KUBE_NAMESPACE" exec "$1" -- env
  else
    docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$1"
  fi
}

# Wrappers execute strictly read-only client commands against a source Postgres instance.
run_psql_target() {
  local use_docker="$1" container="$2" host="$3" port="$4"
  shift 4
  if [[ "$use_docker" == "true" ]]; then
    container_exec -i "$container" psql -U "$PG_USER" "$@"
  else
    psql -h "$host" -p "$port" -U "$PG_USER" "$@"
  fi
}

run_pg_dump_target() {
  local use_docker="$1" container="$2" host="$3" port="$4"
  shift 4
  if [[ "$use_docker" == "true" ]]; then
    container_exec "$container" pg_dump -U "$PG_USER" "$@"
  else
    pg_dump -h "$host" -p "$port" -U "$PG_USER" "$@"
  fi
}

run_psql() {
  run_psql_target "$USE_DOCKER" "$PG_CONTAINER" "$PG_HOST" "$PG_PORT" "$@"
}

run_pg_dumpall() {
  if [[ "$USE_DOCKER" == "true" ]]; then
    container_exec "$PG_CONTAINER" pg_dumpall -U "$PG_USER" "$@"
  else
    pg_dumpall -h "$PG_HOST" -p "$PG_PORT" -U "$PG_USER" "$@"
  fi
}

STAGING_DIR=""
ENC_TMP_DIR=""
MEDIA_TMP_DIR=""
ACTIVE_SNAP_PID=""
BACKUP_COMPLETED="false"

cleanup() {
  local rc=$?
  trap - EXIT INT TERM
  if [[ "$rc" -eq 0 && "$BACKUP_COMPLETED" != "true" ]]; then
    rc=1
  fi
  exec 3>&- 2>/dev/null || true
  exec 4<&- 2>/dev/null || true
  if [[ -n "$ACTIVE_SNAP_PID" ]]; then
    kill "$ACTIVE_SNAP_PID" >/dev/null 2>&1 || true
    wait "$ACTIVE_SNAP_PID" >/dev/null 2>&1 || true
    ACTIVE_SNAP_PID=""
  fi
  if [[ -n "$STAGING_DIR" && -d "$STAGING_DIR" ]]; then
    rm -rf "$STAGING_DIR"
  fi
  if [[ -n "$ENC_TMP_DIR" && -d "$ENC_TMP_DIR" ]]; then
    rm -rf "$ENC_TMP_DIR"
  fi
  if [[ -n "$MEDIA_TMP_DIR" && -d "$MEDIA_TMP_DIR" ]]; then
    rm -rf "$MEDIA_TMP_DIR"
  fi
  if [[ "$rc" -ne 0 && "$ALERT_SENT" != "true" ]]; then
    notify_backup_failure "${LAST_ERROR_MSG:-PostgreSQL backup exited unexpectedly with code ${rc}}"
  fi
  exit "$rc"
}
trap cleanup EXIT INT TERM

# Preflight checks.
if [[ "$USE_DOCKER" == "true" ]]; then
  command -v docker >/dev/null 2>&1 || die "docker CLI not found in PATH"
  [[ -z "$KUBE_NAMESPACE" ]] || command -v kubectl >/dev/null 2>&1 || die "kubectl not found in PATH"
  if ! container_running "$PG_CONTAINER"; then
    die "Postgres container '$PG_CONTAINER' is not running"
  fi
else
  command -v psql >/dev/null 2>&1 || die "psql not found in PATH"
  command -v pg_dump >/dev/null 2>&1 || die "pg_dump not found in PATH"
fi
command -v sha256sum >/dev/null 2>&1 || die "sha256sum not found in PATH"
if [[ "$DUMP_FORMAT" == "sql" ]]; then
  command -v gzip >/dev/null 2>&1 || die "gzip not found in PATH"
fi
if [[ "$UPLOAD_S3" == "true" ]]; then
  command -v aws >/dev/null 2>&1 || die "aws CLI is required when --upload-s3 is enabled"
fi
if [[ -n "$BACKUP_ENCRYPTION_KEY_FILE" ]]; then
  command -v openssl >/dev/null 2>&1 || die "openssl is required when --encrypt-key-file is set"
  command -v tar >/dev/null 2>&1 || die "tar is required when --encrypt-key-file is set"
  command -v python3 >/dev/null 2>&1 || die "python3 is required when --encrypt-key-file is set"
fi

PG_VERSION="$(run_psql -d postgres -X -Atc "SELECT current_setting('server_version');" </dev/null)"
[[ -n "$PG_VERSION" ]] || die "Failed to connect to PostgreSQL and read server_version"

# Discover databases dynamically unless PG_DATABASES is explicitly set.
declare -a DATABASES=()
if [[ -n "$PG_DATABASES" ]]; then
  read -r -a DATABASES <<< "$PG_DATABASES"
else
  while IFS= read -r db; do
    [[ -n "$db" ]] && DATABASES+=("$db")
  done < <(
    run_psql -d postgres -X -Atc \
      "SELECT datname FROM pg_database WHERE datistemplate = false AND datname <> 'postgres' ORDER BY datname;" \
      </dev/null
  )
fi

if [[ ${#DATABASES[@]} -eq 0 ]]; then
  die "No non-system databases discovered to back up"
fi

for db in "${DATABASES[@]}"; do
  if ! [[ "$db" =~ ^[A-Za-z0-9_.-]+$ ]]; then
    die "Refusing unsafe database name '$db'"
  fi
done

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
if [[ -e "${BACKUP_DIR}/${TIMESTAMP}" ]]; then
  sleep 1
  TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
fi
SNAPSHOT_DIR="${BACKUP_DIR}/${TIMESTAMP}"
STAGING_DIR="${BACKUP_DIR}/.${TIMESTAMP}.$$.tmp"
mkdir -p "$STAGING_DIR"
chmod 700 "$STAGING_DIR"

SOURCE_DESC="${PG_HOST}:${PG_PORT}"
if [[ "$USE_DOCKER" == "true" ]]; then
  SOURCE_DESC="${SOURCE_KIND}:${PG_CONTAINER}"
fi

log "Starting backup snapshot=${TIMESTAMP} source=${SOURCE_DESC} pg=${PG_VERSION} format=${DUMP_FORMAT} databases=${#DATABASES[@]}"

MANIFEST_FILE="${STAGING_DIR}/manifest.tsv"
printf 'database\tschema.table\trow_count\n' > "$MANIFEST_FILE"

declare -a CHECKSUM_FILES=()

# Optional cluster globals (roles, tablespaces). Kept for full DR; restore-drill skips
# re-applying it by default to avoid bootstrap superuser conflicts.
if [[ "$INCLUDE_GLOBALS" == "true" ]]; then
  run_pg_dumpall --globals-only > "${STAGING_DIR}/globals.sql"
  CHECKSUM_FILES+=("globals.sql")
  log "Dumped cluster globals -> globals.sql ($(wc -c < "${STAGING_DIR}/globals.sql") bytes)"
fi

ROW_COUNT_SQL="$(cat <<'SQL'
SELECT n.nspname || '.' || c.relname || E'\t' ||
       (xpath('/row/cnt/text()', query_to_xml(
         format('SELECT count(*) AS cnt FROM %I.%I', n.nspname, c.relname),
         false, true, ''
       )))[1]::text::bigint
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r'
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
ORDER BY n.nspname, c.relname;
SQL
)"

TOTAL_DBS=0
TOTAL_TABLES=0
TOTAL_ROWS=0
SEARCH_SOURCE=""
MEDIA_SOURCE=""
TOTAL_MEDIA_BUCKETS=0
TOTAL_MEDIA_OBJECTS=0
TOTAL_MEDIA_BYTES=0
START_EPOCH="$(date +%s)"

backup_one_db() {
  local use_docker="$1" container="$2" host="$3" port="$4" db="$5"
  local db_start dump_name snap_id db_tables db_rows tbl cnt dump_bytes db_elapsed
  db_start="$(date +%s)"

  # Hold a REPEATABLE READ READ ONLY transaction and export its MVCC snapshot so
  # pg_dump and exact per-table SELECT count(*) read the exact same point in time.
  coproc PSQL_SNAP {
    run_psql_target "$use_docker" "$container" "$host" "$port" -d "$db" -X -q -v ON_ERROR_STOP=1 -At
  }
  ACTIVE_SNAP_PID="$PSQL_SNAP_PID"
  exec 3>&"${PSQL_SNAP[1]}" 4<&"${PSQL_SNAP[0]}"

  printf 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot();\n' >&3
  if ! IFS= read -r -t 30 snap_id <&4; then
    die "Timed out exporting MVCC snapshot for database '${db}'"
  fi
  if ! [[ "$snap_id" =~ ^[0-9A-Fa-f]+-[0-9A-Fa-f]+-[0-9]+$ ]]; then
    die "Unexpected snapshot identifier '${snap_id}' for database '${db}'"
  fi

  if [[ "$DUMP_FORMAT" == "custom" ]]; then
    dump_name="${db}.dump"
    run_pg_dump_target "$use_docker" "$container" "$host" "$port" -d "$db" --snapshot="$snap_id" --format=custom --compress=6 > "${STAGING_DIR}/${dump_name}"
  else
    dump_name="${db}.sql.gz"
    run_pg_dump_target "$use_docker" "$container" "$host" "$port" -d "$db" --snapshot="$snap_id" --format=plain | gzip -6 > "${STAGING_DIR}/${dump_name}"
  fi
  CHECKSUM_FILES+=("$dump_name")

  printf '%s\nCOMMIT;\n\\q\n' "$ROW_COUNT_SQL" >&3
  exec 3>&-

  db_tables=0
  db_rows=0
  while IFS=$'\t' read -r tbl cnt; do
    [[ -n "$tbl" ]] || continue
    printf '%s\t%s\t%s\n' "$db" "$tbl" "$cnt" >> "$MANIFEST_FILE"
    db_tables=$((db_tables + 1))
    db_rows=$((db_rows + cnt))
  done <&4
  exec 4<&-

  wait "$ACTIVE_SNAP_PID" || die "Row-count snapshot transaction failed for database '${db}'"
  ACTIVE_SNAP_PID=""

  dump_bytes="$(wc -c < "${STAGING_DIR}/${dump_name}")"
  db_elapsed=$(( $(date +%s) - db_start ))
  TOTAL_DBS=$((TOTAL_DBS + 1))
  TOTAL_TABLES=$((TOTAL_TABLES + db_tables))
  TOTAL_ROWS=$((TOTAL_ROWS + db_rows))

  log "Backed up ${db} -> ${dump_name} (${dump_bytes} bytes, ${db_tables} tables, ${db_rows} rows, ${db_elapsed}s)"
}

has_search_db="false"
for db in "${DATABASES[@]}"; do
  if [[ "$db" == "$SEARCH_PG_DB" ]]; then
    has_search_db="true"
  fi
  backup_one_db "$USE_DOCKER" "$PG_CONTAINER" "$PG_HOST" "$PG_PORT" "$db"
done

# Back up the dedicated pgvector search-postgres container (search_db) unless skipped or already included.
if [[ "$INCLUDE_SEARCH_DB" == "true" && -z "$PG_DATABASES" && "$has_search_db" == "false" ]]; then
  if ! [[ "$SEARCH_PG_DB" =~ ^[A-Za-z0-9_.-]+$ ]]; then
    die "Refusing unsafe SEARCH_PG_DB name '$SEARCH_PG_DB'"
  fi
  if [[ -n "$SEARCH_PG_HOST" ]]; then
    SEARCH_SOURCE="${SEARCH_PG_HOST}:${SEARCH_PG_PORT}"
    log "Backing up dedicated search database '${SEARCH_PG_DB}' from ${SEARCH_SOURCE}"
    backup_one_db "false" "" "$SEARCH_PG_HOST" "$SEARCH_PG_PORT" "$SEARCH_PG_DB"
  elif [[ "$USE_DOCKER" == "true" && -n "$SEARCH_PG_CONTAINER" ]]; then
    if container_running "$SEARCH_PG_CONTAINER"; then
      SEARCH_SOURCE="${SOURCE_KIND}:${SEARCH_PG_CONTAINER}"
      log "Backing up dedicated search database '${SEARCH_PG_DB}' from ${SEARCH_SOURCE}"
      backup_one_db "true" "$SEARCH_PG_CONTAINER" "" "" "$SEARCH_PG_DB"
    elif [[ "$REQUIRE_SEARCH_DB" == "true" || "$SEARCH_PG_CONTAINER_EXPLICIT" == "true" ]]; then
      die "Dedicated search Postgres container '${SEARCH_PG_CONTAINER}' is not running"
    else
      log "WARN: Dedicated search Postgres container '${SEARCH_PG_CONTAINER}' is not running; skipping ${SEARCH_PG_DB} (set REQUIRE_SEARCH_DB=true to fail)"
    fi
  fi
fi

backup_media() {
  local container="$1"
  local media_network media_env_file has_ak has_sk env_line uid_gid
  local -a media_bucket_list=()
  local bucket bucket_dir media_manifest media_mount_dir media_start media_elapsed file_list
  local bucket_objects bucket_bytes file_path rel_key file_size file_sha

  media_start="$(date +%s)"
  read -r -a media_bucket_list <<< "$MEDIA_BUCKETS"
  if [[ ${#media_bucket_list[@]} -eq 0 ]]; then
    die "MEDIA_BUCKETS is empty while media backup is enabled"
  fi
  for bucket in "${media_bucket_list[@]}"; do
    if ! [[ "$bucket" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]]; then
      die "Invalid media bucket name '${bucket}'"
    fi
  done

  media_network="${MEDIA_NETWORK:-$(
    docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{println}}{{end}}' "$container" 2>/dev/null \
      | awk 'NF { print $1; exit }'
  )}"
  [[ -n "$media_network" ]] || die "Could not determine Docker network for media container '${container}'"

  MEDIA_TMP_DIR="$(mktemp -d -t nexusmart-media-env.XXXXXX)"
  chmod 700 "$MEDIA_TMP_DIR"
  media_env_file="${MEDIA_TMP_DIR}/aws.env"
  (
    umask 077
    printf 'AWS_DEFAULT_REGION=us-east-1\nAWS_EC2_METADATA_DISABLED=true\n' > "$media_env_file"
  )
  chmod 600 "$media_env_file"

  has_ak="false"
  has_sk="false"
  while IFS= read -r env_line; do
    case "$env_line" in
      AWS_ACCESS_KEY_ID=*)
        if [[ -n "${env_line#AWS_ACCESS_KEY_ID=}" ]]; then
          printf '%s\n' "$env_line" >> "$media_env_file"
          has_ak="true"
        fi
        ;;
      AWS_SECRET_ACCESS_KEY=*)
        if [[ -n "${env_line#AWS_SECRET_ACCESS_KEY=}" ]]; then
          printf '%s\n' "$env_line" >> "$media_env_file"
          has_sk="true"
        fi
        ;;
    esac
  done < <(container_env "$container")
  unset env_line

  if [[ "$has_ak" != "true" || "$has_sk" != "true" ]]; then
    die "Missing AWS_ACCESS_KEY_ID or AWS_SECRET_ACCESS_KEY in container '${container}'"
  fi

  mkdir -p "${STAGING_DIR}/media"
  chmod 700 "${STAGING_DIR}/media"
  media_mount_dir="$(cd -P -- "${STAGING_DIR}/media" && pwd -P)"
  media_manifest="${STAGING_DIR}/media/MANIFEST.tsv"
  printf 'bucket\tkey\tsize\tsha256\n' > "$media_manifest"

  uid_gid="$(id -u):$(id -g)"

  for bucket in "${media_bucket_list[@]}"; do
    bucket_dir="${STAGING_DIR}/media/${bucket}"
    mkdir -p "$bucket_dir"
    chmod 700 "$bucket_dir"

    # ponytail: full daily sync via amazon/aws-cli; switch to incremental/hardlink when media reaches several GB.
    docker run --rm \
      --user "$uid_gid" \
      --network "$media_network" \
      --env-file "$media_env_file" \
      -v "${media_mount_dir}:/out" \
      "$MEDIA_AWS_CLI_IMAGE" \
      --endpoint-url "$MEDIA_S3_ENDPOINT" \
      s3 sync "s3://${bucket}" "/out/${bucket}" --only-show-errors \
      || die "Failed to sync media bucket '${bucket}' from '${container}'"

    file_list="${MEDIA_TMP_DIR}/${bucket}.files"
    find "$bucket_dir" -type f | LC_ALL=C sort > "$file_list"

    bucket_objects=0
    bucket_bytes=0
    while IFS= read -r file_path; do
      [[ -n "$file_path" ]] || continue
      rel_key="${file_path#"${bucket_dir}/"}"
      file_size="$(wc -c < "$file_path" | tr -d '[:space:]')"
      file_sha="$(sha256sum "$file_path" | awk '{print $1}')"
      [[ -n "$file_sha" ]] || die "Failed to compute sha256 for media object '${bucket}/${rel_key}'"
      printf '%s\t%s\t%s\t%s\n' "$bucket" "$rel_key" "$file_size" "$file_sha" >> "$media_manifest"
      CHECKSUM_FILES+=("media/${bucket}/${rel_key}")
      bucket_objects=$((bucket_objects + 1))
      bucket_bytes=$((bucket_bytes + file_size))
    done < "$file_list"

    TOTAL_MEDIA_BUCKETS=$((TOTAL_MEDIA_BUCKETS + 1))
    TOTAL_MEDIA_OBJECTS=$((TOTAL_MEDIA_OBJECTS + bucket_objects))
    TOTAL_MEDIA_BYTES=$((TOTAL_MEDIA_BYTES + bucket_bytes))
    log "Synced media bucket ${bucket} (${bucket_objects} objects, ${bucket_bytes} bytes)"
  done

  rm -rf "$MEDIA_TMP_DIR"
  MEDIA_TMP_DIR=""
  CHECKSUM_FILES+=("media/MANIFEST.tsv")
  MEDIA_SOURCE="${SOURCE_KIND}:${container}"

  media_elapsed=$(( $(date +%s) - media_start ))
  log "Backed up media from ${MEDIA_SOURCE} (${TOTAL_MEDIA_BUCKETS} buckets, ${TOTAL_MEDIA_OBJECTS} objects, ${TOTAL_MEDIA_BYTES} bytes, ${media_elapsed}s)"
}

# Back up SeaweedFS media buckets (docker compose and k3s modes only, unless skipped with --no-media).
if [[ "$INCLUDE_MEDIA" == "true" && "$USE_DOCKER" == "true" && -n "$MEDIA_CONTAINER" ]]; then
  if container_running "$MEDIA_CONTAINER"; then
    backup_media "$MEDIA_CONTAINER"
  elif [[ "$REQUIRE_MEDIA" == "true" || "$MEDIA_CONTAINER_EXPLICIT" == "true" ]]; then
    die "Media SeaweedFS container '${MEDIA_CONTAINER}' is not running"
  else
    log "WARN: Media SeaweedFS container '${MEDIA_CONTAINER}' is not running; skipping media backup (set REQUIRE_MEDIA=true to fail)"
  fi
fi

CHECKSUM_FILES+=("manifest.tsv")

# Sort checksum targets deterministically and generate SHA256SUMS.
mapfile -t SORTED_FILES < <(printf '%s\n' "${CHECKSUM_FILES[@]}" | LC_ALL=C sort)
(
  cd "$STAGING_DIR"
  sha256sum "${SORTED_FILES[@]}" > SHA256SUMS
)

cat > "${STAGING_DIR}/metadata.env" <<EOF
TIMESTAMP=${TIMESTAMP}
PG_VERSION=${PG_VERSION}
DUMP_FORMAT=${DUMP_FORMAT}
SOURCE=${SOURCE_DESC}
SEARCH_SOURCE=${SEARCH_SOURCE}
MEDIA_SOURCE=${MEDIA_SOURCE}
PG_USER=${PG_USER}
DB_COUNT=${TOTAL_DBS}
TOTAL_TABLES=${TOTAL_TABLES}
TOTAL_ROWS=${TOTAL_ROWS}
MEDIA_BUCKETS=${TOTAL_MEDIA_BUCKETS}
MEDIA_OBJECTS=${TOTAL_MEDIA_OBJECTS}
MEDIA_BYTES=${TOTAL_MEDIA_BYTES}
EOF

# Atomically publish the completed snapshot directory.
mv "$STAGING_DIR" "$SNAPSHOT_DIR"
STAGING_DIR=""

TOTAL_ELAPSED=$(( $(date +%s) - START_EPOCH ))
log "Snapshot complete: ${SNAPSHOT_DIR} (${TOTAL_DBS} DBs, ${TOTAL_TABLES} tables, ${TOTAL_ROWS} rows, ${TOTAL_ELAPSED}s)"

# Retention policy: prune completed timestamped snapshots older than RETENTION_DAYS.
if [[ "$RETENTION_DAYS" -gt 0 ]]; then
  pruned=0
  current_latest=""
  if [[ -L "${BACKUP_DIR}/latest" ]]; then
    latest_link="$(readlink "${BACKUP_DIR}/latest" 2>/dev/null || true)"
    if [[ -n "$latest_link" ]]; then
      current_latest="$(basename -- "$latest_link")"
    fi
  fi
  while IFS= read -r old_dir; do
    [[ -n "$old_dir" ]] || continue
    old_name="$(basename -- "$old_dir")"
    [[ "$old_dir" != "$SNAPSHOT_DIR" && "$old_name" != "$TIMESTAMP" && "$old_name" != "$current_latest" ]] || continue
    rm -rf "$old_dir"
    log "Pruned expired snapshot (>${RETENTION_DAYS}d): ${old_dir}"
    pruned=$((pruned + 1))
  done < <(
    find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d \
      -name '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z' \
      -mtime "+${RETENTION_DAYS}" | LC_ALL=C sort
  )
  log "Retention check complete (RETENTION_DAYS=${RETENTION_DAYS}, pruned=${pruned})"
fi

if [[ "$UPLOAD_S3" == "true" ]]; then
  s3_base="s3://${BACKUP_S3_BUCKET}"
  if [[ -n "$BACKUP_S3_PREFIX" ]]; then
    s3_base="${s3_base}/${BACKUP_S3_PREFIX}"
  fi
  s3_args=()
  if [[ -n "$BACKUP_S3_ENDPOINT" ]]; then
    s3_args+=(--endpoint-url "$BACKUP_S3_ENDPOINT")
  fi

  if [[ -n "$BACKUP_ENCRYPTION_KEY_FILE" ]]; then
    ENC_TMP_DIR="$(mktemp -d)"
    chmod 700 "$ENC_TMP_DIR"
    enc_archive="${ENC_TMP_DIR}/${TIMESTAMP}.tar.gz.enc"
    enc_sha="${ENC_TMP_DIR}/${TIMESTAMP}.tar.gz.enc.sha256"
    enc_hmac="${ENC_TMP_DIR}/${TIMESTAMP}.tar.gz.enc.hmac"
    enc_key_tmp="${ENC_TMP_DIR}/pass.key"

    # Normalize the first line (stripping trailing \r/\n) into a 0600 temp key file so
    # encryption (`openssl enc -pass file:`) and HMAC-SHA256 derive from the exact same key material.
    first_key_line=""
    IFS= read -r first_key_line < "$BACKUP_ENCRYPTION_KEY_FILE" || [[ -n "$first_key_line" ]] || die "Encryption key file '${BACKUP_ENCRYPTION_KEY_FILE}' is empty"
    first_key_line="${first_key_line%$'\r'}"
    [[ -n "$first_key_line" ]] || die "First line of encryption key file '${BACKUP_ENCRYPTION_KEY_FILE}' is empty"
    (umask 077 && printf '%s\n' "$first_key_line" > "$enc_key_tmp")
    chmod 600 "$enc_key_tmp"
    unset first_key_line

    tar -C "$BACKUP_DIR" -czf - "$TIMESTAMP" \
      | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass "file:${enc_key_tmp}" -out "$enc_archive"
    (cd "$ENC_TMP_DIR" && sha256sum "${TIMESTAMP}.tar.gz.enc" > "$enc_sha")
    # Authenticate ciphertext with HMAC-SHA256 reading the normalized first-line key file directly
    # (Encrypt-then-MAC, M-35; never exposes key/hexkey in CLI argv /proc/<pid>/cmdline).
    hmac_hex="$(
      python3 - "$enc_key_tmp" "$enc_archive" <<'PY'
import hashlib, hmac, sys

key_path, archive_path = sys.argv[1], sys.argv[2]
material = open(key_path, "rb").read().split(b"\n", 1)[0].rstrip(b"\r")
if not material:
    raise SystemExit("empty encryption key material")
mac = hmac.new(hashlib.sha256(material).digest(), digestmod=hashlib.sha256)
with open(archive_path, "rb") as fh:
    while True:
        chunk = fh.read(1024 * 1024)
        if not chunk:
            break
        mac.update(chunk)
print(mac.hexdigest())
PY
    )"
    rm -f "$enc_key_tmp"
    printf '%s  %s\n' "$hmac_hex" "${TIMESTAMP}.tar.gz.enc" > "$enc_hmac"
    aws ${s3_args[@]+"${s3_args[@]}"} s3 cp "$enc_archive" "${s3_base}/${TIMESTAMP}.tar.gz.enc" --only-show-errors
    aws ${s3_args[@]+"${s3_args[@]}"} s3 cp "$enc_sha" "${s3_base}/${TIMESTAMP}.tar.gz.enc.sha256" --only-show-errors
    aws ${s3_args[@]+"${s3_args[@]}"} s3 cp "$enc_hmac" "${s3_base}/${TIMESTAMP}.tar.gz.enc.hmac" --only-show-errors
    rm -rf "$ENC_TMP_DIR"
    ENC_TMP_DIR=""
    log "Uploaded encrypted snapshot + HMAC tag -> ${s3_base}/${TIMESTAMP}.tar.gz.enc"
  else
    aws ${s3_args[@]+"${s3_args[@]}"} s3 cp "$SNAPSHOT_DIR" "${s3_base}/${TIMESTAMP}/" --recursive --only-show-errors
    log "Uploaded snapshot directory -> ${s3_base}/${TIMESTAMP}/"
  fi
fi

if [[ "$VERIFY_AFTER_BACKUP" == "true" ]]; then
  log "Running post-backup restore drill (--verify)..."
  "${BASH}" "${SCRIPT_DIR}/restore-drill.sh" "$SNAPSHOT_DIR"
fi

# Atomically advance `latest` only after all steps (retention, S3 upload, `--verify`) succeed.
ln -sfn "$TIMESTAMP" "${BACKUP_DIR}/latest"
BACKUP_COMPLETED="true"
