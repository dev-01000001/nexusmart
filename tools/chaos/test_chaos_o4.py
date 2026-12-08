"""Unit tests for O4 (UC-OPS08): production guard, dynamic COMPOSE_PROJECT_NAME, memory scenario."""

from __future__ import annotations

import io
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

try:
    from .aiops_client import evaluate_rca_match
    from .docker_ops import DockerOps
    from .run_chaos import main as chaos_main
    from .run_chaos import parse_args
    from .scenarios import ALL_SCENARIO_NAMES, ChaosEndpoints, build_scenarios
except ImportError:
    from aiops_client import evaluate_rca_match
    from docker_ops import DockerOps
    from run_chaos import main as chaos_main
    from run_chaos import parse_args
    from scenarios import ALL_SCENARIO_NAMES, ChaosEndpoints, build_scenarios


class TestChaosO4(unittest.TestCase):
    def test_production_guard_blocks_app_env_production_by_default(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_json = Path(tmp) / "out.json"
            with mock.patch.dict(os.environ, {"APP_ENV": "production"}, clear=False):
                with mock.patch(
                    "subprocess.run",
                    side_effect=AssertionError("docker must not be called when blocked"),
                ):
                    rc = chaos_main(
                        ["--dry-run", "--no-lock", "--output", str(out_json), "--cooldown", "0"]
                    )
            self.assertNotEqual(rc, 0, "APP_ENV=production must be blocked by default")
            self.assertFalse(out_json.exists())

    def test_production_guard_blocks_nexusmart_prod_compose_project_by_default(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_json = Path(tmp) / "out.json"
            with mock.patch.dict(
                os.environ, {"APP_ENV": "development", "COMPOSE_PROJECT_NAME": "nexusmart-prod"}, clear=False
            ):
                rc = chaos_main(
                    ["--dry-run", "--no-lock", "--output", str(out_json), "--cooldown", "0"]
                )
            self.assertNotEqual(rc, 0, "COMPOSE_PROJECT_NAME=nexusmart-prod must be blocked by default")
            self.assertFalse(out_json.exists())

    def test_production_guard_blocks_production_kube_context_by_default(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_json = Path(tmp) / "out.json"
            kubeconfig = Path(tmp) / "kubeconfig"
            kubeconfig.write_text("apiVersion: v1\ncurrent-context: nexusmart-production\n", encoding="utf-8")
            with mock.patch.dict(
                os.environ,
                {
                    "APP_ENV": "development",
                    "COMPOSE_PROJECT_NAME": "nexusmart",
                    "KUBECONFIG": str(kubeconfig),
                },
                clear=False,
            ):
                rc = chaos_main(
                    ["--dry-run", "--no-lock", "--output", str(out_json), "--cooldown", "0"]
                )
            self.assertNotEqual(rc, 0, "production kube context must be blocked by default")
            self.assertFalse(out_json.exists())

    def test_production_guard_allows_when_explicitly_confirmed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_json = Path(tmp) / "out.json"
            with mock.patch.dict(
                os.environ,
                {"APP_ENV": "production", "COMPOSE_PROJECT_NAME": "nexusmart-prod"},
                clear=False,
            ):
                rc = chaos_main(
                    [
                        "--dry-run",
                        "--no-lock",
                        "--allow-production",
                        "--scenario",
                        "stop-order",
                        "--output",
                        str(out_json),
                        "--cooldown",
                        "0",
                    ]
                )
            self.assertEqual(rc, 0, "--allow-production must explicitly override production guard")
            self.assertTrue(out_json.exists())

    def test_compose_project_reads_env_and_defaults_to_nexusmart(self) -> None:
        env_clean = {k: v for k, v in os.environ.items() if k != "COMPOSE_PROJECT_NAME"}
        with mock.patch.dict(os.environ, env_clean, clear=True):
            docker = DockerOps(dry_run=True, log_stream=io.StringIO())
            self.assertEqual(docker.compose_project, "nexusmart")
            self.assertEqual(docker.compose_network, "nexusmart_default")
            self.assertEqual(docker.container_name("postgres"), "nexusmart-postgres-1")
            endpoints = ChaosEndpoints()
            self.assertEqual(endpoints.postgres_container, "nexusmart-postgres-1")

        with mock.patch.dict(os.environ, {"COMPOSE_PROJECT_NAME": "nexusmart-audit"}, clear=False):
            docker_audit = DockerOps(dry_run=True, log_stream=io.StringIO())
            self.assertEqual(docker_audit.compose_project, "nexusmart-audit")
            self.assertEqual(docker_audit.compose_network, "nexusmart-audit_default")
            self.assertEqual(docker_audit.container_name("order"), "nexusmart-audit-order-1")
            ev = evaluate_rca_match("stop-order", "nexusmart-audit-order-1", "service_unavailable")
            self.assertTrue(ev.rca_match)

    def test_memory_pressure_scenario_bounded_inject_and_cleanup(self) -> None:
        self.assertIn("memory-pressure", ALL_SCENARIO_NAMES)
        recorded_cmds: list[list[str]] = []

        def fake_run(cmd, **kwargs):
            recorded_cmds.append(list(cmd))
            return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

        docker = DockerOps(dry_run=False, compose_project="nexusmart", run_fn=fake_run, log_stream=io.StringIO())
        scenarios = build_scenarios(["memory-pressure"], docker, ChaosEndpoints(), log_stream=io.StringIO())
        self.assertEqual(len(scenarios), 1)
        sc = scenarios[0]

        sc.prepare()
        sc.inject()
        sc.cleanup()

        run_cmd = next((c for c in recorded_cmds if len(c) >= 2 and c[1] == "run"), None)
        self.assertIsNotNone(run_cmd, f"expected docker run for bounded memory stand-in, got {recorded_cmds}")
        assert run_cmd is not None
        self.assertTrue(any(arg.startswith("--memory=") for arg in run_cmd), f"missing --memory limit: {run_cmd}")
        self.assertIn("com.docker.compose.project=nexusmart", run_cmd)

        rm_cmds = [c for c in recorded_cmds if len(c) >= 3 and c[1] == "rm" and c[2] == "-f"]
        self.assertGreaterEqual(len(rm_cmds), 1, "cleanup must remove memory stand-in container")

        ev = evaluate_rca_match("memory-pressure", "cart", "memory_pressure")
        self.assertTrue(ev.rca_match)

    def test_cli_accepts_singular_scenario_flag(self) -> None:
        args = parse_args(["--scenario", "stop-order", "--cooldown", "10", "--detect-timeout", "90"])
        self.assertEqual(args.scenarios, ["stop-order"])


if __name__ == "__main__":
    unittest.main()
