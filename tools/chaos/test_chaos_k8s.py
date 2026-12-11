"""Unit tests for UC-OPS08 Kubernetes chaos runtime adapter (k8s_ops.py & --runtime k8s)."""

from __future__ import annotations

import io
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

try:
    from .k8s_ops import K8sOps
    from .run_chaos import main as chaos_main
    from .run_chaos import parse_args
    from .scenarios import ChaosEndpoints, build_scenarios
except ImportError:
    from k8s_ops import K8sOps
    from run_chaos import main as chaos_main
    from run_chaos import parse_args
    from scenarios import ChaosEndpoints, build_scenarios


class TestChaosK8sRuntime(unittest.TestCase):
    def test_cli_runtime_flag_defaults_docker_and_accepts_k8s(self) -> None:
        args_default = parse_args(["--scenario", "stop-order"])
        self.assertEqual(args_default.runtime, "docker")

        args_k8s = parse_args(
            ["--runtime", "k8s", "--k8s-namespace", "nexusmart-staging", "--scenario", "stop-order"]
        )
        self.assertEqual(args_k8s.runtime, "k8s")
        self.assertEqual(args_k8s.k8s_namespace, "nexusmart-staging")

    def test_k8s_stop_order_deletes_pod_and_waits_rollout_in_staging(self) -> None:
        recorded: list[tuple[list[str], str | None]] = []

        def fake_run(cmd, **kwargs):
            recorded.append((list(cmd), kwargs.get("input")))
            # Simulate pod absent after delete so cleanup triggers rollout wait.
            stdout = "" if "get" in cmd else "pod/order-abc deleted"
            return subprocess.CompletedProcess(cmd, 0, stdout=stdout, stderr="")

        k8s = K8sOps(
            dry_run=False,
            namespace="nexusmart-staging",
            kube_context="k3d-nexusmart-staging",
            run_fn=fake_run,
            log_stream=io.StringIO(),
        )
        sc = build_scenarios(["stop-order"], k8s, ChaosEndpoints(), log_stream=io.StringIO())[0]
        sc.prepare()
        self.assertEqual(sc.runtime.target_mode, "k8s_pod")
        self.assertEqual(sc.runtime.injection_method, "kubectl_delete_pod")

        sc.inject()
        sc.cleanup()

        delete_cmd = next(
            (c for c, _ in recorded if c[:1] == ["kubectl"] and "delete" in c and "pod" in c),
            None,
        )
        self.assertIsNotNone(delete_cmd, f"expected kubectl delete pod, got {recorded}")
        assert delete_cmd is not None
        self.assertIn("--context", delete_cmd)
        self.assertIn("k3d-nexusmart-staging", delete_cmd)
        self.assertIn("--namespace", delete_cmd)
        self.assertIn("nexusmart-staging", delete_cmd)
        self.assertIn("app.kubernetes.io/name=order", delete_cmd)

        rollout_cmd = next(
            (c for c, _ in recorded if "rollout" in c and "deployment/order" in c),
            None,
        )
        self.assertIsNotNone(rollout_cmd, f"expected rollout status check on cleanup, got {recorded}")

    def test_k8s_memory_pressure_creates_bounded_nonroot_stress_pod_and_cleans_up(self) -> None:
        recorded: list[tuple[list[str], str | None]] = []

        def fake_run(cmd, **kwargs):
            recorded.append((list(cmd), kwargs.get("input")))
            return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

        k8s = K8sOps(
            dry_run=False,
            namespace="nexusmart-staging",
            run_fn=fake_run,
            log_stream=io.StringIO(),
        )
        sc = build_scenarios(["memory-pressure"], k8s, ChaosEndpoints(), log_stream=io.StringIO())[0]
        sc.prepare()
        self.assertEqual(sc.runtime.target_mode, "k8s_stress_pod")
        self.assertEqual(sc.runtime.injection_method, "k8s_bounded_memory_pod")

        sc.inject()
        sc.cleanup()

        apply_entry = next(
            ((c, inp) for c, inp in recorded if "apply" in c and "-f" in c and "-" in c),
            None,
        )
        self.assertIsNotNone(apply_entry, f"expected kubectl apply -f -, got {recorded}")
        assert apply_entry is not None
        apply_cmd, raw_manifest = apply_entry
        self.assertIn("nexusmart-staging", apply_cmd)
        self.assertIsNotNone(raw_manifest)
        pod = json.loads(raw_manifest or "{}")
        self.assertEqual(pod["kind"], "Pod")
        self.assertEqual(pod["metadata"]["namespace"], "nexusmart-staging")
        self.assertEqual(pod["metadata"]["labels"]["nexusmart.io/chaos"], "true")
        self.assertTrue(pod["spec"]["securityContext"]["runAsNonRoot"])
        self.assertEqual(pod["spec"]["restartPolicy"], "Never")
        self.assertLessEqual(pod["spec"]["activeDeadlineSeconds"], 300)
        container = pod["spec"]["containers"][0]
        self.assertFalse(container["securityContext"]["allowPrivilegeEscalation"])
        self.assertIn("memory", container["resources"]["limits"])
        self.assertEqual(pod["spec"]["volumes"][0]["emptyDir"]["medium"], "Memory")

        del_cmds = [c for c, _ in recorded if "delete" in c and "pod" in c and "e-test-memory" in c]
        self.assertGreaterEqual(len(del_cmds), 2, "must clean up stale pod before inject and delete pod on cleanup")

    def test_k8s_production_guard_blocks_prod_namespace_and_context(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_json = Path(tmp) / "out.json"
            with mock.patch(
                "subprocess.run",
                side_effect=AssertionError("kubectl must never be invoked when guard blocks"),
            ):
                rc_ns = chaos_main(
                    [
                        "--runtime",
                        "k8s",
                        "--k8s-namespace",
                        "nexusmart-production",
                        "--kube-context",
                        "k3d-staging",
                        "--dry-run",
                        "--no-lock",
                        "--output",
                        str(out_json),
                    ]
                )
                rc_ctx = chaos_main(
                    [
                        "--runtime",
                        "k8s",
                        "--k8s-namespace",
                        "nexusmart-staging",
                        "--kube-context",
                        "gke-nexusmart-prod",
                        "--dry-run",
                        "--no-lock",
                        "--output",
                        str(out_json),
                    ]
                )
            self.assertEqual(rc_ns, 3, "production k8s namespace must be blocked with exit 3")
            self.assertEqual(rc_ctx, 3, "production kube context must be blocked with exit 3")
            self.assertFalse(out_json.exists())

    def test_k8s_staging_dry_run_succeeds_and_records_runtime_in_report(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_json = Path(tmp) / "k8s-dryrun.json"
            env = {
                "APP_ENV": "staging",
                "COMPOSE_PROJECT_NAME": "nexusmart",
                "KUBE_CONTEXT": "k3d-nexusmart-staging",
            }
            with mock.patch.dict(os.environ, env, clear=False):
                rc = chaos_main(
                    [
                        "--runtime",
                        "k8s",
                        "--k8s-namespace",
                        "nexusmart-staging",
                        "--dry-run",
                        "--no-lock",
                        "--scenario",
                        "stop-order,memory-pressure",
                        "--cooldown",
                        "0",
                        "--output",
                        str(out_json),
                    ]
                )
            self.assertEqual(rc, 0)
            report = json.loads(out_json.read_text(encoding="utf-8"))
            self.assertEqual(report["config"]["runtime"], "k8s")
            self.assertEqual(report["config"]["k8s_namespace"], "nexusmart-staging")
            self.assertTrue(report["summary"]["overall_gate_passed"])


if __name__ == "__main__":
    unittest.main()
