#!/usr/bin/env bash
# Creates runtime Kubernetes Secrets for NexusMart microservices in the target namespace.
# No production secrets are stored in this repository:
#   - For nexusmart-production: all required secret env vars MUST be exported by the caller/vault.
#   - For staging/local namespaces: unset secrets are generated randomly at runtime via openssl/tools/keys.
set -euo pipefail

export PATH="${HOME}/.local/bin:${PATH}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

NAMESPACE="${1:-nexusmart-staging}"

rand_hex() {
  local bytes="${1:-24}"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "${bytes}"
  else
    head -c "${bytes}" /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

rand_base64_32() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 32
  else
    head -c 32 /dev/urandom | base64 | tr -d '\n'
  fi
}

is_placeholder_secret() {
  local raw="$1"
  local lower
  lower="$(printf '%s' "${raw}" | tr '[:upper:]' '[:lower:]' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  if [[ -z "${lower}" ]]; then
    return 0
  fi
  case "${lower}" in
    dev-webhook-secret-change-me|\
    dev-only-payment-webhook-hmac-secret|\
    dev-only-shipping-webhook-hmac-secret|\
    dev-only-chat-ws-ticket-secret-change-me|\
    dev-only-aiops-api-token|\
    nexusmart_dev_password|\
    admindevpassword123!|\
    buyerdemo123!|\
    sellerdemo123!|\
    nexusmart_obs_dev|\
    zalopay-mock-key1-dev|\
    zalopay-mock-key2-dev|\
    sandbox-client-id|\
    sandbox-api-key|\
    sandbox-checksum-key|\
    sandbox-sepay-token|\
    user-dev-1|*-dev-1|\
    zgv2lw9ubhkt*|\
    clb5jrfnltk2hyk1o_fosx_alagaotbj1_53uk0uzb4|\
    jysskah4xska8nawidyoiakfyj47_yi0lfrrwql3d3s|\
    txj37t06tydkf8wxvdyevkyfrhot-uyd0mcj5vvjj7w|\
    hwfl6qmr6rfojcj_k7ij1fws2ct7wlkyce8oz_vwu84|\
    lakc3od2siknz_d5zthda0ymexagypqwwvkjmv8mlxo|\
    wykqxzrtua6hg6opkduzhyd0vuzny9jn8moqlfkiu-8|\
    y9rn1ovvr5n-ugvariwdlrx8t_9cctzhmcgtoyzq1-m|\
    lwnewbqc9hwcxym0wxea0cqwg8bse0whbakf50s3jpu|\
    1anukixjuew2jbif7augefljc9m1joluhptmdqd9vqs|\
    6sdwtxl7valdlr0b16woskvgbw3l4h4wt68p6_evk_4|\
    bbgrptbinhzvo3cohh8ryf2qioypzuitihg9l60nm4y|\
    ansl7unyo1apkdukugpl52bgu2ogwozvezr_tut9wpi|\
    dev-only-*|sandbox-*|your_*|your-*|'<'*|\
    *placeholder*|*change-me*|*changeme*|\
    *xuqnci4mcdftgbtzurkycxyxssbnofqxcbgx-zviqr8*|\
    *spkgjuycibrzwsbtdipslw6ild2wzbj4vre3y8sa4le*|\
    *ad2lgy3assaynl2imsuuh9-cb_a61gteftyl6avzyaq*|\
    *qxb7redkc5puyqpvtdnz_tdj--8vj_ejf0z8ii0cudw*|\
    *aa5s1hjm9qifjban9woq84z6rvaqiamezbfnvwoydsw*|\
    *vnn2ey8ta6bhhkqokwbvbgwyjqxzd99kuib5yaq-ruy*|\
    *rewkdroxerf7ipdnz72lfh4-jco_xc-rxesmk6om6fu*|\
    *psjip7qwyrqs2kgokv_i4rqxjkq-voqpcaoumwtvw9i*|\
    *zh8hrcppvnqkhzhl9oyccezoxnekzi4mlgjz-paoffq*|\
    *7cvhfbwr3biijutnqhtdvxlbz7o-mjantn2wem0kvga*|\
    *k2hgbquqzfcnnh7zovhzwshnbdrno28x2a6goipp9_g*|\
    *k2hgbquqzfcnbh7zovhzwshnbdrno28x2a6goipp9_g*|\
    *zipjntqkqt7hkje_c1qh90dfdkizi_zouclrz-ik068*)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

