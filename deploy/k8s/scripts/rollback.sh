#!/usr/bin/env bash
# Safe Helm rollback for NexusMart microservices (single service or atomic pre-flight 'all').
# Usage:
#   SERVICE=order REV=1 [NAMESPACE=nexusmart-staging] ./deploy/k8s/scripts/rollback.sh [--force]
#   ./deploy/k8s/scripts/rollback.sh [--force] [--check-only] <all|service> [--revision <rev>] [namespace]
#   ./deploy/k8s/scripts/rollback.sh [--force] <all|service> [revision] [namespace]
# When REV is omitted or 0, Helm rolls back to the immediately preceding revision.
set -euo pipefail

export PATH="${HOME}/.local/bin:${PATH}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Reverse dependency order matching deploy.sh for 'all' rollbacks.
ALL_ROLLBACK_SERVICES=(
  aiops
  web
  gateway
  assistant
  chat
  search
  order
  notification
  shipping
  payment
  promotion
  cart
  product
  user
)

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
CHECK_ONLY="false"
REV_FROM_FLAG="false"
NS_FROM_FLAG="false"
FLAG_REV=""
FLAG_NS=""
POSITIONAL=()

usage() {
  cat >&2 <<EOF
Usage:
  make rollback SERVICE=<service> [REV=<revision>] [NAMESPACE=nexusmart-staging]
  $0 [--force] [--check-only] <all|service> [--revision <rev>] [namespace]
  $0 [--force] [--check-only] <all|service> [revision] [namespace]

Options:
  --revision <rev>  Target Helm revision to roll back to (checks all revisions in (rev, current])
  --namespace <ns>  Target Kubernetes namespace (default: nexusmart-staging)
  --check-only      Run rollback pre-flight checks only without mutating any release
  --force           Override migration-breaking=true rollback safety guard (use with caution)

Valid services:
  all ${VALID_SERVICES[*]}
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --force)
      FORCE="true"
      shift
      ;;
    --check-only)
      CHECK_ONLY="true"
      shift
      ;;
    --revision)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --revision requires a numeric revision argument." >&2
        usage
        exit 1
      fi
      FLAG_REV="$2"
      REV_FROM_FLAG="true"
      shift 2
      ;;
    --revision=*)
      FLAG_REV="${1#*=}"
      REV_FROM_FLAG="true"
      shift
      ;;
    --namespace|-n)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: $1 requires a namespace argument." >&2
        usage
        exit 1
      fi
      FLAG_NS="$2"
      NS_FROM_FLAG="true"
      shift 2
      ;;
    --namespace=*)
      FLAG_NS="${1#*=}"
      NS_FROM_FLAG="true"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "ERROR: unknown option '$1'." >&2
      usage
      exit 1
      ;;
    *)
      POSITIONAL+=("$1")
      shift
      ;;
  esac
done

SERVICE="${POSITIONAL[0]:-${SERVICE:-}}"
if [[ "${REV_FROM_FLAG}" == "true" ]]; then
  REV="${FLAG_REV}"
  if [[ "${NS_FROM_FLAG}" == "true" ]]; then
    NAMESPACE="${FLAG_NS}"
  else
    NAMESPACE="${POSITIONAL[1]:-${NAMESPACE:-nexusmart-staging}}"
  fi
else
  REV="${POSITIONAL[1]:-${REV:-}}"
  if [[ "${NS_FROM_FLAG}" == "true" ]]; then
    NAMESPACE="${FLAG_NS}"
  else
    NAMESPACE="${POSITIONAL[2]:-${NAMESPACE:-nexusmart-staging}}"
  fi
fi

TIMEOUT="${ROLLBACK_TIMEOUT:-180s}"
WAIT_FOR_ROLLOUT="${ROLLBACK_WAIT:-true}"
RUN_SMOKE="${ROLLBACK_RUN_SMOKE:-true}"

if [[ -z "${SERVICE}" ]]; then
  echo "ERROR: SERVICE is required." >&2
  usage
  exit 1
fi

declare -a TARGET_SERVICES=()
if [[ "${SERVICE}" == "all" ]]; then
  if [[ -n "${REV}" && "${REV}" != "0" ]]; then
    echo "ERROR: explicit revision '${REV}' cannot be used with SERVICE=all (revisions differ per service)." >&2
    exit 1
  fi
  TARGET_SERVICES=("${ALL_ROLLBACK_SERVICES[@]}")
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

