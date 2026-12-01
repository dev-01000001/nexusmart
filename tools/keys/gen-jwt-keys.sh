#!/usr/bin/env bash
# Generate fresh Ed25519 JWT signing keys and JWKS for NexusMart (Go + Rust).
# Outputs env lines (USER_JWT_*, <SERVICE>_SERVICE_JWT_PRIVATE_KEY, USER_JWT_PUBLIC_JWKS,
# SERVICE_PUBLIC_JWKS, CHAT_WS_TICKET_SECRET) suitable for .env or Kubernetes secret injection.
# Requires: openssl (supporting ED25519). Never commit generated output to Git.
set -euo pipefail

if ! command -v openssl >/dev/null 2>&1; then
  echo "ERROR: openssl is required to generate Ed25519 keys" >&2
  exit 1
fi

USER_KID="${USER_JWT_KID:-user-$(date -u +%Y%m%d)-1}"

SERVICES=(
  order
  product
  cart
  promotion
  shipping
  notification
  search
  payment
  user
  chat
  assistant
)

b64url() {
  openssl base64 -A | tr '+/' '-_' | tr -d '='
}

# Generates an Ed25519 keypair and sets GEN_SEED_B64U and GEN_PUB_B64U.
# RFC 8410 PKCS#8 Ed25519 DER is 48 bytes (last 32 = seed); SPKI DER is 44 bytes (last 32 = pub).
gen_ed25519_pair() {
  local tmp_pem der_priv der_pub
  tmp_pem="$(mktemp)"
  # shellcheck disable=SC2064
  trap "rm -f '${tmp_pem}'" RETURN

  openssl genpkey -algorithm ED25519 -out "${tmp_pem}" 2>/dev/null

  der_priv="$(openssl pkey -in "${tmp_pem}" -outform DER 2>/dev/null | wc -c | tr -d ' ')"
  der_pub="$(openssl pkey -in "${tmp_pem}" -pubout -outform DER 2>/dev/null | wc -c | tr -d ' ')"
  if [[ "${der_priv}" != "48" || "${der_pub}" != "44" ]]; then
    echo "ERROR: unexpected Ed25519 DER length (priv=${der_priv}, pub=${der_pub})" >&2
    exit 1
  fi

  GEN_SEED_B64U="$(openssl pkey -in "${tmp_pem}" -outform DER 2>/dev/null | tail -c 32 | b64url)"
  GEN_PUB_B64U="$(openssl pkey -in "${tmp_pem}" -pubout -outform DER 2>/dev/null | tail -c 32 | b64url)"
}

echo "# Generated Ed25519 JWT keys for NexusMart ($(date -u +%Y-%m-%dT%H:%M:%SZ)). Keep private keys secret; NEVER commit."
echo "ALLOW_DEV_KEYS=false"

gen_ed25519_pair
USER_PRIV="${GEN_SEED_B64U}"
USER_PUB="${GEN_PUB_B64U}"

echo "USER_JWT_KID=${USER_KID}"
echo "USER_JWT_PRIVATE_KEY=${USER_PRIV}"
echo "USER_JWT_PUBLIC_JWKS='{\"keys\":[{\"kty\":\"OKP\",\"crv\":\"Ed25519\",\"alg\":\"EdDSA\",\"use\":\"sig\",\"kid\":\"${USER_KID}\",\"x\":\"${USER_PUB}\"}]}'"

SVC_JWKS_ITEMS=""
for svc in "${SERVICES[@]}"; do
  gen_ed25519_pair
  upper="$(printf '%s' "${svc}" | tr '[:lower:]' '[:upper:]')"
  kid="${svc}-service"
  echo "${upper}_SERVICE_JWT_PRIVATE_KEY=${GEN_SEED_B64U}"
  item="{\"kty\":\"OKP\",\"crv\":\"Ed25519\",\"alg\":\"EdDSA\",\"use\":\"sig\",\"kid\":\"${kid}\",\"x\":\"${GEN_PUB_B64U}\"}"
  if [[ -z "${SVC_JWKS_ITEMS}" ]]; then
    SVC_JWKS_ITEMS="${item}"
  else
    SVC_JWKS_ITEMS="${SVC_JWKS_ITEMS},${item}"
  fi
done

echo "SERVICE_PUBLIC_JWKS='{\"keys\":[${SVC_JWKS_ITEMS}]}'"
echo "CHAT_WS_TICKET_SECRET=$(openssl rand 32 | b64url)"
