"""Tests for O3 CI/CD workflows, Helm Traefik migration, staging smoke test, and Grafana annotations."""

import http.server
import json
import os
import pathlib
import subprocess
import threading
import unittest
import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
WORKFLOWS_DIR = REPO_ROOT / ".github" / "workflows"
HELM_DIR = REPO_ROOT / "deploy" / "helm"
SCRIPTS_DIR = REPO_ROOT / "deploy" / "k8s" / "scripts"

SERVICES = (
    "gateway",
    "user",
    "product",
    "cart",
    "promotion",
    "order",
    "payment",
    "shipping",
    "notification",
    "search",
    "chat",
    "assistant",
    "aiops",
    "web",
)


def load_workflow(name: str) -> dict:
    # PyYAML 1.1 treats bare `on:` as boolean True; normalize it.
    data = yaml.safe_load((WORKFLOWS_DIR / name).read_text(encoding="utf-8"))
    if True in data and "on" not in data:
        data["on"] = data.pop(True)
    return data


def start_mock_server(handler_cls):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


class TestO3CicdAndHelm(unittest.TestCase):
    def test_workflows_preserve_workflow_dispatch_only_policy(self) -> None:
        forbidden = {"push", "pull_request", "pull_request_target", "schedule"}
        for name in ("ci.yml", "deploy.yml", "security.yml"):
            wf = load_workflow(name)
            triggers = wf["on"]
            trigger_keys = set(triggers.keys()) if isinstance(triggers, dict) else {triggers}
            self.assertIn("workflow_dispatch", trigger_keys, f"{name} must keep workflow_dispatch")
            self.assertTrue(
                trigger_keys.isdisjoint(forbidden),
                f"{name} must not define forbidden triggers {trigger_keys & forbidden}",
            )

    def test_ci_blocks_docker_build_on_vuln_scans_and_runs_web_unit_tests(self) -> None:
        ci = load_workflow("ci.yml")
        jobs = ci["jobs"]

        docker_needs = set(jobs["docker-build"].get("needs", []))
        for required_job in (
            "proto-lint",
            "go-lint-and-test",
            "rust-lint-and-test",
            "web",
            "helm-lint",
            "go-vuln-scan",
            "rust-audit",
            "web-audit",
            "eval-assistant",
        ):
            self.assertIn(
                required_job,
                docker_needs,
                f"ci.yml docker-build must depend on {required_job}",
            )

        self.assertIn("eval-assistant", jobs, "ci.yml must define eval-assistant job (UC-AI13)")
        eval_job = jobs["eval-assistant"]
        self.assertNotEqual(
            eval_job.get("continue-on-error"),
            True,
            "eval-assistant job must fail workflow when evaluation exits non-zero",
        )
        eval_step = next(
            (s for s in eval_job.get("steps", []) if "make eval-assistant" in s.get("run", "")),
            None,
        )
        self.assertIsNotNone(eval_step, "eval-assistant job must execute 'make eval-assistant'")
        assert eval_step is not None
        self.assertEqual(
            eval_step.get("env", {}).get("LLM_MODE"),
            "mock",
            "eval-assistant job must run in mock mode (LLM_MODE=mock)",
        )
        self.assertNotEqual(
            eval_step.get("continue-on-error"),
            True,
            "eval-assistant step must not set continue-on-error: true",
        )

        web_runs = [step.get("run", "") for step in jobs["web"]["steps"]]
        self.assertTrue(
            any("npm run test:unit" in cmd for cmd in web_runs),
            "ci.yml web job must run npm run test:unit",
        )

    def test_deploy_workflow_gates_on_vuln_scans_smoke_test_and_grafana_annotation(self) -> None:
        deploy = load_workflow("deploy.yml")
        jobs = deploy["jobs"]

        for scan_job in ("go-vuln-scan", "rust-audit", "web-audit"):
            self.assertIn(scan_job, jobs, f"deploy.yml must include {scan_job}")

        build_needs = set(jobs["build-and-push"].get("needs", []))
        staging_needs = set(jobs["deploy-staging"].get("needs", []))
        for scan_job in ("go-vuln-scan", "rust-audit", "web-audit"):
            self.assertIn(scan_job, build_needs)
            self.assertIn(scan_job, staging_needs)

        staging_if = jobs["deploy-staging"].get("if", "")
        for scan_job in ("go-vuln-scan", "rust-audit", "web-audit"):
            self.assertIn(f"needs.{scan_job}.result == 'success'", staging_if)

        staging_runs = "\n".join(s.get("run", "") for s in jobs["deploy-staging"]["steps"])
        self.assertIn("smoke-test.sh", staging_runs)
        self.assertIn("grafana-annotate.sh", staging_runs)

        prod_runs = "\n".join(s.get("run", "") for s in jobs["deploy-production"]["steps"])
        self.assertIn("grafana-annotate.sh", prod_runs)

    def test_all_14_helm_charts_use_traefik_not_eol_ingress_nginx(self) -> None:
        for svc in SERVICES:
            chart_dir = HELM_DIR / svc
            for fname in ("values.yaml", "values-staging.yaml", "values-production.yaml"):
                path = chart_dir / fname
                vals = yaml.safe_load(path.read_text(encoding="utf-8"))
                ingress = vals.get("ingress")
                if isinstance(ingress, dict):
                    if "className" in ingress:
                        self.assertEqual(
                            ingress["className"],
                            "traefik",
                            f"{svc}/{fname} must use traefik ingress class per ADR-0008",
                        )
                    annotations = ingress.get("annotations") or {}
                    for key in annotations:
                        self.assertFalse(
                            str(key).startswith("nginx.ingress.kubernetes.io/"),
                            f"{svc}/{fname} still has EOL nginx annotation: {key}",
                        )
                np = vals.get("networkPolicy")
                if isinstance(np, dict) and "ingressControllerNamespace" in np:
                    self.assertNotEqual(
                        np["ingressControllerNamespace"],
                        "ingress-nginx",
                        f"{svc}/{fname} must not target EOL ingress-nginx namespace",
                    )

        aiops_prod = yaml.safe_load(
            (HELM_DIR / "aiops" / "values-production.yaml").read_text(encoding="utf-8")
        )
        self.assertEqual(aiops_prod["replicaCount"], 1)
        self.assertTrue(aiops_prod["pdb"]["enabled"])
        self.assertIsNone(aiops_prod["pdb"]["minAvailable"])
        self.assertEqual(aiops_prod["pdb"]["maxUnavailable"], 1)

    def test_chat_helm_chart_configures_product_grpc_app_env_and_chat_secret(self) -> None:
        helm_bin = pathlib.Path.home() / ".local" / "bin" / "helm"
        helm_cmd = str(helm_bin) if helm_bin.is_file() else "helm"
        for env_name, expected_app_env in (("staging", "staging"), ("production", "production")):
            rendered = subprocess.check_output(
                [
                    helm_cmd,
                    "template",
                    "chat",
                    str(HELM_DIR / "chat"),
                    "-f",
                    str(HELM_DIR / "chat" / f"values-{env_name}.yaml"),
                ],
                text=True,
                timeout=20,
            )
            docs = [d for d in yaml.safe_load_all(rendered) if d]
            cm = next(d for d in docs if d.get("kind") == "ConfigMap")
            dep = next(d for d in docs if d.get("kind") == "Deployment")
            cm_data = cm["data"]
            self.assertEqual(
                cm_data.get("PRODUCT_GRPC_ADDR"),
                "product:50052",
                f"chat ({env_name}) ConfigMap must point PRODUCT_GRPC_ADDR to product:50052",
            )
            self.assertEqual(
                cm_data.get("APP_ENV"),
                expected_app_env,
                f"chat ({env_name}) ConfigMap must set APP_ENV={expected_app_env}",
            )
            self.assertTrue(
                cm_data.get("CHAT_BANNED_KEYWORDS_CACHE_TTL"),
                f"chat ({env_name}) ConfigMap should configure CHAT_BANNED_KEYWORDS_CACHE_TTL",
            )
            env_from = dep["spec"]["template"]["spec"]["containers"][0]["envFrom"]
            secret_refs = [item["secretRef"] for item in env_from if "secretRef" in item]
            self.assertTrue(
                any(
                    sr.get("name") == "nexusmart-chat-secret" and sr.get("optional") is False
                    for sr in secret_refs
                ),
                f"chat ({env_name}) Deployment must mount nexusmart-chat-secret (optional: false), got {secret_refs}",
            )

    def test_smoke_test_script_passes_on_healthy_and_fails_on_broken_read_flow(self) -> None:
        script = SCRIPTS_DIR / "smoke-test.sh"
        self.assertTrue(script.is_file(), "deploy/k8s/scripts/smoke-test.sh must exist")

        state = {"categories_status": 200, "paths": []}

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                state["paths"].append(self.path)
                if self.path in ("/healthz", "/readyz"):
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(b'{"status":"ok"}')
                elif self.path == "/api/v1/categories":
                    self.send_response(state["categories_status"])
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(b'{"categories":[{"id":"1","name":"Electronics"}]}')
                else:
                    self.send_response(404)
                    self.end_headers()

            def log_message(self, fmt, *args):
                pass

        server = start_mock_server(Handler)
        try:
            port = server.server_address[1]
            env = {
                **os.environ,
                "GATEWAY_BASE_URL": f"http://127.0.0.1:{port}",
                "SMOKE_RETRIES": "1",
                "SMOKE_RETRY_DELAY": "0",
            }
            ok_res = subprocess.run(
                ["bash", str(script)],
                env=env,
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertEqual(
                ok_res.returncode,
                0,
                f"smoke-test.sh should pass on healthy server: stdout={ok_res.stdout} stderr={ok_res.stderr}",
            )
            self.assertIn("/healthz", state["paths"])
            self.assertIn("/readyz", state["paths"])
            self.assertIn("/api/v1/categories", state["paths"])

            state["categories_status"] = 500
            fail_res = subprocess.run(
                ["bash", str(script)],
                env=env,
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertNotEqual(
                fail_res.returncode,
                0,
                "smoke-test.sh must exit non-zero when read-flow endpoint returns 500",
            )
        finally:
            server.shutdown()
            server.server_close()

    def test_grafana_annotate_script_posts_annotation_and_never_leaks_token(self) -> None:
        script = SCRIPTS_DIR / "grafana-annotate.sh"
        self.assertTrue(script.is_file(), "deploy/k8s/scripts/grafana-annotate.sh must exist")

        captured = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8")
                captured.append(
                    {
                        "path": self.path,
                        "auth": self.headers.get("Authorization"),
                        "body": json.loads(raw),
                    }
                )
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"id":42,"message":"Annotation added"}')

            def log_message(self, fmt, *args):
                pass

        server = start_mock_server(Handler)
        try:
            port = server.server_address[1]
            secret_tok = "glsa_super_secret_grafana_token_999"
            env = {
                **os.environ,
                "GRAFANA_URL": f"http://127.0.0.1:{port}",
                "GRAFANA_API_TOKEN": secret_tok,
                "DEPLOY_ENV": "staging",
                "DEPLOY_SERVICE": "gateway",
                "DEPLOY_IMAGE_TAG": "sha-abcdef1",
                "DEPLOY_COMMIT": "abcdef1234567",
            }
            res = subprocess.run(
                ["bash", str(script)],
                env=env,
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertEqual(
                res.returncode,
                0,
                f"grafana-annotate.sh failed: stdout={res.stdout} stderr={res.stderr}",
            )
            self.assertNotIn(secret_tok, res.stdout)
            self.assertNotIn(secret_tok, res.stderr)
            self.assertEqual(len(captured), 1)
            req = captured[0]
            self.assertEqual(req["path"], "/api/annotations")
            self.assertEqual(req["auth"], f"Bearer {secret_tok}")
            self.assertIsInstance(req["body"]["time"], int)
            self.assertIn("deploy", req["body"]["tags"])
            self.assertIn("staging", req["body"]["tags"])
            self.assertIn("gateway", req["body"]["tags"])
            self.assertIn("sha-abcdef1", req["body"]["text"])
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
