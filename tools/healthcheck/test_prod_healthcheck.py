"""Unit tests for tools/healthcheck/prod_healthcheck.py (stdlib only, no network/docker)."""

from __future__ import annotations

from collections import namedtuple
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
from typing import Any
import unittest

_MODULE_PATH = Path(__file__).resolve().parent / "prod_healthcheck.py"
_SPEC = importlib.util.spec_from_file_location("prod_healthcheck", _MODULE_PATH)
assert _SPEC is not None and _SPEC.loader is not None
hc = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(hc)

_DiskUsage = namedtuple("_DiskUsage", ["total", "used", "free"])
_GIB = 1024**3


class _LocalHTTPServer:
    """Ephemeral 127.0.0.1 HTTP server with per-path programmable behavior."""

    def __init__(self, handler_fn: Any) -> None:
        self._handler_fn = handler_fn
        self.requests: list[str] = []
        self._lock = threading.Lock()
        outer = self

        class _Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                with outer._lock:
                    outer.requests.append(self.path)
                status, ctype, body = outer._handler_fn(self.path, len(outer.requests))
                try:
                    self.send_response(status)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    if body:
                        self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    pass

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"
        self._thread = threading.Thread(
            target=self.server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True
        )

    def __enter__(self) -> _LocalHTTPServer:
        self._thread.start()
        return self

    def __exit__(self, *args: Any) -> None:
        self.server.shutdown()
        self.server.server_close()
        self._thread.join(timeout=2)


class _FakeSMTPBase:
    sent: list[dict[str, Any]] = []
    fail_with: Exception | None = None
    is_ssl: bool = False

    def __init__(self, host: str, port: int, timeout: float = 15.0, context: Any = None) -> None:
        self.host = host
        self.port = port
        self.timeout = timeout
        self.context = context
        self.ehlo_count = 0
        self.starttls_called = False
        self.login_args: tuple[str, str] | None = None

    def __enter__(self) -> _FakeSMTPBase:
        if self.fail_with is not None:
            raise self.fail_with
        return self

    def __exit__(self, *args: Any) -> None:
        return None

    def ehlo(self) -> None:
        self.ehlo_count += 1

    def starttls(self, context: Any = None) -> None:
        self.starttls_called = True
        self.context = context

    def login(self, user: str, password: str) -> None:
        if self.fail_with is not None:
            raise self.fail_with
        self.login_args = (user, password)

    def send_message(self, msg: Any, from_addr: Any = None, to_addrs: Any = None) -> None:
        if self.fail_with is not None:
            raise self.fail_with
        self.__class__.sent.append(
            {
                "host": self.host,
                "port": self.port,
                "ssl": self.is_ssl,
                "starttls": self.starttls_called,
                "login": self.login_args,
                "from_addr": from_addr,
                "to_addrs": list(to_addrs) if to_addrs is not None else [],
                "subject": str(msg["Subject"]),
                "body": msg.get_content(),
            }
        )


def _make_smtp_pair(fail_with: Exception | None = None) -> tuple[type[Any], type[Any], list[dict[str, Any]]]:
    sent: list[dict[str, Any]] = []

    class FakeSMTP(_FakeSMTPBase):
        is_ssl = False

    class FakeSMTPSSL(_FakeSMTPBase):
        is_ssl = True

    FakeSMTP.sent = sent
    FakeSMTPSSL.sent = sent
    FakeSMTP.fail_with = fail_with
    FakeSMTPSSL.fail_with = fail_with
    return FakeSMTP, FakeSMTPSSL, sent


def _make_docker_runner(
    ps_stdout: str,
    inspect_map: dict[str, str],
    *,
    ps_rc: int = 0,
    ps_stderr: str = "",
) -> tuple[Any, list[list[str]]]:
    calls: list[list[str]] = []

    def fake_runner(
        cmd: list[str],
        *,
        cwd: Path | None = None,
        timeout: float = 15.0,
    ) -> subprocess.CompletedProcess[str]:
        calls.append(list(cmd))
        if cmd[:2] == ["docker", "compose"]:
            return subprocess.CompletedProcess(cmd, ps_rc, stdout=ps_stdout, stderr=ps_stderr)
        if cmd[:2] == ["docker", "inspect"]:
            assert "-f" in cmd, "docker inspect MUST always pass -f"
            target = cmd[-1]
            if target not in inspect_map:
                return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="No such object")
            return subprocess.CompletedProcess(cmd, 0, stdout=inspect_map[target] + "\n", stderr="")
        raise AssertionError(f"unexpected command: {cmd}")

    return fake_runner, calls