parse_helm_history() {
  # Prints: "<current_rev> <space-separated sorted revisions>"
  local hist_raw="$1"
  if [[ -z "${hist_raw}" ]]; then
    return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    python3 - "${hist_raw}" <<'PY' 2>/dev/null || true
import json, re, sys
raw = sys.argv[1].strip()
if not raw:
    sys.exit(0)
try:
    entries = json.loads(raw)
    if isinstance(entries, list) and entries:
        revs = sorted({int(e["revision"]) for e in entries if "revision" in e})
        deployed = [int(e["revision"]) for e in entries if str(e.get("status", "")).lower() == "deployed"]
        curr = max(deployed) if deployed else (max(revs) if revs else 0)
        if curr > 0:
            print(f"{curr} {' '.join(str(r) for r in revs)}")
            sys.exit(0)
except Exception:
    pass
revs = []
for line in raw.splitlines():
    m = re.match(r"^\s*(\d+)\s+", line)
    if m:
        revs.append(int(m.group(1)))
if revs:
    revs = sorted(set(revs))
    print(f"{max(revs)} {' '.join(str(r) for r in revs)}")
PY
    return 0
  fi
  if command -v jq >/dev/null 2>&1; then
    printf '%s' "${hist_raw}" | jq -r '
      if (type == "array" and length > 0) then
        (([.[] | select((.status // "" | ascii_downcase) == "deployed") | .revision] | max) // ([.[].revision] | max)) as $curr |
        "\($curr) \(([.[].revision] | unique | sort | map(tostring) | join(" ")))"
      else empty end
    ' 2>/dev/null || true
  fi
}

manifest_has_migration_breaking() {
  local manifest="$1"
  [[ -n "${manifest}" ]] && printf '%s\n' "${manifest}" \
    | grep -Eq '(^|[[:space:]])(nexusmart\.io/)?migration-breaking:[[:space:]]*["'\'']?true["'\'']?([[:space:]]|$)'
}

live_deployment_has_migration_breaking() {
  local svc="$1"
  local ann_values
  ann_values="$(kubectl get deployment "${svc}" \
    --namespace "${NAMESPACE}" \
    -o 'jsonpath={.metadata.annotations.migration-breaking}{"\n"}{.spec.template.metadata.annotations.migration-breaking}{"\n"}{.metadata.annotations.nexusmart\.io/migration-breaking}{"\n"}{.spec.template.metadata.annotations.nexusmart\.io/migration-breaking}' \
    2>/dev/null || true)"
  printf '%s\n' "${ann_values}" | grep -Eq '^[[:space:]]*true[[:space:]]*$'
}

CHECK_ERROR=""
RESOLVED_TARGET_REV=""
CHECK_WARN=""

check_service_rollback_safety() {
  local svc="$1"
  local requested_rev="$2"
  CHECK_ERROR=""
  RESOLVED_TARGET_REV=""
  CHECK_WARN=""

  local hist_raw parsed current_rev available_revs
  hist_raw="$(helm history "${svc}" --namespace "${NAMESPACE}" -o json 2>/dev/null || true)"
  parsed="$(parse_helm_history "${hist_raw}")"

  if [[ -z "${parsed}" ]]; then
    CHECK_ERROR="release '${svc}' in '${NAMESPACE}' has no Helm history (cannot determine previous revision)"
    return 1
  fi

  read -r current_rev available_revs <<< "${parsed}"
  if ! [[ "${current_rev}" =~ ^[0-9]+$ ]] || [[ "${current_rev}" -lt 2 ]]; then
    CHECK_ERROR="release '${svc}' in '${NAMESPACE}' is at revision ${current_rev:-0} and has no previous revision to roll back to"
    return 1
  fi

  local target_rev
  if [[ -z "${requested_rev}" || "${requested_rev}" == "0" ]]; then
    target_rev=$((current_rev - 1))
  else
    target_rev="${requested_rev}"
  fi

  if [[ "${target_rev}" -lt 1 || "${target_rev}" -ge "${current_rev}" ]]; then
    CHECK_ERROR="invalid rollback target revision ${target_rev} for '${svc}' (current revision is ${current_rev}; target must be in [1, $((current_rev - 1))])"
    return 1
  fi

  if [[ -n "${available_revs}" ]] && ! [[ " ${available_revs} " == *" ${target_rev} "* ]]; then
    CHECK_ERROR="target revision ${target_rev} for '${svc}' not found in Helm history (${available_revs})"
    return 1
  fi

  # Inspect EVERY revision in (target_rev, current_rev] for migration-breaking=true (F-18).
  local -a breaking_revs=()
  local r manifest
  for (( r = target_rev + 1; r <= current_rev; r++ )); do
    manifest="$(helm get manifest "${svc}" --namespace "${NAMESPACE}" --revision "${r}" 2>/dev/null || true)"
    if manifest_has_migration_breaking "${manifest}"; then
      breaking_revs+=("${r}")
    elif [[ "${r}" -eq "${current_rev}" ]] && live_deployment_has_migration_breaking "${svc}"; then
      breaking_revs+=("${r}")
    fi
  done

  if [[ "${#breaking_revs[@]}" -gt 0 ]]; then
    if [[ "${FORCE}" != "true" ]]; then
      CHECK_ERROR="release '${svc}' in '${NAMESPACE}' has annotation migration-breaking=true on revision(s) [${breaking_revs[*]}] within rollback range (${target_rev}, ${current_rev}]"
      return 1
    fi
    CHECK_WARN="WARN: --force specified; overriding migration-breaking=true rollback guard on '${svc}' revision(s) [${breaking_revs[*]}] in '${NAMESPACE}'."
  fi

  RESOLVED_TARGET_REV="${target_rev}"
  return 0
}

# Phase 1: Pre-flight EVERY target service BEFORE mutating any release (prevents split-brain on SERVICE=all).
declare -a PREFLIGHT_ERRORS=()
declare -a PREFLIGHT_WARNS=()
declare -A TARGET_REV_MAP=()

for svc in "${TARGET_SERVICES[@]}"; do
  req_rev=""
  if [[ "${SERVICE}" != "all" ]]; then
    req_rev="${REV}"
  fi
  if check_service_rollback_safety "${svc}" "${req_rev}"; then
    TARGET_REV_MAP["${svc}"]="${RESOLVED_TARGET_REV}"
    if [[ -n "${CHECK_WARN}" ]]; then
      PREFLIGHT_WARNS+=("${CHECK_WARN}")
    fi
  else
    PREFLIGHT_ERRORS+=("${CHECK_ERROR}")
  fi
done

if [[ "${#PREFLIGHT_ERRORS[@]}" -gt 0 ]]; then
  echo "ERROR: Rollback pre-flight failed in namespace '${NAMESPACE}'; ZERO services were rolled back to avoid partial/split-brain state:" >&2
  for err in "${PREFLIGHT_ERRORS[@]}"; do
    echo "  - ${err}" >&2
  done
  cat >&2 <<EOF
Manual recovery guidance:
  1. Inspect affected release history: helm history <service> --namespace ${NAMESPACE}
  2. If a DB migration ran (e.g. payment sqlx::migrate!), deploy a forward-fix image instead of rolling back the binary.
  3. To roll back only safe services individually: $0 <service> "" ${NAMESPACE}
  4. Re-run with --force ONLY after verifying database schema backward compatibility.
EOF
  exit 1
fi

for warn_msg in "${PREFLIGHT_WARNS[@]}"; do
  echo "${warn_msg}" >&2
done

if [[ "${CHECK_ONLY}" == "true" ]]; then
  echo "OK: Rollback pre-flight passed for ${#TARGET_SERVICES[@]} service(s) in '${NAMESPACE}'."
  exit 0
fi

# Phase 2: Execute rollback across verified target service(s).
for svc in "${TARGET_SERVICES[@]}"; do
  target_rev="${TARGET_REV_MAP[${svc}]}"
  echo "==> Rolling back release '${svc}' in namespace '${NAMESPACE}' to revision ${target_rev}"

  helm_args=("${svc}" "${target_rev}" --namespace "${NAMESPACE}" --timeout "${TIMEOUT}")
  if [[ "${WAIT_FOR_ROLLOUT}" == "true" ]]; then
    helm_args+=(--wait)
  fi

  helm rollback "${helm_args[@]}"

  if [[ "${WAIT_FOR_ROLLOUT}" == "true" ]]; then
    echo "==> Verifying Deployment rollout status for deployment/${svc}"
    kubectl rollout status "deployment/${svc}" \
      --namespace "${NAMESPACE}" \
      --timeout="${TIMEOUT}"
  fi

  echo "==> Release history for '${svc}' in '${NAMESPACE}':"
  helm history "${svc}" --namespace "${NAMESPACE}" --max 5
done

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
