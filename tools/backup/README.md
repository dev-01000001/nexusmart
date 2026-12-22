# NexusMart PostgreSQL Backup & Restore Drill Runbook

Zero-dependency bash tooling for daily logical backups of every NexusMart microservice database and automated restore verification with exact per-table row-count matching.

## Files

| File | Purpose |
|---|---|
| `backup.sh` | Dynamically discovers and dumps all non-system databases using MVCC-synchronized snapshots (`pg_export_snapshot` + `pg_dump --snapshot`), records exact per-table row counts in `manifest.tsv`, writes `SHA256SUMS`, and prunes old snapshots. |
| `restore-drill.sh` | Verifies `SHA256SUMS`, boots an isolated temporary Postgres container (`f-test-restore-pg`, always cleaned up on exit), restores every database, and verifies 100% exact `SELECT count(*)` parity against `manifest.tsv`. |
| `daily-backup.cron` | Host cron schedule example (daily backup at 02:00 UTC, weekly restore drill Sunday at 03:00 UTC). |
| `k8s-cronjob.yaml` | Kubernetes `batch/v1` `CronJob` (`0 2 * * *` UTC), non-root UID 70, `readOnlyRootFilesystem`, credentials strictly via `secretKeyRef`, encrypted upload to S3. |
| `pitr-drill.sh` | Automated CloudNativePG Point-in-Time Recovery (PITR) drill into isolated namespace `restore-drill` (`deploy/k8s/cnpg/pitr-restore-template.yaml`), measuring exact RTO and cleaning up on exit. |

## Snapshot Layout

Snapshots are written atomically to `${BACKUP_DIR}/${UTC_TIMESTAMP}/` (default `BACKUP_DIR=/tmp/nexusmart-backups`, outside the git repo):

```text
/tmp/nexusmart-backups/
├── latest -> 20261121T020000Z
└── 20261121T020000Z/
    ├── globals.sql          # Cluster roles/tablespaces (pg_dumpall --globals-only)
    ├── manifest.tsv         # Exact per-table row counts (database\tschema.table\trow_count)
    ├── metadata.env         # Timestamp, Postgres version, format, totals
    ├── SHA256SUMS           # SHA-256 checksums for all dumps, globals.sql, manifest.tsv
    ├── notification_db.dump # Custom compressed archive (-Fc -Z6) per discovered DB
    ├── order_db.dump
    ├── payment_db.dump
    ├── product_db.dump
    ├── promotion_db.dump
    ├── shipping_db.dump
    └── user_db.dump
```

New databases added by services (e.g., `search_db`, `chat_db`, `assistant_db`) are discovered automatically on the next run without modifying the script.
The `latest` symlink is updated only after every step of `backup.sh` (including S3 upload and `--verify`) succeeds, so any failure preserves the previous `latest` target.

## RPO / RTO Targets

| Objective | Target | Mechanism |
|---|---|---|
| **RPO** (Recovery Point Objective) | `<= 24 hours` | Daily scheduled backup at `02:00 UTC` (`daily-backup.cron` / `k8s-cronjob.yaml`). For tighter RPO (< 5 min), enable PostgreSQL continuous WAL archiving (PITR) on top of these daily base dumps. |
| **RTO** (Recovery Time Objective) | `<= 15 minutes` (staging/prod); `< 10 seconds` on current dev dataset | Compressed custom-format `.dump` archives support fast `pg_restore` (single-DB or parallel `-j`). Verified regularly via `restore-drill.sh`. |
| **Retention** | `7 days` (default) | Configurable via `RETENTION_DAYS` (`0` disables pruning). Only completed `YYYYMMDDTHHMMSSZ` snapshot directories are pruned. |

## Running Backups

### Manual backup (Docker Compose target)

```bash
# Default: discovers all DBs in ${COMPOSE_PROJECT_NAME:-nexusmart}-postgres-1 (plus search-postgres), writes to /tmp/nexusmart-backups
./tools/backup/backup.sh

# Custom destination, retention, or format
BACKUP_DIR=/var/backups/nexusmart RETENTION_DAYS=14 ./tools/backup/backup.sh
./tools/backup/backup.sh --format=sql           # Plain SQL + gzip (.sql.gz)
./tools/backup/backup.sh --verify               # Backup + immediate restore drill
PG_DATABASES="order_db payment_db" ./tools/backup/backup.sh  # Subset override

# Optional: encrypt and upload snapshot to S3-compatible object storage (e.g., SeaweedFS S3 or AWS S3)
./tools/backup/backup.sh \
  --upload-s3 \
  --s3-bucket nexusmart-backups \
  --s3-endpoint http://127.0.0.1:8333 \
  --encrypt-key-file /run/secrets/backup-passphrase
```