class CheckHttpTests(unittest.TestCase):
    def test_healthy_200_and_gateway_source(self) -> None:
        def handler(path: str, _n: int) -> tuple[int, str, bytes]:
            if path == "/":
                return 200, "text/html", b"<html>ok</html>"
            if path == "/api/site-templates":
                payload = {"templates": [{"id": "editorial"}], "total": 1, "source": "gateway"}
                return 200, "application/json", json.dumps(payload).encode("utf-8")
            return 404, "text/plain", b"not found"

        with _LocalHTTPServer(handler) as srv:
            errors = hc.check_http(srv.base_url, timeout=2.0, retries=1, retry_delay=0.0)
        self.assertEqual(errors, [])

    def test_gateway_dead_returns_fallback_detected(self) -> None:
        def handler(path: str, _n: int) -> tuple[int, str, bytes]:
            if path == "/":
                return 200, "text/html", b"<html>home still 200</html>"
            if path == "/api/site-templates":
                payload = {"templates": [{"id": "editorial"}], "total": 1, "source": "fallback"}
                return 200, "application/json", json.dumps(payload).encode("utf-8")
            return 404, "text/plain", b"not found"

        with _LocalHTTPServer(handler) as srv:
            errors = hc.check_http(srv.base_url, timeout=2.0, retries=1, retry_delay=0.0)
            self.assertEqual(srv.requests.count("/api/site-templates"), 2)
        self.assertEqual(len(errors), 1)
        self.assertIn("/api/site-templates", errors[0])
        self.assertIn("fallback", errors[0])

    def test_http_502_retries_and_reports(self) -> None:
        def handler(_path: str, _n: int) -> tuple[int, str, bytes]:
            return 502, "text/plain", b"Bad Gateway"

        with _LocalHTTPServer(handler) as srv:
            errors = hc.check_http(srv.base_url, timeout=2.0, retries=1, retry_delay=0.0)
            self.assertEqual(srv.requests.count("/"), 2)
            self.assertEqual(srv.requests.count("/api/site-templates"), 2)
        self.assertEqual(len(errors), 2)
        self.assertTrue(all("502" in e for e in errors))

    def test_timeout_retries_and_reports(self) -> None:
        release = threading.Event()

        def handler(path: str, _n: int) -> tuple[int, str, bytes]:
            if path == "/api/site-templates":
                release.wait(timeout=2.0)
                return 200, "application/json", b"{}"
            return 200, "text/html", b"ok"

        with _LocalHTTPServer(handler) as srv:
            try:
                errors = hc.check_http(srv.base_url, timeout=0.1, retries=1, retry_delay=0.0)
            finally:
                release.set()
        self.assertEqual(len(errors), 1)
        self.assertIn("timeout", errors[0].lower())

    def test_transient_502_recovers_on_retry(self) -> None:
        api_hits = {"n": 0}

        def handler(path: str, _n: int) -> tuple[int, str, bytes]:
            if path == "/":
                return 200, "text/html", b"ok"
            api_hits["n"] += 1
            if api_hits["n"] == 1:
                return 502, "text/plain", b"transient"
            payload = {"templates": [{"id": "editorial"}], "total": 1, "source": "gateway"}
            return 200, "application/json", json.dumps(payload).encode("utf-8")

        with _LocalHTTPServer(handler) as srv:
            errors = hc.check_http(srv.base_url, timeout=2.0, retries=1, retry_delay=0.0)
        self.assertEqual(errors, [])
        self.assertEqual(api_hits["n"], 2)

    def test_empty_or_invalid_json_body_on_site_templates(self) -> None:
        cases = [b"", b"<html>not json</html>", b'{"source": "gateway", "templates": []}']
        for body in cases:
            def handler(path: str, _n: int, payload: bytes = body) -> tuple[int, str, bytes]:
                if path == "/":
                    return 200, "text/html", b"ok"
                return 200, "application/json", payload

            with _LocalHTTPServer(handler) as srv:
                errors = hc.check_http(srv.base_url, timeout=2.0, retries=0, retry_delay=0.0)
            self.assertEqual(len(errors), 1)
            self.assertIn("/api/site-templates", errors[0])