PROD_ERRORS=0

require_prod_var() {
  local var_name="$1"
  local context="${2:-}"
  local current_val="${!var_name:-}"
  local suffix=""
  if [[ -n "${context}" ]]; then
    suffix=" (${context})"
  fi
  if [[ -z "${current_val}" ]]; then
    echo "ERROR: ${var_name} must be explicitly provided via environment for ${NAMESPACE}${suffix}" >&2
    PROD_ERRORS=$((PROD_ERRORS + 1))
    return 0
  fi
  if is_placeholder_secret "${current_val}"; then
    echo "ERROR: ${var_name} must not use a placeholder or dev/mock value for ${NAMESPACE}${suffix}" >&2
    PROD_ERRORS=$((PROD_ERRORS + 1))
    return 0
  fi
}

require_or_generate() {
  local var_name="$1"
  local current_val="${!var_name:-}"
  if [[ -n "${current_val}" ]]; then
    printf '%s' "${current_val}"
    return 0
  fi
  if [[ "${NAMESPACE}" == "nexusmart-production" ]]; then
    echo "ERROR: ${var_name} must be explicitly provided via environment for ${NAMESPACE}" >&2
    exit 1
  fi
  rand_hex 24
}

require_or_generate_base64_32() {
  local var_name="$1"
  local current_val="${!var_name:-}"
  if [[ -n "${current_val}" ]]; then
    printf '%s' "${current_val}"
    return 0
  fi
  if [[ "${NAMESPACE}" == "nexusmart-production" ]]; then
    echo "ERROR: ${var_name} must be explicitly provided via environment for ${NAMESPACE}" >&2
    exit 1
  fi
  rand_base64_32
}

optional_env() {
  local var_name="$1"
  printf '%s' "${!var_name:-}"
}

POSTGRES_HOST="${POSTGRES_HOST:-postgres}"
POSTGRES_PORT="${POSTGRES_PORT:-5432}"
POSTGRES_USER="${POSTGRES_USER:-nexusmart}"
if [[ "${NAMESPACE}" == "nexusmart-production" ]]; then
  POSTGRES_SSLMODE="${POSTGRES_SSLMODE:-require}"
  # Matches deploy/helm/payment/values-production.yaml (VIETQR_MODE: "payos", ZALOPAY_MODE: "sandbox").
  VIETQR_MODE="${VIETQR_MODE:-payos}"
else
  POSTGRES_SSLMODE="${POSTGRES_SSLMODE:-disable}"
  VIETQR_MODE="${VIETQR_MODE:-mock}"
fi

VIETQR_MODE_NORM="$(printf '%s' "${VIETQR_MODE}" | tr '[:upper:]' '[:lower:]' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"

