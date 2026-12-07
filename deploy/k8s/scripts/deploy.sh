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

echo "==> Deploying ${#TARGET_SERVICES[@]} service(s) to env='${ENV_NAME}' namespace='${NAMESPACE}' dry_run='${DRY_RUN}'"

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
  fi
done

echo "==> Deployment complete for ${#TARGET_SERVICES[@]} service(s) in '${NAMESPACE}'."
