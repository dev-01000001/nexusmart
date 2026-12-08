#!/usr/bin/env bash
# Atomic Helm deployment script for NexusMart microservices (staging / production).
# Usage:
#   ./deploy/k8s/scripts/deploy.sh [staging|production] [all|<service>] [image_tag]
#   ENV=staging SERVICE=order IMAGE_TAG=v0.1.0 ./deploy/k8s/scripts/deploy.sh
#   make deploy ENV=staging SERVICE=gateway IMAGE_TAG=sha-abc1234
set -euo pipefail

export PATH="${HOME}/.local/bin:${PATH}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
HELM_DIR="${REPO_ROOT}/deploy/helm"

# Dependency-aware order when deploying all 14 services.
VALID_SERVICES=(
  user
  product
  cart
  promotion
  payment
  shipping
  notification
  order
  search
  chat
  assistant
  gateway
  web
  aiops
)

ENV_NAME="${1:-${ENV:-staging}}"
SERVICE="${2:-${SERVICE:-all}}"
IMAGE_TAG="${3:-${IMAGE_TAG:-}}"
NAMESPACE="${NAMESPACE:-nexusmart-${ENV_NAME}}"
IMAGE_REGISTRY="${IMAGE_REGISTRY:-}"
TIMEOUT="${DEPLOY_TIMEOUT:-300s}"
DRY_RUN="${DRY_RUN:-false}"
ATOMIC="${DEPLOY_ATOMIC:-true}"
AIOPS_URL="${AIOPS_URL:-}"
AIOPS_API_TOKEN="${AIOPS_API_TOKEN:-}"
DEPLOY_COMMIT="${DEPLOY_COMMIT:-${GITHUB_SHA:-}}"
HAS_DB_MIGRATION="${HAS_DB_MIGRATION:-false}"
AIOPS_NOTIFY_TIMEOUT="${AIOPS_NOTIFY_TIMEOUT:-5}"
AIOPS_NOTIFY_RETRIES="${AIOPS_NOTIFY_RETRIES:-2}"
AIOPS_NOTIFY_RETRY_DELAY="${AIOPS_NOTIFY_RETRY_DELAY:-1}"

usage() {
  cat >&2 <<EOF
Usage:
  make deploy [ENV=staging|production] [SERVICE=all|<service>] [IMAGE_TAG=<tag>] [DRY_RUN=true|false]
  $0 [staging|production] [all|<service>] [image_tag]

Environment variables:
  ENV             Target environment: staging or production (default: staging)
  SERVICE         'all' or one service name (default: all)
  IMAGE_TAG       Optional container image tag override
  IMAGE_REGISTRY  Optional registry/prefix override (sets image.repository=<prefix>/<svc>)
  NAMESPACE       Target Kubernetes namespace (default: nexusmart-<ENV>)
  DEPLOY_TIMEOUT  Helm & rollout timeout (default: 300s)
  DEPLOY_ATOMIC   Enable Helm --atomic auto-rollback on failed rollout (default: true)
  DRY_RUN         Render/validate without mutating cluster (default: false)
  AIOPS_URL       Optional AIOps base URL for POST /api/v1/deploys notifications
  AIOPS_API_TOKEN Optional Bearer token for AIOps API (never logged or passed in argv)
  HAS_DB_MIGRATION Set 'true' if this release includes a DB migration (default: false)

Valid services:
  all ${VALID_SERVICES[*]}
EOF
}

if [[ "${ENV_NAME}" == "-h" || "${ENV_NAME}" == "--help" ]]; then
  usage
  exit 0
fi

case "${ENV_NAME}" in
  staging|production) ;;
  *)
    echo "ERROR: ENV must be 'staging' or 'production' (got '${ENV_NAME}')." >&2
    usage
    exit 1
    ;;
esac

