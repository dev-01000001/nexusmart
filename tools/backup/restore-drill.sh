#!/usr/bin/env bash
# NexusMart PostgreSQL restore drill and exact row-count verifier.
#
# Steps:
#   1. Verify SHA256SUMS integrity for every file in the snapshot.
#   2. Spin up an isolated temporary Postgres container (default: f-test-restore-pg)
#      with trap cleanup on EXIT/INT/TERM.
#   3. Create each database and restore its .dump or .sql.gz archive.
#   4. Query exact SELECT count(*) for EVERY ordinary table in EVERY restored DB
#      and compare 1:1 against manifest.tsv.
#   5. Print a summary table and exit 0 ONLY if checksums, restores, and 100% of
#      table row counts match exactly.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

BACKUP_DIR="${BACKUP_DIR:-/tmp/nexusmart-backups}"
RESTORE_CONTAINER="${RESTORE_CONTAINER:-f-test-restore-pg}"
PG_IMAGE="${PG_IMAGE:-pgvector/pgvector:0.8.7-pg16}"
RESTORE_USER="${RESTORE_USER:-nexusmart}"
RESTORE_S3_URI="${RESTORE_S3_URI:-}"
BACKUP_S3_ENDPOINT="${BACKUP_S3_ENDPOINT:-}"
BACKUP_ENCRYPTION_KEY_FILE="${BACKUP_ENCRYPTION_KEY_FILE:-}"
VERIFY_ARCHIVE_ONLY="false"
RUN_FRESH="false"
SNAPSHOT_DIR=""

usage() {
  cat <<'EOF'
Usage: restore-drill.sh [options] [snapshot_dir_or_enc_archive]

Options:
  --fresh                   Run backup.sh first into BACKUP_DIR, then drill the new snapshot
  --backup-dir <dir>        Backup root directory used to find latest snapshot (default: /tmp/nexusmart-backups)
  --container <name>        Isolated temporary container name (default: f-test-restore-pg)
  --image <image>           Postgres image for restore container (default: pgvector/pgvector:0.8.7-pg16)
  --user <user>             PostgreSQL superuser inside temporary container (default: nexusmart)
  --from-s3 <s3://...>      Download snapshot directory or .tar.gz.enc archive from S3/SeaweedFS before restoring
  --s3-endpoint <url>       Custom S3 endpoint URL (env: BACKUP_S3_ENDPOINT)
  --decrypt-key-file <file> Passphrase file to verify HMAC-SHA256 & decrypt .tar.gz.enc (env: BACKUP_ENCRYPTION_KEY_FILE)
  --verify-archive-only     Verify S3 download, HMAC-SHA256, decryption, SHA256SUMS & manifest without starting Postgres
  -h, --help                Show this help

Environment variables:
  BACKUP_DIR, RESTORE_CONTAINER, PG_IMAGE, RESTORE_USER,
  RESTORE_S3_URI, BACKUP_S3_ENDPOINT, BACKUP_ENCRYPTION_KEY_FILE
EOF
}

