#!/usr/bin/env bash
# Posts a deployment annotation to Grafana HTTP API (/api/annotations).
# Token is read from GRAFANA_API_TOKEN (secret) and passed via curl stdin config so it never
# appears in process arguments or stdout/stderr logs.
set -euo pipefail

GRAFANA_URL="${GRAFANA_URL:-}"
GRAFANA_API_TOKEN="${GRAFANA_API_TOKEN:-}"
GRAFANA_REQUIRE_ANNOTATION="${GRAFANA_REQUIRE_ANNOTATION:-false}"
DEPLOY_ENV="${DEPLOY_ENV:-staging}"
DEPLOY_SERVICE="${DEPLOY_SERVICE:-all}"
DEPLOY_IMAGE_TAG="${DEPLOY_IMAGE_TAG:-unknown}"
DEPLOY_COMMIT="${DEPLOY_COMMIT:-${GITHUB_SHA:-unknown}}"

if [[ -z "${GRAFANA_URL}" || -z "${GRAFANA_API_TOKEN}" ]]; then
  if [[ "${GRAFANA_REQUIRE_ANNOTATION}" == "true" ]]; then
    echo "ERROR: GRAFANA_URL and GRAFANA_API_TOKEN are required when GRAFANA_REQUIRE_ANNOTATION=true" >&2
    exit 1
  fi
  echo "INFO: GRAFANA_URL or GRAFANA_API_TOKEN not set; skipping Grafana deploy annotation."
  exit 0
fi

TIMESTAMP_MS="$(($(date +%s) * 1000))"
SHORT_SHA="${DEPLOY_COMMIT:0:7}"
TEXT="Deployed ${DEPLOY_SERVICE} (${DEPLOY_IMAGE_TAG}) to ${DEPLOY_ENV} (commit ${SHORT_SHA})"

if command -v jq >/dev/null 2>&1; then
  PAYLOAD="$(jq -nc \
    --argjson time "${TIMESTAMP_MS}" \
    --arg env "${DEPLOY_ENV}" \
    --arg svc "${DEPLOY_SERVICE}" \
    --arg text "${TEXT}" \
    '{time: $time, tags: ["deploy", "nexusmart", $env, $svc], text: $text}')"
else
  PAYLOAD="$(python3 -c 'import json,sys; print(json.dumps({"time": int(sys.argv[1]), "tags": ["deploy", "nexusmart", sys.argv[2], sys.argv[3]], "text": sys.argv[4]}))' \
    "${TIMESTAMP_MS}" "${DEPLOY_ENV}" "${DEPLOY_SERVICE}" "${TEXT}")"
fi

ENDPOINT="${GRAFANA_URL%/}/api/annotations"
RESP_FILE="$(mktemp)"
trap 'rm -f "${RESP_FILE}"' EXIT

HTTP_CODE="$(printf 'header = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' "${GRAFANA_API_TOKEN}" \
  | curl -sS -o "${RESP_FILE}" -w '%{http_code}' \
      -K - \
      --connect-timeout 5 \
      --max-time 10 \
      --retry 2 \
      --retry-delay 2 \
      -X POST \
      -d "${PAYLOAD}" \
      "${ENDPOINT}" || true)"
HTTP_CODE="${HTTP_CODE:-000}"

if [[ "${HTTP_CODE}" -lt 200 || "${HTTP_CODE}" -ge 300 ]]; then
  echo "ERROR: Grafana annotation request to ${ENDPOINT} failed with HTTP ${HTTP_CODE}" >&2
  exit 1
fi

echo "OK: Grafana deploy annotation recorded for ${DEPLOY_SERVICE} (${DEPLOY_IMAGE_TAG}) in ${DEPLOY_ENV}."