if [[ "${NAMESPACE}" == "nexusmart-production" ]]; then
  require_prod_var POSTGRES_PASSWORD
  require_prod_var REDIS_PASSWORD "required for Redis AUTH in production"
  require_prod_var S3_ACCESS_KEY "required for gateway media uploads in production"
  require_prod_var S3_SECRET_KEY "required for gateway media uploads in production"
  require_prod_var AIOPS_API_TOKEN "required to authenticate AIOps control plane & alert webhooks"
  require_prod_var USER_JWT_KID "EdDSA key ID for services/user"
  require_prod_var USER_JWT_PRIVATE_KEY "Ed25519 seed for services/user"
  require_prod_var USER_JWT_PUBLIC_JWKS "Ed25519 JWKS for verifying end-user JWTs"
  require_prod_var SERVICE_PUBLIC_JWKS "Ed25519 JWKS for verifying internal service JWTs"
  require_prod_var USER_SERVICE_JWT_PRIVATE_KEY "Ed25519 seed for user-service"
  require_prod_var ORDER_SERVICE_JWT_PRIVATE_KEY "Ed25519 seed for order-service"
  require_prod_var PRODUCT_SERVICE_JWT_PRIVATE_KEY "Ed25519 seed for product-service"
  require_prod_var PROMOTION_SERVICE_JWT_PRIVATE_KEY "Ed25519 seed for promotion-service"
  require_prod_var PAYMENT_SERVICE_JWT_PRIVATE_KEY "Ed25519 seed for payment-service"
  require_prod_var SHIPPING_SERVICE_JWT_PRIVATE_KEY "Ed25519 seed for shipping-service"
  require_prod_var NOTIFICATION_SERVICE_JWT_PRIVATE_KEY "Ed25519 seed for notification-service"
  require_prod_var SEARCH_SERVICE_JWT_PRIVATE_KEY "Ed25519 seed for search-service"
  require_prod_var CHAT_SERVICE_JWT_PRIVATE_KEY "Ed25519 seed for chat-service"
  require_prod_var ASSISTANT_SERVICE_JWT_PRIVATE_KEY "Ed25519 seed for assistant-service"
  require_prod_var CHAT_WS_TICKET_SECRET "HMAC secret for chat WebSocket tickets"
  require_prod_var ADMIN_BOOTSTRAP_PASSWORD
  require_prod_var BANK_ACCOUNT_KEY "required by user service startup (32-byte base64)"
  require_prod_var PAYMENT_WEBHOOK_SECRET "required by payment Config::validate"
  require_prod_var PAYMENT_CREDENTIALS_KEY "required by payment Config::validate for gateway credential encryption (32-byte base64)"
  require_prod_var ZALOPAY_APP_ID "required by payment Config::validate"
  require_prod_var ZALOPAY_KEY1 "required by payment Config::validate"
  require_prod_var ZALOPAY_KEY2 "required by payment Config::validate"
  require_prod_var SHIPPING_WEBHOOK_SECRET
  require_prod_var SHIPPING_CONFIG_KEY "required by shipping carrier secret encryption (32-byte base64)"
  require_prod_var GHN_TOKEN "required by shipping Config.Validate in production"
  require_prod_var GHTK_TOKEN "required by shipping Config.Validate in production"
  require_prod_var MEILI_MASTER_KEY
  require_prod_var SMTP_PASSWORD "required by notification Resend SMTP"
  require_prod_var BACKUP_ENCRYPTION_PASSPHRASE "required to encrypt PostgreSQL backups in production"

  case "${VIETQR_MODE_NORM}" in
    payos)
      require_prod_var PAYOS_CLIENT_ID "required when VIETQR_MODE=payos"
      require_prod_var PAYOS_API_KEY "required when VIETQR_MODE=payos"
      require_prod_var PAYOS_CHECKSUM_KEY "required when VIETQR_MODE=payos"
      ;;
    sepay)
      require_prod_var SEPAY_API_TOKEN "required when VIETQR_MODE=sepay"
      ;;
    shop)
      ;; # pays into each shop's own verified account; no provider credentials
    *)
      echo "ERROR: VIETQR_MODE must be 'payos', 'sepay' or 'shop' for ${NAMESPACE} (got '${VIETQR_MODE}')" >&2
      PROD_ERRORS=$((PROD_ERRORS + 1))
      ;;
  esac

  if [[ "${PROD_ERRORS}" -gt 0 ]]; then
    exit 1
  fi
else
  # For staging/local namespaces, generate a coherent Ed25519 keyset if JWT keys were not exported.
  if [[ -z "${USER_JWT_PRIVATE_KEY:-}" || -z "${USER_JWT_PUBLIC_JWKS:-}" || -z "${SERVICE_PUBLIC_JWKS:-}" ]]; then
    tmp_keys="$(mktemp)"
    # shellcheck disable=SC2064
    trap "rm -f '${tmp_keys}'" EXIT
    "${REPO_ROOT}/tools/keys/gen-jwt-keys.sh" > "${tmp_keys}"
    # shellcheck disable=SC1090
    source "${tmp_keys}"
  fi