log() {
  printf '[%s] [restore-drill] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

die() {
  printf '[%s] [restore-drill] ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
  exit 1
}

now_ms() {
  local ms
  ms="$(date +%s%3N 2>/dev/null || true)"
  if [[ "$ms" =~ ^[0-9]+$ ]]; then
    printf '%s' "$ms"
  else
    printf '%s000' "$(date +%s)"
  fi
}

fmt_ms() {
  local ms="$1"
  awk -v m="$ms" 'BEGIN { printf "%.2fs", m / 1000.0 }'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --fresh)
      RUN_FRESH="true"
      shift
      ;;
    --backup-dir)
      [[ $# -ge 2 ]] || die "--backup-dir requires an argument"
      BACKUP_DIR="$2"
      shift 2
      ;;
    --container)
      [[ $# -ge 2 ]] || die "--container requires an argument"
      RESTORE_CONTAINER="$2"
      shift 2
      ;;
    --image)
      [[ $# -ge 2 ]] || die "--image requires an argument"
      PG_IMAGE="$2"
      shift 2
      ;;
    --user)
      [[ $# -ge 2 ]] || die "--user requires an argument"
      RESTORE_USER="$2"
      shift 2
      ;;
    --from-s3)
      [[ $# -ge 2 ]] || die "--from-s3 requires an argument"
      RESTORE_S3_URI="$2"
      shift 2
      ;;
    --s3-endpoint)
      [[ $# -ge 2 ]] || die "--s3-endpoint requires an argument"
      BACKUP_S3_ENDPOINT="$2"
      shift 2
      ;;
    --decrypt-key-file)
      [[ $# -ge 2 ]] || die "--decrypt-key-file requires an argument"
      BACKUP_ENCRYPTION_KEY_FILE="$2"
      shift 2
      ;;
    --verify-archive-only)
      VERIFY_ARCHIVE_ONLY="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      die "Unknown option: $1 (use --help)"
      ;;
    *)
      if [[ -n "$SNAPSHOT_DIR" ]]; then
        die "Unexpected extra argument: $1"
      fi
      SNAPSHOT_DIR="$1"
      shift
      ;;
  esac
done

if [[ "$VERIFY_ARCHIVE_ONLY" != "true" ]]; then
  command -v docker >/dev/null 2>&1 || die "docker CLI not found in PATH"
fi
command -v sha256sum >/dev/null 2>&1 || die "sha256sum not found in PATH"

DRILL_START_MS="$(now_ms)"
STARTED_CONTAINER="false"
DRILL_COMPLETED="false"
TMP_DIR="$(mktemp -d -t nexusmart-restore-drill.XXXXXX)"
chmod 700 "$TMP_DIR"

cleanup() {
  local rc=$?
  trap - EXIT INT TERM
  if [[ "$rc" -eq 0 && "$DRILL_COMPLETED" != "true" ]]; then
    rc=1
  fi
  if [[ "$STARTED_CONTAINER" == "true" ]]; then
    log "Cleaning up temporary container ${RESTORE_CONTAINER}..."
    docker rm -f -v "$RESTORE_CONTAINER" >/dev/null 2>&1 || true
  fi
  if [[ -n "$TMP_DIR" && -d "$TMP_DIR" ]]; then
    rm -rf "$TMP_DIR"
  fi
  exit "$rc"
}
trap cleanup EXIT INT TERM

decrypt_and_extract_archive() {
  local enc_archive="$1"
  local enc_dir enc_base enc_sha enc_hmac dec_key_tmp first_key_line hmac_status tar_plain extract_dir
  [[ -f "$enc_archive" ]] || die "Encrypted archive not found: ${enc_archive}"
  [[ -n "$BACKUP_ENCRYPTION_KEY_FILE" ]] || die "Encrypted archive requires --decrypt-key-file or BACKUP_ENCRYPTION_KEY_FILE"
  [[ -r "$BACKUP_ENCRYPTION_KEY_FILE" ]] || die "Decryption key file not readable: '${BACKUP_ENCRYPTION_KEY_FILE}'"
  command -v openssl >/dev/null 2>&1 || die "openssl is required to decrypt .tar.gz.enc archives"
  command -v tar >/dev/null 2>&1 || die "tar is required to extract decrypted archives"
  command -v python3 >/dev/null 2>&1 || die "python3 is required to verify HMAC-SHA256 on .tar.gz.enc archives"

  enc_dir="$(cd -P -- "$(dirname -- "$enc_archive")" && pwd -P)"
  enc_base="$(basename -- "$enc_archive")"
  enc_sha="${enc_dir}/${enc_base}.sha256"
  enc_hmac="${enc_dir}/${enc_base}.hmac"

  if [[ -f "$enc_sha" ]]; then
    log "Verifying ciphertext SHA-256 (${enc_base}.sha256)..."
    (cd "$enc_dir" && sha256sum -c --strict "${enc_base}.sha256") || die "Ciphertext SHA-256 verification failed"
  fi

  # Normalize first line into a 0600 temp file (matching backup.sh & `openssl enc -pass file:`).
  dec_key_tmp="${TMP_DIR}/pass.key"
  first_key_line=""
  IFS= read -r first_key_line < "$BACKUP_ENCRYPTION_KEY_FILE" || [[ -n "$first_key_line" ]] || die "Decryption key file '${BACKUP_ENCRYPTION_KEY_FILE}' is empty"
  first_key_line="${first_key_line%$'\r'}"
  [[ -n "$first_key_line" ]] || die "First line of decryption key file '${BACKUP_ENCRYPTION_KEY_FILE}' is empty"
  (umask 077 && printf '%s\n' "$first_key_line" > "$dec_key_tmp")
  chmod 600 "$dec_key_tmp"
  unset first_key_line

  # Encrypt-then-MAC: ALWAYS authenticate ciphertext before invoking openssl decrypt,
  # without exposing the key or hexkey in CLI argv (/proc/<pid>/cmdline).
  [[ -f "$enc_hmac" ]] || die "Missing HMAC tag '${enc_hmac}'; refusing to decrypt unauthenticated ciphertext"
  hmac_status="$(
    python3 - "$dec_key_tmp" "$BACKUP_ENCRYPTION_KEY_FILE" "$enc_archive" "$enc_hmac" <<'PY'
import hashlib, hmac, sys

norm_key_path, orig_key_path, archive_path, hmac_path = sys.argv[1:5]
expected_parts = open(hmac_path, "r", encoding="utf-8").read().strip().split()
expected = expected_parts[0].lower() if expected_parts else ""
if not expected:
    print("empty")
    raise SystemExit(0)

def compute_mac(material: bytes) -> str:
    mac = hmac.new(hashlib.sha256(material).digest(), digestmod=hashlib.sha256)
    with open(archive_path, "rb") as fh:
        while True:
            chunk = fh.read(1024 * 1024)
            if not chunk:
                break
            mac.update(chunk)
    return mac.hexdigest().lower()

norm_material = open(norm_key_path, "rb").read().split(b"\n", 1)[0].rstrip(b"\r")
if hmac.compare_digest(compute_mac(norm_material), expected):
    print("ok")
    raise SystemExit(0)

raw_material = open(orig_key_path, "rb").read()
if raw_material != norm_material and hmac.compare_digest(compute_mac(raw_material), expected):
    print("legacy_mismatch")
    raise SystemExit(0)

print("mismatch")
PY
  )"
  case "$hmac_status" in
    ok)
      log "Verified Encrypt-then-MAC HMAC-SHA256 tag for ${enc_base}"
      ;;
    legacy_mismatch)
      rm -f "$dec_key_tmp"
      die "HMAC-SHA256 mismatch for '${enc_base}': tag matches legacy full-file key hashing from an older backup.sh, whereas current restore-drill.sh derives the HMAC key from the normalized first line (matching openssl -pass file:). Re-create the backup or re-sign .hmac with first-line key derivation."
      ;;
    *)
      rm -f "$dec_key_tmp"
      die "HMAC-SHA256 authentication failed for '${enc_base}' (wrong key or tampered ciphertext)"
      ;;
  esac

  tar_plain="${TMP_DIR}/decrypted.tar.gz"
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:${dec_key_tmp}" \
    -in "$enc_archive" -out "$tar_plain" || { rm -f "$dec_key_tmp"; die "OpenSSL decryption failed for '${enc_base}'"; }
  rm -f "$dec_key_tmp"

  # Reject unsafe archive member paths (absolute paths or '..' traversal) before extraction.
  if tar -tzf "$tar_plain" | grep -Eq '^/|(^|/)\.\.(/|$)'; then
    die "Refusing to extract archive with unsafe path traversal entries"
  fi

  extract_dir="${TMP_DIR}/extracted"
  mkdir -p "$extract_dir"
  chmod 700 "$extract_dir"
  tar -xzf "$tar_plain" -C "$extract_dir"
  rm -f "$tar_plain"

  local found_snap
  found_snap="$(find "$extract_dir" -mindepth 1 -maxdepth 2 -type f -name 'SHA256SUMS' | head -n 1)"
  [[ -n "$found_snap" ]] || die "Decrypted archive did not contain a snapshot directory with SHA256SUMS"
  SNAPSHOT_DIR="$(dirname "$found_snap")"
}

if [[ "$RUN_FRESH" == "true" ]]; then
  [[ -z "$SNAPSHOT_DIR" && -z "$RESTORE_S3_URI" ]] || die "Do not pass --fresh together with snapshot_dir or --from-s3"
  log "Running fresh backup via backup.sh into ${BACKUP_DIR}..."
  BACKUP_DIR="$BACKUP_DIR" "${BASH}" "${SCRIPT_DIR}/backup.sh"
fi

if [[ -n "$RESTORE_S3_URI" ]]; then
  [[ "$RESTORE_S3_URI" == s3://* ]] || die "--from-s3 must be an s3:// URI (got '${RESTORE_S3_URI}')"
  command -v aws >/dev/null 2>&1 || die "aws CLI is required when --from-s3 is set"
  s3_args=()
  if [[ -n "$BACKUP_S3_ENDPOINT" ]]; then
    s3_args+=(--endpoint-url "$BACKUP_S3_ENDPOINT")
  fi
  s3_work="${TMP_DIR}/s3"
  mkdir -p "$s3_work"
  chmod 700 "$s3_work"

  if [[ "$RESTORE_S3_URI" == *.tar.gz.enc ]]; then
    enc_name="$(basename -- "$RESTORE_S3_URI")"
    log "Downloading encrypted snapshot from ${RESTORE_S3_URI}..."
    aws ${s3_args[@]+"${s3_args[@]}"} s3 cp "$RESTORE_S3_URI" "${s3_work}/${enc_name}" --only-show-errors
    aws ${s3_args[@]+"${s3_args[@]}"} s3 cp "${RESTORE_S3_URI}.sha256" "${s3_work}/${enc_name}.sha256" --only-show-errors
    aws ${s3_args[@]+"${s3_args[@]}"} s3 cp "${RESTORE_S3_URI}.hmac" "${s3_work}/${enc_name}.hmac" --only-show-errors
    decrypt_and_extract_archive "${s3_work}/${enc_name}"
  else
    log "Downloading snapshot directory from ${RESTORE_S3_URI}..."
    aws ${s3_args[@]+"${s3_args[@]}"} s3 cp "${RESTORE_S3_URI%/}/" "${s3_work}/snapshot/" --recursive --only-show-errors
    SNAPSHOT_DIR="${s3_work}/snapshot"
  fi
elif [[ -n "$SNAPSHOT_DIR" && -f "$SNAPSHOT_DIR" && "$SNAPSHOT_DIR" == *.tar.gz.enc ]]; then
  decrypt_and_extract_archive "$SNAPSHOT_DIR"
fi

if [[ -z "$SNAPSHOT_DIR" ]]; then
  if [[ -L "${BACKUP_DIR}/latest" && -d "${BACKUP_DIR}/latest" ]]; then
    SNAPSHOT_DIR="$(cd -P -- "${BACKUP_DIR}/latest" && pwd -P)"
  else
    latest_dir="$(
      find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d \
        -name '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z' \
        2>/dev/null | LC_ALL=C sort | tail -n 1
    )"
    [[ -n "$latest_dir" ]] || die "No backup snapshots found in '${BACKUP_DIR}'"
    SNAPSHOT_DIR="$latest_dir"
  fi
fi

[[ -d "$SNAPSHOT_DIR" ]] || die "Snapshot directory does not exist: ${SNAPSHOT_DIR}"
SNAPSHOT_DIR="$(cd -P -- "$SNAPSHOT_DIR" && pwd -P)"
[[ -f "${SNAPSHOT_DIR}/SHA256SUMS" ]] || die "Missing ${SNAPSHOT_DIR}/SHA256SUMS"
[[ -f "${SNAPSHOT_DIR}/manifest.tsv" ]] || die "Missing ${SNAPSHOT_DIR}/manifest.tsv"

# Discover archive files in snapshot.
declare -a DUMP_FILES=()
while IFS= read -r f; do
  [[ -n "$f" ]] && DUMP_FILES+=("$f")
done < <(
  find "$SNAPSHOT_DIR" -maxdepth 1 -type f \( -name '*.dump' -o -name '*.sql.gz' \) | LC_ALL=C sort
)
if [[ ${#DUMP_FILES[@]} -eq 0 ]]; then
  die "No .dump or .sql.gz database archives found in ${SNAPSHOT_DIR}"
fi

# Step 1: Verify SHA256SUMS.
log "Step 1/4: Verifying SHA256SUMS in ${SNAPSHOT_DIR}"
(
  cd "$SNAPSHOT_DIR"
  sha256sum -c --strict SHA256SUMS
) || die "SHA256SUMS verification failed"

declare -a MEDIA_SUMMARY_LINES=()
MEDIA_FAILED=0
MEDIA_BUCKETS_VERIFIED=0
MEDIA_OBJECTS_EXPECTED=0
MEDIA_OBJECTS_ACTUAL=0
MEDIA_BYTES_TOTAL=0

verify_media_manifest() {
  local manifest="${SNAPSHOT_DIR}/media/MANIFEST.tsv"
  [[ -f "$manifest" ]] || return 0

  local header bad_rows buckets_file bucket bucket_dir expected_rows_file
  local expected_count actual_count bad_count bucket_bytes bucket_status
  local m_key m_size m_sha obj_path actual_size actual_sha

  IFS= read -r header < "$manifest" || header=""
  if [[ "$header" != $'bucket\tkey\tsize\tsha256' ]]; then
    log "ERROR: Invalid header in media/MANIFEST.tsv: '${header}'"
    MEDIA_SUMMARY_LINES+=("$(printf '%-28s %10s %10s %14s   %s' "media/MANIFEST.tsv" "-" "-" "-" "FAIL(header)")")
    MEDIA_FAILED=1
    return 0
  fi

  bad_rows="$(awk -F'\t' 'NR > 1 && (NF != 4 || $1 == "" || $2 == "" || $3 !~ /^[0-9]+$/ || $4 !~ /^[0-9a-fA-F]{64}$/) { c++ } END { print c + 0 }' "$manifest")"
  if [[ "$bad_rows" -ne 0 ]]; then
    log "ERROR: Malformed row(s) (${bad_rows}) in media/MANIFEST.tsv"
    MEDIA_SUMMARY_LINES+=("$(printf '%-28s %10s %10s %14s   %s' "media/MANIFEST.tsv" "-" "-" "-" "FAIL(format)")")
    MEDIA_FAILED=1
  fi

  buckets_file="${TMP_DIR}/media.buckets"
  {
    awk -F'\t' 'NR > 1 && $1 != "" { print $1 }' "$manifest"
    if [[ -d "${SNAPSHOT_DIR}/media" ]]; then
      find "${SNAPSHOT_DIR}/media" -mindepth 1 -maxdepth 1 -type d -exec basename {} \;
    fi
  } | LC_ALL=C sort -u > "$buckets_file"

  while IFS= read -r bucket; do
    [[ -n "$bucket" ]] || continue
    MEDIA_BUCKETS_VERIFIED=$((MEDIA_BUCKETS_VERIFIED + 1))

    if ! [[ "$bucket" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]]; then
      log "ERROR: Unsafe media bucket name in manifest: '${bucket}'"
      MEDIA_SUMMARY_LINES+=("$(printf '%-28s %10s %10s %14s   %s' "$bucket" "-" "-" "-" "FAIL(unsafe)")")
      MEDIA_FAILED=1
      continue
    fi

    bucket_dir="${SNAPSHOT_DIR}/media/${bucket}"
    expected_rows_file="${TMP_DIR}/media.${bucket}.expected.tsv"
    awk -F'\t' -v b="$bucket" 'NR > 1 && $1 == b { print $0 }' "$manifest" > "$expected_rows_file"
    expected_count="$(wc -l < "$expected_rows_file" | tr -d '[:space:]')"

    if [[ -d "$bucket_dir" ]]; then
      actual_count="$(find "$bucket_dir" -type f | wc -l | tr -d '[:space:]')"
    else
      actual_count=0
    fi

    bad_count=0
    bucket_bytes=0
    while IFS=$'\t' read -r _ m_key m_size m_sha; do
      [[ -n "$m_key" ]] || { bad_count=$((bad_count + 1)); continue; }
      if [[ "$m_key" == /* || "$m_key" == ../* || "$m_key" == */../* || "$m_key" == */.. || "$m_key" == ".." ]]; then
        log "ERROR: Unsafe media key path in manifest: '${bucket}/${m_key}'"
        bad_count=$((bad_count + 1))
        continue
      fi
      obj_path="${bucket_dir}/${m_key}"
      if [[ ! -f "$obj_path" ]]; then
        log "ERROR: Missing media object: media/${bucket}/${m_key}"
        bad_count=$((bad_count + 1))
        continue
      fi
      actual_size="$(wc -c < "$obj_path" | tr -d '[:space:]')"
      actual_sha="$(sha256sum "$obj_path" | awk '{print $1}')"
      bucket_bytes=$((bucket_bytes + actual_size))
      if [[ "$actual_size" != "$m_size" || "$actual_sha" != "$m_sha" ]]; then
        log "ERROR: Media mismatch for media/${bucket}/${m_key} (expected size=${m_size} sha=${m_sha}, got size=${actual_size} sha=${actual_sha})"
        bad_count=$((bad_count + 1))
      fi
    done < "$expected_rows_file"

    if [[ "$actual_count" -ne "$expected_count" ]]; then
      log "ERROR: Media object count mismatch for bucket '${bucket}' (manifest=${expected_count}, disk=${actual_count})"
    fi

    MEDIA_OBJECTS_EXPECTED=$((MEDIA_OBJECTS_EXPECTED + expected_count))
    MEDIA_OBJECTS_ACTUAL=$((MEDIA_OBJECTS_ACTUAL + actual_count))
    MEDIA_BYTES_TOTAL=$((MEDIA_BYTES_TOTAL + bucket_bytes))

    if [[ "$bad_count" -eq 0 && "$actual_count" -eq "$expected_count" ]]; then
      bucket_status="PASS"
    else
      bucket_status="FAIL(media)"
      MEDIA_FAILED=1
    fi
    MEDIA_SUMMARY_LINES+=("$(printf '%-28s %10s %10s %14s   %s' "$bucket" "$expected_count" "$actual_count" "$bucket_bytes" "$bucket_status")")
  done < "$buckets_file"
}

print_media_summary() {
  [[ -f "${SNAPSHOT_DIR}/media/MANIFEST.tsv" ]] || return 0
  local media_final="PASS"
  if [[ "$MEDIA_FAILED" -ne 0 ]]; then
    media_final="FAIL"
  fi
  printf '\n'
  printf '%-28s %10s %10s %14s   %s\n' "MEDIA BUCKET" "EXPECTED" "ACTUAL" "BYTES" "STATUS"
  printf '%s\n' "--------------------------------------------------------------------------------"
  local line
  for line in ${MEDIA_SUMMARY_LINES[@]+"${MEDIA_SUMMARY_LINES[@]}"}; do
    printf '%s\n' "$line"
  done
  printf '%s\n' "--------------------------------------------------------------------------------"
  printf '%-28s %10s %10s %14s   %s\n' \
    "TOTAL (${MEDIA_BUCKETS_VERIFIED} buckets)" "$MEDIA_OBJECTS_EXPECTED" "$MEDIA_OBJECTS_ACTUAL" "$MEDIA_BYTES_TOTAL" "$media_final"
  printf '\n'
}

if [[ "$VERIFY_ARCHIVE_ONLY" == "true" ]]; then
  if [[ -f "${SNAPSHOT_DIR}/media/MANIFEST.tsv" ]]; then
    verify_media_manifest
    print_media_summary
    if [[ "$MEDIA_FAILED" -ne 0 ]]; then
      die "Media verification FAILED (--verify-archive-only) — see mismatches above"
    fi
  fi
  log "Archive verification PASSED (--verify-archive-only): ${#DUMP_FILES[@]} DB dump(s) verified."
  DRILL_COMPLETED="true"
  exit 0
fi

# Ensure no conflicting container already exists before starting our isolated instance.
if docker ps -a --format '{{.Names}}' | grep -Fxq "$RESTORE_CONTAINER"; then
  die "Container '${RESTORE_CONTAINER}' already exists; remove it or pass --container <name>"
fi

# Step 2: Spin up isolated temporary Postgres container (no host ports published).
log "Step 2/4: Starting isolated Postgres container '${RESTORE_CONTAINER}' (image=${PG_IMAGE})"
RESTORE_PASSWORD="drill_${$}_$(date +%s)"
STARTED_CONTAINER="true"
docker run -d \
  --name "$RESTORE_CONTAINER" \
  -e "POSTGRES_USER=${RESTORE_USER}" \
  -e "POSTGRES_PASSWORD=${RESTORE_PASSWORD}" \
  -e "POSTGRES_DB=postgres" \
  "$PG_IMAGE" \
  postgres -c fsync=off -c synchronous_commit=off -c full_page_writes=off >/dev/null

# Wait for the real TCP listener on 127.0.0.1 inside the container (not the temporary initdb socket).
ready="false"
for _ in $(seq 1 60); do
  if docker exec "$RESTORE_CONTAINER" pg_isready -h 127.0.0.1 -U "$RESTORE_USER" -d postgres >/dev/null 2>&1 \
     && docker exec "$RESTORE_CONTAINER" psql -h 127.0.0.1 -U "$RESTORE_USER" -d postgres -X -Atc "SELECT 1;" >/dev/null 2>&1; then
    ready="true"
    break
  fi
  sleep 0.5
done
[[ "$ready" == "true" ]] || die "Temporary Postgres container '${RESTORE_CONTAINER}' did not become ready in time"

AVAILABLE_EXTS="$(
  docker exec "$RESTORE_CONTAINER" psql -h 127.0.0.1 -U "$RESTORE_USER" -d postgres -X -Atc \
    "SELECT name FROM pg_available_extensions;"
)"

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

# Step 3 & 4: Restore every database archive and verify exact per-table row counts.
log "Step 3/4: Restoring ${#DUMP_FILES[@]} databases into '${RESTORE_CONTAINER}' and verifying exact row counts"

declare -a SUMMARY_LINES=()
declare -a RESTORED_DBS=()
OVERALL_FAILED=0
GRAND_TABLES=0
GRAND_EXPECTED=0
GRAND_RESTORED=0
GRAND_RESTORE_MS=0

for dump_file in "${DUMP_FILES[@]}"; do
  base="$(basename -- "$dump_file")"
  if [[ "$base" == *.dump ]]; then
    db="${base%.dump}"
    dump_kind="custom"
  else
    db="${base%.sql.gz}"
    dump_kind="sql"
  fi
  RESTORED_DBS+=("$db")

  # Extract expected table counts for this DB from manifest.tsv.
  expected_file="${TMP_DIR}/${db}.expected.tsv"
  actual_file="${TMP_DIR}/${db}.actual.tsv"
  restore_err="${TMP_DIR}/${db}.restore.err"

  awk -F'\t' -v target="$db" 'NR > 1 && $1 == target { print $2 "\t" $3 }' "${SNAPSHOT_DIR}/manifest.tsv" \
    | LC_ALL=C sort > "$expected_file"

  expected_tables="$(wc -l < "$expected_file" | tr -d ' ')"
  expected_rows="$(awk -F'\t' '{ s += $2 } END { printf "%d", s + 0 }' "$expected_file")"

  # Detect missing extensions (e.g. pgvector 'vector' in search_db) cleanly before restore.
  missing_ext=""
  if [[ "$dump_kind" == "custom" ]]; then
    while IFS= read -r ext; do
      [[ -n "$ext" ]] || continue
      if ! printf '%s\n' "$AVAILABLE_EXTS" | grep -Fxq "$ext"; then
        missing_ext="$ext"
        break
      fi
    done < <(
      docker exec -i "$RESTORE_CONTAINER" pg_restore -l < "$dump_file" 2>/dev/null \
        | awk '$4 == "EXTENSION" && $5 == "-" { print $6 }'
    )
  else
    if gzip -dc "$dump_file" | grep -Eq 'CREATE EXTENSION.*"?vector"?'; then
      if ! printf '%s\n' "$AVAILABLE_EXTS" | grep -Fxq "vector"; then
        missing_ext="vector"
      fi
    fi
  fi

  if [[ -n "$missing_ext" ]]; then
    log "ERROR: ${db} requires extension '${missing_ext}' which is unavailable in ${PG_IMAGE}."
    if [[ "$missing_ext" == "vector" ]]; then
      log "HINT: Re-run with PG_IMAGE=pgvector/pgvector:0.8.7-pg16 to verify pgvector databases."
    fi
    SUMMARY_LINES+=("$(printf '%-20s %6s %14s %14s %10s   %s' "$db" "$expected_tables" "$expected_rows" "N/A" "0.00s" "FAIL(ext:${missing_ext})")")
    OVERALL_FAILED=1
    GRAND_TABLES=$((GRAND_TABLES + expected_tables))
    GRAND_EXPECTED=$((GRAND_EXPECTED + expected_rows))
    continue
  fi

  # Safely create database using format('%I').
  if ! docker exec -i "$RESTORE_CONTAINER" psql -h 127.0.0.1 -U "$RESTORE_USER" -d postgres \
       -X -q -v ON_ERROR_STOP=1 -v dbname="$db" <<'SQL'
SELECT format('CREATE DATABASE %I', :'dbname') \gexec
SQL
  then
    log "ERROR: Failed to create database '${db}'"
    SUMMARY_LINES+=("$(printf '%-20s %6s %14s %14s %10s   %s' "$db" "$expected_tables" "$expected_rows" "N/A" "0.00s" "FAIL(createdb)")")
    OVERALL_FAILED=1
    GRAND_TABLES=$((GRAND_TABLES + expected_tables))
    GRAND_EXPECTED=$((GRAND_EXPECTED + expected_rows))
    continue
  fi

  t0="$(now_ms)"
  restore_ok="true"
  if [[ "$dump_kind" == "custom" ]]; then
    if ! docker exec -i "$RESTORE_CONTAINER" pg_restore \
         -h 127.0.0.1 -U "$RESTORE_USER" -d "$db" \
         --no-owner --no-privileges --exit-on-error < "$dump_file" 2>"$restore_err"; then
      restore_ok="false"
    fi
  else
    if ! gzip -dc "$dump_file" \
         | docker exec -i "$RESTORE_CONTAINER" psql \
           -h 127.0.0.1 -U "$RESTORE_USER" -d "$db" \
           -X -q -v ON_ERROR_STOP=1 >/dev/null 2>"$restore_err"; then
      restore_ok="false"
    fi
  fi
  db_ms=$(( $(now_ms) - t0 ))
  GRAND_RESTORE_MS=$((GRAND_RESTORE_MS + db_ms))

  if [[ "$restore_ok" != "true" ]]; then
    log "ERROR: Restore failed for '${db}':"
    sed 's/^/  /' "$restore_err" >&2 || true
    SUMMARY_LINES+=("$(printf '%-20s %6s %14s %14s %10s   %s' "$db" "$expected_tables" "$expected_rows" "N/A" "$(fmt_ms "$db_ms")" "FAIL(restore)")")
    OVERALL_FAILED=1
    GRAND_TABLES=$((GRAND_TABLES + expected_tables))
    GRAND_EXPECTED=$((GRAND_EXPECTED + expected_rows))
    continue
  fi

  # Step 4: Exact row counts on EVERY ordinary table in the restored DB.
  docker exec -i "$RESTORE_CONTAINER" psql -h 127.0.0.1 -U "$RESTORE_USER" -d "$db" \
    -X -q -v ON_ERROR_STOP=1 -At <<< "$ROW_COUNT_SQL" \
    | LC_ALL=C sort > "$actual_file"

  restored_tables="$(wc -l < "$actual_file" | tr -d ' ')"
  restored_rows="$(awk -F'\t' '{ s += $2 } END { printf "%d", s + 0 }' "$actual_file")"

  GRAND_TABLES=$((GRAND_TABLES + expected_tables))
  GRAND_EXPECTED=$((GRAND_EXPECTED + expected_rows))
  GRAND_RESTORED=$((GRAND_RESTORED + restored_rows))

  if cmp -s "$expected_file" "$actual_file"; then
    status="PASS"
  else
    status="FAIL(rowcount)"
    OVERALL_FAILED=1
    log "MISMATCH detected in database '${db}' (expected_tables=${expected_tables} restored_tables=${restored_tables}):"
    diff -u --label "manifest:${db}" --label "restored:${db}" "$expected_file" "$actual_file" >&2 || true
  fi

  SUMMARY_LINES+=("$(printf '%-20s %6s %14s %14s %10s   %s' "$db" "$restored_tables" "$expected_rows" "$restored_rows" "$(fmt_ms "$db_ms")" "$status")")
done

# Ensure every database referenced in manifest.tsv actually had a dump restored.
while IFS= read -r manifest_db; do
  [[ -n "$manifest_db" ]] || continue
  found="false"
  for rdb in ${RESTORED_DBS[@]+"${RESTORED_DBS[@]}"}; do
    if [[ "$rdb" == "$manifest_db" ]]; then
      found="true"
      break
    fi
  done
  if [[ "$found" != "true" ]]; then
    log "ERROR: Database '${manifest_db}' appears in manifest.tsv but no dump archive was found!"
    SUMMARY_LINES+=("$(printf '%-20s %6s %14s %14s %10s   %s' "$manifest_db" "-" "-" "0" "0.00s" "FAIL(missing-dump)")")
    OVERALL_FAILED=1
  fi
done < <(awk -F'\t' 'NR > 1 && $1 != "" { print $1 }' "${SNAPSHOT_DIR}/manifest.tsv" | LC_ALL=C sort -u)

if [[ -f "${SNAPSHOT_DIR}/media/MANIFEST.tsv" ]]; then
  verify_media_manifest
  if [[ "$MEDIA_FAILED" -ne 0 ]]; then
    OVERALL_FAILED=1
  fi
fi

DRILL_ELAPSED_MS=$(( $(now_ms) - DRILL_START_MS ))
FINAL_STATUS="PASS"
if [[ "$OVERALL_FAILED" -ne 0 ]]; then
  FINAL_STATUS="FAIL"
fi

log "Step 4/4: Restore drill summary (snapshot=${SNAPSHOT_DIR}, total_drill_time=$(fmt_ms "$DRILL_ELAPSED_MS"))"
printf '\n'
printf '%-20s %6s %14s %14s %10s   %s\n' "DATABASE" "TABLES" "EXPECTED_ROWS" "RESTORED_ROWS" "RESTORE_S" "STATUS"
printf '%s\n' "--------------------------------------------------------------------------------"
for line in ${SUMMARY_LINES[@]+"${SUMMARY_LINES[@]}"}; do
  printf '%s\n' "$line"
done
printf '%s\n' "--------------------------------------------------------------------------------"
printf '%-20s %6s %14s %14s %10s   %s\n' \
  "TOTAL (${#DUMP_FILES[@]} DBs)" "$GRAND_TABLES" "$GRAND_EXPECTED" "$GRAND_RESTORED" "$(fmt_ms "$GRAND_RESTORE_MS")" "$FINAL_STATUS"
printf '\n'

print_media_summary

if [[ "$OVERALL_FAILED" -ne 0 ]]; then
  die "Restore drill FAILED — see mismatches above"
fi

log "Restore drill PASSED: SHA256SUMS valid, ${#DUMP_FILES[@]} DBs restored, ${GRAND_TABLES} tables and ${GRAND_RESTORED} rows matched 100%."
DRILL_COMPLETED="true"
