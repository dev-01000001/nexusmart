"""Regression tests for F-21 (curl HTTP 000000 retry bug) and F-18 (migration-breaking auto-annotation & safe rollback)."""

from __future__ import annotations

import hashlib
import http.server
import json
import os
import pathlib
import shutil
import socket
import stat
import subprocess
import tempfile
import threading
import unittest
import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
SCRIPTS_DIR = REPO_ROOT / "deploy" / "k8s" / "scripts"
WORKFLOWS_DIR = REPO_ROOT / ".github" / "workflows"


def write_executable(path: pathlib.Path, content: str) -> None:
    path.write_text(content, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def start_mock_server(handler_cls):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def get_closed_localhost_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def compute_expected_migrations_sha256(service: str) -> str:
    svc_dir = REPO_ROOT / "services" / service
    files = sorted(
        p
        for p in svc_dir.rglob("*")
        if p.is_file() and "migrations" in p.relative_to(svc_dir).parts
    )
    h = hashlib.sha256()
    for f in files:
        rel = f.relative_to(REPO_ROOT).as_posix()
        file_hash = hashlib.sha256(f.read_bytes()).hexdigest()
        h.update(f"{file_hash}  {rel}\n".encode("utf-8"))
    return h.hexdigest()


class TestF21CurlTransportRetry(unittest.TestCase):
    def test_deploy_sh_retries_on_curl_transport_error_and_never_logs_000000(self) -> None:
        real_curl = shutil.which("curl")
        assert real_curl is not None, "curl must be installed"
        closed_port = get_closed_localhost_port()

        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            curl_log = tmp / "curl.log"

            write_executable(
                tmp / "curl",
                f"""#!/usr/bin/env bash
printf 'attempt\\n' >> {str(curl_log)!r}
exec {real_curl!r} "$@"
""",
            )
            write_executable(tmp / "helm", "#!/usr/bin/env bash\nexit 0\n")
            write_executable(tmp / "kubectl", "#!/usr/bin/env bash\nexit 0\n")

            env = {
                **os.environ,
                "HOME": str(tmp / "home"),
                "PATH": f"{tmp}:{os.environ['PATH']}",
                "AIOPS_URL": f"http://127.0.0.1:{closed_port}",
                "AIOPS_NOTIFY_RETRIES": "2",
                "AIOPS_NOTIFY_RETRY_DELAY": "0",
                "AIOPS_NOTIFY_TIMEOUT": "2",
            }
            res = subprocess.run(
                ["bash", str(SCRIPTS_DIR / "deploy.sh"), "staging", "order", "sha-f21test"],
                env=env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(res.returncode, 0, f"deploy.sh should not fail on AIOps error: {res.stderr}")
            attempts = len(curl_log.read_text(encoding="utf-8").splitlines()) if curl_log.exists() else 0
            self.assertEqual(
                attempts,
                3,
                f"expected 1 initial + 2 retries = 3 curl attempts on connection refused, got {attempts}; stderr={res.stderr}",
            )
            combined = res.stdout + "\n" + res.stderr
            self.assertNotIn("000000", combined, f"must not concatenate 000 into 000000: {combined}")
            self.assertIn("HTTP 000", combined)

    def test_smoke_test_and_grafana_annotate_never_log_000000_on_transport_error(self) -> None:
        closed_port = get_closed_localhost_port()
        smoke_env = {
            **os.environ,
            "GATEWAY_BASE_URL": f"http://127.0.0.1:{closed_port}",
            "SMOKE_RETRIES": "1",
            "SMOKE_RETRY_DELAY": "0",
            "SMOKE_CONNECT_TIMEOUT": "1",
            "SMOKE_MAX_TIME": "2",
        }
        smoke_res = subprocess.run(
            ["bash", str(SCRIPTS_DIR / "smoke-test.sh")],
            env=smoke_env,
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertNotEqual(smoke_res.returncode, 0)
        self.assertNotIn("000000", smoke_res.stderr, f"smoke-test.sh logged 000000: {smoke_res.stderr}")
        self.assertIn("HTTP 000", smoke_res.stderr)

        graf_env = {
            **os.environ,
            "GRAFANA_URL": f"http://127.0.0.1:{closed_port}",
            "GRAFANA_API_TOKEN": "test_token_f21",
            "DEPLOY_SERVICE": "order",
            "DEPLOY_IMAGE_TAG": "sha-f21",
        }
        graf_res = subprocess.run(
            ["bash", str(SCRIPTS_DIR / "grafana-annotate.sh")],
            env=graf_env,
            capture_output=True,
            text=True,
            timeout=20,
        )
        self.assertNotEqual(graf_res.returncode, 0)
        self.assertNotIn("000000", graf_res.stderr, f"grafana-annotate.sh logged 000000: {graf_res.stderr}")
        self.assertIn("HTTP 000", graf_res.stderr)


class TestF18MigrationBreakingAndSafeRollback(unittest.TestCase):
    def test_deploy_sh_auto_annotates_migration_breaking_when_service_migrations_change(self) -> None:
        aiops_payloads = []

        class AiopsHandler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                n = int(self.headers.get("Content-Length", "0"))
                aiops_payloads.append(json.loads(self.rfile.read(n).decode("utf-8")))
                self.send_response(201)
                self.end_headers()
                self.wfile.write(b'{"id":"dep-f18"}')

            def log_message(self, fmt, *args):
                pass

        server = start_mock_server(AiopsHandler)
        try:
            port = server.server_address[1]
            curr_payment_hash = compute_expected_migrations_sha256("payment")
            curr_promo_hash = compute_expected_migrations_sha256("promotion")

            # Case 1: payment migrations changed vs previous release hash -> MUST annotate migration-breaking=true
            with tempfile.TemporaryDirectory() as tmp_str:
                tmp = pathlib.Path(tmp_str)
                helm_log = tmp / "helm.log"
                write_executable(
                    tmp / "helm",
                    f"""#!/usr/bin/env bash
printf 'helm %s\\n' "$*" >> {str(helm_log)!r}
if [[ "${{1:-}}" == "history" ]]; then
  echo '[{{"revision":1,"status":"deployed"}}]'
  exit 0
fi
if [[ "${{1:-}}" == "get" && "${{2:-}}" == "manifest" ]]; then
  cat <<'EOF'
metadata:
  annotations:
    nexusmart.io/migrations-sha256: old_hash_before_new_migration
EOF
  exit 0
fi
exit 0
""",
                )
                write_executable(tmp / "kubectl", "#!/usr/bin/env bash\nexit 0\n")

                env = {
                    **os.environ,
                    "HOME": str(tmp / "home"),
                    "PATH": f"{tmp}:{os.environ['PATH']}",
                    "AIOPS_URL": f"http://127.0.0.1:{port}",
                    "AIOPS_NOTIFY_RETRY_DELAY": "0",
                }
                res = subprocess.run(
                    ["bash", str(SCRIPTS_DIR / "deploy.sh"), "staging", "payment", "sha-pay2"],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(res.returncode, 0, res.stderr)
                logged = helm_log.read_text(encoding="utf-8")
                self.assertIn(
                    r"podAnnotations.nexusmart\.io/migration-breaking=true",
                    logged,
                    f"deploy.sh must auto-annotate migration-breaking=true when payment migrations changed: {logged}",
                )
                self.assertIn(
                    f"podAnnotations.nexusmart\\.io/migrations-sha256={curr_payment_hash}",
                    logged,
                )
                self.assertIs(aiops_payloads[-1]["has_db_migration"], True)

            # Case 2: promotion migrations UNCHANGED vs previous release hash -> must NOT set migration-breaking=true
            with tempfile.TemporaryDirectory() as tmp_str:
                tmp = pathlib.Path(tmp_str)
                helm_log = tmp / "helm.log"
                write_executable(
                    tmp / "helm",
                    f"""#!/usr/bin/env bash
printf 'helm %s\\n' "$*" >> {str(helm_log)!r}
if [[ "${{1:-}}" == "history" ]]; then
  echo '[{{"revision":2,"status":"deployed"}}]'
  exit 0
fi
if [[ "${{1:-}}" == "get" && "${{2:-}}" == "manifest" ]]; then
  cat <<'EOF'
metadata:
  annotations:
    nexusmart.io/migrations-sha256: {curr_promo_hash}
EOF
  exit 0
fi
exit 0
""",
                )
                write_executable(tmp / "kubectl", "#!/usr/bin/env bash\nexit 0\n")

                env = {
                    **os.environ,
                    "HOME": str(tmp / "home"),
                    "PATH": f"{tmp}:{os.environ['PATH']}",
                    "AIOPS_URL": f"http://127.0.0.1:{port}",
                    "AIOPS_NOTIFY_RETRY_DELAY": "0",
                }
                res = subprocess.run(
                    ["bash", str(SCRIPTS_DIR / "deploy.sh"), "staging", "promotion", "sha-promo3"],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(res.returncode, 0, res.stderr)
                logged = helm_log.read_text(encoding="utf-8")
                self.assertNotIn("migration-breaking=true", logged)
                self.assertIs(aiops_payloads[-1]["has_db_migration"], False)

            # Case 3: legacy cluster release has deploy-commit (no migrations-sha256) and git diff touches services/payment/migrations
            pay_mig_commit = subprocess.check_output(
                ["git", "-C", str(REPO_ROOT), "log", "-n", "1", "--format=%H", "--", "services/payment/migrations"],
                text=True,
            ).strip()
            pay_mig_parent = subprocess.check_output(
                ["git", "-C", str(REPO_ROOT), "rev-parse", f"{pay_mig_commit}~1"],
                text=True,
            ).strip()
            with tempfile.TemporaryDirectory() as tmp_str:
                tmp = pathlib.Path(tmp_str)
                helm_log = tmp / "helm.log"
                write_executable(
                    tmp / "helm",
                    f"""#!/usr/bin/env bash
printf 'helm %s\\n' "$*" >> {str(helm_log)!r}
if [[ "${{1:-}}" == "history" ]]; then
  echo '[{{"revision":1,"status":"deployed"}}]'
  exit 0
fi
if [[ "${{1:-}}" == "get" && "${{2:-}}" == "manifest" ]]; then
  cat <<'EOF'
metadata:
  annotations:
    nexusmart.io/deploy-commit: {pay_mig_parent}
EOF
  exit 0
fi
exit 0
""",
                )
                write_executable(tmp / "kubectl", "#!/usr/bin/env bash\nexit 0\n")
                env = {
                    **os.environ,
                    "HOME": str(tmp / "home"),
                    "PATH": f"{tmp}:{os.environ['PATH']}",
                    "DEPLOY_COMMIT": pay_mig_commit,
                }
                res = subprocess.run(
                    ["bash", str(SCRIPTS_DIR / "deploy.sh"), "staging", "payment", "sha-pay-gitdiff"],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(res.returncode, 0, res.stderr)
                logged = helm_log.read_text(encoding="utf-8")
                self.assertIn(
                    r"podAnnotations.nexusmart\.io/migration-breaking=true",
                    logged,
                    f"deploy.sh git-diff fallback must detect payment migration change: {logged}",
                )
        finally:
            server.shutdown()
            server.server_close()

    def test_rollback_all_preflights_every_service_before_rolling_back_any(self) -> None:
        smoke_hits = {"count": 0}

        class GatewayHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                smoke_hits["count"] += 1
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"status":"ok","categories":[]}')

            def log_message(self, fmt, *args):
                pass

        server = start_mock_server(GatewayHandler)
        try:
            port = server.server_address[1]

            def run_all_case(breaking_svc: str = "", rev1_svc: str = ""):
                with tempfile.TemporaryDirectory() as tmp_str:
                    tmp = pathlib.Path(tmp_str)
                    log_file = tmp / "cmds.log"
                    write_executable(
                        tmp / "helm",
                        f"""#!/usr/bin/env bash
printf 'helm %s\\n' "$*" >> {str(log_file)!r}
cmd="${{1:-}}"
if [[ "$cmd" == "history" ]]; then
  svc="${{2:-}}"
  if [[ "$svc" == {rev1_svc!r} ]]; then
    echo '[{{"revision":1,"status":"deployed"}}]'
  else
    echo '[{{"revision":1,"status":"superseded"}},{{"revision":2,"status":"superseded"}},{{"revision":3,"status":"deployed"}}]'
  fi
  exit 0
fi
if [[ "$cmd" == "get" && "${{2:-}}" == "manifest" ]]; then
  svc="${{3:-}}"
  if [[ "$svc" == {breaking_svc!r} ]]; then
    printf 'metadata:\\n  annotations:\\n    nexusmart.io/migration-breaking: "true"\\n'
  fi
  exit 0
fi
exit 0
""",
                    )
                    write_executable(
                        tmp / "kubectl",
                        f"""#!/usr/bin/env bash
printf 'kubectl %s\\n' "$*" >> {str(log_file)!r}
exit 0
""",
                    )
                    env = {
                        **os.environ,
                        "HOME": str(tmp / "home"),
                        "PATH": f"{tmp}:{os.environ['PATH']}",
                        "GATEWAY_BASE_URL": f"http://127.0.0.1:{port}",
                        "SMOKE_RETRIES": "1",
                        "SMOKE_RETRY_DELAY": "0",
                    }
                    res = subprocess.run(
                        ["bash", str(SCRIPTS_DIR / "rollback.sh"), "all", "", "nexusmart-staging"],
                        env=env,
                        capture_output=True,
                        text=True,
                        timeout=30,
                    )
                    logged = log_file.read_text(encoding="utf-8") if log_file.exists() else ""
                    return res, logged

            # Case 1: 'order' (mid-list) has migration-breaking=true -> ZERO services rolled back!
            res1, log1 = run_all_case(breaking_svc="order")
            self.assertNotEqual(res1.returncode, 0, "rollback all must fail when order is migration-breaking")
            self.assertNotIn(
                "helm rollback",
                log1,
                f"pre-flight must abort BEFORE rolling back any service; log:\n{log1}",
            )
            self.assertIn("order", res1.stderr)
            self.assertIn("manual", res1.stderr.lower())

            # Case 2: 'shipping' is on revision 1 (no previous revision) -> ZERO services rolled back!
            res2, log2 = run_all_case(rev1_svc="shipping")
            self.assertNotEqual(res2.returncode, 0, "rollback all must fail when a service is at revision 1")
            self.assertNotIn("helm rollback", log2, f"must not rollback anything when shipping is at rev 1; log:\n{log2}")
            self.assertIn("shipping", res2.stderr)

            # Case 3: all 14 services safe on rev 3 -> rolls back all 14 and runs smoke-test.sh once
            smoke_hits["count"] = 0
            res3, log3 = run_all_case()
            self.assertEqual(res3.returncode, 0, f"rollback all failed when safe: {res3.stderr}")
            rollback_lines = [line for line in log3.splitlines() if line.startswith("helm rollback ")]
            self.assertEqual(len(rollback_lines), 14, f"expected 14 helm rollback calls, got {len(rollback_lines)}")
            self.assertEqual(smoke_hits["count"], 3, "smoke-test.sh should run once (3 endpoints) after rolling back all")
        finally:
            server.shutdown()
            server.server_close()

    def test_rollback_revision_inspects_every_revision_in_range_rev_to_current(self) -> None:
        class GatewayHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"status":"ok","categories":[]}')

            def log_message(self, fmt, *args):
                pass

        server = start_mock_server(GatewayHandler)
        try:
            port = server.server_address[1]
            with tempfile.TemporaryDirectory() as tmp_str:
                tmp = pathlib.Path(tmp_str)
                log_file = tmp / "cmds.log"
                # payment has revisions 1..5; ONLY revision 4 has migration-breaking=true (rev 5 is clean!)
                write_executable(
                    tmp / "helm",
                    f"""#!/usr/bin/env bash
printf 'helm %s\\n' "$*" >> {str(log_file)!r}
if [[ "${{1:-}}" == "history" ]]; then
  echo '[{{"revision":1,"status":"superseded"}},{{"revision":2,"status":"superseded"}},{{"revision":3,"status":"superseded"}},{{"revision":4,"status":"superseded"}},{{"revision":5,"status":"deployed"}}]'
  exit 0
fi
if [[ "${{1:-}}" == "get" && "${{2:-}}" == "manifest" ]]; then
  rev=""
  while [[ $# -gt 0 ]]; do
    if [[ "$1" == "--revision" && $# -ge 2 ]]; then rev="$2"; shift 2; else shift; fi
  done
  if [[ "$rev" == "4" ]]; then
    printf 'metadata:\\n  annotations:\\n    nexusmart.io/migration-breaking: "true"\\n'
  fi
  exit 0
fi
exit 0
""",
                )
                write_executable(tmp / "kubectl", "#!/usr/bin/env bash\nexit 0\n")

                env = {
                    **os.environ,
                    "HOME": str(tmp / "home"),
                    "PATH": f"{tmp}:{os.environ['PATH']}",
                    "GATEWAY_BASE_URL": f"http://127.0.0.1:{port}",
                    "SMOKE_RETRIES": "1",
                    "SMOKE_RETRY_DELAY": "0",
                }

                # 1. Rolling back rev 5 -> rev 2 crosses breaking rev 4 => MUST BLOCK!
                res_block = subprocess.run(
                    ["bash", str(SCRIPTS_DIR / "rollback.sh"), "payment", "--revision", "2", "nexusmart-staging"],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertNotEqual(
                    res_block.returncode,
                    0,
                    "rollback --revision 2 from rev 5 must block because intermediate rev 4 has migration-breaking=true",
                )
                self.assertIn("4", res_block.stderr)
                self.assertIn("migration-breaking", res_block.stderr)
                self.assertNotIn("helm rollback", log_file.read_text(encoding="utf-8"))

                # 2. Rolling back rev 5 -> rev 4 inspects only (4, 5] = {5} (clean!) => MUST SUCCEED!
                log_file.write_text("", encoding="utf-8")
                res_safe = subprocess.run(
                    ["bash", str(SCRIPTS_DIR / "rollback.sh"), "payment", "--revision", "4", "nexusmart-staging"],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(res_safe.returncode, 0, f"rollback 5->4 should succeed: {res_safe.stderr}")
                self.assertIn("helm rollback payment 4", log_file.read_text(encoding="utf-8"))

                # 3. Rolling back rev 5 -> rev 2 with --force => overrides rev 4 guard and succeeds
                log_file.write_text("", encoding="utf-8")
                res_force = subprocess.run(
                    ["bash", str(SCRIPTS_DIR / "rollback.sh"), "--force", "payment", "--revision", "2", "nexusmart-staging"],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(res_force.returncode, 0, f"rollback --force 5->2 failed: {res_force.stderr}")
                self.assertIn("helm rollback payment 2", log_file.read_text(encoding="utf-8"))
        finally:
            server.shutdown()
            server.server_close()

    def test_deploy_yml_uses_preflight_rollback_all_without_partial_for_loop(self) -> None:
        wf = yaml.safe_load((WORKFLOWS_DIR / "deploy.yml").read_text(encoding="utf-8"))
        if True in wf and "on" not in wf:
            wf["on"] = wf.pop(True)
        self.assertEqual(set(wf["on"].keys()), {"workflow_dispatch"})
        for job_name in ("deploy-staging", "deploy-production"):
            steps = wf["jobs"][job_name]["steps"]
            rb_step = next(s for s in steps if "rollback.sh" in s.get("run", ""))
            rb_run = rb_step["run"]
            self.assertNotIn(
                "for svc in",
                rb_run,
                f"{job_name} rollback must delegate SERVICE=all to rollback.sh pre-flight instead of a partial loop",
            )
            self.assertIn("./deploy/k8s/scripts/rollback.sh", rb_run)


if __name__ == "__main__":
    unittest.main()
