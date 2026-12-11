"""Verification tests for consolidated Prometheus PostgreSQL & CNPG backup alert rules."""

from __future__ import annotations

import fnmatch
import pathlib
import unittest

import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
PROM_CONFIG = REPO_ROOT / "deploy" / "observability" / "prometheus" / "prometheus.yml"
BACKUP_RULES = REPO_ROOT / "deploy" / "observability" / "prometheus" / "rules" / "backup.yml"
LEGACY_CNPG_ALERTS = REPO_ROOT / "deploy" / "k8s" / "cnpg" / "backup-alerts.yaml"


class TestBackupAlertRules(unittest.TestCase):
    def test_single_source_of_truth_loaded_by_prometheus(self) -> None:
        self.assertTrue(BACKUP_RULES.is_file(), f"missing {BACKUP_RULES}")
        self.assertFalse(
            LEGACY_CNPG_ALERTS.exists(),
            "duplicate deploy/k8s/cnpg/backup-alerts.yaml must be removed; rules live in rules/backup.yml",
        )

        prom = yaml.safe_load(PROM_CONFIG.read_text(encoding="utf-8"))
        rule_globs = prom.get("rule_files") or []
        mounted_path = "/etc/prometheus/rules/backup.yml"
        self.assertTrue(
            any(fnmatch.fnmatch(mounted_path, pattern) for pattern in rule_globs),
            f"prometheus.yml rule_files {rule_globs} must match {mounted_path}",
        )

    def test_backup_rules_contain_all_four_critical_alerts_with_valid_structure(self) -> None:
        doc = yaml.safe_load(BACKUP_RULES.read_text(encoding="utf-8"))
        groups = doc.get("groups") or []
        self.assertTrue(groups, "backup.yml must define at least one rule group")

        by_name: dict[str, dict] = {}
        for group in groups:
            self.assertTrue(group.get("name"), "rule group must have a non-empty name")
            for rule in group.get("rules") or []:
                alert_name = rule.get("alert")
                self.assertTrue(alert_name, f"unexpected non-alert rule in backup.yml: {rule}")
                self.assertNotIn(alert_name, by_name, f"duplicate alert {alert_name}")
                by_name[alert_name] = rule

        expected = {
            "NexusMartPostgresBackupFailed": ("kube_job_status_failed", "backup"),
            "NexusMartPostgresBackupStale": ("kube_cronjob_status_last_successful_time", "backup"),
            "NexusMartCnpgBackupStale": ("cnpg_collector_last_backup_timestamp", "cnpg"),
            "NexusMartCnpgWalArchivingFailing": ("cnpg_pg_stat_archiver_failed_count", "cnpg"),
        }
        self.assertEqual(set(by_name.keys()), set(expected.keys()))

        for name, (expected_metric, expected_component) in expected.items():
            rule = by_name[name]
            self.assertIn(expected_metric, rule.get("expr", ""), f"{name} missing {expected_metric}")
            self.assertTrue(rule.get("for"), f"{name} must specify 'for' duration")
            labels = rule.get("labels") or {}
            self.assertEqual(labels.get("severity"), "critical", f"{name} must be critical")
            self.assertEqual(labels.get("service"), "postgres-backup", f"{name} service label mismatch")
            self.assertEqual(labels.get("component"), expected_component, f"{name} component label mismatch")
            annotations = rule.get("annotations") or {}
            self.assertTrue(annotations.get("summary"), f"{name} missing summary annotation")
            self.assertTrue(annotations.get("description"), f"{name} missing description annotation")

        self.assertIn("86400", by_name["NexusMartPostgresBackupStale"]["expr"])
        self.assertIn("86400", by_name["NexusMartCnpgBackupStale"]["expr"])


if __name__ == "__main__":
    unittest.main()
