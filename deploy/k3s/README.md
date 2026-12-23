# k3s deployment (production)

Runs all 14 services, their datastores, the full monitoring stack (Prometheus with node-exporter, kube-state-metrics and sql-exporter, Alertmanager, telegram-relay, Loki, Promtail, Tempo, Grafana, aiops) and the Cloudflare tunnel on one machine: k3s in Docker through k3d (ADR-0008). It reuses the charts in `deploy/helm` and the configuration in `deploy/observability`. Images are still built with `docker compose build`, and pods get the environment that `docker compose config` computes from `.env`.

nexusmartai.store runs on this since 2026-12-22. Docker Compose is only used for building there, and for local development.

## Everyday use on the production machine

```bash
export KUBECONFIG=~/nexusmart-prod/k3s/kubeconfig
kubectl get pods -A
kubectl -n nexusmart-production logs deploy/order -f
bash ~/nexusmart-prod/src/deploy/k3s/verify.sh        # acceptance check
flock ~/nexusmart-prod/.deploy.lock ~/nexusmart-prod/deploy.sh <commit>   # deploy or roll back by hand
```

- Pushing `main` deploys: cron runs `~/nexusmart-prod/auto-deploy.sh`, which backs up the databases and calls `deploy.sh`. That script builds, runs `up.sh`, and returns to the previous commit when the new pods do not become ready or `verify.sh app` fails. Old pods keep serving until the new ones are ready.
- After changing `.env`, take the lock and run `COMPOSE_DIR=~/nexusmart-prod/src up.sh secrets infra apps monitoring`: only workloads whose Secret changed restart.
- State lives in `~/nexusmart-prod/k3s` (`K3S_STATE`): `kubeconfig`, `aiops-token` and `data/`. **`data/` is the production data**; it survives `k3d cluster delete nexusmart`, and `up.sh` rebuilds the rest.
- The nightly backup and the health check run from cron on the host (`tools/backup`, `tools/healthcheck`).

## Ports (127.0.0.1 only)

| Port | Service |
|---|---|
| 3300 | web (send a `Host` header) |
| 28080 | gateway |
| 3400 | Grafana |
| 9090 | Prometheus |
| 9093 | Alertmanager |
| 8092 | aiops |

Public traffic only enters through the `cloudflared` pod (`tunnel.yaml`).

## Second machine

Every service of the shop runs one pod on each machine (`web`: three on the main machine and one on the second). Rendering pages needs far more CPU than the other services do, and `nexusmart-node2` is slower and shared: measured on 2026-12-23 while its CPU was full with other work, a calm page took 93 ms there and 40 ms on the main machine, but under 30 pages/s the slowest twentieth took over 2 s. The databases, NATS, Redis, the tunnel, `aiops` and the monitoring stay on the main machine. The services call each other through the `<service>-pods` names and take the pods in turn. When `nexusmart-node2` stops without warning, requests on their way to it fail for about a minute; then the main machine takes over.

1. On the main machine, write `~/nexusmart-prod/k3s/node2.env`: `LAN` (its own LAN address), `ME` (address of the second machine), `SSH` (`user@address`, a member of the `docker` group there) and `PASSWORD_FILE`. Connect once with `ssh` to accept the host key.
2. Create `~/nexusmart-prod/FREEZE`, wait until no deploy runs, and run `up.sh node2`. The first run restarts k3s: the site is away for some minutes. Then remove `FREEZE`.

- The machines need TCP 6443 and 10250 and UDP 51820 between them. Pod traffic goes through WireGuard.
- On the second machine everything is in the container `nexusmart-agent` (at most 4 CPUs and 6 GB) and three volumes `nexusmart-agent-*`. On the main machine the container `nexusmart-lan` holds the LAN ports.
- A deploy copies the images over SSH. When that fails, it cordons the node and goes on with one machine.
- Reserve both addresses in the router. When `LAN` changes, only the second machine drops out; correct `node2.env`, remove `nexusmart-lan` and `nexusmart-agent`, and run `up.sh node2` again (with a restart).
- After `k3d cluster delete`, run `up.sh node2` again.
- To remove the machine: `kubectl drain nexusmart-node2 --ignore-daemonsets --delete-emptydir-data`, `kubectl delete node nexusmart-node2`, delete `node2.env`, and remove the container and volumes there.

## Lens from another computer

```bash
scp <user>@<server>:nexusmart-prod/k3s/kubeconfig ~/.kube/nexusmart.yaml && chmod 600 ~/.kube/nexusmart.yaml
ssh -N -L 6550:127.0.0.1:6550 <user>@<server>        # keep it open while using Lens
```

Lens finds Prometheus by itself. If it shows no metrics, set the cluster's Metrics settings to `Helm` and `monitoring/prometheus:9090`. The kubeconfig is cluster admin on production.

## Safety

- aiops follows `.env`: `LLM_MODE` (real analyses), `AIOPS_DRY_RUN` and `AIOPS_AUTO_REMEDIATE` (acts on its own). It can only restart a stateless Deployment or scale it to 2-10 pods, at most `AIOPS_MAX_ACTIONS_PER_HOUR` times per service. To stop it: `AIOPS_AUTO_REMEDIATE=false`, then `up.sh secrets monitoring`.
- A rollout opens a 6-minute maintenance window in aiops: no incidents, actions or Telegram alerts for the shop services in that time.
- Telegram alerts stay in mock mode until `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are set in `.env`.
- `https://prometheus.<domain>` and `https://grafana.<domain>` are public behind one password: user `nexusmart`, password in `~/nexusmart-prod/k3s/prometheus-password`. Grafana asks for it once per browser and then uses a cookie for 30 days. The routes are in the tunnel's `config.yml`, above the wildcard: `service: http://prometheus-public.monitoring:8080`. Behind that password every visitor of Grafana is a Viewer; editing needs the Grafana admin login.
- Secrets are piped into `kubectl`; nothing is written to disk except the random aiops token, the Prometheus password and the database password of sql-exporter.
- `sql-exporter` reads the numbers per shop and about Postgres every 30-60 s with the login `nexusmart_metrics`: read-only, 5 s per query, and only the columns granted in `deploy/observability/sql-exporter/grants.sql`. `up.sh monitoring` renews the login and its grants. A query that needs a new column needs it in `grants.sql` too; a missing table or column only loses its own metrics (`scrape_errors_total` in Prometheus). Check both with `deploy/observability/sql-exporter/test.sh`.
- One Postgres instance per database group, no point-in-time recovery: a restore goes back to the last backup.

## New machine or rehearsal

Needs `docker`, `k3d` 5.9.0, `kubectl` and `helm` 4 in `PATH`, and the images `nexusmart-prod-<service>:latest` (including `aiops` and `telegram-relay` from the `obs` profile).

```bash
export COMPOSE_DIR=~/nexusmart-prod/src      # checkout with .env
deploy/k3s/up.sh cluster                     # create the cluster and its kubeconfig
deploy/k3s/clone-data.sh hot                 # copy the data of a running compose stack (cold: of a stopped one)
deploy/k3s/up.sh --rehearsal                 # no real email, no real LLM calls, no tunnel
deploy/k3s/verify.sh
```

Without `--rehearsal`, `up.sh` uses the real email and LLM settings and starts the tunnel. Never do that while another copy of the shop uses the same tunnel: Cloudflare splits the traffic between them.
`clone-data.sh` replaces the k3s data and refuses to run while the k3s datastores are up.
