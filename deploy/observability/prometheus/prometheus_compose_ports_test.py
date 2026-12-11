"""Tests for UC-OPS01 & UC-OPS07: Prometheus scrape ports vs Compose, Helm web metrics, and CD SLO gate."""

from __future__ import annotations

import os
import pathlib
import subprocess
import unittest

import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
PROM_CONFIG = REPO_ROOT / "deploy" / "observability" / "prometheus" / "prometheus.yml"
COMPOSE_FILE = REPO_ROOT / "docker-compose.yml"
HELM_WEB_DIR = REPO_ROOT / "deploy" / "helm" / "web"
DEPLOY_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "deploy.yml"


def _compose_env_map(svc_cfg: dict) -> dict[str, str]:
    env = svc_cfg.get("environment") or {}
    if isinstance(env, dict):
        return {str(k): str(v) for k, v in env.items()}
    out: dict[str, str] = {}
    for entry in env:
        if "=" in str(entry):
            k, v = str(entry).split("=", 1)
            out[k] = v
    return out


def _compose_container_ports(svc_cfg: dict) -> set[int]:
    ports: set[int] = set()
    for raw in svc_cfg.get("ports") or []:
        if isinstance(raw, dict) and "target" in raw:
            ports.add(int(raw["target"]))
            continue
        spec = str(raw).split("/", 1)[0]
        container_part = spec.rsplit(":", 1)[-1].strip()
        if container_part.isdigit():
            ports.add(int(container_part))
    return ports


def _compose_networks(svc_cfg: dict) -> set[str]:
    nets = svc_cfg.get("networks")
    if not nets:
        return {"default"}
    if isinstance(nets, dict):
        return set(nets.keys())
    return {str(n) for n in nets}


def _load_workflow(path: pathlib.Path) -> dict:
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    if True in data and "on" not in data:
        data["on"] = data.pop(True)
    return data