fi

POSTGRES_PASSWORD="$(require_or_generate POSTGRES_PASSWORD)"
REDIS_PASSWORD="$(optional_env REDIS_PASSWORD)"
S3_ACCESS_KEY="$(optional_env S3_ACCESS_KEY)"
S3_SECRET_KEY="$(optional_env S3_SECRET_KEY)"
AIOPS_API_TOKEN="$(require_or_generate AIOPS_API_TOKEN)"
CHAT_WS_TICKET_SECRET="$(require_or_generate CHAT_WS_TICKET_SECRET)"
ADMIN_BOOTSTRAP_PASSWORD="$(require_or_generate ADMIN_BOOTSTRAP_PASSWORD)"
BANK_ACCOUNT_KEY="$(require_or_generate_base64_32 BANK_ACCOUNT_KEY)"
PAYMENT_WEBHOOK_SECRET="$(require_or_generate PAYMENT_WEBHOOK_SECRET)"
PAYMENT_CREDENTIALS_KEY="$(require_or_generate_base64_32 PAYMENT_CREDENTIALS_KEY)"
SHIPPING_WEBHOOK_SECRET="$(require_or_generate SHIPPING_WEBHOOK_SECRET)"
SHIPPING_CONFIG_KEY="$(require_or_generate_base64_32 SHIPPING_CONFIG_KEY)"
MEILI_MASTER_KEY="$(require_or_generate MEILI_MASTER_KEY)"
BACKUP_ENCRYPTION_PASSPHRASE="$(require_or_generate_base64_32 BACKUP_ENCRYPTION_PASSPHRASE)"
SEARCH_POSTGRES_HOST="${SEARCH_POSTGRES_HOST:-search-postgres}"
SEARCH_POSTGRES_PORT="${SEARCH_POSTGRES_PORT:-5432}"
SEARCH_POSTGRES_USER="${SEARCH_POSTGRES_USER:-${POSTGRES_USER}}"
SEARCH_POSTGRES_PASSWORD="${SEARCH_POSTGRES_PASSWORD:-${POSTGRES_PASSWORD}}"
BACKUP_S3_BUCKET="${BACKUP_S3_BUCKET:-nexusmart-backups}"
BACKUP_S3_ENDPOINT="${BACKUP_S3_ENDPOINT:-http://seaweedfs:8333}"
BACKUP_S3_PREFIX="${BACKUP_S3_PREFIX:-postgres-backups}"
BACKUP_S3_REGION="${BACKUP_S3_REGION:-us-east-1}"
BACKUP_S3_ACCESS_KEY="${BACKUP_S3_ACCESS_KEY:-${S3_ACCESS_KEY}}"
BACKUP_S3_SECRET_KEY="${BACKUP_S3_SECRET_KEY:-${S3_SECRET_KEY}}"

# Payment provider credentials (required in nexusmart-production per payment Config::validate; optional/empty in mock mode).
ZALOPAY_APP_ID="$(optional_env ZALOPAY_APP_ID)"
ZALOPAY_KEY1="$(optional_env ZALOPAY_KEY1)"
ZALOPAY_KEY2="$(optional_env ZALOPAY_KEY2)"
PAYOS_CLIENT_ID="$(optional_env PAYOS_CLIENT_ID)"
PAYOS_API_KEY="$(optional_env PAYOS_API_KEY)"
PAYOS_CHECKSUM_KEY="$(optional_env PAYOS_CHECKSUM_KEY)"
SEPAY_API_TOKEN="$(optional_env SEPAY_API_TOKEN)"

# Optional third-party sandbox/live credentials (empty in mock mode).
if [[ "${NAMESPACE}" == "nexusmart-production" ]]; then
  SMTP_PASSWORD="$(optional_env SMTP_PASSWORD)"
else
  # Staging/local ConfigMap omits SMTP_USERNAME (Mailpit); keep SMTP_PASSWORD empty to avoid credential mismatch.
  SMTP_PASSWORD=""
