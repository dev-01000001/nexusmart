#!/usr/bin/env bash
# Deploys the current images and .env of a compose checkout to the k3s cluster "nexusmart". Safe to re-run.
#   up.sh [--rehearsal] [cluster|images|secrets|infra|apps|monitoring|tunnel|prune|node2 ...]     (no step = all but prune and node2)
# --rehearsal  run against a copy of the data: no real email or SMS, no real LLM calls, no public tunnel.
# K3S_STATE    kubeconfig, aiops token and data directory (default ~/nexusmart-prod/k3s). With node2.env in it there is a second machine:
#              LAN=<address of this machine> ME=<address of the second one> SSH=<user@address> PASSWORD_FILE=<file with its SSH password>
# COMPOSE_DIR  checkout with .env and docker-compose.yml (default: this repository)
# TUNNEL_DIR   cloudflared config.yml and credentials (default ~/nexusmart-prod/cloudflared)
set -euo pipefail
C="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; REPO="$(cd "$C/../.." && pwd)"
K="${K3S_STATE:-$HOME/nexusmart-prod/k3s}"; export KUBECONFIG="$K/kubeconfig"
APP=nexusmart-production; NODE=k3d-nexusmart-server-0
APPS="user product cart promotion payment shipping notification order search chat assistant gateway web"
flag=""; if [ "${1:-}" = --rehearsal ]; then flag=--rehearsal; shift; fi
all="cluster images secrets infra apps monitoring"; [ -n "$flag" ] || all="$all tunnel"
steps=${*:-$all}
cd "${COMPOSE_DIR:-$REPO}"
sha=$(cat .deployed-sha 2>/dev/null || git rev-parse --short HEAD)

[ ! -f "$K/node2.env" ] || . "$K/node2.env"
# Runs a command on the second machine. It may be off: only `up.sh node2` fails then, never a deploy.
n2() { timeout 180 sshpass -f "$PASSWORD_FILE" ssh -o PubkeyAuthentication=no -o NumberOfPasswordPrompts=1 -o StrictHostKeyChecking=yes -o ConnectTimeout=8 -o ServerAliveInterval=10 "$SSH" "$@"; }

# The tag comes from the content of the image: a service that a deploy did not rebuild keeps its tag, so it is not copied and its pods do not restart.
tag() { local id; id=$(docker image inspect -f '{{.Id}}' "nexusmart-prod-$1:latest") || return 1; id=${id#sha256:}; echo "${id:0:12}"; }
apply() { kubectl apply --server-side --force-conflicts -f -; }
cm() { kubectl -n "$1" create configmap "$2" "${@:3}" --dry-run=client -o yaml | apply; }
api() { timeout 600 sh -c 'until kubectl get --raw /readyz >/dev/null 2>&1; do sleep 3; done' || { echo "the k3s API does not answer" >&2; return 1; }; }
versions() { kubectl -n "$1" get "${@:2}" --no-headers -o custom-columns=:.metadata.resourceVersion | tr '\n' -; }
stamp() { # <namespace> <workload> <configmaps and secrets it reads>: restarts the workload only when one of them changed
  local v; v=$(versions "$1" "${@:3}")
  kubectl -n "$1" patch "$2" -p "{\"spec\":{\"template\":{\"metadata\":{\"annotations\":{\"nexusmart/config\":\"$v\"}}}}}"
}
helm_up() { # <service> <namespace> [helm args]
  local tag; tag=$(tag "$1")
  helm upgrade --install "$1" "$REPO/deploy/helm/$1" -n "$2" -f "$C/values-k3s.yaml" \
    --set "image.repository=docker.io/library/nexusmart-prod-$1" --set-string "image.tag=$tag" \
    --set-string "podAnnotations.nexusmart/config=$(versions "$2" "secret/nexusmart-$1-secret")" --timeout 5m --force-conflicts "${@:3}" >/dev/null
}
aiops_post() { # <path> <json>: aiops may be down or not installed yet, and that never stops a deploy
  printf 'header = "Authorization: Bearer %s"\n' "$(cat "$K/aiops-token")" | curl -sf -o /dev/null -m 5 -K - -H 'Content-Type: application/json' \
    -d "$2" "http://127.0.0.1:8092/api/v1/$1" || { echo "aiops did not record $1: $2" >&2; return 1; }
}
ready() { # <namespace> <workload> <timeout>
  kubectl -n "$1" rollout status "$2" --timeout="$3" && return
  kubectl -n "$1" get pods -l "app.kubernetes.io/name=${2#*/}" -o wide >&2; kubectl -n "$1" logs "$2" --all-containers --tail=30 >&2 || true
  return 1
}

for step in $steps; do echo "== $step ($sha${flag:+, rehearsal})"; [ "$step" = cluster ] || api; case $step in
cluster)
  mkdir -p "$K/data"
  k3d cluster get nexusmart >/dev/null 2>&1 || k3d cluster create --config "$C/k3d.yaml" --volume "$K/data:/var/lib/rancher/k3s/storage@server:0"
  (umask 077; k3d kubeconfig get nexusmart > "$K/kubeconfig.new"); mv "$K/kubeconfig.new" "$K/kubeconfig" ;;   # its certificate lasts a year
images)
  # One image at a time through a pipe: `k3d image import` writes all of them to the shared disk at once, and stalls everything else on it.
  remote=${SSH:+yes}; [ -z "$remote" ] || docker start nexusmart-lan >/dev/null || remote=no
  for s in $APPS aiops telegram-relay; do
    i="nexusmart-prod-$s:$(tag "$s")"; rc=0; has="crictl inspecti -q docker.io/library/$i"; docker tag "nexusmart-prod-$s:latest" "$i"
    docker exec $NODE $has >/dev/null 2>&1 || docker save "$i" | docker exec -i $NODE ctr -n k8s.io images import - >/dev/null || rc=$?
    case $remote:$s in yes:aiops|yes:telegram-relay) ;; yes:*)
      n2 docker exec nexusmart-agent $has >/dev/null 2>&1 || docker save "$i" | n2 docker exec -i nexusmart-agent ctr -n k8s.io images import - >/dev/null || remote=no ;; esac
    docker rmi "$i" >/dev/null
    # Pods never pull these images, so a missing one must stop the deploy here.
    if [ $rc != 0 ] || ! docker exec $NODE $has >/dev/null; then echo "image $i is not on the node after the import" >&2; exit 1; fi
  done
  # Without the new images no new pod may go to the second machine.
  case $remote in
    yes) kubectl uncordon nexusmart-node2 >/dev/null || true ;;
    no) echo "the second machine did not get the images: all pods stay on this one" >&2; kubectl cordon nexusmart-node2 >/dev/null || true ;;
  esac ;;