if [[ -n "${IMAGE_TAG}" ]] && ! [[ "${IMAGE_TAG}" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "ERROR: unsafe IMAGE_TAG '${IMAGE_TAG}'." >&2
  exit 1
fi

declare -a TARGET_SERVICES=()
if [[ "${SERVICE}" == "all" ]]; then
  TARGET_SERVICES=("${VALID_SERVICES[@]}")
else
  valid=false
  for s in "${VALID_SERVICES[@]}"; do
    if [[ "${s}" == "${SERVICE}" ]]; then
      valid=true
      break
    fi
  done
  if [[ "${valid}" != "true" ]]; then
    echo "ERROR: unknown service '${SERVICE}'." >&2
    usage
    exit 1
  fi
  TARGET_SERVICES=("${SERVICE}")
fi

for bin in helm kubectl; do
  if ! command -v "${bin}" >/dev/null 2>&1; then
    echo "ERROR: required tool '${bin}' not found in PATH" >&2
    exit 1
  fi
done

if [[ "${DRY_RUN}" != "true" ]]; then
  if ! kubectl get namespace "${NAMESPACE}" >/dev/null 2>&1; then
    echo "ERROR: namespace '${NAMESPACE}' does not exist. Run 'kubectl apply -f deploy/k8s/namespaces.yaml' and './deploy/k8s/create-secrets.sh ${NAMESPACE}' first." >&2
    exit 1
  fi
fi

notify_aiops_deploy() {
  local svc="$1"
  local version="${IMAGE_TAG:-latest}"
  local image
  if [[ -n "${IMAGE_REGISTRY}" ]]; then
    image="${IMAGE_REGISTRY%/}/${svc}:${version}"
  else
    image="nexusmart/${svc}:${version}"
  fi

  local has_mig="false"
  if [[ "${HAS_DB_MIGRATION}" == "true" ]]; then
    has_mig="true"
  fi

  local payload
  if command -v jq >/dev/null 2>&1; then
    payload="$(jq -nc \
      --arg service "${svc}" \
      --arg version "${version}" \
      --arg image "${image}" \
      --arg commit "${DEPLOY_COMMIT}" \
      --argjson has_db_migration "${has_mig}" \
      '{service: $service, version: $version, image: $image, has_db_migration: $has_db_migration}
       + (if $commit != "" then {commit: $commit} else {} end)')"
  elif command -v python3 >/dev/null 2>&1; then
    payload="$(python3 -c '
import json, sys
body = {
    "service": sys.argv[1],
    "version": sys.argv[2],
    "image": sys.argv[3],
    "has_db_migration": sys.argv[5] == "true",
}
if sys.argv[4]:
    body["commit"] = sys.argv[4]
print(json.dumps(body))
' "${svc}" "${version}" "${image}" "${DEPLOY_COMMIT}" "${has_mig}")"
  else
    echo "WARN: neither jq nor python3 available; skipping AIOps deploy notification for '${svc}'." >&2
    return 0
  fi

  if ! command -v curl >/dev/null 2>&1; then
    echo "WARN: curl not found; skipping AIOps deploy notification for '${svc}'." >&2
    return 0
  fi

  local endpoint="${AIOPS_URL%/}/api/v1/deploys"
  local safe_endpoint
  safe_endpoint="$(printf '%s' "${endpoint}" | sed -E 's#(https?://)[^/@]+@#\1***@#; s#\?.*$##')"
  local max_attempts=$((AIOPS_NOTIFY_RETRIES + 1))
  local attempt=1
  local http_code="000"

  while [[ "${attempt}" -le "${max_attempts}" ]]; do
    http_code="$({
      printf 'header = "Content-Type: application/json"\n'
      if [[ -n "${AIOPS_API_TOKEN}" ]]; then
        printf 'header = "Authorization: Bearer %s"\n' "${AIOPS_API_TOKEN}"
      fi
    } | curl -sS -o /dev/null -w '%{http_code}' \
      -K - \
      --connect-timeout 3 \
      --max-time "${AIOPS_NOTIFY_TIMEOUT}" \
      -X POST \
      -d "${payload}" \
      "${endpoint}" 2>/dev/null || echo "000")"

    if [[ "${http_code}" =~ ^2[0-9][0-9]$ ]]; then
      echo "OK: AIOps notified of deploy '${svc}' (${version}) -> HTTP ${http_code}."
      return 0
    fi

    if [[ "${attempt}" -lt "${max_attempts}" ]] && [[ "${http_code}" == "000" || "${http_code}" == "429" || "${http_code}" =~ ^5[0-9][0-9]$ ]]; then
      if [[ "${AIOPS_NOTIFY_RETRY_DELAY}" -gt 0 ]]; then
        sleep "${AIOPS_NOTIFY_RETRY_DELAY}"
      fi
      attempt=$((attempt + 1))
      continue
    fi
    break
  done

  echo "WARN: AIOps deploy notification to ${safe_endpoint} failed for '${svc}' (HTTP ${http_code}); continuing deploy." >&2
  return 0
}

echo "==> Deploying ${#TARGET_SERVICES[@]} service(s) to env='${ENV_NAME}' namespace='${NAMESPACE}' dry_run='${DRY_RUN}'"

if [[ "${DRY_RUN}" != "true" && -z "${AIOPS_URL}" ]]; then
  echo "WARN: AIOPS_URL is not set; skipping AIOps deploy notification." >&2
fi

for svc in "${TARGET_SERVICES[@]}"; do
  chart_dir="${HELM_DIR}/${svc}"
  values_file="${chart_dir}/values-${ENV_NAME}.yaml"

  if [[ ! -f "${chart_dir}/Chart.yaml" || ! -f "${values_file}" ]]; then
    echo "ERROR: missing chart or values file for '${svc}' (${values_file})." >&2
    exit 1
  fi

  helm_args=(
    upgrade --install "${svc}" "${chart_dir}"
    --namespace "${NAMESPACE}"
    -f "${values_file}"
    --timeout "${TIMEOUT}"
  )

  if [[ -n "${IMAGE_TAG}" ]]; then
    helm_args+=(--set "image.tag=${IMAGE_TAG}")
  fi

  if [[ -n "${IMAGE_REGISTRY}" ]]; then
    helm_args+=(--set "image.repository=${IMAGE_REGISTRY%/}/${svc}")
  fi

  if [[ "${DRY_RUN}" == "true" ]]; then
    helm_args+=(--dry-run)
  elif [[ "${ATOMIC}" == "true" ]]; then
    helm_args+=(--atomic --wait)
  else
    helm_args+=(--wait)
  fi

  echo "--- [${ENV_NAME}] helm upgrade --install ${svc} ---"
  helm "${helm_args[@]}"

  if [[ "${DRY_RUN}" != "true" ]]; then
    kubectl rollout status "deployment/${svc}" \
      --namespace "${NAMESPACE}" \
      --timeout="${TIMEOUT}"
    helm history "${svc}" --namespace "${NAMESPACE}" --max 3
    if [[ -n "${AIOPS_URL}" ]]; then
      notify_aiops_deploy "${svc}"
    fi
  fi
done

echo "==> Deployment complete for ${#TARGET_SERVICES[@]} service(s) in '${NAMESPACE}'."
