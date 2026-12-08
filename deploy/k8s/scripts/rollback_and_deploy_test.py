"""Tests for UC-OPS06: AIOps deploy notification, migration-breaking rollback guard, post-rollback smoke test, and CD auto-rollback."""

import http.server
import json
import os
import pathlib
import stat
import subprocess
import tempfile
import threading
import unittest
import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
SCRIPTS_DIR = REPO_ROOT / "deploy" / "k8s" / "scripts"
WORKFLOWS_DIR = REPO_ROOT / ".github" / "workflows"


def start_mock_server(handler_cls):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def write_executable(path: pathlib.Path, content: str) -> None:
    path.write_text(content, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def create_fake_k8s_shims(bin_dir: pathlib.Path, log_file: pathlib.Path, migration_breaking: bool = False) -> None:
    write_executable(
        bin_dir / "helm",
        f"""#!/usr/bin/env bash
printf 'helm %s\\n' "$*" >> {str(log_file)!r}
if [[ "${{1:-}}" == "history" ]]; then
  echo '[{{"revision":1,"status":"superseded"}},{{"revision":2,"status":"superseded"}},{{"revision":3,"status":"deployed"}}]'
  exit 0
fi
if [[ "${{1:-}}" == "get" && "${{2:-}}" == "manifest" ]]; then
  exit 0
fi
exit 0
""",
    )
    mb_value = "true" if migration_breaking else ""
    write_executable(
        bin_dir / "kubectl",
        f"""#!/usr/bin/env bash
printf 'kubectl %s\\n' "$*" >> {str(log_file)!r}
if [[ "${{1:-}}" == "get" && "${{2:-}}" == "deployment" ]]; then
  printf '%s\\n' {mb_value!r}
  exit 0
fi
exit 0
""",
    )


class TestOps06DeployAndRollback(unittest.TestCase):
    def test_deploy_script_notifies_aiops_with_retry_and_never_leaks_token(self) -> None:
        captured = []
        attempts = {"count": 0}

        class AiopsHandler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                attempts["count"] += 1
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8")
                captured.append(
                    {
                        "path": self.path,
                        "auth": self.headers.get("Authorization"),
                        "body": json.loads(raw),
                    }
                )
                if attempts["count"] == 1:
                    self.send_response(503)
                    self.end_headers()
                    self.wfile.write(b'{"error":"temporarily unavailable"}')
                    return
                self.send_response(201)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"id":"dep-1"}')

            def log_message(self, fmt, *args):
                pass

        server = start_mock_server(AiopsHandler)
        try:
            with tempfile.TemporaryDirectory() as tmp:
                tmp_path = pathlib.Path(tmp)
                log_file = tmp_path / "cmds.log"
                create_fake_k8s_shims(tmp_path, log_file)
                secret_token = "aiops_super_secret_token_ops06"
                port = server.server_address[1]
                env = {
                    **os.environ,
                    "HOME": str(tmp_path / "home"),
                    "PATH": f"{tmp_path}:{os.environ['PATH']}",
                    "AIOPS_URL": f"http://127.0.0.1:{port}",
                    "AIOPS_API_TOKEN": secret_token,
                    "IMAGE_REGISTRY": "ghcr.io/nexusmart/nexusmart",
                    "DEPLOY_COMMIT": "abc1234567890",
                    "HAS_DB_MIGRATION": "true",
                    "AIOPS_NOTIFY_RETRY_DELAY": "0",
                }
                res = subprocess.run(
                    ["bash", str(SCRIPTS_DIR / "deploy.sh"), "staging", "order", "sha-abc1234"],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(
                    res.returncode,
                    0,
                    f"deploy.sh failed: stdout={res.stdout} stderr={res.stderr}",
                )
                self.assertNotIn(secret_token, res.stdout)
                self.assertNotIn(secret_token, res.stderr)
                self.assertEqual(
                    len(captured),
                    2,
                    f"expected retry after initial 503 (2 requests), got {len(captured)}",
                )
                req = captured[-1]
                self.assertEqual(req["path"], "/api/v1/deploys")
                self.assertEqual(req["auth"], f"Bearer {secret_token}")
                self.assertEqual(req["body"]["service"], "order")
                self.assertEqual(req["body"]["version"], "sha-abc1234")
                self.assertEqual(
                    req["body"]["image"], "ghcr.io/nexusmart/nexusmart/order:sha-abc1234"
                )
                self.assertEqual(req["body"]["commit"], "abc1234567890")
                self.assertIs(req["body"]["has_db_migration"], True)
        finally:
            server.shutdown()
            server.server_close()

    def test_deploy_script_warns_and_succeeds_when_aiops_url_missing_or_failing(self) -> None:
        class FailingAiopsHandler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                _ = self.rfile.read(length)
                self.send_response(500)
                self.end_headers()
                self.wfile.write(b'{"error":"internal"}')

            def log_message(self, fmt, *args):
                pass

        server = start_mock_server(FailingAiopsHandler)
        try:
            with tempfile.TemporaryDirectory() as tmp:
                tmp_path = pathlib.Path(tmp)
                log_file = tmp_path / "cmds.log"
                create_fake_k8s_shims(tmp_path, log_file)

                # Case 1: missing AIOPS_URL -> warns and succeeds
                env_missing = {
                    **os.environ,
                    "HOME": str(tmp_path / "home"),
                    "PATH": f"{tmp_path}:{os.environ['PATH']}",
                    "AIOPS_URL": "",
                    "AIOPS_API_TOKEN": "",
                }
                res_missing = subprocess.run(
                    ["bash", str(SCRIPTS_DIR / "deploy.sh"), "staging", "order", "sha-1111111"],
                    env=env_missing,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(res_missing.returncode, 0, res_missing.stderr)
                combined_missing = res_missing.stdout + "\n" + res_missing.stderr
                self.assertIn("AIOPS_URL", combined_missing)
                self.assertIn("WARN", combined_missing)

                # Case 2: AIOps returns 500 -> warns and STILL succeeds (must not fail deploy)
                port = server.server_address[1]
                env_fail = {
                    **os.environ,
                    "HOME": str(tmp_path / "home"),
                    "PATH": f"{tmp_path}:{os.environ['PATH']}",
                    "AIOPS_URL": f"http://127.0.0.1:{port}",
                    "AIOPS_NOTIFY_RETRY_DELAY": "0",
                }
                res_fail = subprocess.run(
                    ["bash", str(SCRIPTS_DIR / "deploy.sh"), "staging", "order", "sha-2222222"],
                    env=env_fail,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(res_fail.returncode, 0, res_fail.stderr)
                combined_fail = res_fail.stdout + "\n" + res_fail.stderr
                self.assertIn("WARN", combined_fail)
        finally:
            server.shutdown()
            server.server_close()

    def test_rollback_blocks_migration_breaking_unless_force_and_runs_smoke_test(self) -> None:
        smoke_state = {"categories_status": 200, "paths": []}

        class GatewayHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                smoke_state["paths"].append(self.path)
                if self.path in ("/healthz", "/readyz"):
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(b'{"status":"ok"}')
                elif self.path == "/api/v1/categories":
                    self.send_response(smoke_state["categories_status"])
                    self.end_headers()
                    self.wfile.write(b'{"categories":[]}')
                else:
                    self.send_response(404)
                    self.end_headers()

            def log_message(self, fmt, *args):
                pass

        server = start_mock_server(GatewayHandler)
        try:
            port = server.server_address[1]
            with tempfile.TemporaryDirectory() as tmp:
                tmp_path = pathlib.Path(tmp)
                log_file = tmp_path / "cmds.log"
                create_fake_k8s_shims(tmp_path, log_file, migration_breaking=True)
                base_env = {
                    **os.environ,
                    "HOME": str(tmp_path / "home"),
                    "PATH": f"{tmp_path}:{os.environ['PATH']}",
                    "GATEWAY_BASE_URL": f"http://127.0.0.1:{port}",
                    "SMOKE_RETRIES": "1",
                    "SMOKE_RETRY_DELAY": "0",
                }

                # 1. Without --force: must be blocked before helm rollback
                res_blocked = subprocess.run(
                    ["bash", str(SCRIPTS_DIR / "rollback.sh"), "order", "2", "nexusmart-staging"],
                    env=base_env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertNotEqual(
                    res_blocked.returncode,
                    0,
                    "rollback.sh must block rollback when migration-breaking=true without --force",
                )
                self.assertIn("migration-breaking", res_blocked.stderr)
                self.assertIn("--force", res_blocked.stderr)
                logged_blocked = log_file.read_text(encoding="utf-8") if log_file.exists() else ""
                self.assertNotIn("helm rollback", logged_blocked)

                # 2. With --force and healthy gateway: rollback succeeds and runs smoke-test.sh
                log_file.write_text("", encoding="utf-8")
                smoke_state["paths"].clear()
                res_forced = subprocess.run(
                    [
                        "bash",
                        str(SCRIPTS_DIR / "rollback.sh"),
                        "--force",
                        "order",
                        "2",
                        "nexusmart-staging",
                    ],
                    env=base_env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(
                    res_forced.returncode,
                    0,
                    f"rollback.sh --force failed: stdout={res_forced.stdout} stderr={res_forced.stderr}",
                )
                logged_forced = log_file.read_text(encoding="utf-8")
                self.assertIn("helm rollback order 2", logged_forced)
                self.assertIn("/healthz", smoke_state["paths"])
                self.assertIn("/readyz", smoke_state["paths"])
                self.assertIn("/api/v1/categories", smoke_state["paths"])
                self.assertIn("smoke", res_forced.stdout.lower())

                # 3. With --force but failing post-rollback smoke test: exits non-zero
                smoke_state["categories_status"] = 500
                res_smoke_fail = subprocess.run(
                    [
                        "bash",
                        str(SCRIPTS_DIR / "rollback.sh"),
                        "--force",
                        "order",
                        "2",
                        "nexusmart-staging",
                    ],
                    env=base_env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertNotEqual(
                    res_smoke_fail.returncode,
                    0,
                    "rollback.sh must fail when post-rollback smoke-test.sh fails",
                )
        finally:
            server.shutdown()
            server.server_close()

    def test_deploy_workflow_notifies_aiops_and_auto_rollbacks_on_smoke_failure(self) -> None:
        data = yaml.safe_load((WORKFLOWS_DIR / "deploy.yml").read_text(encoding="utf-8"))
        if True in data and "on" not in data:
            data["on"] = data.pop(True)
        self.assertEqual(set(data["on"].keys()), {"workflow_dispatch"})

        jobs = data["jobs"]
        for job_name in ("deploy-staging", "deploy-production"):
            steps = jobs[job_name]["steps"]
            deploy_step = next(
                (s for s in steps if "deploy.sh" in s.get("run", "")),
                None,
            )
            self.assertIsNotNone(deploy_step, f"{job_name} must run deploy.sh")
            assert deploy_step is not None
            deploy_env = deploy_step.get("env", {})
            self.assertIn("AIOPS_URL", deploy_env, f"{job_name} deploy step must pass AIOPS_URL")
            self.assertIn(
                "AIOPS_API_TOKEN", deploy_env, f"{job_name} deploy step must pass AIOPS_API_TOKEN"
            )

            smoke_step = next(
                (
                    s
                    for s in steps
                    if "smoke-test.sh" in s.get("run", "") and "rollback.sh" not in s.get("run", "")
                ),
                None,
            )
            self.assertIsNotNone(smoke_step, f"{job_name} must run post-deploy smoke-test.sh")
            assert smoke_step is not None
            self.assertNotEqual(smoke_step.get("continue-on-error"), True)
            smoke_id = smoke_step.get("id")
            self.assertTrue(smoke_id, f"{job_name} smoke test step needs an id for failure rollback")

            rollback_step = next(
                (s for s in steps if "rollback.sh" in s.get("run", "")),
                None,
            )
            self.assertIsNotNone(
                rollback_step,
                f"{job_name} must auto-rollback via rollback.sh when smoke test fails",
            )
            assert rollback_step is not None
            rb_if = str(rollback_step.get("if", ""))
            self.assertIn("failure()", rb_if)
            self.assertIn(f"steps.{smoke_id}.outcome == 'failure'", rb_if)


if __name__ == "__main__":
    unittest.main()
