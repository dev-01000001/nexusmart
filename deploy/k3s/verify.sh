#!/usr/bin/env bash
# Acceptance check of the k3s deployment through its 127.0.0.1 ports; only the public Prometheus and Grafana checks use the domain. Exits non-zero on any failure.
#   verify.sh        everything
#   verify.sh app    only the shop itself (deploy.sh rolls back when this fails)
#   SITE  root domain (default nexusmartai.store)      SHOP  a published shop slug (default saigon-basics)
set -uo pipefail
export KUBECONFIG="${K3S_STATE:-$HOME/nexusmart-prod/k3s}/kubeconfig"
SITE="${SITE:-nexusmartai.store}"; SHOP="${SHOP:-saigon-basics}"; fail=0
check() { if [ "$2" -ge "$3" ] 2>/dev/null; then echo "ok    $1: $2"; else echo "FAIL  $1: ${2:-no answer}, need at least $3"; fail=1; fi; }
# A pod is ready a moment before its port answers on the host.
CURL=(curl -s -m 20 --retry 10 --retry-delay 3 --retry-max-time 90 --retry-all-errors)
http() { local n=$1 c; shift; c=$("${CURL[@]}" -o /dev/null -w '%{http_code}' "$@"); if [ "$c" = 200 ]; then echo "ok    $n"; else echo "FAIL  $n: HTTP $c"; fail=1; fi; }
rows() { kubectl -n nexusmart-production exec postgres-0 -- sh -c "psql -U \"\$POSTGRES_USER\" -d $1 -XAtc 'select count(*) from $2'" 2>/dev/null; }
prom() { curl -sG -m 10 http://127.0.0.1:9090/api/v1/query --data-urlencode "query=$1" | python3 -I -c 'import json,sys; r=json.load(sys.stdin)["data"]["result"]; print(r[0]["value"][1] if r else 0)' 2>/dev/null; }
count() { kubectl get --raw "/api/v1/namespaces/monitoring/services/$1" 2>/dev/null | python3 -I -c 'import json,sys; print(len(json.load(sys.stdin).get(sys.argv[1]) or []))' "$2" 2>/dev/null; }

http "web home page" -H "Host: $SITE" http://127.0.0.1:3300/
http "web shop $SHOP" -H "Host: $SHOP.$SITE" http://127.0.0.1:3300/
http "gateway readiness" http://127.0.0.1:28080/readyz
http "gateway categories" http://127.0.0.1:28080/api/v1/categories
src=$("${CURL[@]}" -H "Host: $SITE" http://127.0.0.1:3300/api/site-templates | python3 -I -c 'import json,sys; print(json.load(sys.stdin).get("source"))' 2>/dev/null)
if [ "$src" = gateway ]; then echo "ok    web -> gateway -> user"; else echo "FAIL  web -> gateway -> user: source=${src:-none}"; fail=1; fi
if kubectl -n nexusmart-production exec deploy/assistant -- sh -c 'for i in 1 2 3 4 5 6; do wget -qO /dev/null -T 5 http://gateway:8080/healthz && exit 0; sleep 3; done; exit 1' 2>/dev/null; then echo "ok    assistant -> gateway"; else echo "FAIL  assistant -> gateway"; fail=1; fi
check "users" "$(rows user_db users)" 1
check "products" "$(rows product_db products)" 1
if [ "${1:-}" = app ]; then exit $fail; fi
for u in prometheus.$SITE/api/v1/query?query=up grafana.$SITE/api/health; do
  c=$("${CURL[@]}" -b nexusmart_gate=wrong -o /dev/null -w '%{http_code}' "https://$u")
  if [ "$c" = 401 ]; then echo "ok    public ${u%%.*} asks for a password"; else echo "FAIL  public ${u%%.*} without a password: HTTP $c, need 401"; fail=1; fi
done
check "services up in Prometheus" "$(prom 'count(count by (service)(up{job="nexusmart-services"}==1))')" 14
check "containers with CPU/memory metrics" "$(prom 'count(count by (service)(container_memory_working_set_bytes{service!=""}))')" 20
check "containers with limits in kube-state-metrics" "$(prom 'count(kube_pod_container_resource_limits{resource="memory"})')" 20
check "GiB free on the disk (node-exporter)" "$(prom 'floor(min(node_filesystem_avail_bytes{mountpoint="/"})/2^30)')" 10
check "pods with network metrics" "$(prom 'count(count by (pod)(container_network_receive_bytes_total))')" 20
check "database login of sql-exporter" "$(prom 'nexusmart_pg_up')" 1
check "shops with metrics from the databases" "$(prom 'count(nexusmart_shop_info)')" 1
check "containers with logs in Loki" "$(count 'loki:3100/proxy/loki/api/v1/label/service/values' data)" 15
check "recent traces in Tempo" "$(count 'tempo:3200/proxy/api/search?limit=5' traces)" 1
http "Alertmanager" http://127.0.0.1:9093/-/ready
http "Grafana" http://127.0.0.1:3400/api/health
http "aiops readiness" http://127.0.0.1:8092/readyz
if n=$(kubectl get nodes --no-headers) && ! grep -vw Ready <<<"$n"; then echo "ok    all machines ready: $(wc -l <<<"$n")"; else echo "FAIL  a machine is not ready"; fail=1; fi
if kubectl get node nexusmart-node2 >/dev/null 2>&1; then
  check "services with a pod on the second machine" "$(kubectl -n nexusmart-production get pods -l app.kubernetes.io/managed-by=Helm --field-selector spec.nodeName=nexusmart-node2,status.phase=Running --no-headers -L app.kubernetes.io/name | awk '{print $NF}' | sort -u | wc -l)" 13
fi
pods=$(kubectl get pods -A --no-headers) || fail=1
bad=$(awk '{split($3,a,"/")} $4!="Completed" && ($4!="Running" || a[1]!=a[2])' <<<"$pods")
if [ -z "$bad" ]; then echo "ok    all pods ready"; else echo "FAIL  pods not ready:"; echo "$bad"; fail=1; fi
exit $fail
