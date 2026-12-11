"""Unit tests for UC-OPS08 K8s slow-payment (kubectl debug tc netem / fail-closed) and CNPG exec_psql."""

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
    from .k8s_ops import DEFAULT_K8S_POSTGRES_POD, K8sOps
    from .run_chaos import _resolve_endpoints, main as chaos_main, parse_args
    from .scenarios import ChaosEndpoints, build_scenarios
except ImportError:
    from k8s_ops import DEFAULT_K8S_POSTGRES_POD, K8sOps
    from run_chaos import _resolve_endpoints, main as chaos_main, parse_args
    from scenarios import ChaosEndpoints, build_scenarios


class TestChaosK8sOps08(unittest.TestCase):
    def test_k8s_pause_and_unpause_never_return_fake_true(self) -> None:
        k8s = K8sOps(
            dry_run=False,
            namespace="nexusmart-staging",
            run_fn=lambda *a, **kw: subprocess.CompletedProcess(a[0], 0, "", ""),
            log_stream=io.StringIO(),
        )
        self.assertFalse(
            k8s.pause_container("payment"),
            "K8sOps.pause_container must never return fake True",
        )
        self.assertFalse(
            k8s.unpause_container("payment"),
            "K8sOps.unpause_container must never return fake True",
        )

    def test_k8s_slow_payment_injects_and_removes_tc_netem_via_ephemeral_netadmin(self) -> None:
        recorded: list[list[str]] = []

        def fake_run(cmd, **kwargs):
            recorded.append(list(cmd))
            if "get" in cmd and "pods" in cmd:
                return subprocess.CompletedProcess(cmd, 0, stdout="payment-7b9c-abc", stderr="")
            if "debug" in cmd:
                script = cmd[-1]
                if "qdisc replace" in script:
                    return subprocess.CompletedProcess(cmd, 0, stdout="NETEM_APPLIED\n", stderr="")
                if "qdisc del" in script:
                    return subprocess.CompletedProcess(cmd, 0, stdout="NETEM_REMOVED\n", stderr="")
            return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

        k8s = K8sOps(
            dry_run=False,
            namespace="nexusmart-staging",
            kube_context="k3d-nexusmart-staging",
            run_fn=fake_run,
            log_stream=io.StringIO(),
        )
        endpoints = ChaosEndpoints(netem_images=("nicolaka/netshoot:latest",))
        sc = build_scenarios(["slow-payment"], k8s, endpoints, log_stream=io.StringIO())[0]
        sc.prepare()
        self.assertEqual(sc.runtime.target_mode, "k8s_pod")

        with mock.patch.object(sc, "_netem_load_loop", lambda: None):
            sc.inject()
            self.assertEqual(sc.runtime.injection_method, "k8s_ephemeral_tc_netem")
            self.assertEqual(sc.runtime.details["netem_image"], "nicolaka/netshoot:latest")
            sc.cleanup()

        debug_cmds = [c for c in recorded if "debug" in c]
        self.assertEqual(len(debug_cmds), 2, f"expected apply + remove kubectl debug calls, got {recorded}")

        apply_cmd, remove_cmd = debug_cmds
        for cmd in (apply_cmd, remove_cmd):
            self.assertEqual(cmd[0], "kubectl")
            self.assertIn("--context", cmd)
            self.assertIn("k3d-nexusmart-staging", cmd)
            self.assertIn("--namespace", cmd)
            self.assertIn("nexusmart-staging", cmd)
            self.assertIn("payment-7b9c-abc", cmd)
            self.assertIn("--profile=netadmin", cmd)
            self.assertIn("--image=nicolaka/netshoot:latest", cmd)

        self.assertIn("tc qdisc replace dev eth0 root netem delay 650ms 100ms", apply_cmd[-1])
        self.assertIn("tc qdisc del dev eth0 root", remove_cmd[-1])

    def test_k8s_slow_payment_raises_unsupported_when_netem_fails_or_denied(self) -> None:
        cases = (
            (
                "ephemeral_forbidden",
                lambda cmd, **kw: subprocess.CompletedProcess(cmd, 0, stdout="payment-0", stderr="")
                if "get" in cmd
                else subprocess.CompletedProcess(
                    cmd, 1, stdout="", stderr="Error from server (Forbidden): ephemeralcontainers denied"
                ),
            ),
            (
                "tc_operation_not_permitted",
                lambda cmd, **kw: subprocess.CompletedProcess(cmd, 0, stdout="payment-0", stderr="")
                if "get" in cmd
                else subprocess.CompletedProcess(
                    cmd, 0, stdout="", stderr="RTNETLINK answers: Operation not permitted"
                ),
            ),
            (
                "no_running_pod",
                lambda cmd, **kw: subprocess.CompletedProcess(cmd, 0, stdout="", stderr=""),
            ),
        )
        for label, fake_run in cases:
            with self.subTest(case=label):
                k8s = K8sOps(
                    dry_run=False,
                    namespace="nexusmart-staging",
                    run_fn=fake_run,
                    log_stream=io.StringIO(),
                )
                endpoints = ChaosEndpoints(netem_images=("nicolaka/netshoot:latest",))
                sc = build_scenarios(["slow-payment"], k8s, endpoints, log_stream=io.StringIO())[0]
                sc.prepare()
                with self.assertRaises(RuntimeError) as ctx:
                    sc.inject()
                self.assertIn("unsupported", str(ctx.exception).lower())
                self.assertEqual(sc.runtime.injection_method, "unsupported")
                # Cleanup after failed inject must be safe and idempotent.
                sc.cleanup()

    def test_k8s_try_apply_tc_netem_rolls_back_first_pod_if_second_fails(self) -> None:
        recorded: list[list[str]] = []

        def fake_run(cmd, **kwargs):
            recorded.append(list(cmd))
            if "get" in cmd and "pods" in cmd:
                return subprocess.CompletedProcess(cmd, 0, stdout="payment-0 payment-1", stderr="")
            if "debug" in cmd:
                if "payment-0" in cmd and "qdisc replace" in cmd[-1]:
                    return subprocess.CompletedProcess(cmd, 0, stdout="NETEM_APPLIED\n", stderr="")
                if "payment-1" in cmd and "qdisc replace" in cmd[-1]:
                    return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="denied")
                if "payment-0" in cmd and "qdisc del" in cmd[-1]:
                    return subprocess.CompletedProcess(cmd, 0, stdout="NETEM_REMOVED\n", stderr="")
            return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

        k8s = K8sOps(
            dry_run=False,
            namespace="nexusmart-staging",
            run_fn=fake_run,
            log_stream=io.StringIO(),
        )
        res = k8s.try_apply_tc_netem(
            "payment",
            delay_ms=650,
            jitter_ms=100,
            candidate_images=("nicolaka/netshoot:latest",),
        )
        self.assertIsNone(res)
        rollback_cmds = [c for c in recorded if "debug" in c and "payment-0" in c and "qdisc del" in c[-1]]
        self.assertEqual(len(rollback_cmds), 1, f"expected rollback on payment-0, got {recorded}")

    def test_k8s_exec_psql_supports_cnpg_pod_default_and_pod_selection_flag(self) -> None:
        self.assertEqual(DEFAULT_K8S_POSTGRES_POD, "nexusmart-postgres-1")

        args_default = parse_args(["--runtime", "k8s", "--scenario", "promotion-db-error"])
        self.assertIsNone(args_default.k8s_postgres_pod)

        args_custom = parse_args(
            [
                "--runtime",
                "k8s",
                "--k8s-namespace",
                "nexusmart-staging",
                "--k8s-postgres-pod",
                "nexusmart-postgres-2",
                "--scenario",
                "promotion-db-error",
            ]
        )
        self.assertEqual(args_custom.k8s_postgres_pod, "nexusmart-postgres-2")

        recorded: list[list[str]] = []

        def fake_run(cmd, **kwargs):
            recorded.append(list(cmd))
            return subprocess.CompletedProcess(cmd, 0, stdout="ALTER DATABASE", stderr="")

        k8s = K8sOps(
            dry_run=False,
            namespace="nexusmart-staging",
            postgres_pod=args_custom.k8s_postgres_pod,
            run_fn=fake_run,
            log_stream=io.StringIO(),
        )
        self.assertEqual(k8s.container_name("postgres"), "nexusmart-postgres-2")

        endpoints = _resolve_endpoints(args_custom, k8s)
        self.assertEqual(endpoints.postgres_container, "nexusmart-postgres-2")
        self.assertEqual(endpoints.netem_images, ("nicolaka/netshoot:latest",))

        sc = build_scenarios(["promotion-db-error"], k8s, endpoints, log_stream=io.StringIO())[0]
        sc.prepare()
        sc.inject()
        sc.cleanup()

        exec_cmds = [c for c in recorded if "exec" in c]
        self.assertEqual(len(exec_cmds), 3, f"expected 2 inject + 1 cleanup psql calls, got {recorded}")
        for cmd in exec_cmds:
            self.assertIn("pod/nexusmart-postgres-2", cmd)
            self.assertNotIn("statefulset/nexusmart-postgres-2", cmd)

        # Default K8sOps resolves generic "postgres" or bare CNPG pod name to pod/nexusmart-postgres-1,
        # while preserving explicit resource prefixes (e.g. statefulset/postgres).
        recorded.clear()
        default_k8s = K8sOps(
            dry_run=False,
            namespace="nexusmart-staging",
            run_fn=fake_run,
            log_stream=io.StringIO(),
        )
        default_k8s.exec_psql("postgres", user="nexusmart", database="postgres", sql="SELECT 1;")
        default_k8s.exec_psql("nexusmart-postgres-1", user="nexusmart", database="postgres", sql="SELECT 1;")
        default_k8s.exec_psql("postgres", user="nexusmart", database="postgres", sql="SELECT 1;", pod="nexusmart-postgres-3")
        default_k8s.exec_psql("statefulset/postgres", user="nexusmart", database="postgres", sql="SELECT 1;")

        targets = [c[c.index("exec") + 1] for c in recorded]
        self.assertEqual(
            targets,
            [
                "pod/nexusmart-postgres-1",
                "pod/nexusmart-postgres-1",
                "pod/nexusmart-postgres-3",
                "statefulset/postgres",
            ],
        )

    def test_k8s_dry_run_all_6_scenarios_with_cnpg_pod_and_slow_payment(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_json = Path(tmp) / "k8s-all6-dryrun.json"
            env = {
                "APP_ENV": "staging",
                "COMPOSE_PROJECT_NAME": "nexusmart",
                "KUBE_CONTEXT": "k3d-nexusmart-staging",
            }
            with (
                mock.patch.dict(os.environ, env, clear=False),
                mock.patch(
                    "subprocess.run",
                    side_effect=AssertionError("dry-run must never invoke subprocess.run"),
                ),
            ):
                rc = chaos_main(
                    [
                        "--runtime",
                        "k8s",
                        "--k8s-namespace",
                        "nexusmart-staging",
                        "--k8s-postgres-pod",
                        "nexusmart-postgres-1",
                        "--dry-run",
                        "--no-lock",
                        "--cooldown",
                        "0",
                        "--output",
                        str(out_json),
                    ]
                )
            self.assertEqual(rc, 0)
            report = json.loads(out_json.read_text(encoding="utf-8"))
            self.assertEqual(len(report["scenarios"]), 6)
            by_name = {s["scenario"]: s for s in report["scenarios"]}
            self.assertEqual(by_name["slow-payment"]["injection_method"], "k8s_ephemeral_tc_netem")
            self.assertEqual(
                by_name["promotion-db-error"]["details"]["postgres_container"],
                "nexusmart-postgres-1",
            )


if __name__ == "__main__":
    unittest.main()