secrets)
  for n in $APP monitoring; do kubectl get namespace $n >/dev/null 2>&1 || kubectl create namespace $n; done
  [ -s "$K/aiops-token" ] || (umask 077; openssl rand -hex 32 > "$K/aiops-token")
  docker compose --profile obs config --format json | AIOPS_API_TOKEN=$(cat "$K/aiops-token") python3 "$C/gen_secrets.py" $flag | apply ;;
infra)
  cm $APP otel-collector-config --from-literal=otel-collector-config.yaml="$(sed 's/endpoint: tempo:4317/endpoint: tempo.monitoring:4317/' "$REPO/infra/otel-collector-config.yaml")"
  v=(-e "s/CONFIG-otel-collector/$(versions $APP cm/otel-collector-config)/")
  for s in postgres search-postgres meilisearch redis seaweedfs; do v+=(-e "s/CONFIG-$s/$(versions $APP "secret/nexusmart-$s-secret")/"); done
  sed "${v[@]}" "$C/infra.yaml" | kubectl apply -f -
  for s in $APPS; do printf '{"apiVersion": "v1", "kind": "Service", "metadata": {"name": "%s-pods"}, "spec": {"clusterIP": "None", "selector": {"app.kubernetes.io/name": "%s"}}}\n' "$s" "$s"; done | kubectl -n $APP apply -f -
  for s in postgres search-postgres meilisearch redis nats mailpit seaweedfs otel-collector; do ready $APP "sts/$s" 600s; done
  # A second machine that dies leaves its connections open, with their locks: Postgres drops them after 90 seconds, not after 2 hours.
  for s in postgres search-postgres; do
    kubectl -n $APP exec $s-0 -- sh -c 'psql -U "$POSTGRES_USER" -d postgres -Xqc "alter system set tcp_keepalives_idle=60" -c "alter system set tcp_keepalives_interval=10" -c "alter system set tcp_keepalives_count=3" -c "select pg_reload_conf()"' >/dev/null
  done ;;