Decrypting an uploaded archive before running `restore-drill.sh`:

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -pass file:/run/secrets/backup-passphrase \
  -in 20261207T020000Z.tar.gz.enc | tar -xz -C /tmp/nexusmart-backups
./tools/backup/restore-drill.sh /tmp/nexusmart-backups/20261207T020000Z
```

### Daily schedule — Host Cron

See `tools/backup/daily-backup.cron`. Create `/var/backups/nexusmart` and `/var/log/nexusmart`, update `REPO_DIR`, and install in crontab.

### Daily schedule — Kubernetes CronJob

1. Pre-create the 4 required backup Secrets (`nexusmart-postgres-credentials`, `nexusmart-search-postgres-credentials`, `nexusmart-backup-encryption-key`, `nexusmart-backup-s3`) via `./deploy/k8s/create-secrets.sh nexusmart-production` and apply the backup PVC:
   ```bash
   kubectl apply -f deploy/k8s/backup-pvc.yaml
   ```
2. Apply the CronJob (or CloudNativePG continuous WAL + PITR manifests in `deploy/k8s/cnpg/`):
   ```bash
   kubectl apply -f tools/backup/k8s-cronjob.yaml
   # CloudNativePG Cluster + ScheduledBackup (ADR-0008):
   kubectl apply -f deploy/k8s/cnpg/cluster.yaml -f deploy/k8s/cnpg/scheduled-backup.yaml
   ```
3. Trigger an on-demand test job or PITR drill into isolated namespace `restore-drill`:
   ```bash
   kubectl -n nexusmart-production create job --from=cronjob/nexusmart-postgres-backup manual-backup-$(date +%s)
   ./tools/backup/pitr-drill.sh --target-time "2026-12-09 02:15:00+00"
   ```

## Running a Restore Drill

### k3s production

Set `KUBE_NAMESPACE` to back up pods instead of Docker containers. Defaults: `postgres-0`, `search-postgres-0`, `seaweedfs-0`, and the SeaweedFS NodePort on the `k3d-nexusmart` network for media.

```bash
KUBECONFIG=~/nexusmart-prod/k3s/kubeconfig KUBE_NAMESPACE=nexusmart-production REQUIRE_MEDIA=true REQUIRE_SEARCH_DB=true \
  ./tools/backup/backup.sh --backup-dir ~/nexusmart-prod-backups/daily --retention-days 3 --verify
```

Always pass `--verify`: `kubectl exec` can cut a stream short without an error, and only the restore drill notices.

`restore-drill.sh` never touches or mutates the live `nexusmart-postgres-1` container. It spins up an isolated `f-test-restore-pg` container with no published host ports and removes it automatically via `trap` on exit.

```bash
# Drill the latest snapshot in BACKUP_DIR
./tools/backup/restore-drill.sh

# Take a fresh backup and immediately run a full restore drill
./tools/backup/restore-drill.sh --fresh

# Drill a specific snapshot directory
./tools/backup/restore-drill.sh /tmp/nexusmart-backups/20261121T020000Z

# If snapshots include pgvector databases (e.g. search_db), override PG_IMAGE:
PG_IMAGE=pgvector/pgvector:pg16 ./tools/backup/restore-drill.sh /tmp/nexusmart-backups/20261121T020000Z
```

Exit code is `0` **only** when `SHA256SUMS` passes, every database restores with zero errors, and 100% of tables and exact row counts (`SELECT count(*)`) match `manifest.tsv`.

## Restoring a Single Database

> **Warning:** Stop or scale down the owning microservice before replacing its production database to prevent concurrent writes during restore.

```bash
SNAPSHOT=/var/backups/nexusmart/latest
DB=order_db
PG_CONTAINER=nexusmart-postgres-1
PG_USER=nexusmart

# 1. Verify archive integrity first
(cd "$SNAPSHOT" && sha256sum -c --strict SHA256SUMS)

