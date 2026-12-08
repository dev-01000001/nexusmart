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
PREVIOUS_DEPLOY_COMMIT="${PREVIOUS_DEPLOY_COMMIT:-}"
HAS_DB_MIGRATION="${HAS_DB_MIGRATION:-false}"
MIGRATION_BREAKING="${MIGRATION_BREAKING:-false}"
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
  PREVIOUS_DEPLOY_COMMIT Optional baseline commit SHA for migration-change detection fallback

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

if [[ -z "${DEPLOY_COMMIT}" ]] && command -v git >/dev/null 2>&1; then
  DEPLOY_COMMIT="$(git -C "${REPO_ROOT}" rev-parse HEAD 2>/dev/null || true)"
fi

compute_service_migrations_hash() {
  local svc="$1"
  local svc_dir="${REPO_ROOT}/services/${svc}"
  if [[ ! -d "${svc_dir}" ]]; then
    return 0
  fi
  local -a mig_files=()
  while IFS= read -r f; do
    [[ -n "${f}" ]] && mig_files+=("${f}")
  done < <(find "${svc_dir}" -type f -path '*/migrations/*' | LC_ALL=C sort)
  if [[ "${#mig_files[@]}" -eq 0 ]]; then
    return 0
  fi
  (
    cd "${REPO_ROOT}"
    local rel
    for f in "${mig_files[@]}"; do
      rel="${f#"${REPO_ROOT}/"}"
      sha256sum "${rel}"
    done | sha256sum | awk '{print $1}'
  )
}

extract_annotation_from_manifest() {
  local manifest="$1"
  local key="$2"
  printf '%s\n' "${manifest}" \
    | sed -nE "s|^[[:space:]]*${key}:[[:space:]]*[\"']?([^\"'#[:space:]]+)[\"']?.*$|\1|p" \
    | head -n 1
}

detect_service_migration_breaking() {
  local svc="$1"
  local curr_mig_hash="$2"

  if [[ "${HAS_DB_MIGRATION}" == "true" || "${MIGRATION_BREAKING}" == "true" ]]; then
    return 0
  fi
  if [[ -z "${curr_mig_hash}" ]]; then
    return 1
  fi

  local prev_manifest=""
  prev_manifest="$(helm get manifest "${svc}" --namespace "${NAMESPACE}" 2>/dev/null || true)"
  local prev_mig_hash=""
  local prev_commit=""

  if [[ -n "${prev_manifest}" ]]; then
    prev_mig_hash="$(extract_annotation_from_manifest "${prev_manifest}" 'nexusmart\.io/migrations-sha256')"
    prev_commit="$(extract_annotation_from_manifest "${prev_manifest}" 'nexusmart\.io/deploy-commit')"
  fi

  if [[ -z "${prev_mig_hash}" ]]; then
    prev_mig_hash="$(kubectl get deployment "${svc}" --namespace "${NAMESPACE}" \
      -o 'jsonpath={.spec.template.metadata.annotations.nexusmart\.io/migrations-sha256}' \
      2>/dev/null || true)"
  fi
  if [[ -z "${prev_commit}" ]]; then
    prev_commit="$(kubectl get deployment "${svc}" --namespace "${NAMESPACE}" \
      -o 'jsonpath={.spec.template.metadata.annotations.nexusmart\.io/deploy-commit}' \
      2>/dev/null || true)"
  fi

  if [[ -n "${prev_mig_hash}" ]]; then
    [[ "${prev_mig_hash}" != "${curr_mig_hash}" ]]
    return $?
  fi

  # Fallback when upgrading a legacy release that predates nexusmart.io/migrations-sha256:
  # inspect git diff against PREVIOUS_DEPLOY_COMMIT, deploy-commit annotation, or HEAD~1 (if existing release).
  local base_commit="${PREVIOUS_DEPLOY_COMMIT:-${prev_commit}}"
  if [[ -z "${base_commit}" && -n "${DEPLOY_COMMIT}" ]]; then
    local existing_hist=""
    existing_hist="$(helm history "${svc}" --namespace "${NAMESPACE}" --max 1 -o json 2>/dev/null || true)"
    if [[ -n "${prev_manifest}" || "${existing_hist}" == *'"revision"'* ]]; then
      base_commit="${DEPLOY_COMMIT}~1"
    fi
  fi

  if [[ -n "${base_commit}" && -n "${DEPLOY_COMMIT}" ]] && command -v git >/dev/null 2>&1; then
    if git -C "${REPO_ROOT}" cat-file -e "${base_commit}^{commit}" 2>/dev/null \
      && git -C "${REPO_ROOT}" cat-file -e "${DEPLOY_COMMIT}^{commit}" 2>/dev/null; then
      if git -C "${REPO_ROOT}" diff --name-only "${base_commit}" "${DEPLOY_COMMIT}" -- "services/${svc}" 2>/dev/null \
        | grep -Eq '(^|/)migrations/'; then
        return 0
      fi
    fi
  fi

  return 1
}

notify_aiops_deploy() {
  local svc="$1"
  local svc_has_mig="${2:-${HAS_DB_MIGRATION}}"
  local version="${IMAGE_TAG:-latest}"
  local image
  if [[ -n "${IMAGE_REGISTRY}" ]]; then
    image="${IMAGE_REGISTRY%/}/${svc}:${version}"
  else
    image="nexusmart/${svc}:${version}"
  fi

  local has_mig="false"
  if [[ "${svc_has_mig}" == "true" ]]; then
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
      "${endpoint}" 2>/dev/null || true)"
    http_code="${http_code:-000}"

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

  curr_mig_hash="$(compute_service_migrations_hash "${svc}")"
  svc_migration_breaking="false"
  if detect_service_migration_breaking "${svc}" "${curr_mig_hash}"; then
    svc_migration_breaking="true"
    helm_args+=(--set-string 'podAnnotations.nexusmart\.io/migration-breaking=true')
    echo "INFO: [${ENV_NAME}] DB migration change detected for '${svc}'; annotating nexusmart.io/migration-breaking=true"
  fi
  if [[ -n "${curr_mig_hash}" ]]; then
    helm_args+=(--set-string "podAnnotations.nexusmart\.io/migrations-sha256=${curr_mig_hash}")
  fi
  if [[ -n "${DEPLOY_COMMIT}" ]]; then
    helm_args+=(--set-string "podAnnotations.nexusmart\.io/deploy-commit=${DEPLOY_COMMIT}")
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
      notify_aiops_deploy "${svc}" "${svc_migration_breaking}"
    fi
  fi
done

echo "==> Deployment complete for ${#TARGET_SERVICES[@]} service(s) in '${NAMESPACE}'."
