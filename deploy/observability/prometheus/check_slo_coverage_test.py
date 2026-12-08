"""Unit tests for UC-OPS07 SLO coverage checker, web/aiops SLO rules, and CI gates."""

import pathlib
import subprocess
import sys
import tempfile
import unittest
import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
PROM_DIR = pathlib.Path(__file__).resolve().parent
CHECKER_SCRIPT = PROM_DIR / "check_slo_coverage.py"
SLO_FILE = PROM_DIR / "rules" / "slo.yml"
CI_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "ci.yml"


class TestOps07SloCoverageAndCiGate(unittest.TestCase):
    def test_repo_services_and_web_have_complete_slo_coverage(self) -> None:
        res = subprocess.run(
            [sys.executable, str(CHECKER_SCRIPT)],
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(
            res.returncode,
            0,
            f"check_slo_coverage.py failed on repo:\nstdout={res.stdout}\nstderr={res.stderr}",
        )
        self.assertIn("aiops", res.stdout)
        self.assertIn("web", res.stdout)

    def test_checker_fails_and_names_uncovered_service_directory(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            services_dir = pathlib.Path(tmp) / "services"
            (services_dir / "order").mkdir(parents=True)
            (services_dir / "billing").mkdir(parents=True)

            res = subprocess.run(
                [
                    sys.executable,
                    str(CHECKER_SCRIPT),
                    "--services-dir",
                    str(services_dir),
                    "--slo-file",
                    str(SLO_FILE),
                    "--no-web",
                ],
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertNotEqual(
                res.returncode,
                0,
                "check_slo_coverage.py must fail when a services/<x> directory has no SLO",
            )
            self.assertIn("billing", res.stderr)
            self.assertNotIn("order", res.stderr)

    def test_checker_ignores_services_mentioned_only_in_yaml_comments(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = pathlib.Path(tmp)
            services_dir = tmp_path / "services"
            (services_dir / "phantom").mkdir(parents=True)
            fake_slo = tmp_path / "slo.yml"
            fake_slo.write_text(
                """groups:
  - name: test_alerts
    rules:
      - alert: NexusMartServiceNoData
        expr: >-
          absent(up{job="nexusmart-services", service="order"})
          # absent(up{job="nexusmart-services", service="phantom"})
        labels:
          no_data: "true"
      - alert: NexusMartHighLatencyP95
        expr: >-
          nexusmart:http_latency_p95:5m{service="order"} > 0.3
          # nexusmart:http_latency_p95:5m{service="phantom"} > 0.3
        labels:
          slo: latency
""",
                encoding="utf-8",
            )
            res = subprocess.run(
                [
                    sys.executable,
                    str(CHECKER_SCRIPT),
                    "--services-dir",
                    str(services_dir),
                    "--slo-file",
                    str(fake_slo),
                    "--no-web",
                ],
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("phantom", res.stderr)

    def test_slo_yml_includes_aiops_latency_and_web_slo_alerts(self) -> None:
        slo = yaml.safe_load(SLO_FILE.read_text(encoding="utf-8"))
        alerts = {
            rule["alert"]: rule
            for group in slo["groups"]
            for rule in group["rules"]
            if "alert" in rule
        }
        latency_expr = alerts["NexusMartHighLatencyP95"]["expr"]
        self.assertIn(
            "aiops",
            latency_expr,
            "NexusMartHighLatencyP95 must include latency threshold for aiops",
        )
        self.assertIn(
            "web",
            latency_expr,
            "NexusMartHighLatencyP95 must include latency threshold for web",
        )
        web_avail_alerts = [
            name
            for name, rule in alerts.items()
            if rule.get("labels", {}).get("slo") == "availability"
            and 'service="web"' in rule.get("expr", "")
        ]
        self.assertTrue(
            web_avail_alerts,
            "slo.yml must define an explicit availability SLO alert for web",
        )

    def test_ci_runs_promtool_slo_rules_tests_and_coverage_check(self) -> None:
        ci = yaml.safe_load(CI_WORKFLOW.read_text(encoding="utf-8"))
        if True in ci and "on" not in ci:
            ci["on"] = ci.pop(True)
        self.assertEqual(set(ci["on"].keys()), {"workflow_dispatch"})

        jobs = ci["jobs"]
        self.assertIn(
            "observability-rules",
            jobs,
            "ci.yml must define observability-rules job (UC-OPS07)",
        )
        obs_job = jobs["observability-rules"]
        all_runs = "\n".join(step.get("run", "") for step in obs_job.get("steps", []))
        self.assertIn("sha256sum --check", all_runs, "promtool download must verify SHA-256")
        self.assertIn("promtool check rules", all_runs)
        self.assertIn("node --test deploy/observability/prometheus/slo_rules.test.mjs", all_runs)
        self.assertIn("deploy/observability/prometheus/check_slo_coverage.py", all_runs)
        self.assertIn(
            "observability-rules",
            jobs["docker-build"].get("needs", []),
            "docker-build must depend on observability-rules",
        )


if __name__ == "__main__":
    unittest.main()