class CheckDockerTests(unittest.TestCase):
    def test_running_and_healthy_ndjson_and_array(self) -> None:
        ndjson = "\n".join(
            [
                json.dumps({"ID": "c1", "Service": "gateway", "State": "running", "Health": "healthy"}),
                json.dumps({"ID": "c2", "Service": "seaweedfs", "State": "running", "Health": "healthy"}),
            ]
        )
        runner, calls = _make_docker_runner(ndjson, {"c1": "0 running", "c2": "2 running"})
        restarts: dict[str, int] = {}
        errors = hc.check_docker(Path("/tmp"), {}, new_restarts=restarts, runner=runner)
        self.assertEqual(errors, [])
        self.assertEqual(restarts, {"gateway": 0, "seaweedfs": 2})
        inspect_calls = [c for c in calls if c[:2] == ["docker", "inspect"]]
        self.assertEqual(len(inspect_calls), 2)
        for cmd in inspect_calls:
            self.assertEqual(cmd[:4], ["docker", "inspect", "-f", "{{.RestartCount}} {{.State.Status}}"])

        arr_json = json.dumps(
            [{"ID": "c1", "Service": "gateway", "State": "running", "Health": "healthy"}]
        )
        runner2, _ = _make_docker_runner(arr_json, {"c1": "0 running"})
        self.assertEqual(hc.check_docker(Path("/tmp"), {"gateway": 0}, runner=runner2), [])

    def test_exited_unhealthy_and_restart_increase(self) -> None:
        ps_out = "\n".join(
            [
                json.dumps({"ID": "c1", "Service": "seaweedfs", "State": "exited", "Health": ""}),
                json.dumps({"ID": "c2", "Service": "user", "State": "running", "Health": "unhealthy"}),
                json.dumps({"ID": "c3", "Service": "gateway", "State": "running", "Health": "healthy"}),
            ]
        )
        runner, _ = _make_docker_runner(
            ps_out,
            {"c1": "0 exited", "c2": "0 running", "c3": "5 running"},
        )
        new_restarts: dict[str, int] = {}
        errors = hc.check_docker(
            Path("/tmp"),
            {"seaweedfs": 0, "user": 0, "gateway": 2},
            new_restarts=new_restarts,
            runner=runner,
        )
        self.assertEqual(new_restarts, {"seaweedfs": 0, "user": 0, "gateway": 5})
        joined = "\n".join(errors)
        self.assertIn("seaweedfs", joined)
        self.assertIn("exited", joined)
        self.assertIn("user", joined)
        self.assertIn("unhealthy", joined)
        self.assertIn("gateway", joined)
        self.assertIn("2 -> 5", joined)

    def test_empty_ps_and_ps_error_report_errors(self) -> None:
        runner, _ = _make_docker_runner("", {})
        errors = hc.check_docker(Path("/tmp"), {}, runner=runner)
        self.assertEqual(len(errors), 1)
        self.assertIn("không có container", errors[0])

        err_runner, _ = _make_docker_runner("", {}, ps_rc=1, ps_stderr="cannot connect to daemon")
        errors2 = hc.check_docker(Path("/tmp"), {}, runner=err_runner)
        self.assertEqual(len(errors2), 1)
        self.assertIn("cannot connect to daemon", errors2[0])


