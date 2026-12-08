#!/usr/bin/env bash
# One-command Helm rollback for a NexusMart microservice.
# Usage:
#   SERVICE=order REV=1 [NAMESPACE=nexusmart-staging] ./deploy/k8s/scripts/rollback.sh [--force]
#   ./deploy/k8s/scripts/rollback.sh [--force] <service> [revision] [namespace]
# When REV is omitted or 0, Helm rolls back to the immediately preceding revision.
set -euo pipefail

export PATH="${HOME}/.local/bin:${PATH}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

VALID_SERVICES=(
  gateway
  user
  product
  cart
  promotion
  order
  payment
  shipping
  notification
  search
  chat
  assistant
  aiops
  web
)

FORCE="false"
POSITIONAL=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --force)
      FORCE="true"
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--force] <service> [revision] [namespace]" >&2
      exit 0
      ;;
    -*)
      echo "ERROR: unknown option '$1'." >&2
      echo "Usage: $0 [--force] <service> [revision] [namespace]" >&2
      exit 1
      ;;
    *)
      POSITIONAL+=("$1")
      shift
      ;;
  esac
done

SERVICE="${POSITIONAL[0]:-${SERVICE:-}}"
REV="${POSITIONAL[1]:-${REV:-}}"
NAMESPACE="${POSITIONAL[2]:-${NAMESPACE:-nexusmart-staging}}"
TIMEOUT="${ROLLBACK_TIMEOUT:-180s}"
WAIT_FOR_ROLLOUT="${ROLLBACK_WAIT:-true}"
RUN_SMOKE="${ROLLBACK_RUN_SMOKE:-true}"

usage() {
  cat >&2 <<EOF
Usage:
  make rollback SERVICE=<service> [REV=<revision>] [NAMESPACE=nexusmart-staging]
  $0 [--force] <service> [revision] [namespace]

Options:
  --force  Override migration-breaking=true rollback safety guard (use with caution)

Valid services:
  ${VALID_SERVICES[*]}
EOF
}

if [[ -z "${SERVICE}" ]]; then
  echo "ERROR: SERVICE is required." >&2
  usage
  exit 1
fi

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

if [[ -n "${REV}" ]] && ! [[ "${REV}" =~ ^[0-9]+$ ]]; then
  echo "ERROR: REV must be a non-negative integer (got '${REV}')." >&2
  exit 1
fi

for bin in helm kubectl; do
  if ! command -v "${bin}" >/dev/null 2>&1; then
    echo "ERROR: required tool '${bin}' not found in PATH" >&2
    exit 1
  fi
done

is_migration_breaking() {
  local ann_values
  ann_values="$(kubectl get deployment "${SERVICE}" \
    --namespace "${NAMESPACE}" \
    -o 'jsonpath={.metadata.annotations.migration-breaking}{"\n"}{.spec.template.metadata.annotations.migration-breaking}{"\n"}{.metadata.annotations.nexusmart\.io/migration-breaking}{"\n"}{.spec.template.metadata.annotations.nexusmart\.io/migration-breaking}' \
    2>/dev/null || true)"
  if printf '%s\n' "${ann_values}" | grep -Eq '^[[:space:]]*true[[:space:]]*$'; then
    return 0
  fi
  local manifest
  manifest="$(helm get manifest "${SERVICE}" --namespace "${NAMESPACE}" 2>/dev/null || true)"
  if [[ -n "${manifest}" ]] && printf '%s\n' "${manifest}" | grep -Eq '(^|[[:space:]])(nexusmart\.io/)?migration-breaking:[[:space:]]*["'\'']?true["'\'']?([[:space:]]|$)'; then
    return 0
  fi
  return 1
}

if is_migration_breaking; then
  if [[ "${FORCE}" != "true" ]]; then
    echo "ERROR: release '${SERVICE}' in '${NAMESPACE}' has annotation migration-breaking=true; rollback is blocked to prevent database schema corruption. Re-run with --force only after verifying DB backward compatibility." >&2
    exit 1
  fi
  echo "WARN: --force specified; overriding migration-breaking=true rollback guard for '${SERVICE}' in '${NAMESPACE}'." >&2
fi

target_desc="previous revision"
if [[ -n "${REV}" && "${REV}" != "0" ]]; then
  target_desc="revision ${REV}"
fi

echo "==> Rolling back release '${SERVICE}' in namespace '${NAMESPACE}' to ${target_desc}"

helm_args=("${SERVICE}")
if [[ -n "${REV}" ]]; then
  helm_args+=("${REV}")
fi
helm_args+=(--namespace "${NAMESPACE}" --timeout "${TIMEOUT}")
if [[ "${WAIT_FOR_ROLLOUT}" == "true" ]]; then
  helm_args+=(--wait)
fi

helm rollback "${helm_args[@]}"

if [[ "${WAIT_FOR_ROLLOUT}" == "true" ]]; then
  echo "==> Verifying Deployment rollout status for deployment/${SERVICE}"
  kubectl rollout status "deployment/${SERVICE}" \
    --namespace "${NAMESPACE}" \
    --timeout="${TIMEOUT}"
fi

echo "==> Release history for '${SERVICE}' in '${NAMESPACE}':"
helm history "${SERVICE}" --namespace "${NAMESPACE}" --max 5

if [[ "${RUN_SMOKE}" == "true" ]]; then
  echo "==> Running post-rollback smoke test for '${SERVICE}' in '${NAMESPACE}'"
  if K8S_NAMESPACE="${NAMESPACE}" "${SCRIPT_DIR}/smoke-test.sh"; then
    echo "==> Post-rollback smoke test PASSED for '${SERVICE}' in '${NAMESPACE}'."
  else
    smoke_rc=$?
    echo "ERROR: Post-rollback smoke test FAILED for '${SERVICE}' in '${NAMESPACE}' (exit ${smoke_rc})." >&2
    exit "${smoke_rc}"
  fi
fi
