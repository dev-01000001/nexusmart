# NexusMart Chaos Engineering Harness (`tools/chaos/`)

Controlled fault-injection suite and AIOps measurement harness implementing `docs/spec.md` (`UC-OPS08`) across both Docker Compose (`--runtime docker`) and Kubernetes staging (`--runtime k8s`).

Container names in Docker mode follow `COMPOSE_PROJECT_NAME` (default `nexusmart`, e.g. `nexusmart-order-1`). Kubernetes mode targets `--k8s-namespace` (default `nexusmart-staging`).

## Scenarios

| # | Scenario | Docker Target (`<project>=nexusmart`) | K8s Staging Target (`--runtime k8s`) | Expected Root Cause | Idempotent Cleanup |
|---|---|---|---|---|---|
| 1 | `slow-payment` | `nexusmart-payment-1` (`:8086`) — `tc netem` or `docker pause`/`unpause` pulse | `kubectl debug --profile=netadmin` `tc netem` on `payment` Pod (fails clearly if `NET_ADMIN` ephemeral containers are unsupported) | `payment` (`latency_degradation`) | Remove netem qdisc + unpause (Docker) + verify `/readyz == 200` |
| 2 | `stop-order` | `nexusmart-order-1` (`:8085`) — `docker stop` | `kubectl delete pod -l app.kubernetes.io/name=order` | `order` (`service_unavailable`) | Start container / wait Deployment rollout + verify `/healthz == 200` |
| 3 | `promotion-db-error` | `promotion_db` in `nexusmart-postgres-1` (`ALLOW_CONNECTIONS false`) | `kubectl exec pod/nexusmart-postgres-1 -- psql ...` (CNPG default, override via `--k8s-postgres-pod`) | `promotion` (`database_error`) | `ALTER DATABASE promotion_db WITH ALLOW_CONNECTIONS true` + verify `/readyz == 200` |
| 4 | `nats-outage` | `nexusmart-nats-1` (`:8222`) — `docker stop` | `kubectl delete pod -l app.kubernetes.io/name=nats` | `nats` (`message_broker_outage`) | Start container / wait rollout + verify NATS `/healthz` & `promotion /readyz` |
| 5 | `search-high-cpu` | `nexusmart-search-1` or `e-test-search` stand-in (`--cpus=1.5`) | Non-root bounded CPU stress Pod `e-test-search` in `nexusmart-staging` | `search` (`cpu_saturation`) | Kill PIDs or remove stand-in container / delete stress Pod |
| 6 | `memory-pressure` | Bounded tmpfs stand-in `e-test-memory` (`--memory=640m`, TTL 180s) | Non-root bounded Memory `emptyDir` stress Pod `e-test-memory` in `nexusmart-staging` | `cart` (`memory_pressure`) | Remove stand-in container / `kubectl delete pod e-test-memory` |

## Production Safety Guard

`run_chaos.py` refuses to execute (exit `3`) whenever any of the following indicates production, unless `--allow-production` is explicitly passed:
- `APP_ENV=production` or `prod`
- `COMPOSE_PROJECT_NAME` / `--compose-project` containing `prod` or `production`
- Active Kubernetes context (`--kube-context`, `KUBE_CONTEXT`, or `KUBECONFIG`) containing `prod` or `production`
- Target `--k8s-namespace` / `K8S_NAMESPACE` containing `prod` or `production`

## Stack Lock Coordination (`.runs/stack.lock`)

Before mutating the shared stack, `run_chaos.py` atomically acquires `.runs/stack.lock` (`O_CREAT | O_EXCL`). If another process holds the lock, it logs the holder and polls every 5s up to `--lock-timeout` (default `600s`). The lock is **only** released by the process that acquired it, including on `SIGINT` / `SIGTERM`.

## Usage

### Safe Dry-Run (touches zero Docker containers or Kubernetes pods)

```bash
python3 tools/chaos/run_chaos.py --dry-run \
  --lock-file /tmp/e-chaos-dryrun.lock \
  --output /tmp/e-chaos-dryrun.json

# Kubernetes staging dry-run:
python3 tools/chaos/run_chaos.py --runtime k8s --k8s-namespace nexusmart-staging --dry-run \
  --no-lock --output /tmp/e-chaos-k8s-dryrun.json
```

### Single Scenario

```bash
# Docker Compose
python3 tools/chaos/run_chaos.py --scenario slow-payment
./tools/chaos/run.sh --scenario promotion-db-error

# Kubernetes staging
python3 tools/chaos/run_chaos.py --runtime k8s --k8s-namespace nexusmart-staging --scenario stop-order
python3 tools/chaos/run_chaos.py --runtime k8s --k8s-namespace nexusmart-staging --scenario memory-pressure
```

### Full 6-Scenario Suite (UC-OPS08 gate)

```bash
python3 tools/chaos/run_chaos.py \
  --output .runs/chaos-results.json \
  --cooldown 25 \
  --detect-timeout 120
```

Useful flags:
- `--runtime docker|k8s` — target Docker Compose (default) or Kubernetes staging.
- `--k8s-namespace <ns>` — target K8s namespace when `--runtime k8s` (default: `nexusmart-staging`).
- `--k8s-postgres-pod <pod>` — target Postgres Pod / resource when `--runtime k8s` (default: `$K8S_POSTGRES_POD` or CNPG `nexusmart-postgres-1`).
- `--scenario <name>` (repeatable or comma-separated) — run specific scenario(s).
- `--trigger-scan` — trigger `POST /api/v1/scan` on every poll (default: off; measures natural background detection).
- `--lock-file <path>` / `--lock-timeout <secs>` — configure `.runs/stack.lock` path and wait timeout.
- `--output <path>` — JSON report path (also writes sibling `.md` table and prints Markdown to stdout).
- `--aiops-url`, `--gateway-url`, `--payment-url`, `--promotion-url`, `--order-url`, `--nats-monitor-url` — override endpoint URLs.

## Pass Gate (`UC-OPS08`)

- Every scenario detected in `< 120s` (measured from `fault_started_at` to AIOps incident appearance).
- Correct root cause predicted in `>= 4/5` scenarios (`>= 5/6` for full 6-scenario suite).
- All injected faults cleanly restored and verified healthy (`exit 0` on PASS, `exit 2` on gate FAIL, `exit 3` on production guard block, `exit 130` on interrupt after cleanup).

## Unit Tests

```bash
python3 -I -m unittest discover -s tools/chaos -v
```
