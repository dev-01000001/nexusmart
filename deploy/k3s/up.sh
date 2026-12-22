#!/usr/bin/env bash
# Deploys the current images and .env of a compose checkout to the single-node k3s cluster "nexusmart". Safe to re-run.
#   up.sh [--rehearsal] [cluster|images|secrets|infra|apps|monitoring ...]     (no step = all of them)
# --rehearsal  run against a copy of the data: no real email, no real LLM calls.
# K3S_STATE    kubeconfig, aiops token and data directory (default ~/nexusmart-prod/k3s)
# COMPOSE_DIR  checkout with .env and docker-compose.yml (default: this repository)
set -euo pipefail
C="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; REPO="$(cd "$C/../.." && pwd)"
K="${K3S_STATE:-$HOME/nexusmart-prod/k3s}"; export KUBECONFIG="$K/kubeconfig"
APP=nexusmart-production
APPS="user product cart promotion payment shipping notification order search chat assistant gateway web"
flag=""; if [ "${1:-}" = --rehearsal ]; then flag=--rehearsal; shift; fi
steps=${*:-cluster images secrets infra apps monitoring}
cd "${COMPOSE_DIR:-$REPO}"
sha=$(cat .deployed-sha 2>/dev/null || git rev-parse --short HEAD)
cm() { kubectl -n "$1" create configmap "$2" "${@:3}" --dry-run=client -o yaml | kubectl apply --server-side --force-conflicts -f -; }
helm_up() { # <service> <namespace> [helm args]
  helm upgrade --install "$1" "$REPO/deploy/helm/$1" -n "$2" -f "$C/values-k3s.yaml" \
    --set "image.repository=docker.io/library/nexusmart-prod-$1" --set-string "image.tag=$sha" --timeout 5m "${@:3}" >/dev/null
}

for step in $steps; do echo "== $step ($sha${flag:+, rehearsal})"; case $step in
cluster)
  mkdir -p "$K/data"
  k3d cluster get nexusmart >/dev/null 2>&1 || k3d cluster create --config "$C/k3d.yaml" --volume "$K/data:/var/lib/rancher/k3s/storage@server:0"
  (umask 077; k3d kubeconfig get nexusmart > "$K/kubeconfig") ;;
images)
  # Tag by commit so `helm rollback` finds the previous image.
  imgs=""; for s in $APPS aiops; do docker tag "nexusmart-prod-$s:latest" "nexusmart-prod-$s:$sha"; imgs="$imgs nexusmart-prod-$s:$sha"; done
  docker tag nexusmart-prod-telegram-relay:latest nexusmart-prod-telegram-relay:k3s
  # shellcheck disable=SC2086
  k3d image import -c nexusmart $imgs nexusmart-prod-telegram-relay:k3s ;;
secrets)
  [ -s "$K/aiops-token" ] || (umask 077; openssl rand -hex 32 > "$K/aiops-token")
  docker compose --profile obs config --format json | AIOPS_API_TOKEN=$(cat "$K/aiops-token") python3 "$C/gen_secrets.py" $flag \
    | kubectl apply --server-side --force-conflicts -f - ;;
infra)
  cm $APP otel-collector-config --from-literal=otel-collector-config.yaml="$(sed 's/endpoint: tempo:4317/endpoint: tempo.monitoring:4317/' "$REPO/infra/otel-collector-config.yaml")"
  kubectl apply -f "$C/infra.yaml"
  for s in postgres search-postgres meilisearch redis nats mailpit seaweedfs otel-collector; do kubectl -n $APP rollout status "sts/$s" --timeout=600s; done ;;
apps)
  for s in $APPS; do if [ -f "$C/values-$s.yaml" ]; then helm_up "$s" $APP -f "$C/values-$s.yaml"; else helm_up "$s" $APP; fi; done
  for s in $APPS; do kubectl -n $APP rollout status "deploy/$s" --timeout=300s; done ;;
monitoring)
  O="$REPO/deploy/observability"
  cm monitoring prometheus-config --from-file="$C/prometheus.yml"
  cm monitoring prometheus-rules --from-file="$O/prometheus/rules"
  am=$(sed 's#credentials: "dev-only-aiops-api-token"#credentials_file: /etc/aiops/token#' "$O/alertmanager/alertmanager.yml")
  if ! grep -qE '^ *credentials_file:' <<<"$am"; then echo "alertmanager.yml changed: cannot insert the aiops token file" >&2; exit 1; fi
  cm monitoring alertmanager-config --from-literal=alertmanager.yml="$am"
  cm monitoring loki-config --from-file="$O/loki/loki-config.yaml"
  cm monitoring tempo-config --from-file="$O/tempo/tempo.yaml"
  cm monitoring promtail-config --from-file="$C/promtail.yaml"
  cm monitoring grafana-datasources --from-file="$O/grafana/provisioning/datasources/datasources.yml"
  cm monitoring grafana-providers --from-file="$O/grafana/provisioning/dashboards/dashboards.yml"
  cm monitoring grafana-dashboards --from-file="$O/grafana/dashboards"
  kubectl apply -f "$C/monitoring.yaml"
  helm_up aiops monitoring -f "$C/values-aiops.yaml"
  for s in prometheus alertmanager telegram-relay loki tempo grafana aiops; do kubectl -n monitoring rollout status "deploy/$s" --timeout=600s; done
  kubectl -n monitoring rollout status ds/promtail --timeout=120s ;;
*) echo "unknown step: $step" >&2; exit 2 ;;
esac; done