apps)
  # A deploy that was killed leaves its release "pending", and helm refuses to upgrade that.
  for r in $(helm -n $APP list --pending -q); do helm -n $APP rollback "$r" >/dev/null || helm -n $APP uninstall "$r"; done
  before=$(kubectl -n $APP get deploy -o jsonpath='{range .items[*]}{.spec.template.spec.containers[0].image}{"\n"}{end}')
  # A rollout is slow for a moment: without this window aiops would restart services in the middle of a deploy. It also mutes their alerts.
  for s in $APPS; do aiops_post maintenance "{\"service\":\"$s\",\"reason\":\"deploy $sha\",\"duration_minutes\":6}" || break; done
  for s in $APPS; do if [ -f "$C/values-$s.yaml" ]; then helm_up "$s" $APP -f "$C/values-$s.yaml"; else helm_up "$s" $APP; fi; done
  # provision-prod.sh sends mail to Mailpit and turns real SMS off for a moment; when it was killed these are still set.
  kubectl -n $APP set env deploy/notification SMTP_HOST- SMTP_PORT- SMTP_USERNAME- SMTP_PASSWORD- SMS_MODE- >/dev/null
  # aiops relates an incident to the releases just before it.
  for s in $APPS; do
    i="docker.io/library/nexusmart-prod-$s:$(tag "$s")"; if grep -qxF "$i" <<<"$before"; then continue; fi
    aiops_post deploys "{\"service\":\"$s\",\"version\":\"$sha\",\"image\":\"$i\",\"commit\":\"$sha\"}" || break
  done
  for s in $APPS; do ready $APP "deploy/$s" 300s; done ;;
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
  # Public Prometheus and Grafana pages: user nexusmart, password in this file. The salt is fixed so that a deploy does not restart the pod.
  [ -s "$K/prometheus-password" ] || (umask 077; openssl rand -hex 16 > "$K/prometheus-password")
  # The cookie of the Grafana page comes from the password, so a new password also ends every open visit.
  gate=$({ printf 'grafana-cookie:'; cat "$K/prometheus-password"; } | openssl dgst -sha256 -r | cut -c1-32)
  kubectl -n monitoring create secret generic prometheus-public --dry-run=client -o yaml \
    --from-file=htpasswd=<(printf 'nexusmart:%s\n' "$(openssl passwd -6 -salt nexusmart -stdin < "$K/prometheus-password")") \
    --from-file=cookie.conf=<(printf 'map $cookie_nexusmart_gate $gate_realm { default "NexusMart monitoring"; %s off; }\nmap $cookie_nexusmart_gate $gate_set_cookie { default "nexusmart_gate=%s; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax"; %s ""; }\n' "$gate" "$gate" "$gate") | apply
  # Read-only database login of sql-exporter. The password only travels through stdin. When this fails, metrics are missing but the deploy goes on.
  [ -s "$K/metrics-db-password" ] || (umask 077; openssl rand -hex 16 > "$K/metrics-db-password")
  { printf '%s\n' "\\set password '$(cat "$K/metrics-db-password")'"; cat "$O/sql-exporter/grants.sql"; } \
    | kubectl -n $APP exec -i postgres-0 -- sh -c 'psql -U "$POSTGRES_USER" -d postgres -Xq' \
    || echo "sql-exporter: the database login is not complete, metrics will be missing" >&2
  tr -d '\n' < "$K/metrics-db-password" | kubectl -n monitoring create secret generic sql-exporter --from-file=PGPASSWORD=/dev/stdin --dry-run=client -o yaml | apply
  cm monitoring sql-exporter --from-file="$O/sql-exporter/sql_exporter.yml"
  relay=$(tag telegram-relay)
  sed "s#nexusmart-prod-telegram-relay:SHA#nexusmart-prod-telegram-relay:$relay#" "$C/monitoring.yaml" | kubectl apply -f -
  stamp monitoring deploy/prometheus cm/prometheus-config cm/prometheus-rules
  stamp monitoring deploy/prometheus-public cm/prometheus-public secret/prometheus-public
  stamp monitoring deploy/alertmanager cm/alertmanager-config secret/nexusmart-aiops-secret
  stamp monitoring deploy/telegram-relay secret/nexusmart-telegram-relay-secret
  stamp monitoring deploy/loki cm/loki-config
  stamp monitoring deploy/tempo cm/tempo-config
  stamp monitoring deploy/grafana cm/grafana-datasources cm/grafana-providers cm/grafana-dashboards secret/nexusmart-grafana-secret
  stamp monitoring deploy/sql-exporter cm/sql-exporter secret/sql-exporter
  stamp monitoring ds/promtail cm/promtail-config
  helm_up aiops monitoring -f "$C/values-aiops.yaml"
  for s in prometheus prometheus-public alertmanager telegram-relay loki tempo grafana kube-state-metrics sql-exporter aiops; do ready monitoring "deploy/$s" 600s; done
  for s in promtail node-exporter; do ready monitoring "ds/$s" 120s || kubectl get nodes --no-headers | grep -q NotReady; done ;;   # the second machine may be off
