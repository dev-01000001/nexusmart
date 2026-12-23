#!/usr/bin/env bash
# provision-prod.sh: provision test_agent accounts, storefront, and catalog on prod (owner approved).
# Holds the deploy lock, checks FREEZE and deployed SHA, backs up DBs, routes notification mail and phone OTPs to Mailpit
# only while provisioning runs, runs node:24-alpine against the k3s gateway, then always restores
# notification to .env SMTP via trap. Never edits .env. Never prints passwords.
set -euo pipefail
D="$HOME/nexusmart-prod"
SRC="$D/src"
OUT="$HOME/nexusmart-prod-backups/pre-test-agent-1712"
ACCOUNTS_DIR="$D/test-agent-accounts"
export PATH="$HOME/.local/bin:$PATH" KUBECONFIG="$D/k3s/kubeconfig" KUBE_NAMESPACE=nexusmart-production
k() { kubectl -n "$KUBE_NAMESPACE" "$@"; }
EXPECT_SHA="${1:?usage: provision-prod.sh <deployed-sha> <repo-path-with-tools-test-agent>}"
TOOL_REPO_ARG="${2:?usage: provision-prod.sh <deployed-sha> <repo-path-with-tools-test-agent>}"

[ -d "$TOOL_REPO_ARG" ] || { echo "tool repo path not found: $TOOL_REPO_ARG"; exit 1; }
TOOL_REPO="$(cd "$TOOL_REPO_ARG" && pwd)"
[ -f "$TOOL_REPO/tools/test-agent/provision.mjs" ] || { echo "missing tools/test-agent/provision.mjs in $TOOL_REPO"; exit 1; }
[ -f "$TOOL_REPO/tools/seed/seed.mjs" ] || { echo "missing tools/seed/seed.mjs in $TOOL_REPO"; exit 1; }

mkdir -p "$OUT" "$ACCOUNTS_DIR"
chmod 700 "$OUT" "$ACCOUNTS_DIR"
log() { echo "$(date '+%F %T') $*" | tee -a "$OUT/window.log"; }

exec 9>"$D/.deploy.lock"
flock -n 9 || { echo "deploy lock busy (deploy or backup running)"; exit 2; }
[ -f "$D/FREEZE" ] && { echo "prod frozen: $(cat "$D/FREEZE")"; exit 3; }
[ "$(cat "$SRC/.deployed-sha")" = "$EXPECT_SHA" ] || { echo "prod is $(cat "$SRC/.deployed-sha"), expected $EXPECT_SHA"; exit 1; }
[ -d "$D/seed-cache/images" ] || { echo "image cache dir missing: $D/seed-cache/images"; exit 1; }
[ "$(find "$D/seed-cache/images" -type f \( -iname '*.webp' -o -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' \) | wc -l)" -ge 1 ] || { echo "image cache empty: $D/seed-cache/images"; exit 1; }

log "backup start"
REQUIRE_SEARCH_DB=true bash "$SRC/tools/backup/backup.sh" --backup-dir "$OUT/db" --retention-days 30 --no-media --verify \
  > "$OUT/backup.log" 2>&1 || { log "backup failed, abort"; exit 1; }
log "backup done"
if [ -f "$ACCOUNTS_DIR/accounts.json" ]; then
  cp -p "$ACCOUNTS_DIR/accounts.json" "$OUT/accounts.before.json"
fi

ADMIN_BOOTSTRAP_EMAIL=$(k exec deploy/user -- printenv ADMIN_BOOTSTRAP_EMAIL)
ADMIN_BOOTSTRAP_PASSWORD=$(k exec deploy/user -- printenv ADMIN_BOOTSTRAP_PASSWORD)
[ -n "$ADMIN_BOOTSTRAP_EMAIL" ] && [ -n "$ADMIN_BOOTSTRAP_PASSWORD" ] || { log "admin creds missing in user container"; exit 1; }
export ADMIN_BOOTSTRAP_EMAIL ADMIN_BOOTSTRAP_PASSWORD

restore_mail() {
  [ -z "${forward:-}" ] || kill "$forward" 2>/dev/null || true
  log "notification -> .env SMTP"
  { k set env deploy/notification SMTP_HOST- SMTP_PORT- SMTP_USERNAME- SMTP_PASSWORD- SMS_MODE- && k rollout status deploy/notification --timeout=180s; } >> "$OUT/window.log" 2>&1 || true
  log "notification SMTP_HOST now: $(k exec deploy/notification -- printenv SMTP_HOST 2>/dev/null || echo unknown)"
}
trap restore_mail EXIT

log "notification -> mailpit"
{ k set env deploy/notification SMTP_HOST=mailpit SMTP_PORT=1025 SMTP_USERNAME= SMTP_PASSWORD= SMS_MODE=mock \
  && k rollout status deploy/notification --timeout=180s; } >> "$OUT/window.log" 2>&1
log "notification SMTP_HOST now: $(k exec deploy/notification -- printenv SMTP_HOST)"
kubectl -n "$KUBE_NAMESPACE" port-forward svc/mailpit 18025:8025 >> "$OUT/window.log" 2>&1 &
forward=$!

log "provision start"
set +e
docker run --rm --name nm-test-agent-provision --network host --user "$(id -u):$(id -g)" \
  -e GATEWAY_URL=http://127.0.0.1:28080 \
  -e MAILPIT_URL=http://127.0.0.1:18025 \
  -e SITE_ROOT_DOMAIN=nexusmartai.store \
  -e SEED_IMAGE_DIR=/cache \
  -e TEST_AGENT_ACCOUNTS_FILE=/accounts/accounts.json \
  -e TEST_AGENT_SUBDOMAIN="${TEST_AGENT_SUBDOMAIN:-thu-nghiem}" \
  -e ADMIN_BOOTSTRAP_EMAIL \
  -e ADMIN_BOOTSTRAP_PASSWORD \
  -v "$TOOL_REPO/tools/seed:/repo/tools/seed:ro" \
  -v "$TOOL_REPO/tools/test-agent:/repo/tools/test-agent:ro" \
  -v "$ACCOUNTS_DIR:/accounts" \
  -v "$D/seed-cache/images:/cache:ro" \
  -w /repo node:24-alpine node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON tools/test-agent/provision.mjs \
  > "$OUT/provision.log" 2>&1
rc=$?
set -e
log "provision exit=$rc"
exit "$rc"
