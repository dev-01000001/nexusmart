#!/usr/bin/env python3
"""Verify every service in services/<x> (and web/ if present) has SLO coverage in rules/slo.yml.

Zero third-party dependencies (stdlib only) so it runs cleanly in CI and local environments.
Exits non-zero listing every missing service name if any SLO rule is incomplete.
"""

from __future__ import annotations

import argparse
import pathlib
import re
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
DEFAULT_SERVICES_DIR = REPO_ROOT / "services"
DEFAULT_WEB_DIR = REPO_ROOT / "web"
DEFAULT_SLO_FILE = pathlib.Path(__file__).resolve().parent / "rules" / "slo.yml"

SERVICE_EXACT_RE = re.compile(r'service\s*=\s*"([A-Za-z0-9_-]+)"')
SERVICE_REGEX_RE = re.compile(r'service\s*=~\s*"([^"]+)"')
SIMPLE_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]+$")


def parse_alert_rules(slo_text: str) -> dict[str, dict[str, str]]:
    """Extract alert name -> {expr, slo, no_data} from Prometheus rules YAML without external deps."""
    alerts: dict[str, dict[str, str]] = {}
    current_name: str | None = None
    in_expr_block = False
    expr_indent = 0
    expr_lines: list[str] = []
    in_labels = False
    labels_indent = 0

    for raw_line in slo_text.splitlines():
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(raw_line) - len(raw_line.lstrip(" "))

        alert_match = re.match(r"^-\s+alert:\s*([A-Za-z0-9_:-]+)\s*$", stripped)
        if alert_match:
            if current_name is not None:
                alerts[current_name]["expr"] = " ".join(expr_lines).strip()
            current_name = alert_match.group(1)
            alerts[current_name] = {"expr": "", "slo": "", "no_data": ""}
            in_expr_block = False
            in_labels = False
            expr_lines = []
            continue

        if current_name is None:
            continue

        if re.match(r"^-\s+record:", stripped):
            alerts[current_name]["expr"] = " ".join(expr_lines).strip()
            current_name = None
            in_expr_block = False
            in_labels = False
            expr_lines = []
            continue

        if in_expr_block:
            if indent > expr_indent:
                expr_lines.append(stripped)
                continue
            in_expr_block = False

        if in_labels:
            if indent > labels_indent:
                kv = re.match(r'^([A-Za-z0-9_]+):\s*"?([^"#]+?)"?\s*$', stripped)
                if kv and kv.group(1) in ("slo", "no_data"):
                    alerts[current_name][kv.group(1)] = kv.group(2).strip()
                continue
            in_labels = False

        expr_match = re.match(r"^expr:\s*(.*)$", stripped)
        if expr_match:
            rhs = expr_match.group(1).strip()
            if rhs in (">", ">-", "|", "|-", ""):
                in_expr_block = True
                expr_indent = indent
            else:
                expr_lines.append(rhs)
            continue

        if stripped == "labels:":
            in_labels = True
            labels_indent = indent

    if current_name is not None:
        alerts[current_name]["expr"] = " ".join(expr_lines).strip()

    return alerts


def extract_named_services(expr: str) -> set[str]:
    """Return concrete service names referenced via service=\"x\" or service=~\"a|b\"."""
    found: set[str] = set()
    for match in SERVICE_EXACT_RE.finditer(expr):
        found.add(match.group(1))
    for match in SERVICE_REGEX_RE.finditer(expr):
        for part in match.group(1).split("|"):
            part = part.strip()
            if SIMPLE_TOKEN_RE.match(part):
                found.add(part)
    return found


def discover_services(services_dir: pathlib.Path) -> list[str]:
    if not services_dir.is_dir():
        return []
    return sorted(
        entry.name
        for entry in services_dir.iterdir()
        if entry.is_dir() and not entry.name.startswith(".") and entry.name != "__pycache__"
    )


def check_slo_coverage(
    services_dir: pathlib.Path,
    slo_file: pathlib.Path,
    web_dir: pathlib.Path | None = None,
) -> list[str]:
    """Return list of human-readable coverage errors (empty list means all services covered)."""
    errors: list[str] = []
    if not slo_file.is_file():
        return [f"SLO rules file not found: {slo_file}"]

    services = discover_services(services_dir)
    if not services:
        return [f"No service directories found under {services_dir}"]

    alerts = parse_alert_rules(slo_file.read_text(encoding="utf-8"))

    latency_services: set[str] = set()
    no_data_services: set[str] = set()
    availability_services: set[str] = set()

    for name, info in alerts.items():
        expr = info["expr"]
        named = extract_named_services(expr)
        if info["slo"] == "latency" or "Latency" in name:
            latency_services.update(named)
        if info["no_data"] == "true" or name == "NexusMartServiceNoData":
            no_data_services.update(named)
        if info["slo"] == "availability":
            availability_services.update(named)

    missing_latency = [svc for svc in services if svc not in latency_services]
    if missing_latency:
        errors.append(
            "Missing latency SLO alert coverage in slo.yml for service(s): "
            + ", ".join(missing_latency)
        )

    missing_no_data = [svc for svc in services if svc not in no_data_services]
    if missing_no_data:
        errors.append(
            "Missing no-data SLO coverage (NexusMartServiceNoData) in slo.yml for service(s): "
            + ", ".join(missing_no_data)
        )

    if web_dir is not None and web_dir.is_dir():
        web_missing: list[str] = []
        if "web" not in latency_services:
            web_missing.append("latency SLO")
        if "web" not in availability_services:
            web_missing.append("availability SLO")
        if web_missing:
            errors.append(
                f"Missing SLO coverage in slo.yml for 'web': {', '.join(web_missing)}"
            )

    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Verify every services/<x> (and web/) has SLO rules in rules/slo.yml."
    )
    parser.add_argument("--services-dir", type=pathlib.Path, default=DEFAULT_SERVICES_DIR)
    parser.add_argument("--slo-file", type=pathlib.Path, default=DEFAULT_SLO_FILE)
    parser.add_argument(
        "--web-dir",
        type=pathlib.Path,
        default=DEFAULT_WEB_DIR,
        help="Optional web frontend directory to enforce web SLO coverage when present.",
    )
    parser.add_argument(
        "--no-web",
        action="store_true",
        help="Skip web/ SLO check (only check services/*).",
    )
    args = parser.parse_args(argv)

    web_dir = None if args.no_web else args.web_dir
    errors = check_slo_coverage(args.services_dir, args.slo_file, web_dir=web_dir)
    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1

    services = discover_services(args.services_dir)
    extra = " + web" if (web_dir is not None and web_dir.is_dir()) else ""
    print(
        f"OK: SLO coverage verified for all {len(services)} service(s){extra} "
        f"({', '.join(services)})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
