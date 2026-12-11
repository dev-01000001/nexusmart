"""Tests for UC-OPS06 Prometheus auto-rollback, recovery verification, and AIOps mark-bad."""

from __future__ import annotations

import http.server
import json
import os
import pathlib
import stat
import subprocess
import tempfile
import threading
import unittest
import urllib.parse


REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
ROLLBACK_SH = REPO_ROOT / "deploy" / "k8s" / "scripts" / "rollback.sh"


def _write_exec(path: pathlib.Path, content: str) -> None:
    path.write_text(content, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def _start_server(handler_cls):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    return server


def _make_k8s_shims(
    bin_dir: pathlib.Path,
    log_file: pathlib.Path,
    on_rollback_marker: pathlib.Path | None = None,
    migration_breaking: bool = False,
) -> None:
    marker_line = (
        f"touch {str(on_rollback_marker)!r}\n" if on_rollback_marker is not None else ""
    )
    _write_exec(
        bin_dir / "helm",
        f"""#!/usr/bin/env bash
printf 'helm %s\\n' "$*" >> {str(log_file)!r}
if [[ "${{1:-}}" == "history" ]]; then
  echo '[{{"revision":1,"status":"superseded"}},{{"revision":2,"status":"deployed"}}]'
  exit 0
fi
if [[ "${{1:-}}" == "get" && "${{2:-}}" == "manifest" ]]; then
  exit 0
fi
if [[ "${{1:-}}" == "rollback" ]]; then
  {marker_line}exit 0
fi
exit 0
""",
    )
    mb_val = "true" if migration_breaking else ""
    _write_exec(
        bin_dir / "kubectl",
        f"""#!/usr/bin/env bash
printf 'kubectl %s\\n' "$*" >> {str(log_file)!r}
if [[ "${{1:-}}" == "get" && "${{2:-}}" == "deployment" ]]; then
  printf '%s\\n' {mb_val!r}
  exit 0
fi
exit 0
""",
    )


class TestRollbackPrometheusAndAiops(unittest.TestCase):
    def _make_mock_servers(self, state: dict):
        class PromHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                parsed = urllib.parse.urlparse(self.path)
                params = urllib.parse.parse_qs(parsed.query)
                query = params.get("query", [""])[0]
                state["prom_queries"].append(query)
                rolled_back = (
                    state.get("rollback_marker") is not None
                    and state["rollback_marker"].exists()
                )
                phase = "post" if rolled_back else "pre"
                is_p95 = "histogram_quantile" in query
                val = state[f"{phase}_p95"] if is_p95 else state[f"{phase}_err"]
                payload = {
                    "status": "success",
                    "data": {
                        "resultType": "vector",
                        "result": [{"metric": {}, "value": [1733700000, str(val)]}],
                    },
                }
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(payload).encode("utf-8"))

            def log_message(self, fmt, *args):
                pass

        class AiopsHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                state["aiops_gets"].append(
                    {"path": self.path, "auth": self.headers.get("Authorization")}
                )
                body = {
                    "deploys": [
                        {
                            "id": "dep-older-1",
                            "service": "order",
                            "deployed_at": "2026-12-09T01:00:00Z",
                        },
                        {
                            "id": "dep-latest-99",
                            "service": "order",
                            "deployed_at": "2026-12-09T03:00:00Z",
                        },
                    ],
                    "total": 2,
                }
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(body).encode("utf-8"))

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8")
                state["aiops_posts"].append(
                    {
                        "path": self.path,
                        "auth": self.headers.get("Authorization"),
                        "body": json.loads(raw),
                    }
                )
                if state.get("fail_first_mark_bad") and len(state["aiops_posts"]) == 1:
                    self.send_response(503)
                    self.end_headers()
                    self.wfile.write(b'{"error":"busy"}')
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"marked_bad":true}')

            def log_message(self, fmt, *args):
                pass

        class GatewayHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"status":"ok","categories":[]}')

            def log_message(self, fmt, *args):
                pass

        return (
            _start_server(PromHandler),
            _start_server(AiopsHandler),
            _start_server(GatewayHandler),
        )

    def _run(
        self,
        args: list[str],
        state: dict,
        extra_env: dict[str, str] | None = None,
        migration_breaking: bool = False,
    ):
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            log_file = tmp / "cmds.log"
            marker = tmp / "rolled_back.flag"
            state["rollback_marker"] = marker
            _make_k8s_shims(tmp, log_file, marker, migration_breaking=migration_breaking)
            prom_srv, aiops_srv, gw_srv = self._make_mock_servers(state)
            try:
                env = {
                    **os.environ,
                    "HOME": str(tmp / "home"),
                    "PATH": f"{tmp}:{os.environ['PATH']}",
                    "PROMETHEUS_URL": f"http://127.0.0.1:{prom_srv.server_address[1]}",
                    "AIOPS_URL": f"http://127.0.0.1:{aiops_srv.server_address[1]}",
                    "AIOPS_API_TOKEN": "secret_aiops_tok_ops06_987",
                    "GATEWAY_BASE_URL": f"http://127.0.0.1:{gw_srv.server_address[1]}",
                    "SMOKE_RETRIES": "1",
                    "SMOKE_RETRY_DELAY": "0",
                    "PROMETHEUS_RECOVERY_RETRIES": "2",
                    "PROMETHEUS_RECOVERY_INTERVAL": "0",
                    "AIOPS_NOTIFY_RETRY_DELAY": "0",
                }
                if extra_env:
                    env.update(extra_env)
                res = subprocess.run(
                    ["bash", str(ROLLBACK_SH), *args],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                logged = log_file.read_text(encoding="utf-8") if log_file.exists() else ""
                return res, logged
            finally:
                for srv in (prom_srv, aiops_srv, gw_srv):
                    srv.shutdown()
                    srv.server_close()

    def test_auto_on_metrics_healthy_does_not_rollback(self) -> None:
        state = {
            "pre_err": 0.002,
            "pre_p95": 0.18,
            "post_err": 0.002,
            "post_p95": 0.18,
            "prom_queries": [],
            "aiops_gets": [],
            "aiops_posts": [],
        }
        res, logged = self._run(
            ["--auto-on-metrics", "order", "", "nexusmart-staging"],
            state,
        )
        self.assertEqual(res.returncode, 0, f"stderr={res.stderr}\nstdout={res.stdout}")
        self.assertNotIn("helm rollback", logged)
        self.assertEqual(state["aiops_posts"], [])
        self.assertGreaterEqual(len(state["prom_queries"]), 2)
        self.assertTrue(any('service="order"' in q for q in state["prom_queries"]))

    def test_auto_on_metrics_error_rate_breach_rolls_back_marks_bad_and_verifies_recovery(self) -> None:
        state = {
            "pre_err": 0.12,
            "pre_p95": 0.25,
            "post_err": 0.004,
            "post_p95": 0.20,
            "prom_queries": [],
            "aiops_gets": [],
            "aiops_posts": [],
        }
        res, logged = self._run(
            ["--auto-on-metrics", "order", "", "nexusmart-staging"],
            state,
        )
        # Exit 2 indicates post-deploy metric breach triggered a verified auto-rollback (blocks promotion).
        self.assertEqual(res.returncode, 2, f"stderr={res.stderr}\nstdout={res.stdout}")
        self.assertIn("helm rollback order 1", logged)
        self.assertNotIn("secret_aiops_tok_ops06_987", res.stdout)
        self.assertNotIn("secret_aiops_tok_ops06_987", res.stderr)
        self.assertEqual(len(state["aiops_gets"]), 1)
        self.assertEqual(state["aiops_gets"][0]["path"], "/api/v1/deploys?service=order")
        self.assertEqual(state["aiops_gets"][0]["auth"], "Bearer secret_aiops_tok_ops06_987")
        self.assertEqual(len(state["aiops_posts"]), 1)
        post = state["aiops_posts"][0]
        self.assertEqual(post["path"], "/api/v1/deploys/dep-latest-99/mark-bad")
        self.assertEqual(post["auth"], "Bearer secret_aiops_tok_ops06_987")
        self.assertEqual(post["body"]["service"], "order")
        self.assertEqual(post["body"]["rollback_revision"], "1")
        self.assertEqual(post["body"]["triggered_by"], "rollback.sh")
        self.assertIn("error_rate=0.1200", post["body"]["reason"])

    def test_auto_on_metrics_p95_breach_fails_when_post_rollback_does_not_recover(self) -> None:
        state = {
            "pre_err": 0.001,
            "pre_p95": 2.40,
            "post_err": 0.001,
            "post_p95": 2.10,
            "prom_queries": [],
            "aiops_gets": [],
            "aiops_posts": [],
        }
        res, logged = self._run(
            ["--auto-on-metrics", "--p95-threshold", "1.5", "order", "", "nexusmart-staging"],
            state,
        )
        self.assertEqual(res.returncode, 1, "must exit 1 when post-rollback p95 fails to recover")
        self.assertIn("helm rollback order 1", logged)
        self.assertEqual(len(state["aiops_posts"]), 1)
        self.assertIn("recovery verification FAILED", res.stderr)

    def test_auto_on_metrics_still_respects_migration_breaking_guard(self) -> None:
        state = {
            "pre_err": 0.25,
            "pre_p95": 3.0,
            "post_err": 0.001,
            "post_p95": 0.1,
            "prom_queries": [],
            "aiops_gets": [],
            "aiops_posts": [],
        }
        res, logged = self._run(
            ["--auto-on-metrics", "order", "", "nexusmart-staging"],
            state,
            migration_breaking=True,
        )
        self.assertEqual(res.returncode, 1)
        self.assertIn("migration-breaking", res.stderr)
        self.assertNotIn("helm rollback", logged)
        self.assertEqual(state["aiops_posts"], [])

    def test_explicit_deploy_id_retries_mark_bad_and_exits_zero_on_manual_rollback(self) -> None:
        state = {
            "pre_err": 0.001,
            "pre_p95": 0.10,
            "post_err": 0.001,
            "post_p95": 0.10,
            "fail_first_mark_bad": True,
            "prom_queries": [],
            "aiops_gets": [],
            "aiops_posts": [],
        }
        res, logged = self._run(
            ["--deploy-id", "dep-explicit-42", "order", "1", "nexusmart-staging"],
            state,
        )
        self.assertEqual(res.returncode, 0, f"stderr={res.stderr}\nstdout={res.stdout}")
        self.assertIn("helm rollback order 1", logged)
        self.assertEqual(state["aiops_gets"], [], "explicit --deploy-id should skip GET /api/v1/deploys")
        self.assertEqual(len(state["aiops_posts"]), 2, "must retry once after initial 503")
        self.assertEqual(state["aiops_posts"][-1]["path"], "/api/v1/deploys/dep-explicit-42/mark-bad")
        self.assertNotIn("secret_aiops_tok_ops06_987", res.stdout + res.stderr)


if __name__ == "__main__":
    unittest.main()
