#!/usr/bin/env bash
# seed-prod-1612.sh: seed data v2 on prod (16/12/2026, owner approved).
# Holds the deploy lock, backs up the DBs, routes notification mail to Mailpit only while the seed runs
# (sellers @shop-mau.nexusmart.invalid need OTP mail), runs the seed in node:24 on the prod network,
# then always restores notification to the .env SMTP (Resend). Never edits .env. Never prints passwords.
set -euo pipefail
D=$HOME/nexusmart-prod; SRC=$D/src; OUT=$HOME/nexusmart-prod-backups/pre-seed-1612
EXPECT_SHA=${1:?expected deployed sha}
mkdir -p "$OUT"; chmod 700 "$OUT"
log() { echo "$(date '+%F %T') $*" | tee -a "$OUT/window.log"; }

exec 9>"$D/.deploy.lock"
flock -n 9 || { echo "deploy lock busy (deploy or backup running)"; exit 2; }
[ -f "$D/FREEZE" ] && { echo "prod frozen: $(cat "$D/FREEZE")"; exit 3; }
[ "$(cat "$SRC/.deployed-sha")" = "$EXPECT_SHA" ] || { echo "prod is $(cat "$SRC/.deployed-sha"), expected $EXPECT_SHA"; exit 1; }
[ "$(find "$D/seed-cache/images" -name '*.webp' | wc -l)" -ge 2483 ] || { echo "image cache incomplete"; exit 1; }

log "backup start"
COMPOSE_PROJECT_NAME=nexusmart-prod bash "$SRC/tools/backup/backup.sh" --container nexusmart-prod-postgres-1 \
  --search-container nexusmart-prod-search-postgres-1 --backup-dir "$OUT/db" --retention-days 30 --no-media \
  > "$OUT/backup.log" 2>&1 || { log "backup failed, abort"; exit 1; }
log "backup done"
cp -p "$D/demo-accounts/demo-accounts.json" "$OUT/demo-accounts.before.json"

ADMIN_BOOTSTRAP_EMAIL=$(docker exec nexusmart-prod-user-1 printenv ADMIN_BOOTSTRAP_EMAIL)
ADMIN_BOOTSTRAP_PASSWORD=$(docker exec nexusmart-prod-user-1 printenv ADMIN_BOOTSTRAP_PASSWORD)
[ -n "$ADMIN_BOOTSTRAP_EMAIL" ] && [ -n "$ADMIN_BOOTSTRAP_PASSWORD" ] || { log "admin creds missing in user container"; exit 1; }
export ADMIN_BOOTSTRAP_EMAIL ADMIN_BOOTSTRAP_PASSWORD

restore_mail() {
  log "notification -> .env SMTP"
  (cd "$SRC" && docker compose up -d --no-deps --no-build --force-recreate --wait notification) >> "$OUT/window.log" 2>&1 || true
  log "notification SMTP_HOST now: $(docker exec nexusmart-prod-notification-1 printenv SMTP_HOST)"
}
trap restore_mail EXIT

log "notification -> mailpit"
(cd "$SRC" && SMTP_HOST=mailpit SMTP_PORT=1025 SMTP_USERNAME= SMTP_PASSWORD= \
  docker compose up -d --no-deps --no-build --force-recreate --wait notification) >> "$OUT/window.log" 2>&1
log "notification SMTP_HOST now: $(docker exec nexusmart-prod-notification-1 printenv SMTP_HOST)"

log "seed start"
set +e
docker run --rm --name nm-seed-prod-1612 --network nexusmart-prod_default --user "$(id -u):$(id -g)" \
  -e SEED_PROFILE=prod -e SEED_LAYERS=nen,trung-bay -e SEED_CATALOG_COUNT=0 \
  -e SEED_PASSWORDS_FILE=/accounts/demo-accounts.json -e SEED_IMAGE_DIR=/cache \
  -e SEED_GATEWAY_URL=http://gateway:8080 -e GATEWAY_URL=http://gateway:8080 \
  -e MAILPIT_URL=http://mailpit:8025 -e SITE_ROOT_DOMAIN=nexusmartai.store \
  -e ADMIN_BOOTSTRAP_EMAIL -e ADMIN_BOOTSTRAP_PASSWORD \
  -v "$SRC/tools/seed:/repo/tools/seed:ro" -v "$SRC/web/src:/repo/web/src:ro" \
  -v "$D/demo-accounts:/accounts" -v "$D/seed-cache/images:/cache:ro" \
  -w /repo node:24-alpine node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON tools/seed/seed.mjs \
  > "$OUT/seed-prod.log" 2>&1
rc=$?
set -e
log "seed exit=$rc"
exit $rc
