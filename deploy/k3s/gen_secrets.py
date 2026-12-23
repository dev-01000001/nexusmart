#!/usr/bin/env python3
"""Turn `docker compose config --format json` (stdin) into one Kubernetes Secret per service (stdout).

Pods get exactly the environment compose gives the containers: the charts load the Secret after their
ConfigMap, so these values win. The output holds secrets: pipe it into kubectl, never to a file or terminal.
  --rehearsal   run against a copy of the data: no real email or SMS, no real LLM calls.
"""
import base64
import json
import os
import sys

APP, MON = "nexusmart-production", "monitoring"
MON_SERVICES = {"aiops", "grafana", "telegram-relay"}
SKIP = {"cloudflared", "e2e", "e2e-web"}


def build(compose, aiops_token, rehearsal=False):
    if len(aiops_token) < 32:
        raise ValueError("AIOPS_API_TOKEN is too short")
    env = {
        name: {k: str(v) for k, v in (svc.get("environment") or {}).items() if v is not None}
        for name, svc in compose["services"].items()
        if name not in SKIP
    }

    # ponytail: trusts every pod in the cluster as a proxy; narrow it if unrelated workloads ever share the cluster.
    env["gateway"]["TRUSTED_PROXIES"] = "10.42.0.0/16"

    # The gRPC clients take the pods behind a name in turn. The names of the charts have one address, these (infra step of up.sh) one per pod.
    for values in env.values():
        values.update({k: v.replace(":", "-pods:") for k, v in values.items() if k.endswith("_GRPC_ADDR")})

    aiops = env["aiops"]
    if "@postgres:" not in aiops["AIOPS_DATABASE_URL"]:
        raise ValueError("AIOPS_DATABASE_URL no longer points at the postgres service")
    aiops.update({
        "AIOPS_DATABASE_URL": aiops["AIOPS_DATABASE_URL"].replace("@postgres:", f"@postgres.{APP}:"),
        "AIOPS_API_TOKEN": aiops_token,
        "AIOPS_ADAPTER": "kubernetes",
        "KUBE_NAMESPACE": APP,
        "KUBE_API_URL": "https://kubernetes.default.svc",
        "NATS_MONITOR_URL": f"http://nats.{APP}:8222/healthz",
        "OTEL_EXPORTER_OTLP_ENDPOINT": f"otel-collector.{APP}:4317",
    })

    if rehearsal:
        env["notification"].update({"SMTP_HOST": "mailpit", "SMTP_PORT": "1025", "SMTP_USERNAME": "", "SMTP_PASSWORD": "", "SMS_MODE": "mock"})
        env["assistant"]["LLM_MODE"] = "mock"
        aiops.update({"LLM_MODE": "mock", "AIOPS_DRY_RUN": "true", "AIOPS_AUTO_REMEDIATE": "false"})

    return {"apiVersion": "v1", "kind": "List", "items": [
        {
            "apiVersion": "v1",
            "kind": "Secret",
            "type": "Opaque",
            "metadata": {
                "name": f"nexusmart-{name}-secret",
                "namespace": MON if name in MON_SERVICES else APP,
                "labels": {"app.kubernetes.io/part-of": "nexusmart"},
            },
            # Not stringData: server-side apply would keep keys that were removed from .env.
            "data": {k: base64.b64encode(v.encode()).decode() for k, v in values.items()},
        }
        for name, values in env.items() if values
    ]}


if __name__ == "__main__":
    json.dump(build(json.load(sys.stdin), os.environ["AIOPS_API_TOKEN"], "--rehearsal" in sys.argv[1:]), sys.stdout)