tunnel)
  if [ -n "$flag" ]; then echo "the tunnel carries public traffic: not available in a rehearsal" >&2; exit 2; fi
  # The directory belongs to uid 1001 (mode 700), so a container reads it. The files go straight into the Secret.
  docker run --rm --user 1001:1001 -v "${TUNNEL_DIR:-$HOME/nexusmart-prod/cloudflared}:/c:ro" alpine:3.20 sh -euc '
    cd /c; test -s config.yml
    printf "apiVersion: v1\nkind: Secret\nmetadata: {name: cloudflared, namespace: nexusmart-production}\ndata:\n"
    for f in *; do printf "  \"%s\": %s\n" "$f" "$(base64 -w0 "$f")"; done' | apply
  kubectl apply -f "$C/tunnel.yaml"
  stamp $APP deploy/cloudflared secret/cloudflared
  ready $APP deploy/cloudflared 120s ;;
prune)
  # Drops images no container uses. Works by image id: removing single tags could take an image a running service shares.
  # The pause image is in every pod but in no container; without the pin, new pods would depend on Docker Hub.
  docker exec $NODE sh -ec 'for i in $(ctr -n k8s.io images ls -q | grep mirrored-pause); do ctr -n k8s.io images label "$i" io.cri-containerd.pinned=pinned >/dev/null; done; crictl rmi --prune >/dev/null'
  [ -z "${SSH:-}" ] || n2 docker exec nexusmart-agent crictl rmi --prune >/dev/null || echo "old images stay on the second machine" >&2 ;;
node2)
  # Joins the second machine. The first run restarts k3s, and the site is away for some minutes. Later runs only start what is not running.
  : "${SSH:?no $K/node2.env, see README.md}"
  ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' $NODE)
  # This token only admits agents; the token of the server would give the other machine the whole cluster.
  [ -s "$K/agent-token" ] || (umask 077; openssl rand -hex 32 > "$K/agent-token")
  # advertise-address: pods on this machine must reach the API without the LAN, whose address may change.
  want="node-external-ip: $LAN
tls-san: [$LAN]
advertise-address: $ip
flannel-backend: wireguard-native
flannel-external-ip: true
agent-token: $(cat "$K/agent-token")"
  if [ "$(docker exec $NODE cat /etc/rancher/k3s/config.yaml 2>/dev/null)" != "$want" ]; then
    docker exec -i $NODE sh -c 'umask 077; cat > /etc/rancher/k3s/config.yaml' <<<"$want"
    docker restart -t 180 $NODE >/dev/null; api
  fi
  # The LAN ports are in a container of their own, so the cluster also starts when this machine has another address. The fixed address keeps $ip free for k3s.
  docker start nexusmart-lan >/dev/null 2>&1 || docker run -d --name nexusmart-lan --network k3d-nexusmart --ip "${ip%.*}.250" --memory 64m --restart unless-stopped \
    -p "$LAN:6443:6443" -p "$LAN:10250:10250" -p "$LAN:51820:51820/udp" --entrypoint sh nginxinc/nginx-unprivileged:1.30-alpine -c "
      echo 'worker_processes 1; pid /tmp/n.pid; error_log stderr error; events {} stream { proxy_connect_timeout 3s; proxy_timeout 1h;
        server { listen 6443; proxy_pass $ip:6443; } server { listen 10250; proxy_pass $ip:10250; } server { listen 51820 udp; proxy_pass $ip:51820; } }' > /tmp/n.conf
      exec nginx -c /tmp/n.conf -g 'daemon off;'" >/dev/null
  { printf "export K3S_TOKEN='%s' LAN='%s' SERVER='%s' ME='%s'\n" "$(cat "$K/agent-token")" "$LAN" "$ip" "$ME"; cat "$C/node2-agent.sh"; } | n2 bash -s
  timeout 180 sh -c 'until kubectl get node nexusmart-node2 >/dev/null 2>&1; do sleep 2; done'
  kubectl wait --for=condition=Ready node/nexusmart-node2 --timeout=180s ;;
*) echo "unknown step: $step" >&2; exit 2 ;;
esac; done
