#!/usr/bin/env python3
"""Production health-check for nexusmartai.store (stdlib only).

Runs one check pass (external HTTP, local k3s workloads or Docker Compose containers, disk free space,
latest backup age), alerts on state transitions (healthy <-> broken) and every 6 hours
while still broken, logs single-line JSON to stdout, and exits 0 (healthy) or 1 (unhealthy).
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import parseaddr
import json
import os
from pathlib import Path
import re
import shutil
import smtplib
import socket
import ssl
import subprocess
import sys
import time
from typing import Any, Callable, Iterable, Sequence
import urllib.error
import urllib.request

DEFAULT_BASE_URL = "https://nexusmartai.store"
DEFAULT_COMPOSE_DIR = "~/nexusmart-prod/src"
DEFAULT_STATE_FILE = "~/.local/state/nm-prod-healthcheck.json"
DEFAULT_MIN_FREE_GIB = 10.0
DEFAULT_BACKUP_DIR = "~/nexusmart-prod-backups/daily"
DEFAULT_MAX_BACKUP_AGE_HOURS = 26.0
DEFAULT_PROJECT = "nexusmart-prod"

HTTP_TIMEOUT_SEC = 15.0
HTTP_RETRIES = 1
HTTP_RETRY_DELAY_SEC = 1.0
HTTP_MAX_BODY_BYTES = 1024 * 1024
DOCKER_TIMEOUT_SEC = 15.0
K8S_NAMESPACES = ("nexusmart-production", "monitoring")
K8S_RECHECK_SEC = 60.0
SMTP_TIMEOUT_SEC = 15.0
REMINDER_INTERVAL_SEC = 6 * 3600

SITE_TEMPLATES_PATH = "/api/site-templates"
DOCKER_INSPECT_FORMAT = "{{.RestartCount}} {{.State.Status}}"
ALLOWED_ENV_PREFIXES = ("SMTP_", "HEALTHCHECK_")
BACKUP_TIMESTAMP_FORMAT = "%Y%m%dT%H%M%SZ"

CmdRunner = Callable[..., subprocess.CompletedProcess[str]]
HttpOpener = Callable[..., Any]
DiskUsageFn = Callable[[Any], Any]


def scrub_secrets(text: str, secrets: Iterable[str] = ()) -> str:
    """Replace any non-empty secret values and Authorization bearer tokens with ***."""
    out = text
    for secret in secrets:
        if secret:
            out = out.replace(secret, "***")
    return re.sub(r"(?i)authorization\s*[:=]\s*\S+(?:\s+\S+)?", "[REDACTED]", out)


def log_json(
    level: str,
    event: str,
    *,
    stream: Any = None,
    secrets: Iterable[str] = (),
    **fields: Any,
) -> None:
    """Write a single-line JSON log record to stdout (or given stream)."""
    out_stream = sys.stdout if stream is None else stream
    record: dict[str, Any] = {
        "ts": datetime.now().astimezone().isoformat(timespec="seconds"),
        "level": level,
        "event": event,
    }
    for key, val in fields.items():
        if isinstance(val, str):
            record[key] = scrub_secrets(val, secrets)
        elif isinstance(val, list):
            record[key] = [
                scrub_secrets(item, secrets) if isinstance(item, str) else item for item in val
            ]
        else:
            record[key] = val
    out_stream.write(json.dumps(record, ensure_ascii=False) + "\n")
    out_stream.flush()


def _unquote_env_value(raw: str) -> str:
    val = raw.strip()
    if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
        inner = val[1:-1]
        if val[0] == '"':
            inner = inner.replace('\\"', '"').replace("\\\\", "\\")
        return inner
    return re.sub(r"\s+#.*$", "", val).strip()


def load_allowed_env(env_file: Path) -> dict[str, str]:
    """Read only SMTP_* and HEALTHCHECK_* keys from a .env file; ignore all other keys."""
    if not env_file.is_file():
        return {}
    result: dict[str, str] = {}
    with env_file.open("r", encoding="utf-8", errors="replace") as fh:
        for raw_line in fh:
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[7:].strip()
            key, sep, raw_val = line.partition("=")
            if not sep:
                continue
            key = key.strip()
            if not key.startswith(ALLOWED_ENV_PREFIXES):
                continue
            result[key] = _unquote_env_value(raw_val)
    return result


def _fetch_once(
    url: str,
    *,
    accept: str,
    timeout: float,
    opener: HttpOpener,
) -> tuple[int | None, bytes, str | None]:
    req = urllib.request.Request(
        url,
        method="GET",
        headers={
            "User-Agent": "NexusMart-Healthcheck/1.0",
            "Accept": accept,
            "Cache-Control": "no-cache",
        },
    )
    try:
        with opener(req, timeout=timeout) as resp:
            status = getattr(resp, "status", resp.getcode())
            body = resp.read(HTTP_MAX_BODY_BYTES)
            if status == 200:
                return status, body, None
            return status, body, f"HTTP {status}"
    except urllib.error.HTTPError as exc:
        code = exc.code
        exc.close()
        return code, b"", f"HTTP {code}"
    except (TimeoutError, socket.timeout):
        return None, b"", f"timeout sau {timeout:g}s"
    except urllib.error.URLError as exc:
        reason = exc.reason
        if isinstance(reason, (TimeoutError, socket.timeout)):
            return None, b"", f"timeout sau {timeout:g}s"
        return None, b"", f"lỗi kết nối ({type(reason).__name__}: {reason})"
    except OSError as exc:
        return None, b"", f"lỗi mạng ({type(exc).__name__})"


def _probe_url(
    url: str,
    *,
    accept: str,
    timeout: float,
    retries: int,
    retry_delay: float,
    opener: HttpOpener,
    sleep_fn: Callable[[float], None],
    validator: Callable[[bytes], str | None] | None = None,
) -> str | None:
    last_err: str | None = None
    for attempt in range(retries + 1):
        status, body, err = _fetch_once(url, accept=accept, timeout=timeout, opener=opener)
        if err is not None or status != 200:
            last_err = err or f"HTTP {status}"
        elif validator is not None:
            last_err = validator(body)
            if last_err is None:
                return None
        else:
            return None
        if attempt < retries and retry_delay > 0:
            sleep_fn(retry_delay)
    return last_err


def check_http(
    base_url: str,
    *,
    timeout: float = HTTP_TIMEOUT_SEC,
    retries: int = HTTP_RETRIES,
    retry_delay: float = HTTP_RETRY_DELAY_SEC,
    opener: HttpOpener = urllib.request.urlopen,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> list[str]:
    """Check external HTTP: GET / == 200 and GET /api/site-templates reaches gateway -> user."""
    errors: list[str] = []
    base = base_url.rstrip("/")

    root_err = _probe_url(
        f"{base}/",
        accept="text/html,*/*",
        timeout=timeout,
        retries=retries,
        retry_delay=retry_delay,
        opener=opener,
        sleep_fn=sleep_fn,
    )
    if root_err is not None:
        errors.append(f"HTTP /: {root_err}")

    api_err = _probe_url(
        f"{base}{SITE_TEMPLATES_PATH}",
        accept="application/json",
        timeout=timeout,
        retries=retries,
        retry_delay=retry_delay,
        opener=opener,
        sleep_fn=sleep_fn,
        validator=_validate_site_templates_body,
    )
    if api_err is not None:
        errors.append(f"HTTP {SITE_TEMPLATES_PATH}: {api_err}")

    return errors


def _validate_site_templates_body(body: bytes) -> str | None:
    if not body.strip():
        return "thân phản hồi rỗng"
    try:
        payload = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return "phản hồi không phải JSON hợp lệ"
    if not isinstance(payload, dict):
        return "JSON không đúng cấu trúc đối tượng"
    source = payload.get("source")
    if source != "gateway":
        return f"source={source!r} (gateway hoặc user service không phản hồi)"
    templates = payload.get("templates")
    if not isinstance(templates, list) or len(templates) == 0:
        return "danh sách templates rỗng"
    return None


def _default_run_cmd(
    cmd: Sequence[str],
    *,
    cwd: Path | None = None,
    timeout: float = DOCKER_TIMEOUT_SEC,
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        list(cmd),
        cwd=str(cwd) if cwd is not None else None,
        capture_output=True,
        text=True,
        timeout=timeout,
        check=False,
    )


def _parse_compose_ps_json(raw: str) -> list[dict[str, Any]]:
    text = raw.strip()
    if not text:
        return []
    if text.startswith("["):
        parsed = json.loads(text)
        if not isinstance(parsed, list):
            raise ValueError("expected JSON list")
        return [item for item in parsed if isinstance(item, dict)]
    items: list[dict[str, Any]] = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        obj = json.loads(line)
        if not isinstance(obj, dict):
            raise ValueError("expected JSON object per line")
        items.append(obj)
    return items


def check_docker(
    compose_dir: Path,
    prev_restarts: dict[str, int] | None = None,
    *,
    new_restarts: dict[str, int] | None = None,
    project: str = DEFAULT_PROJECT,
    runner: CmdRunner = _default_run_cmd,
) -> list[str]:
    """Check created containers in docker compose project: running, healthy, RestartCount stable."""
    prev = prev_restarts or {}
    errors: list[str] = []

    try:
        ps_res = runner(
            ["docker", "compose", "-p", project, "ps", "-a", "--format", "json"],
            cwd=compose_dir,
            timeout=DOCKER_TIMEOUT_SEC,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return [f"docker compose ps thất bại ({type(exc).__name__})"]

    if ps_res.returncode != 0:
        detail = (ps_res.stderr or ps_res.stdout or "").strip().splitlines()
        short = detail[0][:120] if detail else f"mã thoát {ps_res.returncode}"
        return [f"docker compose ps lỗi: {short}"]

    try:
        containers = _parse_compose_ps_json(ps_res.stdout)
    except (ValueError, json.JSONDecodeError):
        return ["docker compose ps trả JSON không hợp lệ"]

    if not containers:
        return [f"docker: không có container nào trong project {project}"]

    for item in containers:
        service = str(item.get("Service") or item.get("Name") or item.get("ID") or "").strip()
        target = str(item.get("ID") or item.get("Name") or "").strip()
        ps_state = str(item.get("State") or "").strip().lower()
        health = str(item.get("Health") or "").strip().lower()

        if not service or not target:
            errors.append("docker: thiếu thông tin container trong ps")
            continue

        inspect_status = ""
        restart_count: int | None = None
        try:
            ins_res = runner(
                ["docker", "inspect", "-f", DOCKER_INSPECT_FORMAT, target],
                cwd=compose_dir,
                timeout=DOCKER_TIMEOUT_SEC,
            )
            if ins_res.returncode != 0:
                errors.append(f"docker {service}: inspect lỗi (mã {ins_res.returncode})")
            else:
                parts = ins_res.stdout.strip().split()
                if len(parts) < 2:
                    errors.append(f"docker {service}: đầu ra inspect không hợp lệ")
                else:
                    restart_count = int(parts[0])
                    inspect_status = parts[1].lower()
        except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
            errors.append(f"docker {service}: inspect thất bại ({type(exc).__name__})")

        effective_state = inspect_status or ps_state
        if effective_state != "running":
            errors.append(f"docker {service}: trạng thái {effective_state or 'không rõ'}")
        elif ps_state and ps_state != "running":
            errors.append(f"docker {service}: trạng thái {ps_state}")

        if health == "unhealthy":
            errors.append(f"docker {service}: health unhealthy")

        if restart_count is not None:
            if new_restarts is not None:
                new_restarts[service] = restart_count
            if service in prev and restart_count > prev[service]:
                errors.append(
                    f"docker {service}: RestartCount tăng ({prev[service]} -> {restart_count})"
                )

    return errors


def _k8s_items(kubeconfig: Path, namespace: str, runner: CmdRunner) -> list[dict[str, Any]]:
    res = runner(
        ["kubectl", "--kubeconfig", str(kubeconfig), "-n", namespace, "get",
         "deployments,statefulsets,daemonsets,pods", "-o", "json"],
        cwd=None,
        timeout=DOCKER_TIMEOUT_SEC,
    )
    if res.returncode != 0:
        detail = (res.stderr or "").strip().splitlines()
        raise ValueError(detail[-1][:120] if detail else f"mã thoát {res.returncode}")
    items = json.loads(res.stdout).get("items")
    if not items:
        raise ValueError("không có workload nào")
    return items


def _k8s_pass(kubeconfig: Path, runner: CmdRunner, restarts: dict[str, int]) -> list[str]:
    errors: list[str] = []
    for namespace in K8S_NAMESPACES:
        try:
            items = _k8s_items(kubeconfig, namespace, runner)
        except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
            errors.append(f"k8s {namespace}: kubectl lỗi ({type(exc).__name__}: {str(exc)[:120]})")
            continue
        for item in items:
            name, status = item["metadata"]["name"], item.get("status") or {}
            if item["kind"] == "Pod":
                for ctr in status.get("containerStatuses") or []:
                    key = f"k8s/{ctr['name']}"
                    restarts[key] = restarts.get(key, 0) + int(ctr.get("restartCount") or 0)
                continue
            if item["kind"] == "DaemonSet":
                want, ready = status.get("desiredNumberScheduled", 0), status.get("numberReady", 0)
            else:
                want, ready = item["spec"].get("replicas", 1), status.get("readyReplicas", 0)
            if want < 1 or ready < want:
                errors.append(f"k8s {name}: sẵn sàng {ready}/{want}")
    return errors


def check_k8s(
    kubeconfig: Path,
    prev_restarts: dict[str, int] | None = None,
    *,
    new_restarts: dict[str, int] | None = None,
    runner: CmdRunner = _default_run_cmd,
    recheck_sec: float = K8S_RECHECK_SEC,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> list[str]:
    """Check k3s workloads: every replica ready, container restart counts stable."""
    prev = prev_restarts or {}
    restarts: dict[str, int] = {}
    errors = _k8s_pass(kubeconfig, runner, restarts)
    if errors:
        # A deploy briefly takes single-replica workloads down: only report what is still broken a minute later.
        sleep_fn(recheck_sec)
        restarts = {}
        errors = _k8s_pass(kubeconfig, runner, restarts)
    for key, count in restarts.items():
        if count > prev.get(key, count):
            errors.append(f"{key}: RestartCount tăng ({prev[key]} -> {count})")
    if new_restarts is not None:
        new_restarts.update(restarts)
    return errors


def check_disk(
    compose_dir: Path,
    min_free_gib: float = DEFAULT_MIN_FREE_GIB,
    *,
    disk_usage_fn: DiskUsageFn = shutil.disk_usage,
) -> list[str]:
    """Check free space on the filesystem hosting compose_dir."""
    try:
        usage = disk_usage_fn(compose_dir)
    except OSError as exc:
        return [f"đĩa {compose_dir}: không kiểm tra được ({type(exc).__name__})"]

    free_gib = usage.free / (1024**3)
    if free_gib < min_free_gib:
        return [f"đĩa {compose_dir}: còn trống {free_gib:.2f} GiB < ngưỡng {min_free_gib:g} GiB"]
    return []


def check_backup_age(
    backup_dir: Path | str,
    max_age_hours: float = DEFAULT_MAX_BACKUP_AGE_HOURS,
    now_ts: float | None = None,
) -> list[str]:
    """Check that <backup_dir>/latest points to a valid snapshot directory newer than max_age_hours."""
    backup_path = Path(backup_dir).expanduser()
    latest_path = backup_path / "latest"

    try:
        is_link = latest_path.is_symlink()
        exists_lex = os.path.lexists(latest_path)
    except OSError as exc:
        return [f"backup: không kiểm tra được {latest_path} ({type(exc).__name__})"]

    if not exists_lex:
        return [f"backup: thiếu symlink {latest_path}"]

    if not is_link:
        return [f"backup: {latest_path} không phải symlink trỏ tới snapshot"]

    try:
        raw_target = os.readlink(latest_path)
    except OSError as exc:
        return [f"backup: không đọc được symlink {latest_path} ({type(exc).__name__})"]

    try:
        resolved = latest_path.resolve(strict=True)
        is_dir = resolved.is_dir()
    except (OSError, RuntimeError):
        return [f"backup: symlink {latest_path} -> {raw_target} treo (đích không tồn tại)"]

    if not is_dir:
        return [f"backup: symlink {latest_path} -> {raw_target} không trỏ tới thư mục"]

    name = resolved.name
    try:
        snap_dt = datetime.strptime(name, BACKUP_TIMESTAMP_FORMAT).replace(tzinfo=timezone.utc)
    except ValueError:
        return [f"backup: tên snapshot không hợp lệ ({name!r})"]

    if snap_dt.strftime(BACKUP_TIMESTAMP_FORMAT) != name:
        return [f"backup: tên snapshot không hợp lệ ({name!r})"]

    current_ts = time.time() if now_ts is None else now_ts
    age_hours = (current_ts - snap_dt.timestamp()) / 3600.0
    if age_hours > max_age_hours:
        return [
            f"backup: bản gần nhất {name} cách đây {age_hours:.1f} giờ > ngưỡng {max_age_hours:g} giờ"
        ]
    return []


def load_state(state_file: Path) -> dict[str, Any]:
    """Load previous health-check state JSON, returning empty dict if absent/invalid."""
    if not state_file.is_file():
        return {}
    try:
        data = json.loads(state_file.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError, ValueError):
        return {}


def save_state(state_file: Path, state: dict[str, Any]) -> None:
    """Atomically write health-check state JSON."""
    state_file.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = state_file.with_suffix(state_file.suffix + ".tmp")
    tmp_path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_path, state_file)


def decide_alert(
    prev_state: dict[str, Any],
    errors: list[str],
    now_ts: float,
    *,
    reminder_interval_sec: float = REMINDER_INTERVAL_SEC,
) -> str | None:
    """Return alert kind ('fail', 'reminder', 'recovered') or None if no alert should be sent."""
    prev_status = prev_state.get("status", "ok")
    if errors:
        if prev_status != "fail":
            return "fail"
        last_alert_ts = prev_state.get("last_alert_ts")
        if not isinstance(last_alert_ts, (int, float)) or (
            now_ts - float(last_alert_ts) >= reminder_interval_sec
        ):
            return "reminder"
        return None
    if prev_status == "fail":
        return "recovered"
    return None


def parse_recipients(raw: str) -> list[str]:
    return [addr.strip() for addr in raw.split(",") if addr.strip()]


def format_alert(
    kind: str,
    errors: list[str],
    *,
    base_url: str,
    now_dt: datetime,
    prev_errors: Sequence[str] = (),
) -> tuple[str, str]:
    """Build short Vietnamese subject and plain-text body for alert emails."""
    ts_str = now_dt.isoformat(timespec="seconds")
    if kind == "recovered":
        subject = "[nexusmart prod] Đã hồi phục"
        lines = [
            "Trạng thái: Đã hồi phục",
            f"Thời gian: {ts_str}",
            f"URL: {base_url}",
        ]
        if prev_errors:
            lines.append("")
            lines.append("Lỗi trước đó đã hết:")
            lines.extend(f"- {err}" for err in prev_errors)
        return subject, "\n".join(lines) + "\n"

    summary = errors[0][:80]
    if len(errors) > 1:
        summary = f"{summary} (+{len(errors) - 1} lỗi)"
    subject = f"[nexusmart prod] HỎNG: {summary}"
    header = "Trạng thái: VẪN HỎNG (nhắc lại 6 giờ)" if kind == "reminder" else "Trạng thái: HỎNG"
    lines = [
        header,
        f"Thời gian: {ts_str}",
        f"URL: {base_url}",
        "",
        f"Danh sách lỗi ({len(errors)}):",
        *(f"- {err}" for err in errors),
    ]
    return subject, "\n".join(lines) + "\n"


def send_smtp_alert(
    env: dict[str, str],
    recipients: list[str],
    subject: str,
    body: str,
    *,
    smtp_cls: type[Any] = smtplib.SMTP,
    smtp_ssl_cls: type[Any] = smtplib.SMTP_SSL,
    timeout: float = SMTP_TIMEOUT_SEC,
) -> None:
    """Send alert email via smtplib (STARTTLS on 587, SSL on 465)."""
    host = env.get("SMTP_HOST", "").strip()
    if not host:
        raise ValueError("chưa cấu hình SMTP_HOST")
    port = int(env.get("SMTP_PORT", "587").strip() or "587")
    username = env.get("SMTP_USERNAME", "").strip()
    password = env.get("SMTP_PASSWORD", "")
    sender = env.get("SMTP_FROM", "").strip()
    if not sender:
        sender = username if "@" in username else "no-reply@nexusmartai.store"

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = sender
    msg["To"] = ", ".join(recipients)
    msg.set_content(body, charset="utf-8")

    envelope_from = parseaddr(sender)[1] or sender
    envelope_to = [parseaddr(r)[1] or r for r in recipients]

    if port == 465:
        ctx = ssl.create_default_context()
        with smtp_ssl_cls(host, port, timeout=timeout, context=ctx) as client:
            if username:
                client.login(username, password)
            client.send_message(msg, from_addr=envelope_from, to_addrs=envelope_to)
    else:
        with smtp_cls(host, port, timeout=timeout) as client:
            if port == 587:
                client.ehlo()
                client.starttls(context=ssl.create_default_context())
                client.ehlo()
            if username:
                client.login(username, password)
            client.send_message(msg, from_addr=envelope_from, to_addrs=envelope_to)


def run_once(
    *,
    base_url: str = DEFAULT_BASE_URL,
    compose_dir: Path | str = DEFAULT_COMPOSE_DIR,
    env_file: Path | str | None = None,
    state_file: Path | str = DEFAULT_STATE_FILE,
    min_free_gib: float = DEFAULT_MIN_FREE_GIB,
    backup_dir: Path | str = DEFAULT_BACKUP_DIR,
    max_backup_age_hours: float = DEFAULT_MAX_BACKUP_AGE_HOURS,
    dry_run: bool = False,
    project: str = DEFAULT_PROJECT,
    kubeconfig: Path | str | None = None,
    now_dt: datetime | None = None,
    http_opener: HttpOpener = urllib.request.urlopen,
    http_timeout: float = HTTP_TIMEOUT_SEC,
    http_retry_delay: float = HTTP_RETRY_DELAY_SEC,
    docker_runner: CmdRunner = _default_run_cmd,
    disk_usage_fn: DiskUsageFn = shutil.disk_usage,
    smtp_cls: type[Any] = smtplib.SMTP,
    smtp_ssl_cls: type[Any] = smtplib.SMTP_SSL,
    stdout: Any = None,
) -> int:
    """Execute one health-check pass, emit JSON logs, alert if needed, and return exit code."""
    compose_path = Path(compose_dir).expanduser()
    env_path = Path(env_file).expanduser() if env_file is not None else compose_path / ".env"
    state_path = Path(state_file).expanduser()

    current_dt = now_dt if now_dt is not None else datetime.now().astimezone()
    now_ts = current_dt.timestamp()

    env: dict[str, str] = {}
    try:
        env = load_allowed_env(env_path)
    except OSError as exc:
        log_json(
            "warning",
            "env_load_error",
            stream=stdout,
            path=str(env_path),
            error=type(exc).__name__,
        )
    secrets = [
        v
        for k, v in env.items()
        if any(tok in k for tok in ("PASSWORD", "PASS", "SECRET", "TOKEN", "KEY"))
    ]

    prev_state = load_state(state_path)
    raw_prev_restarts = prev_state.get("restarts")
    prev_restarts: dict[str, int] = (
        {str(k): int(v) for k, v in raw_prev_restarts.items() if isinstance(v, int)}
        if isinstance(raw_prev_restarts, dict)
        else {}
    )
    new_restarts: dict[str, int] = dict(prev_restarts)

    http_errors = check_http(
        base_url,
        timeout=http_timeout,
        retries=HTTP_RETRIES,
        retry_delay=http_retry_delay,
        opener=http_opener,
    )
    if kubeconfig is not None:
        workload_errors = check_k8s(
            Path(kubeconfig).expanduser(), prev_restarts, new_restarts=new_restarts, runner=docker_runner
        )
    else:
        workload_errors = check_docker(
            compose_path,
            prev_restarts,
            new_restarts=new_restarts,
            project=project,
            runner=docker_runner,
        )
    disk_errors = check_disk(compose_path, min_free_gib, disk_usage_fn=disk_usage_fn)
    backup_errors = check_backup_age(backup_dir, max_backup_age_hours, now_ts)
    errors = http_errors + workload_errors + disk_errors + backup_errors

    status = "fail" if errors else "ok"
    log_json(
        "error" if errors else "info",
        "healthcheck_result",
        stream=stdout,
        secrets=secrets,
        status=status,
        error_count=len(errors),
        errors=errors,
    )

    alert_kind = decide_alert(prev_state, errors, now_ts)
    alert_handled = True

    if alert_kind is not None:
        prev_errors = prev_state.get("last_errors")
        subject, body = format_alert(
            alert_kind,
            errors,
            base_url=base_url,
            now_dt=current_dt,
            prev_errors=prev_errors if isinstance(prev_errors, list) else (),
        )
        recipients = parse_recipients(env.get("HEALTHCHECK_ALERT_TO", ""))

        if dry_run:
            log_json(
                "info",
                "alert_dry_run",
                stream=stdout,
                secrets=secrets,
                kind=alert_kind,
                subject=subject,
                recipients=recipients,
            )
        elif not recipients:
            detail = "; ".join(errors) if errors else "Đã hồi phục"
            log_json(
                "warning",
                "alert_no_recipient",
                stream=stdout,
                secrets=secrets,
                kind=alert_kind,
                message=f"ALERT (chưa cấu hình người nhận): {subject} | {detail}",
            )
        else:
            try:
                send_smtp_alert(
                    env,
                    recipients,
                    subject,
                    body,
                    smtp_cls=smtp_cls,
                    smtp_ssl_cls=smtp_ssl_cls,
                )
                log_json(
                    "info",
                    "alert_sent",
                    stream=stdout,
                    secrets=secrets,
                    kind=alert_kind,
                    subject=subject,
                    recipients=recipients,
                )
            except Exception as exc:  # noqa: BLE001
                alert_handled = False
                log_json(
                    "error",
                    "alert_send_failed",
                    stream=stdout,
                    secrets=secrets,
                    kind=alert_kind,
                    error=f"{type(exc).__name__}: {exc}",
                )

    if not dry_run and alert_handled:
        next_state = _build_next_state(
            prev_state=prev_state,
            status=status,
            errors=errors,
            new_restarts=new_restarts,
            alert_kind=alert_kind,
            now_ts=now_ts,
        )
        try:
            save_state(state_path, next_state)
        except OSError as exc:
            log_json(
                "error",
                "state_save_failed",
                stream=stdout,
                secrets=secrets,
                path=str(state_path),
                error=type(exc).__name__,
            )

    return 1 if errors else 0


def _build_next_state(
    *,
    prev_state: dict[str, Any],
    status: str,
    errors: list[str],
    new_restarts: dict[str, int],
    alert_kind: str | None,
    now_ts: float,
) -> dict[str, Any]:
    if status == "fail":
        failed_since = prev_state.get("failed_since_ts")
        if prev_state.get("status") != "fail" or not isinstance(failed_since, (int, float)):
            failed_since = now_ts
        last_alert_ts = (
            now_ts if alert_kind in ("fail", "reminder") else prev_state.get("last_alert_ts")
        )
        return {
            "status": "fail",
            "failed_since_ts": failed_since,
            "last_alert_ts": last_alert_ts,
            "last_errors": errors,
            "restarts": new_restarts,
        }

    return {
        "status": "ok",
        "failed_since_ts": None,
        "last_alert_ts": None,
        "last_errors": [],
        "restarts": new_restarts,
    }


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Health-check production NexusMart.")
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="URL gốc cần kiểm tra")
    parser.add_argument(
        "--compose-dir",
        default=DEFAULT_COMPOSE_DIR,
        help="Thư mục chứa docker compose production",
    )
    parser.add_argument(
        "--kubeconfig",
        default=None,
        help="Kiểm tra workload trên k3s bằng kubeconfig này thay cho Docker Compose",
    )
    parser.add_argument(
        "--env-file",
        default=None,
        help="File .env (mặc định <compose-dir>/.env; chỉ đọc SMTP_* và HEALTHCHECK_*)",
    )
    parser.add_argument(
        "--state-file",
        default=DEFAULT_STATE_FILE,
        help="File JSON lưu trạng thái giữa các lần chạy",
    )
    parser.add_argument(
        "--min-free-gib",
        type=float,
        default=DEFAULT_MIN_FREE_GIB,
        help="Ngưỡng dung lượng trống tối thiểu (GiB)",
    )
    parser.add_argument(
        "--backup-dir",
        default=DEFAULT_BACKUP_DIR,
        help="Thư mục backup chứa symlink latest",
    )
    parser.add_argument(
        "--max-backup-age-hours",
        type=float,
        default=DEFAULT_MAX_BACKUP_AGE_HOURS,
        help="Tuổi tối đa của bản backup gần nhất (giờ)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Chạy kiểm tra nhưng không gửi email và không ghi state",
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    return run_once(
        base_url=args.base_url,
        compose_dir=args.compose_dir,
        kubeconfig=args.kubeconfig,
        env_file=args.env_file,
        state_file=args.state_file,
        min_free_gib=args.min_free_gib,
        backup_dir=args.backup_dir,
        max_backup_age_hours=args.max_backup_age_hours,
        dry_run=args.dry_run,
    )


if __name__ == "__main__":
    raise SystemExit(main())