# 2. Restore into a staging database first (safe, non-destructive)
docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE ${DB}_restore;"
docker exec -i "$PG_CONTAINER" pg_restore -U "$PG_USER" -d "${DB}_restore" \
  --no-owner --no-privileges --exit-on-error < "${SNAPSHOT}/${DB}.dump"

# 3. Verify exact row counts against manifest.tsv
awk -F'\t' -v db="$DB" 'NR > 1 && $1 == db { print $2 "\t" $3 }' "${SNAPSHOT}/manifest.tsv"

# 4. Once verified, stop the owning service, terminate connections, and swap DBs:
# docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d postgres -c \
#   "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB}' AND pid <> pg_backend_pid();"
# docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d postgres -c "ALTER DATABASE ${DB} RENAME TO ${DB}_old;"
# docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d postgres -c "ALTER DATABASE ${DB}_restore RENAME TO ${DB};"
```

### Note on `globals.sql`

`globals.sql` records cluster-level roles (`pg_dumpall --globals-only`) for full bare-metal / new-cluster disaster recovery. When restoring into an existing cluster where the bootstrap superuser (`nexusmart`) already exists, skip re-applying `globals.sql` (or apply only custom non-bootstrap roles) to avoid `role already exists` errors.

## Media (SeaweedFS)

In default Docker Compose mode (not `--direct`), `backup.sh` automatically syncs the SeaweedFS buckets (`MEDIA_BUCKETS`, default `nexusmart-media-public nexusmart-media-private`) from `${COMPOSE_PROJECT_NAME:-nexusmart}-seaweedfs-1` via `amazon/aws-cli` attached to the compose network, writes `media/MANIFEST.tsv` (`bucket`, `key`, `size`, `sha256`), and includes all synced files plus `media/MANIFEST.tsv` in `SHA256SUMS` (and in `--encrypt-key-file` / `--upload-s3` archives).

- **Flags & env vars**:
  - `--media-container <name>` (`MEDIA_CONTAINER`): override the SeaweedFS container name (implies fail-closed if not running).
  - `--no-media` (`INCLUDE_MEDIA=false`): skip media backup.
  - `REQUIRE_MEDIA=true`: fail the backup if the SeaweedFS container is not running (default `false`: warn and skip when absent; once detected, any sync or manifest error fails the entire backup and preserves `latest`).
  - `MEDIA_BUCKETS`: space-separated bucket list (default `nexusmart-media-public nexusmart-media-private`).
- **Verification**: `restore-drill.sh` automatically verifies per-bucket object counts and SHA-256 hashes against `media/MANIFEST.tsv` and prints a `MEDIA BUCKET` summary table (`PASS`/`FAIL`) without spinning up a temporary SeaweedFS container.
- **Note (`# ponytail`)**: `backup.sh` currently performs a full daily sync per snapshot; switch to incremental/hardlink snapshots once total media volume grows to several GB.

### Restoring Media Buckets to SeaweedFS

Extract S3 credentials from the running SeaweedFS container into a mode-`0600` temp file (never pass secrets in CLI argv), then sync each bucket back through `amazon/aws-cli` on the compose network:

```bash
SNAPSHOT=/var/backups/nexusmart/latest
MEDIA_CONTAINER="${COMPOSE_PROJECT_NAME:-nexusmart}-seaweedfs-1"
NET="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{println}}{{end}}' "$MEDIA_CONTAINER" | awk 'NF { print $1; exit }')"
TMP_ENV_DIR="$(mktemp -d)" && chmod 700 "$TMP_ENV_DIR"
trap 'rm -rf "$TMP_ENV_DIR"' EXIT
(
  umask 077
  printf 'AWS_DEFAULT_REGION=us-east-1\nAWS_EC2_METADATA_DISABLED=true\n' > "${TMP_ENV_DIR}/aws.env"
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$MEDIA_CONTAINER" \
    | grep -E '^(AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY)=' >> "${TMP_ENV_DIR}/aws.env"
)
for bucket in nexusmart-media-public nexusmart-media-private; do
  docker run --rm --network "$NET" --env-file "${TMP_ENV_DIR}/aws.env" \
    -v "${SNAPSHOT}/media:/snapshot/media:ro" \
    amazon/aws-cli --endpoint-url http://seaweedfs:8333 \
    s3 sync "/snapshot/media/${bucket}" "s3://${bucket}" --only-show-errors
done
```
