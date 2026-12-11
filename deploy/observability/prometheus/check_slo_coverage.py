#!/usr/bin/env python3
"""Verify every service in services/<x> (plus frontend web/) has live SLO coverage in rules/slo.yml and no dead unscraped SLO rules.

Zero third-party dependencies (stdlib only) so it runs cleanly in CI and local environments.
Exits non-zero listing every missing or unscraped service name if any check fails.
"""

from __future__ import annotations

import argparse
import pathlib
import re
import sys

REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
DEFAULT_SERVICES_DIR = REPO_ROOT / "services"
DEFAULT_SLO_FILE = pathlib.Path(__file__).resolve().parent / "rules" / "slo.yml"
DEFAULT_PROM_CONFIG = pathlib.Path(__file__).resolve().parent / "prometheus.yml"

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


def parse_scraped_services(prom_text: str) -> set[str]:
    """Extract service label values under job_name: nexusmart-services from prometheus.yml."""
    scraped: set[str] = set()
    in_services_job = False
    job_indent = 0
    for raw_line in prom_text.splitlines():
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(raw_line) - len(raw_line.lstrip(" "))
        job_match = re.match(r'^-\s+job_name:\s*["\']?([A-Za-z0-9_.-]+)["\']?\s*$', stripped)
        if job_match:
            in_services_job = job_match.group(1) == "nexusmart-services"
            job_indent = indent
            continue
        if in_services_job:
            if indent <= job_indent:
                in_services_job = False
                continue
            svc_match = re.match(r'^service:\s*["\']?([A-Za-z0-9_-]+)["\']?\s*$', stripped)
            if svc_match:
                scraped.add(svc_match.group(1))
    return scraped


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
    services = [
        entry.name
        for entry in services_dir.iterdir()
        if entry.is_dir() and not entry.name.startswith(".") and entry.name != "__pycache__"
    ]
    web_dir = services_dir.parent / "web"
    if web_dir.is_dir() and "web" not in services:
        services.append("web")
    return sorted(services)


def check_slo_coverage(
    services_dir: pathlib.Path,
    slo_file: pathlib.Path,
    prom_config: pathlib.Path | None = None,
) -> list[str]:
    """Return list of human-readable coverage errors (empty list means all checks pass)."""
    errors: list[str] = []
    if not slo_file.is_file():
        return [f"SLO rules file not found: {slo_file}"]

    services = discover_services(services_dir)
    if not services:
        return [f"No service directories found under {services_dir}"]

    alerts = parse_alert_rules(slo_file.read_text(encoding="utf-8"))

    latency_services: set[str] = set()
    no_data_services: set[str] = set()
    all_named_slo_services: set[str] = set()

    for name, info in alerts.items():
        expr = info["expr"]
        named = extract_named_services(expr)
        if info["slo"] in ("latency", "availability") or "Latency" in name:
            all_named_slo_services.update(named)
        if info["slo"] == "latency" or "Latency" in name:
            latency_services.update(named)
        if info["no_data"] == "true" or name == "NexusMartServiceNoData":
            no_data_services.update(named)
            all_named_slo_services.update(named)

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

    if prom_config is not None:
        if not prom_config.is_file():
            errors.append(f"Prometheus config not found: {prom_config}")
        else:
            scraped = parse_scraped_services(prom_config.read_text(encoding="utf-8"))
            unscraped_slo_targets = sorted(all_named_slo_services - scraped)
            if unscraped_slo_targets:
                errors.append(
                    "Dead SLO rule(s) in slo.yml target unscraped service(s) missing from prometheus.yml: "
                    + ", ".join(unscraped_slo_targets)
                )

    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Verify every services/<x> has live SLO rules in rules/slo.yml and no dead unscraped SLO targets."
    )
    parser.add_argument("--services-dir", type=pathlib.Path, default=DEFAULT_SERVICES_DIR)
    parser.add_argument("--slo-file", type=pathlib.Path, default=DEFAULT_SLO_FILE)
    parser.add_argument(
        "--prometheus-config",
        type=pathlib.Path,
        default=DEFAULT_PROM_CONFIG,
        help="Prometheus config to cross-check scraped services (prevents dead SLO rules).",
    )
    args = parser.parse_args(argv)

    errors = check_slo_coverage(
        args.services_dir,
        args.slo_file,
        prom_config=args.prometheus_config,
    )
    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1

    services = discover_services(args.services_dir)
    print(
        f"OK: Live SLO coverage verified for all {len(services)} scraped service(s) "
        f"({', '.join(services)})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