class TestOps01Ops07WebScrapeAndDeployGate(unittest.TestCase):
    def test_prometheus_service_scrape_ports_match_docker_compose_container_ports(self) -> None:
        prom = yaml.safe_load(PROM_CONFIG.read_text(encoding="utf-8"))
        compose = yaml.safe_load(COMPOSE_FILE.read_text(encoding="utf-8"))
        services = compose["services"]

        prom_nets = _compose_networks(services["prometheus"])
        svc_job = next(
            j for j in prom["scrape_configs"] if j["job_name"] == "nexusmart-services"
        )

        for sc in svc_job["static_configs"]:
            svc_label = sc["labels"]["service"]
            for target in sc["targets"]:
                host, port_str = target.rsplit(":", 1)
                self.assertEqual(
                    host,
                    svc_label,
                    f"scrape target host '{host}' should match service label '{svc_label}'",
                )
                self.assertTrue(port_str.isdigit(), f"non-numeric scrape port in {target}")
                scrape_port = int(port_str)

                self.assertIn(
                    host,
                    services,
                    f"Prometheus target '{target}' references unknown compose service '{host}'",
                )
                svc_cfg = services[host]
                env = _compose_env_map(svc_cfg)
                listen_port_str = env.get("HTTP_PORT") or env.get("PORT")
                self.assertIsNotNone(
                    listen_port_str,
                    f"compose service '{host}' missing HTTP_PORT/PORT env",
                )
                assert listen_port_str is not None
                self.assertEqual(
                    scrape_port,
                    int(listen_port_str),
                    f"Prometheus scrapes {target} but compose service '{host}' listens on container port {listen_port_str}",
                )

                published_container_ports = _compose_container_ports(svc_cfg)
                if published_container_ports:
                    self.assertIn(
                        scrape_port,
                        published_container_ports,
                        f"Prometheus port {scrape_port} for '{host}' not in compose container ports {published_container_ports}",
                    )

                svc_nets = _compose_networks(svc_cfg)
                self.assertTrue(
                    prom_nets & svc_nets,
                    f"prometheus ({prom_nets}) and '{host}' ({svc_nets}) share no compose network",
                )

        web_sc = next(
            sc for sc in svc_job["static_configs"] if sc["labels"].get("service") == "web"
        )
        self.assertEqual(web_sc["targets"], ["web:3000"])

    def test_helm_web_chart_enables_api_metrics_annotations(self) -> None:
        helm_env = {
            "PATH": f"{pathlib.Path.home() / '.local' / 'bin'}:/opt/homebrew/bin:{os.environ['PATH']}",
            "HOME": os.environ.get("HOME", "/tmp"),
        }
        for env_name in ("staging", "production"):
            res = subprocess.run(
                [
                    "helm",
                    "template",
                    "web",
                    str(HELM_WEB_DIR),
                    "-f",
                    str(HELM_WEB_DIR / f"values-{env_name}.yaml"),
                ],
                env=helm_env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(res.returncode, 0, f"helm template web ({env_name}): {res.stderr}")
            docs = [d for d in yaml.safe_load_all(res.stdout) if d]
            dep = next(d for d in docs if d.get("kind") == "Deployment")
            annotations = dep["spec"]["template"]["metadata"].get("annotations") or {}
            self.assertEqual(
                annotations.get("prometheus.io/scrape"),
                "true",
                f"web ({env_name}) Deployment must enable prometheus.io/scrape annotation",
            )
            self.assertEqual(
                annotations.get("prometheus.io/port"),
                "3000",
                f"web ({env_name}) Deployment must expose prometheus.io/port=3000",
            )
            self.assertEqual(
                annotations.get("prometheus.io/path"),
                "/api/metrics",
                f"web ({env_name}) Deployment must expose prometheus.io/path=/api/metrics",
            )

            netpol = next(d for d in docs if d.get("kind") == "NetworkPolicy")
            ingress_rules = netpol["spec"].get("ingress") or []
            self.assertTrue(
                any(
                    any(
                        peer.get("namespaceSelector", {})
                        .get("matchLabels", {})
                        .get("kubernetes.io/metadata.name")
                        == "monitoring"
                        for peer in rule.get("from", [])
                    )
                    and any(p.get("port") == 3000 for p in rule.get("ports", []))
                    for rule in ingress_rules
                ),
                f"web ({env_name}) NetworkPolicy must allow monitoring namespace on port 3000",
            )

    def test_deploy_workflow_validate_job_runs_promtool_slo_tests_and_coverage(self) -> None:
        deploy = _load_workflow(DEPLOY_WORKFLOW)
        self.assertEqual(
            set(deploy["on"].keys()),
            {"workflow_dispatch"},
            "deploy.yml must keep workflow_dispatch only",
        )
        jobs = deploy["jobs"]
        validate_steps = jobs["validate"]["steps"]
        promtool_install = next(
            (s for s in validate_steps if "promtool" in s.get("run", "") and "curl" in s.get("run", "")),
            None,
        )
        self.assertIsNotNone(promtool_install, "deploy.yml validate must install promtool")
        assert promtool_install is not None
        self.assertIn(
            "sha256sum --check",
            promtool_install.get("run", ""),
            "deploy.yml validate must verify promtool download SHA-256",
        )
        all_runs = "\n".join(s.get("run", "") for s in validate_steps)
        self.assertIn(
            "promtool check rules deploy/observability/prometheus/rules/*.yml",
            all_runs,
            "deploy.yml validate must run promtool check rules",
        )
        self.assertIn(
            "node --test deploy/observability/prometheus/slo_rules.test.mjs",
            all_runs,
            "deploy.yml validate must run slo_rules.test.mjs",
        )
        self.assertIn(
            "python3 deploy/observability/prometheus/check_slo_coverage.py",
            all_runs,
            "deploy.yml validate must run check_slo_coverage.py",
        )
        for downstream in ("build-and-push", "deploy-staging", "deploy-production"):
            self.assertIn(
                "validate",
                jobs[downstream].get("needs", []),
                f"{downstream} must depend on validate job",
            )


if __name__ == "__main__":
    unittest.main()