fi
CF_API_TOKEN="$(optional_env CF_API_TOKEN)"
CF_ZONE_ID="$(optional_env CF_ZONE_ID)"
GOOGLE_OAUTH_CLIENT_SECRET="$(optional_env GOOGLE_OAUTH_CLIENT_SECRET)"
WEB_PUSH_VAPID_PRIVATE_KEY="$(optional_env WEB_PUSH_VAPID_PRIVATE_KEY)"
SMS_HTTP_AUTH_VALUE="$(optional_env SMS_HTTP_AUTH_VALUE)"
METRICS_TOKEN="$(optional_env METRICS_TOKEN)"
# Carrier tokens are enforced via require_prod_var above in nexusmart-production; optional/empty in staging mock mode.
GHN_TOKEN="$(optional_env GHN_TOKEN)"
GHN_WEBHOOK_TOKEN="$(optional_env GHN_WEBHOOK_TOKEN)"
GHTK_TOKEN="$(optional_env GHTK_TOKEN)"
ANTHROPIC_API_KEY="$(optional_env ANTHROPIC_API_KEY)"
EMBEDDING_API_KEY="$(optional_env EMBEDDING_API_KEY)"
TELEGRAM_BOT_TOKEN="$(optional_env TELEGRAM_BOT_TOKEN)"
TELEGRAM_CHAT_ID="$(optional_env TELEGRAM_CHAT_ID)"

if ! command -v kubectl >/dev/null 2>&1; then
  echo "ERROR: kubectl not found in PATH" >&2
  exit 1
fi

db_url() {
  local db_name="$1"
  printf 'postgres://%s:%s@%s:%s/%s?sslmode=%s' \
    "${POSTGRES_USER}" "${POSTGRES_PASSWORD}" "${POSTGRES_HOST}" "${POSTGRES_PORT}" "${db_name}" "${POSTGRES_SSLMODE}"
}

apply_secret() {
  local name="$1"
  shift
  local env_file
  env_file="$(mktemp)"
  chmod 600 "${env_file}"
  local pair
  for pair in "$@"; do
    printf '%s\n' "${pair}" >> "${env_file}"
  done
  local rc=0
  kubectl create secret generic "${name}" \
    --namespace "${NAMESPACE}" \
    --from-env-file="${env_file}" \
    --dry-run=client -o yaml \
    | kubectl label --local -f - \
        app.kubernetes.io/part-of=nexusmart \
        app.kubernetes.io/managed-by=create-secrets \
        -o yaml \
    | kubectl apply --server-side --field-manager=create-secrets --force-conflicts -f - >/dev/null || rc=$?
  rm -f "${env_file}"
  if [[ "${rc}" -ne 0 ]]; then
    return "${rc}"
  fi
  echo "  applied secret/${name} in namespace ${NAMESPACE}"
}

echo "==> Ensuring namespace ${NAMESPACE} exists"
kubectl get namespace "${NAMESPACE}" >/dev/null 2>&1 || kubectl create namespace "${NAMESPACE}" >/dev/null

echo "==> Creating per-service least-privilege Kubernetes Secrets in ${NAMESPACE}"

apply_secret nexusmart-gateway-secret \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "REDIS_PASSWORD=${REDIS_PASSWORD}" \
  "S3_ACCESS_KEY=${S3_ACCESS_KEY}" \
  "S3_SECRET_KEY=${S3_SECRET_KEY}"

apply_secret nexusmart-user-secret \
  "DATABASE_URL=$(db_url user_db)" \
  "REDIS_PASSWORD=${REDIS_PASSWORD}" \
  "USER_JWT_PRIVATE_KEY=${USER_JWT_PRIVATE_KEY}" \
  "USER_JWT_KID=${USER_JWT_KID}" \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "SERVICE_JWT_PRIVATE_KEY=${USER_SERVICE_JWT_PRIVATE_KEY}" \
  "SERVICE_PUBLIC_JWKS=${SERVICE_PUBLIC_JWKS}" \
  "ADMIN_BOOTSTRAP_PASSWORD=${ADMIN_BOOTSTRAP_PASSWORD}" \
  "BANK_ACCOUNT_KEY=${BANK_ACCOUNT_KEY}" \
  "CF_API_TOKEN=${CF_API_TOKEN}" \
  "CF_ZONE_ID=${CF_ZONE_ID}" \
  "GOOGLE_OAUTH_CLIENT_SECRET=${GOOGLE_OAUTH_CLIENT_SECRET}"

