# Single-node k3s deployment

Runs all 14 services, their datastores and the full monitoring stack (Prometheus, Alertmanager, telegram-relay, Loki, Promtail, Tempo, Grafana, aiops) on one machine: k3s in Docker through k3d (ADR-0008). It reuses the charts in `deploy/helm`, the configuration in `deploy/observability`, and the `.env` and images of a compose checkout, so pods get the same environment as the compose containers.

**Status:** runs next to the compose production. Public traffic, `auto-deploy.sh`, the nightly backup and the health check still use compose.

## Commands

Needs `docker`, `k3d` 5.9.0, `kubectl` and `helm` 4 in `PATH`, and the images `nexusmart-prod-<service>:latest` (including `aiops` and `telegram-relay` from the `obs` profile).

```bash
export COMPOSE_DIR=~/nexusmart-prod/src      # checkout with .env
deploy/k3s/up.sh cluster                     # create the cluster and its kubeconfig
deploy/k3s/clone-data.sh hot                 # copy of the live data, compose keeps running
deploy/k3s/up.sh --rehearsal                 # everything; no real email, no real LLM calls
deploy/k3s/verify.sh                         # acceptance check
KUBECONFIG=~/nexusmart-prod/k3s/kubeconfig kubectl get pods -A
k3d cluster delete nexusmart                 # remove it; the data directory stays
```

`up.sh` can run single steps, for example `up.sh --rehearsal images apps`. Keep passing `--rehearsal` until the cutover: without it the `secrets` step enables real email and real LLM calls.

State lives outside the repository in `~/nexusmart-prod/k3s` (`K3S_STATE`): `kubeconfig`, `aiops-token` and `data/`.

## Ports (127.0.0.1 only)

| Port | Service |
|---|---|
| 3300 | web (send a `Host` header) |
| 28080 | gateway |
| 3400 | Grafana |
| 9090 | Prometheus |
| 9093 | Alertmanager |
| 8092 | aiops |

## Safety

- aiops runs with `LLM_MODE=mock`, dry-run on and auto-remediation off (ADR-0007). Its role can only get and patch the stateless Deployments.
- Telegram alerts stay in mock mode until `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are set in `.env`.
- Secrets are piped from `docker compose config` into `kubectl`; nothing is written to disk except the random aiops token.
- `clone-data.sh` replaces the k3s data. It refuses to run while the k3s datastores are up, and `cold` also refuses while compose is up.

## Cutover (not done yet, needs the project owner's approval)

1. Create `~/nexusmart-prod/FREEZE` to pause auto-deploy, and take a backup.
2. Stop compose. Scale the k3s StatefulSets to 0 and run `clone-data.sh cold`.
3. Run `up.sh` without `--rehearsal`, restart the Deployments, then run `verify.sh`.
4. Point cloudflared at k3s. Move deploy, backup and health check to k3s before removing `FREEZE`.

To go back before step 4, start compose again: its volumes are not modified.
