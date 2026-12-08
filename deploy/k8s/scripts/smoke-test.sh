#!/usr/bin/env bash
# Post-deploy smoke & read-flow check for NexusMart staging/production deployments.
# Fails non-zero on any health or read-flow regression so CD stops before production promotion.
set -euo pipefail

GATEWAY_BASE_URL="${GATEWAY_BASE_URL:-}"
K8S_NAMESPACE="${K8S_NAMESPACE:-nexusmart-staging}"
SMOKE_READ_PATH="${SMOKE_READ_PATH:-/api/v1/categories}"
SMOKE_RETRIES="${SMOKE_RETRIES:-5}"
SMOKE_RETRY_DELAY="${SMOKE_RETRY_DELAY:-2}"
SMOKE_CONNECT_TIMEOUT="${SMOKE_CONNECT_TIMEOUT:-5}"
SMOKE_MAX_TIME="${SMOKE_MAX_TIME:-10}"

PF_PID=""
cleanup() {
  if [[ -n "${PF_PID}" ]]; then
    kill "${PF_PID}" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

if [[ -z "${GATEWAY_BASE_URL}" ]]; then
  if ! command -v kubectl >/dev/null 2>&1; then
    echo "ERROR: GATEWAY_BASE_URL is unset and kubectl is not available for port-forward" >&2
    exit 1
  fi
  LOCAL_PORT="${SMOKE_LOCAL_PORT:-18080}"
  kubectl -n "${K8S_NAMESPACE}" port-forward svc/gateway "${LOCAL_PORT}:8080" >/dev/null 2>&1 &
  PF_PID=$!
  GATEWAY_BASE_URL="http://127.0.0.1:${LOCAL_PORT}"
  sleep 2
fi

BASE="${GATEWAY_BASE_URL%/}"

check_http_200() {
  local path="$1"
  local expect_json="$2"
  local url="${BASE}${path}"
  local attempt=1

  while [[ "${attempt}" -le "${SMOKE_RETRIES}" ]]; do
    local body_file
    body_file="$(mktemp)"
    local http_code
    http_code="$(curl -sS -o "${body_file}" -w '%{http_code}' \
      --connect-timeout "${SMOKE_CONNECT_TIMEOUT}" \
      --max-time "${SMOKE_MAX_TIME}" \
      "${url}" || true)"
    http_code="${http_code:-000}"

    if [[ "${http_code}" == "200" ]]; then
      if [[ "${expect_json}" == "true" ]]; then
        if command -v jq >/dev/null 2>&1; then
          if jq -e . "${body_file}" >/dev/null 2>&1; then
            rm -f "${body_file}"
            echo "OK: GET ${path} -> 200 (valid JSON)"
            return 0
          fi
        elif command -v python3 >/dev/null 2>&1; then
          if python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "${body_file}" >/dev/null 2>&1; then
            rm -f "${body_file}"
            echo "OK: GET ${path} -> 200 (valid JSON)"
            return 0
          fi
        else
          if [[ -s "${body_file}" ]]; then
            rm -f "${body_file}"
            echo "OK: GET ${path} -> 200 (non-empty)"
            return 0
          fi
        fi
        echo "WARN: GET ${path} returned 200 with invalid JSON (attempt ${attempt}/${SMOKE_RETRIES})" >&2
      else
        rm -f "${body_file}"
        echo "OK: GET ${path} -> 200"
        return 0
      fi
    else
      echo "WARN: GET ${path} -> HTTP ${http_code} (attempt ${attempt}/${SMOKE_RETRIES})" >&2
    fi

    rm -f "${body_file}"
    if [[ "${attempt}" -lt "${SMOKE_RETRIES}" && "${SMOKE_RETRY_DELAY}" -gt 0 ]]; then
      sleep "${SMOKE_RETRY_DELAY}"
    fi
    attempt=$((attempt + 1))
  done

  echo "ERROR: smoke check failed for GET ${path} after ${SMOKE_RETRIES} attempt(s)" >&2
  return 1
}

echo "==> Running post-deploy smoke checks against ${BASE}"
check_http_200 "/healthz" "false"
check_http_200 "/readyz" "false"
check_http_200 "${SMOKE_READ_PATH}" "true"
echo "==> All smoke checks passed."