apply_secret nexusmart-product-secret \
  "DATABASE_URL=$(db_url product_db)" \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "SERVICE_JWT_PRIVATE_KEY=${PRODUCT_SERVICE_JWT_PRIVATE_KEY}" \
  "SERVICE_PUBLIC_JWKS=${SERVICE_PUBLIC_JWKS}"

apply_secret nexusmart-cart-secret \
  "REDIS_PASSWORD=${REDIS_PASSWORD}" \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "SERVICE_PUBLIC_JWKS=${SERVICE_PUBLIC_JWKS}"

apply_secret nexusmart-promotion-secret \
  "DATABASE_URL=$(db_url promotion_db)" \
  "REDIS_PASSWORD=${REDIS_PASSWORD}" \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "SERVICE_JWT_PRIVATE_KEY=${PROMOTION_SERVICE_JWT_PRIVATE_KEY}" \
  "SERVICE_PUBLIC_JWKS=${SERVICE_PUBLIC_JWKS}"

apply_secret nexusmart-order-secret \
  "DATABASE_URL=$(db_url order_db)" \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "SERVICE_JWT_PRIVATE_KEY=${ORDER_SERVICE_JWT_PRIVATE_KEY}" \
  "SERVICE_PUBLIC_JWKS=${SERVICE_PUBLIC_JWKS}"

apply_secret nexusmart-payment-secret \
  "DATABASE_URL=$(db_url payment_db)" \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "SERVICE_JWT_PRIVATE_KEY=${PAYMENT_SERVICE_JWT_PRIVATE_KEY}" \
  "SERVICE_PUBLIC_JWKS=${SERVICE_PUBLIC_JWKS}" \
  "PAYMENT_WEBHOOK_SECRET=${PAYMENT_WEBHOOK_SECRET}" \
  "PAYMENT_CREDENTIALS_KEY=${PAYMENT_CREDENTIALS_KEY}" \
  "ZALOPAY_APP_ID=${ZALOPAY_APP_ID}" \
  "ZALOPAY_KEY1=${ZALOPAY_KEY1}" \
  "ZALOPAY_KEY2=${ZALOPAY_KEY2}" \
  "PAYOS_CLIENT_ID=${PAYOS_CLIENT_ID}" \
  "PAYOS_API_KEY=${PAYOS_API_KEY}" \
  "PAYOS_CHECKSUM_KEY=${PAYOS_CHECKSUM_KEY}" \
  "SEPAY_API_TOKEN=${SEPAY_API_TOKEN}"

apply_secret nexusmart-shipping-secret \
  "DATABASE_URL=$(db_url shipping_db)" \
  "REDIS_PASSWORD=${REDIS_PASSWORD}" \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "SERVICE_JWT_PRIVATE_KEY=${SHIPPING_SERVICE_JWT_PRIVATE_KEY}" \
  "SERVICE_PUBLIC_JWKS=${SERVICE_PUBLIC_JWKS}" \
  "SHIPPING_WEBHOOK_SECRET=${SHIPPING_WEBHOOK_SECRET}" \
  "SHIPPING_CONFIG_KEY=${SHIPPING_CONFIG_KEY}" \
  "GHN_TOKEN=${GHN_TOKEN}" \
  "GHN_WEBHOOK_TOKEN=${GHN_WEBHOOK_TOKEN}" \
  "GHTK_TOKEN=${GHTK_TOKEN}"

