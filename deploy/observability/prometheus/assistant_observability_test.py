"""Verification tests for O6 (UC-AI14): AI Assistant Grafana dashboard & daily cost/token alerts."""

import json
import pathlib
import re
import unittest
import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
ASSISTANT_DASHBOARD = (
    REPO_ROOT / "deploy" / "observability" / "grafana" / "dashboards" / "assistant-llm-ops.json"
)
ASSISTANT_RULES = REPO_ROOT / "deploy" / "observability" / "prometheus" / "rules" / "assistant.yml"

ASSISTANT_METRICS = (
    "assistant_ttft_seconds_bucket",
    "assistant_tokens_total",
    "assistant_cost_vnd_total",
    "assistant_cache_requests_total",
    "assistant_guardrail_blocks_total",
    "assistant_tool_calls_total",
)


def extract_metric_selectors(expr: str, metric: str) -> list[str]:
    pattern = re.compile(rf"\b{re.escape(metric)}(?:\{{([^}}]*)\}})?")
    return [m.group(1) or "" for m in pattern.finditer(expr)]


def data_panels(dash: dict) -> list[dict]:
    """All panels, also those inside collapsed rows, without the rows themselves."""
    return [
        panel
        for top in dash["panels"]
        for panel in (top.get("panels", []) if top["type"] == "row" else [top])
    ]


class TestAssistantObservabilityO6(unittest.TestCase):
    def test_assistant_dashboard_covers_all_six_metrics_with_job_filter_and_no_value(self) -> None:
        self.assertTrue(ASSISTANT_DASHBOARD.is_file(), f"Missing {ASSISTANT_DASHBOARD}")
        dash = json.loads(ASSISTANT_DASHBOARD.read_text(encoding="utf-8"))
        self.assertEqual(dash["uid"], "nexusmart-assistant-llm")

        all_exprs: list[str] = []
        for panel in data_panels(dash):
            if panel.get("type") != "logs":
                defaults = panel.get("fieldConfig", {}).get("defaults", {})
                self.assertTrue(
                    isinstance(defaults.get("noValue"), str) and bool(defaults["noValue"].strip()),
                    f"panel '{panel['title']}' missing fieldConfig.defaults.noValue",
                )
            for target in panel.get("targets", []):
                expr = target.get("expr", "")
                if expr:
                    all_exprs.append(expr)

        combined = "\n".join(all_exprs)
        for metric in ASSISTANT_METRICS:
            selectors = extract_metric_selectors(combined, metric)
            self.assertGreater(
                len(selectors),
                0,
                f"assistant-llm-ops.json must query metric {metric}",
            )
            for labels in selectors:
                self.assertIn(
                    'job="nexusmart-services"',
                    labels,
                    f"assistant-llm-ops.json selector for {metric} missing job=\"nexusmart-services\"",
                )

    def test_assistant_rules_define_daily_cost_and_token_alerts_with_job_filter(self) -> None:
        self.assertTrue(ASSISTANT_RULES.is_file(), f"Missing {ASSISTANT_RULES}")
        rules_doc = yaml.safe_load(ASSISTANT_RULES.read_text(encoding="utf-8"))

        records = {}
        alerts = {}
        for group in rules_doc["groups"]:
            for rule in group["rules"]:
                expr = rule["expr"]
                for metric in ASSISTANT_METRICS:
                    for labels in extract_metric_selectors(expr, metric):
                        self.assertIn(
                            'job="nexusmart-services"',
                            labels,
                            f"assistant.yml rule {rule.get('record') or rule.get('alert')} missing job filter",
                        )
                if "record" in rule:
                    records[rule["record"]] = rule
                if "alert" in rule:
                    alerts[rule["alert"]] = rule

        self.assertIn("nexusmart:assistant_cost_vnd:increase24h", records)
        self.assertIn("assistant_cost_vnd_total", records["nexusmart:assistant_cost_vnd:increase24h"]["expr"])
        self.assertIn("[24h]", records["nexusmart:assistant_cost_vnd:increase24h"]["expr"])

        self.assertIn("nexusmart:assistant_tokens:increase24h", records)
        self.assertIn("assistant_tokens_total", records["nexusmart:assistant_tokens:increase24h"]["expr"])
        self.assertIn("[24h]", records["nexusmart:assistant_tokens:increase24h"]["expr"])

        self.assertIn("NexusMartAssistantDailyCostWarning", alerts)
        self.assertIn("NexusMartAssistantDailyCostBudgetExceeded", alerts)
        self.assertIn("NexusMartAssistantDailyTokensHigh", alerts)
        self.assertEqual(alerts["NexusMartAssistantDailyCostBudgetExceeded"]["labels"]["severity"], "critical")

    def test_assistant_dashboard_includes_uc_ai13_quality_trend_panels(self) -> None:
        dash = json.loads(ASSISTANT_DASHBOARD.read_text(encoding="utf-8"))
        all_exprs = [
            target.get("expr", "")
            for panel in data_panels(dash)
            for target in panel.get("targets", [])
            if target.get("expr")
        ]
        combined = "\n".join(all_exprs)

        self.assertIn("assistant_reply_suggestion_outcomes_total", combined)
        self.assertIn("sum by (model, le)", combined)
        self.assertIn("prompt_version, model", combined)
        for expr in all_exprs:
            for metric in (
                "assistant_reply_suggestion_outcomes_total",
                "assistant_feedback_total",
                "assistant_eval_pass_rate",
                "assistant_eval_grounded_rate",
            ):
                for labels in extract_metric_selectors(expr, metric):
                    self.assertIn(
                        'job="nexusmart-services"',
                        labels,
                        f"UC-AI13 panel metric {metric} missing job=\"nexusmart-services\": {expr}",
                    )


if __name__ == "__main__":
    unittest.main()
