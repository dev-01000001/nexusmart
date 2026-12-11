"""Unit tests for UC-OPS07 & F-19 SLO coverage checker, dead-rule guard, and CI gates."""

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
PROM_CONFIG = PROM_DIR / "prometheus.yml"
CI_WORKFLOW = REPO_ROOT / ".github" / "workflows" / "ci.yml"


class TestOps07SloCoverageAndCiGate(unittest.TestCase):
    def test_repo_services_have_complete_live_slo_coverage_without_dead_rules(self) -> None:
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
                    "--prometheus-config",
                    str(PROM_CONFIG),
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
                    "--prometheus-config",
                    str(PROM_CONFIG),
                ],
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("phantom", res.stderr)

    def test_checker_rejects_dead_slo_rule_for_unscraped_service_f19(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = pathlib.Path(tmp)
            services_dir = tmp_path / "services"
            (services_dir / "order").mkdir(parents=True)
            fake_slo = tmp_path / "slo.yml"
            fake_slo.write_text(
                """groups:
  - name: test_alerts
    rules:
      - alert: NexusMartServiceNoData
        expr: absent(up{job="nexusmart-services", service="order"})
        labels:
          no_data: "true"
      - alert: NexusMartGhostSLOFastBurn
        expr: nexusmart:http_error_ratio:5m{service="ghost-svc"} > 0.072
        labels:
          slo: availability
      - alert: NexusMartHighLatencyP95
        expr: >-
          nexusmart:http_latency_p95:5m{service="order"} > 1.0
          or nexusmart:http_latency_p95:5m{service="ghost-svc"} > 0.5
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
                    "--prometheus-config",
                    str(PROM_CONFIG),
                ],
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertNotEqual(
                res.returncode,
                0,
                "check_slo_coverage.py must reject dead SLO rules targeting unscraped service (F-19)",
            )
            self.assertIn("unscraped", res.stderr.lower())
            self.assertIn("ghost-svc", res.stderr)

    def test_checker_requires_web_slo_when_web_dir_present(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = pathlib.Path(tmp)
            services_dir = tmp_path / "services"
            (services_dir / "order").mkdir(parents=True)
            (tmp_path / "web").mkdir(parents=True)
            fake_slo = tmp_path / "slo.yml"
            fake_slo.write_text(
                """groups:
  - name: test_alerts
    rules:
      - alert: NexusMartServiceNoData
        expr: absent(up{job="nexusmart-services", service="order"})
        labels:
          no_data: "true"
      - alert: NexusMartHighLatencyP95
        expr: nexusmart:http_latency_p95:5m{service="order"} > 1.0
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
                    "--prometheus-config",
                    str(PROM_CONFIG),
                ],
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertNotEqual(
                res.returncode,
                0,
                "check_slo_coverage.py must fail when web/ exists but slo.yml lacks web SLO",
            )
            self.assertIn("web", res.stderr)

    def test_slo_yml_includes_aiops_and_web_live_slo_coverage(self) -> None:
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
            'service="web"',
            latency_expr,
            "NexusMartHighLatencyP95 must include latency threshold for web",
        )
        self.assertIn(
            'absent(up{job="nexusmart-services", service="web"})',
            alerts["NexusMartServiceNoData"]["expr"],
            "NexusMartServiceNoData must cover web",
        )
        prom = yaml.safe_load(PROM_CONFIG.read_text(encoding="utf-8"))
        svc_job = next(j for j in prom["scrape_configs"] if j["job_name"] == "nexusmart-services")
        web_sc = next(
            (sc for sc in svc_job["static_configs"] if sc["labels"].get("service") == "web"),
            None,
        )
        self.assertIsNotNone(web_sc, "prometheus.yml must scrape web under nexusmart-services")
        self.assertEqual(web_sc["targets"], ["web:3300"])
        relabels = svc_job.get("relabel_configs", [])
        self.assertTrue(
            any(
                r.get("source_labels") == ["service"]
                and r.get("regex") == "web"
                and r.get("target_label") == "__metrics_path__"
                and r.get("replacement") == "/api/metrics"
                for r in relabels
            ),
            f"prometheus.yml must rewrite web __metrics_path__ to /api/metrics, got {relabels}",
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