apply_secret nexusmart-notification-secret \
  "DATABASE_URL=$(db_url notification_db)" \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "SERVICE_JWT_PRIVATE_KEY=${NOTIFICATION_SERVICE_JWT_PRIVATE_KEY}" \
  "SERVICE_PUBLIC_JWKS=${SERVICE_PUBLIC_JWKS}" \
  "SMTP_PASSWORD=${SMTP_PASSWORD}" \
  "WEB_PUSH_VAPID_PRIVATE_KEY=${WEB_PUSH_VAPID_PRIVATE_KEY}" \
  "SMS_HTTP_AUTH_VALUE=${SMS_HTTP_AUTH_VALUE}"

apply_secret nexusmart-search-secret \
  "DATABASE_URL=$(db_url search_db)" \
  "REDIS_PASSWORD=${REDIS_PASSWORD}" \
  "MEILI_MASTER_KEY=${MEILI_MASTER_KEY}" \
  "EMBEDDING_API_KEY=${EMBEDDING_API_KEY}" \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "SERVICE_JWT_PRIVATE_KEY=${SEARCH_SERVICE_JWT_PRIVATE_KEY}" \
  "SERVICE_PUBLIC_JWKS=${SERVICE_PUBLIC_JWKS}"

apply_secret nexusmart-chat-secret \
  "DATABASE_URL=$(db_url chat_db)" \
  "REDIS_PASSWORD=${REDIS_PASSWORD}" \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "SERVICE_JWT_PRIVATE_KEY=${CHAT_SERVICE_JWT_PRIVATE_KEY}" \
  "SERVICE_PUBLIC_JWKS=${SERVICE_PUBLIC_JWKS}" \
  "CHAT_WS_TICKET_SECRET=${CHAT_WS_TICKET_SECRET}"

apply_secret nexusmart-assistant-secret \
  "DATABASE_URL=$(db_url assistant_db)" \
  "REDIS_PASSWORD=${REDIS_PASSWORD}" \
  "USER_JWT_PUBLIC_JWKS=${USER_JWT_PUBLIC_JWKS}" \
  "SERVICE_JWT_PRIVATE_KEY=${ASSISTANT_SERVICE_JWT_PRIVATE_KEY}" \
  "SERVICE_PUBLIC_JWKS=${SERVICE_PUBLIC_JWKS}" \
  "ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY}" \
  "EMBEDDING_API_KEY=${EMBEDDING_API_KEY}"

apply_secret nexusmart-aiops-secret \
  "AIOPS_DATABASE_URL=$(db_url aiops_db)" \
  "AIOPS_API_TOKEN=${AIOPS_API_TOKEN}" \
  "ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY}" \
  "TELEGRAM_BOT_TOKEN=${TELEGRAM_BOT_TOKEN}" \
  "TELEGRAM_CHAT_ID=${TELEGRAM_CHAT_ID}"

apply_secret nexusmart-web-secret \
  "METRICS_TOKEN=${METRICS_TOKEN}"

# PostgreSQL backup CronJob & CloudNativePG Secrets (UC-OPS09, ADR-0008).
apply_secret nexusmart-postgres-credentials \
  "host=${POSTGRES_HOST}" \
  "port=${POSTGRES_PORT}" \
  "username=${POSTGRES_USER}" \
  "password=${POSTGRES_PASSWORD}"

apply_secret nexusmart-search-postgres-credentials \
  "host=${SEARCH_POSTGRES_HOST}" \
  "port=${SEARCH_POSTGRES_PORT}" \
  "username=${SEARCH_POSTGRES_USER}" \
  "password=${SEARCH_POSTGRES_PASSWORD}"

apply_secret nexusmart-backup-encryption-key \
  "passphrase=${BACKUP_ENCRYPTION_PASSPHRASE}"

apply_secret nexusmart-backup-s3 \
  "bucket=${BACKUP_S3_BUCKET}" \
  "endpoint=${BACKUP_S3_ENDPOINT}" \
  "prefix=${BACKUP_S3_PREFIX}" \
  "region=${BACKUP_S3_REGION}" \
  "access_key_id=${BACKUP_S3_ACCESS_KEY}" \
  "secret_access_key=${BACKUP_S3_SECRET_KEY}"

echo "==> Done: 14 per-service secrets + 4 backup secrets ready in ${NAMESPACE}"
