#!/usr/bin/env bash
# Acceptance check of the k3s deployment through its 127.0.0.1 ports, without the public domain. Exits non-zero on any failure.
#   SITE  root domain (default nexusmartai.store)      SHOP  a published shop slug (default saigon-basics)
set -uo pipefail
export KUBECONFIG="${K3S_STATE:-$HOME/nexusmart-prod/k3s}/kubeconfig"
SITE="${SITE:-nexusmartai.store}"; SHOP="${SHOP:-saigon-basics}"; fail=0
check() { if [ "$2" -ge "$3" ] 2>/dev/null; then echo "ok    $1: $2"; else echo "FAIL  $1: ${2:-no answer}, need at least $3"; fail=1; fi; }
http() { local n=$1 c; shift; c=$(curl -s -o /dev/null -m 20 -w '%{http_code}' "$@"); if [ "$c" = 200 ]; then echo "ok    $n"; else echo "FAIL  $n: HTTP $c"; fail=1; fi; }
rows() { kubectl -n nexusmart-production exec postgres-0 -- sh -c "psql -U \"\$POSTGRES_USER\" -d $1 -XAtc 'select count(*) from $2'" 2>/dev/null; }
prom() { curl -sG -m 10 http://127.0.0.1:9090/api/v1/query --data-urlencode "query=$1" | python3 -I -c 'import json,sys; r=json.load(sys.stdin)["data"]["result"]; print(r[0]["value"][1] if r else 0)' 2>/dev/null; }
count() { kubectl get --raw "/api/v1/namespaces/monitoring/services/$1" 2>/dev/null | python3 -I -c 'import json,sys; print(len(json.load(sys.stdin).get(sys.argv[1]) or []))' "$2" 2>/dev/null; }

http "web home page" -H "Host: $SITE" http://127.0.0.1:3300/
http "web shop $SHOP" -H "Host: $SHOP.$SITE" http://127.0.0.1:3300/
http "gateway readiness" http://127.0.0.1:28080/readyz
http "gateway categories" http://127.0.0.1:28080/api/v1/categories
check "users" "$(rows user_db users)" 1
check "products" "$(rows product_db products)" 1
check "services up in Prometheus" "$(prom 'count(up{job="nexusmart-services"}==1)')" 14
check "containers with CPU/memory metrics" "$(prom 'count(count by (service)(container_memory_working_set_bytes{service!=""}))')" 20
check "containers with logs in Loki" "$(count 'loki:3100/proxy/loki/api/v1/label/service/values' data)" 15
check "recent traces in Tempo" "$(count 'tempo:3200/proxy/api/search?limit=5' traces)" 1
http "Alertmanager" http://127.0.0.1:9093/-/ready
http "Grafana" http://127.0.0.1:3400/api/health
http "aiops readiness" http://127.0.0.1:8092/readyz
pods=$(kubectl get pods -A --no-headers) || fail=1
bad=$(awk '{split($3,a,"/")} $4!="Completed" && ($4!="Running" || a[1]!=a[2])' <<<"$pods")
if [ -z "$bad" ]; then echo "ok    all pods ready"; else echo "FAIL  pods not ready:"; echo "$bad"; fail=1; fi
exit $fail
