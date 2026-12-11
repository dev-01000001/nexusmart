#!/usr/bin/env python3
"""Path-based change detector for NexusMart CI (UC-OPS05).

When --base-ref is omitted/empty (default manual workflow_dispatch), selects every
module and target so the full CI suite runs. When --base-ref is given, runs
`git diff --name-only <base-ref> <head-ref>` and outputs filtered job matrices.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import subprocess
import sys


ALL_GO_MODULES: tuple[str, ...] = (
    "pkg/common",
    "gen/go",
    "services/gateway",
    "services/user",
    "services/product",
    "services/cart",
    "services/promotion",
    "services/order",
    "services/shipping",
    "services/notification",
    "services/search",
    "services/chat",
    "services/assistant",
)

GO_SERVICE_MODULES: tuple[str, ...] = tuple(
    m for m in ALL_GO_MODULES if m.startswith("services/")
)

ALL_RUST_SERVICES: tuple[str, ...] = ("payment", "aiops")

ALL_DOCKER_TARGETS: tuple[dict[str, str], ...] = (
    {"service": "gateway", "dockerfile": "services/gateway/Dockerfile"},
    {"service": "user", "dockerfile": "services/user/Dockerfile"},
    {"service": "product", "dockerfile": "services/product/Dockerfile"},
    {"service": "cart", "dockerfile": "services/cart/Dockerfile"},
    {"service": "promotion", "dockerfile": "services/promotion/Dockerfile"},
    {"service": "order", "dockerfile": "services/order/Dockerfile"},
    {"service": "payment", "dockerfile": "services/payment/Dockerfile"},
    {"service": "shipping", "dockerfile": "services/shipping/Dockerfile"},
    {"service": "notification", "dockerfile": "services/notification/Dockerfile"},
    {"service": "search", "dockerfile": "services/search/Dockerfile"},
    {"service": "chat", "dockerfile": "services/chat/Dockerfile"},
    {"service": "assistant", "dockerfile": "services/assistant/Dockerfile"},
    {"service": "aiops", "dockerfile": "services/aiops/Dockerfile"},
    {"service": "web", "dockerfile": "web/Dockerfile"},
    {"service": "pg-backup", "dockerfile": "tools/backup/Dockerfile"},
    {"service": "cnpg-postgres", "dockerfile": "deploy/k8s/cnpg/Dockerfile.pg16-pgvector"},
)

DOCKER_BY_SERVICE: dict[str, dict[str, str]] = {
    t["service"]: t for t in ALL_DOCKER_TARGETS
}

GLOBAL_FULL_FILES: frozenset[str] = frozenset(
    {
        ".github/workflows/ci.yml",
        "Makefile",
        "deploy/k8s/scripts/detect-changes.py",
    }
)


def _full_selection() -> dict[str, object]:
    return {
        "go_modules": list(ALL_GO_MODULES),
        "rust_services": list(ALL_RUST_SERVICES),
        "docker_targets": list(ALL_DOCKER_TARGETS),
        "run_proto_lint": True,
        "run_go": True,
        "run_rust": True,
        "run_web": True,
        "run_helm_lint": True,
        "run_eval_assistant": True,
        "run_observability_rules": True,
        "run_python_tests": True,
        "run_docker": True,
    }


def classify_changes(changed_files: list[str] | None) -> dict[str, object]:
    """Compute filtered CI matrices from a list of repo-relative changed paths.

    Passing None means no base_ref was provided -> run the full CI suite.
    """
    if changed_files is None:
        return _full_selection()

    normalized = [p.strip().lstrip("./") for p in changed_files if p.strip()]
    if any(p in GLOBAL_FULL_FILES for p in normalized):
        return _full_selection()

    go_mods: set[str] = set()
    rust_svcs: set[str] = set()
    docker_svcs: set[str] = set()

    run_proto_lint = False
    run_web = False
    run_helm_lint = False
    run_eval_assistant = False
    run_observability_rules = False
    run_python_tests = False

    go_svc_names = {m.split("/", 1)[1] for m in GO_SERVICE_MODULES}

    for path in normalized:
        if path.startswith("proto/") or path in ("buf.yaml", "buf.gen.yaml"):
            run_proto_lint = True
            go_mods.update(ALL_GO_MODULES)
            docker_svcs.update(go_svc_names)
            # services/payment compiles proto/ in build.rs via tonic-build.
            rust_svcs.add("payment")
            docker_svcs.add("payment")
            run_eval_assistant = True
            continue

        if (
            path.startswith("pkg/common/")
            or path.startswith("gen/go/")
            or path == ".golangci.yml"
        ):
            go_mods.update(ALL_GO_MODULES)
            docker_svcs.update(go_svc_names)
            run_eval_assistant = True
            continue

        if path.startswith("services/"):
            parts = path.split("/")
            if len(parts) >= 2:
                svc = parts[1]
                mod = f"services/{svc}"
                if mod in GO_SERVICE_MODULES:
                    go_mods.add(mod)
                    docker_svcs.add(svc)
                    run_observability_rules = True
                    if svc == "assistant":
                        run_eval_assistant = True
                elif svc in ALL_RUST_SERVICES:
                    rust_svcs.add(svc)
                    docker_svcs.add(svc)
                    run_observability_rules = True
            continue

        if path.startswith("evals/assistant/"):
            run_eval_assistant = True
            continue

        if path.startswith("web/"):
            run_web = True
            docker_svcs.add("web")
            continue

        if path.startswith("deploy/k8s/cnpg/"):
            run_helm_lint = True
            run_python_tests = True
            docker_svcs.add("cnpg-postgres")
            continue

        if path.startswith("deploy/helm/") or path.startswith("deploy/k8s/"):
            run_helm_lint = True
            run_python_tests = True
            continue

        if path.startswith("deploy/observability/") or path == "infra/otel-collector-config.yaml":
            run_observability_rules = True
            run_python_tests = True
            continue

        if path.startswith("tools/backup/"):
            run_python_tests = True
            docker_svcs.add("pg-backup")
            continue

        if path.startswith("tools/") or path.endswith(".py") or path in (
            "docker-compose.yml",
            ".github/workflows/deploy.yml",
            ".github/workflows/security.yml",
        ):
            run_python_tests = True
            continue

    ordered_go = [m for m in ALL_GO_MODULES if m in go_mods]
    ordered_rust = [s for s in ALL_RUST_SERVICES if s in rust_svcs]
    ordered_docker = [t for t in ALL_DOCKER_TARGETS if t["service"] in docker_svcs]

    return {
        "go_modules": ordered_go,
        "rust_services": ordered_rust,
        "docker_targets": ordered_docker,
        "run_proto_lint": run_proto_lint,
        "run_go": bool(ordered_go),
        "run_rust": bool(ordered_rust),
        "run_web": run_web,
        "run_helm_lint": run_helm_lint,
        "run_eval_assistant": run_eval_assistant,
        "run_observability_rules": run_observability_rules,
        "run_python_tests": run_python_tests,
        "run_docker": bool(ordered_docker),
    }


def git_changed_files(repo_root: pathlib.Path, base_ref: str, head_ref: str) -> list[str]:
    proc = subprocess.run(
        ["git", "-C", str(repo_root), "diff", "--name-only", base_ref, head_ref],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"git diff --name-only {base_ref!r} {head_ref!r} failed (exit {proc.returncode}): {proc.stderr.strip()}"
        )
    return [line.strip() for line in proc.stdout.splitlines() if line.strip()]


def format_github_outputs(selection: dict[str, object]) -> dict[str, str]:
    outputs: dict[str, str] = {
        "go_matrix": json.dumps({"module": selection["go_modules"]}, separators=(",", ":")),
        "rust_matrix": json.dumps({"service": selection["rust_services"]}, separators=(",", ":")),
        "docker_matrix": json.dumps({"target": selection["docker_targets"]}, separators=(",", ":")),
        "go_modules_json": json.dumps(selection["go_modules"], separators=(",", ":")),
        "rust_services_json": json.dumps(selection["rust_services"], separators=(",", ":")),
    }
    for key in (
        "run_proto_lint",
        "run_go",
        "run_rust",
        "run_web",
        "run_helm_lint",
        "run_eval_assistant",
        "run_observability_rules",
        "run_python_tests",
        "run_docker",
    ):
        outputs[key] = "true" if selection[key] else "false"
    return outputs


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Detect changed NexusMart modules for CI.")
    parser.add_argument(
        "--base-ref",
        default="",
        help="Git base ref/SHA to diff against HEAD; empty runs full CI matrix.",
    )
    parser.add_argument(
        "--head-ref",
        default="HEAD",
        help="Git head ref/SHA (default: HEAD).",
    )
    parser.add_argument(
        "--repo-root",
        default=str(pathlib.Path(__file__).resolve().parents[3]),
        help="Path to repository root.",
    )
    parser.add_argument(
        "--github-output",
        default="",
        help="Optional path to GitHub Actions GITHUB_OUTPUT file.",
    )
    args = parser.parse_args(argv)

    base_ref = args.base_ref.strip()
    if not base_ref:
        selection = classify_changes(None)
    else:
        try:
            changed = git_changed_files(pathlib.Path(args.repo_root), base_ref, args.head_ref.strip() or "HEAD")
        except RuntimeError as exc:
            print(f"ERROR: {exc}", file=sys.stderr)
            return 1
        selection = classify_changes(changed)

    outputs = format_github_outputs(selection)
    if args.github_output:
        out_path = pathlib.Path(args.github_output)
        with out_path.open("a", encoding="utf-8") as fh:
            for k, v in outputs.items():
                fh.write(f"{k}={v}\n")

    print(json.dumps(selection, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