class CheckK8sTests(unittest.TestCase):
    def _run(self, passes: list[Any], prev: dict[str, int] | None = None) -> tuple[list[str], dict[str, int], list[float]]:
        """Each pass is (ready replicas of web, restart count of web) or an stderr text for a failing kubectl."""
        calls: list[int] = []
        slept: list[float] = []

        def runner(cmd: Any, *, cwd: Any = None, timeout: float = 0) -> subprocess.CompletedProcess[str]:
            state = passes[min(len(calls) // len(hc.K8S_NAMESPACES), len(passes) - 1)]
            calls.append(1)
            if isinstance(state, str):
                return subprocess.CompletedProcess(cmd, 1, "", state)
            if "monitoring" in cmd:
                items = [{"kind": "DaemonSet", "metadata": {"name": "promtail"}, "spec": {},
                          "status": {"desiredNumberScheduled": 1, "numberReady": 1}}]
            else:
                items = [
                    {"kind": "Deployment", "metadata": {"name": "web"}, "spec": {"replicas": 1},
                     "status": {"readyReplicas": state[0]}},
                    {"kind": "Pod", "metadata": {"name": "web-1"},
                     "status": {"containerStatuses": [{"name": "web", "restartCount": state[1]}]}},
                ]
            return subprocess.CompletedProcess(cmd, 0, json.dumps({"items": items}), "")

        new: dict[str, int] = {}
        errors = hc.check_k8s(Path("/k"), prev, new_restarts=new, runner=runner, sleep_fn=slept.append)
        return errors, new, slept

    def test_ready_workloads_pass_without_waiting(self) -> None:
        self.assertEqual(self._run([(1, 2)], {"k8s/web": 2}), ([], {"k8s/web": 2}, []))

    def test_short_outage_is_ignored_and_lasting_one_reported(self) -> None:
        self.assertEqual(self._run([(0, 0), (1, 0)])[0], [])
        self.assertEqual(self._run([(0, 0)])[0], ["k8s web: sẵn sàng 0/1"])

    def test_restart_increase_and_replaced_pod(self) -> None:
        self.assertEqual(self._run([(1, 3)], {"k8s/web": 2})[0], ["k8s/web: RestartCount tăng (2 -> 3)"])
        self.assertEqual(self._run([(1, 0)], {"k8s/web": 5})[0], [])

    def test_unreachable_cluster_is_an_error(self) -> None:
        errors = self._run(["connection refused"])[0]
        self.assertEqual(len(errors), len(hc.K8S_NAMESPACES))
        self.assertIn("connection refused", errors[0])


class CheckDiskAndEnvTests(unittest.TestCase):
    def test_disk_ok_and_low(self) -> None:
        self.assertEqual(
            hc.check_disk(
                Path("/tmp"),
                10.0,
                disk_usage_fn=lambda _p: _DiskUsage(100 * _GIB, 80 * _GIB, 20 * _GIB),
            ),
            [],
        )
        low_errors = hc.check_disk(
            Path("/tmp"),
            10.0,
            disk_usage_fn=lambda _p: _DiskUsage(100 * _GIB, 97 * _GIB, int(3.2 * _GIB)),
        )
        self.assertEqual(len(low_errors), 1)
        self.assertIn("3.20 GiB", low_errors[0])

        def boom(_p: Any) -> Any:
            raise FileNotFoundError("missing")

        err = hc.check_disk(Path("/nonexistent"), 10.0, disk_usage_fn=boom)
        self.assertEqual(len(err), 1)
        self.assertIn("FileNotFoundError", err[0])

    def test_parse_args_defaults(self) -> None:
        args = hc.parse_args([])
        self.assertEqual(args.base_url, "https://nexusmartai.store")
        self.assertEqual(args.compose_dir, "~/nexusmart-prod/src")
        self.assertIsNone(args.env_file)
        self.assertEqual(args.state_file, "~/.local/state/nm-prod-healthcheck.json")
        self.assertEqual(args.min_free_gib, 10.0)
        self.assertEqual(args.backup_dir, "~/nexusmart-prod-backups/daily")
        self.assertEqual(args.max_backup_age_hours, 26.0)
        self.assertFalse(args.dry_run)

        custom = hc.parse_args(["--backup-dir", "/tmp/custom-backups", "--max-backup-age-hours", "12.5"])
        self.assertEqual(custom.backup_dir, "/tmp/custom-backups")
        self.assertEqual(custom.max_backup_age_hours, 12.5)

    def test_load_allowed_env_filters_secrets_and_unquotes(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            env_path = Path(td) / ".env"
            env_path.write_text(
                "\n".join(
                    [
                        "# comment",
                        "POSTGRES_PASSWORD=super-db-secret",
                        "JWT_SECRET=super-jwt-secret",
                        'SMTP_HOST=smtp.resend.com',
                        "SMTP_PORT=587",
                        'SMTP_FROM="NexusMart <no-reply@nexusmartai.store>"',
                        "SMTP_USERNAME=resend",
                        "SMTP_PASSWORD='my-smtp-secret-value'",
                        "export HEALTHCHECK_ALERT_TO=ops@example.com, dev@example.com # inline comment",
                    ]
                )
                + "\n",
                encoding="utf-8",
            )
            loaded = hc.load_allowed_env(env_path)
        self.assertNotIn("POSTGRES_PASSWORD", loaded)
        self.assertNotIn("JWT_SECRET", loaded)
        self.assertEqual(loaded["SMTP_HOST"], "smtp.resend.com")
        self.assertEqual(loaded["SMTP_FROM"], "NexusMart <no-reply@nexusmartai.store>")
        self.assertEqual(loaded["SMTP_PASSWORD"], "my-smtp-secret-value")
        self.assertEqual(loaded["HEALTHCHECK_ALERT_TO"], "ops@example.com, dev@example.com")


def _create_backup_snapshot(backup_dir: Path, snap_name: str) -> Path:
    backup_dir.mkdir(parents=True, exist_ok=True)
    snap_dir = backup_dir / snap_name
    snap_dir.mkdir(parents=True, exist_ok=True)
    latest = backup_dir / "latest"
    if latest.is_symlink() or latest.exists():
        latest.unlink()
    os.symlink(snap_name, latest)
    return snap_dir


class CheckBackupAgeTests(unittest.TestCase):
    def test_fresh_snapshot_ok(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            backup_dir = Path(td) / "daily"
            _create_backup_snapshot(backup_dir, "20261211T193000Z")
            now_4h = datetime(2026, 12, 12, 0, 0, 0, tzinfo=timezone.utc).timestamp()
            self.assertEqual(hc.check_backup_age(backup_dir, 26.0, now_4h), [])
            now_exact = datetime(2026, 12, 12, 21, 30, 0, tzinfo=timezone.utc).timestamp()
            self.assertEqual(hc.check_backup_age(backup_dir, 26.0, now_exact), [])

    def test_stale_snapshot_reports_age_and_threshold(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            backup_dir = Path(td) / "daily"
            _create_backup_snapshot(backup_dir, "20261210T193000Z")
            now_ts = datetime(2026, 12, 12, 2, 30, 0, tzinfo=timezone.utc).timestamp()
            errors = hc.check_backup_age(backup_dir, 26.0, now_ts)
            self.assertEqual(len(errors), 1)
            self.assertIn("20261210T193000Z", errors[0])
            self.assertIn("31.0", errors[0])
            self.assertIn("26", errors[0])

    def test_missing_latest_reports_error(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            empty_dir = Path(td) / "empty"
            empty_dir.mkdir()
            (empty_dir / "20261211T193000Z").mkdir()
            now_ts = datetime(2026, 12, 12, 0, 0, 0, tzinfo=timezone.utc).timestamp()

            errors_empty = hc.check_backup_age(empty_dir, 26.0, now_ts)
            self.assertEqual(len(errors_empty), 1)
            self.assertIn("latest", errors_empty[0])

            errors_missing_dir = hc.check_backup_age(Path(td) / "nonexistent", 26.0, now_ts)
            self.assertEqual(len(errors_missing_dir), 1)
            self.assertIn("latest", errors_missing_dir[0])

    def test_dangling_symlink_and_non_dir_or_non_symlink_report_error(self) -> None:
        now_ts = datetime(2026, 12, 12, 0, 0, 0, tzinfo=timezone.utc).timestamp()
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)

            # Dangling symlink (target does not exist)
            dangling_dir = root / "dangling"
            dangling_dir.mkdir()
            os.symlink("20261211T193000Z", dangling_dir / "latest")
            err_dangling = hc.check_backup_age(dangling_dir, 26.0, now_ts)
            self.assertEqual(len(err_dangling), 1)
            self.assertIn("treo", err_dangling[0])

            # Symlink pointing to a regular file, not a directory
            file_target_dir = root / "file_target"
            file_target_dir.mkdir()
            (file_target_dir / "20261211T193000Z").write_text("not a dir", encoding="utf-8")
            os.symlink("20261211T193000Z", file_target_dir / "latest")
            err_file = hc.check_backup_age(file_target_dir, 26.0, now_ts)
            self.assertEqual(len(err_file), 1)
            self.assertIn("thư mục", err_file[0])

            # Regular file named latest (not a symlink)
            plain_dir = root / "plain"
            plain_dir.mkdir()
            (plain_dir / "latest").write_text("20261211T193000Z", encoding="utf-8")
            err_plain = hc.check_backup_age(plain_dir, 26.0, now_ts)
            self.assertEqual(len(err_plain), 1)
            self.assertIn("symlink", err_plain[0])

    def test_unparseable_snapshot_name_reports_error(self) -> None:
        now_ts = datetime(2026, 12, 12, 0, 0, 0, tzinfo=timezone.utc).timestamp()
        with tempfile.TemporaryDirectory() as td:
            for bad_name in ("garbage-dir", "2026121T123Z"):
                backup_dir = Path(td) / f"case_{bad_name}"
                _create_backup_snapshot(backup_dir, bad_name)
                errors = hc.check_backup_age(backup_dir, 26.0, now_ts)
                self.assertEqual(len(errors), 1, f"expected error for {bad_name!r}, got {errors}")
                self.assertIn(bad_name, errors[0])


class AlertStateAndEndToEndTests(unittest.TestCase):
    def _write_env(self, path: Path, *, port: int = 587, recipients: str = "a@example.com, b@example.com") -> str:
        secret = "TOP_SECRET_SMTP_PASS_998877"
        lines = [
            "POSTGRES_PASSWORD=DB_SECRET_NEVER_LOG",
            "SMTP_HOST=smtp.example.test",
            f"SMTP_PORT={port}",
            'SMTP_FROM="NexusMart <no-reply@nexusmartai.store>"',
            "SMTP_USERNAME=resend",
            f"SMTP_PASSWORD={secret}",
        ]
        if recipients:
            lines.append(f"HEALTHCHECK_ALERT_TO={recipients}")
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return secret

    def _assert_all_lines_json_and_no_secrets(self, text: str, *secrets: str) -> list[dict[str, Any]]:
        lines = [ln for ln in text.splitlines() if ln.strip()]
        self.assertGreater(len(lines), 0)
        parsed: list[dict[str, Any]] = []
        for ln in lines:
            parsed.append(json.loads(ln))
        for secret in secrets:
            self.assertNotIn(secret, text)
        self.assertNotIn("Authorization", text)
        return parsed

    def test_state_transitions_reminder_recovery_and_no_password_in_logs(self) -> None:
        state_holder = {"healthy": True}

        def handler(path: str, _n: int) -> tuple[int, str, bytes]:
            if path == "/":
                return 200, "text/html", b"ok"
            src = "gateway" if state_holder["healthy"] else "fallback"
            return (
                200,
                "application/json",
                json.dumps({"templates": [{"id": "editorial"}], "source": src}).encode("utf-8"),
            )

        ps_ok = json.dumps({"ID": "c1", "Service": "gateway", "State": "running", "Health": "healthy"})
        docker_runner, _ = _make_docker_runner(ps_ok, {"c1": "0 running"})
        disk_ok = lambda _p: _DiskUsage(100 * _GIB, 50 * _GIB, 50 * _GIB)
        smtp_cls, smtp_ssl_cls, sent = _make_smtp_pair()
        t0 = datetime(2026, 12, 9, 10, 0, 0, tzinfo=timezone(timedelta(hours=7)))

        with tempfile.TemporaryDirectory() as td, _LocalHTTPServer(handler) as srv:
            env_path = Path(td) / ".env"
            state_path = Path(td) / "state.json"
            backup_dir = Path(td) / "backups"
            _create_backup_snapshot(backup_dir, "20261209T023000Z")
            secret = self._write_env(env_path, port=587)
            out = io.StringIO()

            def step(offset_minutes: int, *, dry_run: bool = False) -> int:
                return hc.run_once(
                    base_url=srv.base_url,
                    compose_dir=td,
                    env_file=env_path,
                    state_file=state_path,
                    min_free_gib=10.0,
                    backup_dir=backup_dir,
                    max_backup_age_hours=26.0,
                    dry_run=dry_run,
                    now_dt=t0 + timedelta(minutes=offset_minutes),
                    http_timeout=2.0,
                    http_retry_delay=0.0,
                    docker_runner=docker_runner,
                    disk_usage_fn=disk_ok,
                    smtp_cls=smtp_cls,
                    smtp_ssl_cls=smtp_ssl_cls,
                    stdout=out,
                )

            # 1. Healthy -> healthy: exit 0, no email.
            self.assertEqual(step(0), 0)
            self.assertEqual(len(sent), 0)

            # 2. Broken with --dry-run: exit 1, NO email, state still ok.
            state_holder["healthy"] = False
            self.assertEqual(step(5, dry_run=True), 1)
            self.assertEqual(len(sent), 0)
            self.assertEqual(hc.load_state(state_path)["status"], "ok")

            # 3. Healthy -> broken: exit 1, sends 1 email (STARTTLS on 587).
            self.assertEqual(step(10), 1)
            self.assertEqual(len(sent), 1)
            self.assertTrue(sent[0]["subject"].startswith("[nexusmart prod] HỎNG:"))
            self.assertTrue(sent[0]["starttls"])
            self.assertFalse(sent[0]["ssl"])
            self.assertEqual(sent[0]["to_addrs"], ["a@example.com", "b@example.com"])
            self.assertEqual(sent[0]["from_addr"], "no-reply@nexusmartai.store")
            self.assertIn("2026-12-09T10:10:00+07:00", sent[0]["body"])
            self.assertIn("/api/site-templates", sent[0]["body"])

            # 4. Still broken at +1h and +5h59m: no extra email.
            self.assertEqual(step(70), 1)
            self.assertEqual(step(10 + 359), 1)
            self.assertEqual(len(sent), 1)

            # 5. Still broken at +6h: sends reminder email.
            self.assertEqual(step(10 + 360), 1)
            self.assertEqual(len(sent), 2)
            self.assertTrue(sent[1]["subject"].startswith("[nexusmart prod] HỎNG:"))

            # 6. Broken -> healthy: exit 0, sends recovery email.
            state_holder["healthy"] = True
            self.assertEqual(step(10 + 365), 0)
            self.assertEqual(len(sent), 3)
            self.assertEqual(sent[2]["subject"], "[nexusmart prod] Đã hồi phục")
            self.assertIn("2026-12-09T16:15:00+07:00", sent[2]["body"])

            # 7. Still healthy: no extra email.
            self.assertEqual(step(10 + 370), 0)
            self.assertEqual(len(sent), 3)

            self._assert_all_lines_json_and_no_secrets(out.getvalue(), secret, "DB_SECRET_NEVER_LOG")

    def test_smtp_ssl_on_port_465(self) -> None:
        smtp_cls, smtp_ssl_cls, sent = _make_smtp_pair()
        env = {
            "SMTP_HOST": "smtp.example.test",
            "SMTP_PORT": "465",
            "SMTP_USERNAME": "resend",
            "SMTP_PASSWORD": "secret-465-password",
            "SMTP_FROM": "no-reply@nexusmartai.store",
        }
        hc.send_smtp_alert(
            env,
            ["ops@example.com"],
            "[nexusmart prod] HỎNG: test",
            "chi tiết lỗi\n",
            smtp_cls=smtp_cls,
            smtp_ssl_cls=smtp_ssl_cls,
        )
        self.assertEqual(len(sent), 1)
        self.assertTrue(sent[0]["ssl"])
        self.assertFalse(sent[0]["starttls"])
        self.assertEqual(sent[0]["port"], 465)

    def test_no_recipients_logs_alert_line_and_smtp_error_scrubs_password(self) -> None:
        def handler(_path: str, _n: int) -> tuple[int, str, bytes]:
            return 502, "text/plain", b"down"

        ps_ok = json.dumps({"ID": "c1", "Service": "gateway", "State": "running", "Health": "healthy"})
        docker_runner, _ = _make_docker_runner(ps_ok, {"c1": "0 running"})
        disk_ok = lambda _p: _DiskUsage(100 * _GIB, 50 * _GIB, 50 * _GIB)

        with tempfile.TemporaryDirectory() as td, _LocalHTTPServer(handler) as srv:
            t0 = datetime(2026, 12, 9, 10, 0, 0, tzinfo=timezone(timedelta(hours=7)))
            backup_dir = Path(td) / "backups"
            _create_backup_snapshot(backup_dir, "20261209T023000Z")

            # Case A: missing HEALTHCHECK_ALERT_TO
            env_no_to = Path(td) / "no_to.env"
            secret = self._write_env(env_no_to, recipients="")
            out_a = io.StringIO()
            smtp_cls, smtp_ssl_cls, sent = _make_smtp_pair()
            rc = hc.run_once(
                base_url=srv.base_url,
                compose_dir=td,
                env_file=env_no_to,
                state_file=Path(td) / "state_a.json",
                backup_dir=backup_dir,
                max_backup_age_hours=26.0,
                now_dt=t0,
                http_timeout=2.0,
                http_retry_delay=0.0,
                docker_runner=docker_runner,
                disk_usage_fn=disk_ok,
                smtp_cls=smtp_cls,
                smtp_ssl_cls=smtp_ssl_cls,
                stdout=out_a,
            )
            self.assertEqual(rc, 1)
            self.assertEqual(len(sent), 0)
            self.assertIn("ALERT (chưa cấu hình người nhận):", out_a.getvalue())
            self._assert_all_lines_json_and_no_secrets(out_a.getvalue(), secret, "DB_SECRET_NEVER_LOG")

            # Case B: SMTP raises error containing the password -> password MUST be scrubbed in logs
            env_with_to = Path(td) / "with_to.env"
            secret_b = self._write_env(env_with_to, recipients="ops@example.com")
            fail_smtp, fail_ssl, _ = _make_smtp_pair(
                fail_with=RuntimeError(f"auth failed for {secret_b} Authorization: Bearer abc.def")
            )
            out_b = io.StringIO()
            rc_b = hc.run_once(
                base_url=srv.base_url,
                compose_dir=td,
                env_file=env_with_to,
                state_file=Path(td) / "state_b.json",
                backup_dir=backup_dir,
                max_backup_age_hours=26.0,
                now_dt=t0,
                http_timeout=2.0,
                http_retry_delay=0.0,
                docker_runner=docker_runner,
                disk_usage_fn=disk_ok,
                smtp_cls=fail_smtp,
                smtp_ssl_cls=fail_ssl,
                stdout=out_b,
            )
            self.assertEqual(rc_b, 1)
            records = self._assert_all_lines_json_and_no_secrets(
                out_b.getvalue(), secret_b, "DB_SECRET_NEVER_LOG", "Bearer abc.def"
            )
            self.assertTrue(any(r.get("event") == "alert_send_failed" for r in records))
            # Failed alert delivery must not persist status=fail, so next run retries sending.
            self.assertFalse((Path(td) / "state_b.json").exists())

    def test_run_once_returns_1_when_backup_stale_despite_healthy_http_docker_disk(self) -> None:
        def handler(path: str, _n: int) -> tuple[int, str, bytes]:
            if path == "/":
                return 200, "text/html", b"ok"
            payload = {"templates": [{"id": "editorial"}], "source": "gateway"}
            return 200, "application/json", json.dumps(payload).encode("utf-8")

        ps_ok = json.dumps({"ID": "c1", "Service": "gateway", "State": "running", "Health": "healthy"})
        docker_runner, _ = _make_docker_runner(ps_ok, {"c1": "0 running"})
        disk_ok = lambda _p: _DiskUsage(100 * _GIB, 50 * _GIB, 50 * _GIB)
        smtp_cls, smtp_ssl_cls, sent = _make_smtp_pair()
        now_dt = datetime(2026, 12, 12, 9, 30, 0, tzinfo=timezone(timedelta(hours=7)))  # 02:30Z

        with tempfile.TemporaryDirectory() as td, _LocalHTTPServer(handler) as srv:
            env_path = Path(td) / ".env"
            state_path = Path(td) / "state.json"
            backup_dir = Path(td) / "backups"
            _create_backup_snapshot(backup_dir, "20261210T193000Z")  # 31.0h before 2026-12-12T02:30Z
            secret = self._write_env(env_path, port=587)
            out = io.StringIO()

            rc = hc.run_once(
                base_url=srv.base_url,
                compose_dir=td,
                env_file=env_path,
                state_file=state_path,
                min_free_gib=10.0,
                backup_dir=backup_dir,
                max_backup_age_hours=26.0,
                now_dt=now_dt,
                http_timeout=2.0,
                http_retry_delay=0.0,
                docker_runner=docker_runner,
                disk_usage_fn=disk_ok,
                smtp_cls=smtp_cls,
                smtp_ssl_cls=smtp_ssl_cls,
                stdout=out,
            )
            self.assertEqual(rc, 1)
            records = self._assert_all_lines_json_and_no_secrets(
                out.getvalue(), secret, "DB_SECRET_NEVER_LOG"
            )
            result_rec = next(r for r in records if r.get("event") == "healthcheck_result")
            self.assertEqual(result_rec["status"], "fail")
            self.assertEqual(len(result_rec["errors"]), 1)
            self.assertIn("20261210T193000Z", result_rec["errors"][0])
            self.assertIn("31.0", result_rec["errors"][0])
            self.assertEqual(len(sent), 1)
            self.assertTrue(sent[0]["subject"].startswith("[nexusmart prod] HỎNG:"))
            self.assertIn("31.0", sent[0]["body"])


if __name__ == "__main__":
    unittest.main()
