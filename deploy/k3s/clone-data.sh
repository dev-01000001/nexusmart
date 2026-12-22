#!/usr/bin/env bash
# Copies the data of the compose stack into the directory the k3s cluster mounts, REPLACING what is there.
#   clone-data.sh hot    compose keeps running: pg_basebackup for Postgres, live copy of media and Meilisearch,
#                        empty Redis and NATS. For rehearsals only.
#   clone-data.sh cold   compose is stopped: exact copy of every volume. For the real cutover.
set -euo pipefail
mode="${1:-}"; case "$mode" in hot|cold) ;; *) echo "usage: clone-data.sh hot|cold" >&2; exit 2 ;; esac
K="${K3S_STATE:-$HOME/nexusmart-prod/k3s}"; export KUBECONFIG="$K/kubeconfig"
P="${COMPOSE_PROJECT:-nexusmart-prod}"
VOLS="postgres:postgres_data search-postgres:search_postgres_data meilisearch:meilisearch_v1_58_data redis:redis_data nats:nats_data seaweedfs:seaweedfs_data"

# Both guards read into a variable first: a failing kubectl or docker must stop the script, not look like "nothing is running".
running=$(kubectl -n nexusmart-production get pods -l '!pod-template-hash' -o name)
if [ -n "$running" ]; then echo "stateful pods still run on k3s; scale the StatefulSets to 0 first:" $running >&2; exit 1; fi
if [ "$mode" = cold ]; then
  up=$(docker ps --filter "label=com.docker.compose.project=$P" --format '{{.Label "com.docker.compose.service"}}')
  up=$(grep -vx cloudflared <<<"$up" || true)
  if [ -n "$up" ]; then echo "compose project $P still runs, a cold copy would be inconsistent:" $up >&2; exit 1; fi
fi
for v in $VOLS; do docker volume inspect "${P}_${v#*:}" >/dev/null; done

wipe() { docker run --rm -v "$K/data:/d" alpine:3.20 sh -c "rm -rf /d/$1 && mkdir -p /d/$1"; }
copy() { wipe "$1"; docker run --rm -v "${P}_$2:/from:ro" -v "$K/data/$1:/to" alpine:3.20 cp -a /from/. /to/; }
base() { # <service> <uid:gid of postgres in its image>
  wipe "$1"
  docker exec "$P-$1-1" sh -c 'pg_basebackup -h /var/run/postgresql -U "$POSTGRES_USER" -D - -Ft -X fetch --checkpoint=fast' \
    | docker run --rm -i -v "$K/data/$1:/to" alpine:3.20 sh -c "tar -xf - -C /to && chown -R $2 /to && chmod 700 /to"
}
if [ "$mode" = cold ]; then
  for v in $VOLS; do copy "${v%%:*}" "${v#*:}"; done
else
  base postgres 70:70; base search-postgres 999:999
  copy meilisearch meilisearch_v1_58_data; copy seaweedfs seaweedfs_data
  wipe redis; wipe nats
fi
docker run --rm -v "$K/data:/d:ro" alpine:3.20 sh -c 'du -sh /d/*'
