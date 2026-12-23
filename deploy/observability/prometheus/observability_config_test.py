"""Verification tests for O1 observability configs (Prometheus, OTel, Promtail, Grafana)."""

import json
import pathlib
import re
import unittest
import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
OTEL_CONFIG = REPO_ROOT / "infra" / "otel-collector-config.yaml"
PROM_CONFIG = REPO_ROOT / "deploy" / "observability" / "prometheus" / "prometheus.yml"
PROMTAIL_CONFIG = REPO_ROOT / "deploy" / "observability" / "promtail" / "promtail-config.yaml"
SLO_RULES = REPO_ROOT / "deploy" / "observability" / "prometheus" / "rules" / "slo.yml"
ALERTMANAGER_CONFIG = REPO_ROOT / "deploy" / "observability" / "alertmanager" / "alertmanager.yml"
DASHBOARDS_DIR = REPO_ROOT / "deploy" / "observability" / "grafana" / "dashboards"

SERVICE_METRICS = (
    "http_requests_total",
    "http_request_duration_seconds_bucket",
    "grpc_requests_total",
    "grpc_errors_total",
    "grpc_request_duration_seconds_bucket",
    "payment_webhooks_total",
    "payment_ledger_transactions_total",
    "nexusmart_dependency_up",
)
DASHBOARDS = (
    "assistant-llm-ops.json",
    "home.json",
    "k3s-node-aiops.json",
    "shops.json",
    "traffic-logs.json",
)


def data_panels(dash: dict) -> list[dict]:
    """All panels, also those inside collapsed rows, without the rows themselves."""
    return [
        panel
        for top in dash["panels"]
        for panel in (top.get("panels", []) if top["type"] == "row" else [top])
    ]


def extract_metric_selectors(expr: str, metric: str) -> list[str]:
    pattern = re.compile(rf"\b{re.escape(metric)}(?:\{{([^}}]*)\}})?")
    return [m.group(1) or "" for m in pattern.finditer(expr)]


def simulate_prom_keep_regex(regex_pattern: str, value: str) -> bool:
    # Prometheus/Promtail relabel regexes are implicitly full-string anchored.
    return re.fullmatch(regex_pattern, value) is not None


class TestObservabilityO1(unittest.TestCase):
    def test_otel_collector_does_not_duplicate_service_prometheus_scrape(self) -> None:
        cfg = yaml.safe_load(OTEL_CONFIG.read_text(encoding="utf-8"))
        metrics_receivers = cfg["service"]["pipelines"]["metrics"]["receivers"]
        self.assertNotIn(
            "prometheus",
            metrics_receivers,
            "otel-collector metrics pipeline must not duplicate Prometheus scraping of services",
        )
        self.assertNotIn(
            "prometheus",
            cfg.get("receivers", {}),
            "otel-collector should not define a duplicate prometheus scrape receiver",
        )

    def test_dashboards_and_slo_filter_job_nexusmart_services(self) -> None:
        slo = yaml.safe_load(SLO_RULES.read_text(encoding="utf-8"))
        for group in slo["groups"]:
            for rule in group["rules"]:
                expr = rule["expr"]
                for metric in SERVICE_METRICS:
                    for labels in extract_metric_selectors(expr, metric):
                        self.assertIn(
                            'job="nexusmart-services"',
                            labels,
                            f"SLO rule {rule.get('record') or rule.get('alert')} metric {metric} missing job filter",
                        )

        for name in DASHBOARDS:
            dash = json.loads((DASHBOARDS_DIR / name).read_text(encoding="utf-8"))
            for panel in data_panels(dash):
                for target in panel.get("targets", []):
                    expr = target.get("expr", "")
                    for metric in SERVICE_METRICS:
                        for labels in extract_metric_selectors(expr, metric):
                            self.assertIn(
                                'job="nexusmart-services"',
                                labels,
                                f"{name} panel '{panel['title']}' metric {metric} missing job filter: {expr}",
                            )

    def test_cadvisor_and_promtail_match_real_compose_projects(self) -> None:
        prom = yaml.safe_load(PROM_CONFIG.read_text(encoding="utf-8"))
        cadvisor = next(j for j in prom["scrape_configs"] if j["job_name"] == "cadvisor")
        cadvisor_keeps = [
            r
            for r in cadvisor["metric_relabel_configs"]
            if r.get("action") == "keep"
            and "container_label_com_docker_compose_project" in r.get("source_labels", [])
        ]
        self.assertEqual(len(cadvisor_keeps), 1)
        cadvisor_regex = cadvisor_keeps[0]["regex"]

        promtail = yaml.safe_load(PROMTAIL_CONFIG.read_text(encoding="utf-8"))
        docker_job = next(j for j in promtail["scrape_configs"] if j["job_name"] == "docker")
        promtail_keeps = [
            r
            for r in docker_job["relabel_configs"]
            if r.get("action") == "keep"
            and "__meta_docker_container_label_com_docker_compose_project"
            in r.get("source_labels", [])
        ]
        self.assertEqual(len(promtail_keeps), 1)
        promtail_regex = promtail_keeps[0]["regex"]

        for tool, pattern in (("prometheus/cadvisor", cadvisor_regex), ("promtail", promtail_regex)):
            for valid_project in ("nexusmart", "nexusmart-audit", "nexusmart-prod"):
                self.assertTrue(
                    simulate_prom_keep_regex(pattern, valid_project),
                    f"{tool} regex '{pattern}' must match compose project '{valid_project}'",
                )
            for unrelated in ("other-app", "nexus_ecom_unrelated", "postgres"):
                self.assertFalse(
                    simulate_prom_keep_regex(pattern, unrelated),
                    f"{tool} regex '{pattern}' must not match unrelated project '{unrelated}'",
                )

    def test_slo_alerts_cover_up_zero_and_absent_no_data_for_all_services(self) -> None:
        prom = yaml.safe_load(PROM_CONFIG.read_text(encoding="utf-8"))
        svc_job = next(
            j for j in prom["scrape_configs"] if j["job_name"] == "nexusmart-services"
        )
        scraped_services = {
            sc["labels"]["service"] for sc in svc_job["static_configs"]
        }
        self.assertGreaterEqual(len(scraped_services), 14)
        self.assertIn("web", scraped_services)

        slo = yaml.safe_load(SLO_RULES.read_text(encoding="utf-8"))
        alerts = {
            rule["alert"]: rule
            for group in slo["groups"]
            for rule in group["rules"]
            if "alert" in rule
        }
        self.assertIn("NexusMartServiceDown", alerts)
        self.assertIn("NexusMartServiceNoData", alerts)
        no_data_expr = alerts["NexusMartServiceNoData"]["expr"]
        for svc in sorted(scraped_services):
            self.assertIn(
                f'absent(up{{job="nexusmart-services", service="{svc}"}})',
                no_data_expr,
                f"NexusMartServiceNoData missing absent() check for service '{svc}'",
            )

    def test_every_alert_has_all_annotations_and_an_existing_dashboard(self) -> None:
        uids = {
            json.loads(p.read_text(encoding="utf-8"))["uid"] for p in DASHBOARDS_DIR.glob("*.json")
        }
        alerts = [
            rule
            for path in sorted(SLO_RULES.parent.glob("*.yml"))
            for group in yaml.safe_load(path.read_text(encoding="utf-8"))["groups"]
            for rule in group["rules"]
            if "alert" in rule
        ]
        self.assertGreater(len(alerts), 0)
        for rule in alerts:
            with self.subTest(alert=rule["alert"]):
                annotations = rule.get("annotations") or {}
                for key in ("summary", "description", "value", "threshold", "action", "dashboard"):
                    self.assertTrue((annotations.get(key) or "").strip(), f"missing annotation {key}")
                self.assertIn(annotations["dashboard"].split("?")[0].removeprefix("/d/"), uids)

    def test_shop_alerts_go_to_telegram_and_never_to_aiops(self) -> None:
        routes = yaml.safe_load(ALERTMANAGER_CONFIG.read_text(encoding="utf-8"))["route"]["routes"]
        self.assertEqual(routes[0]["matchers"], ['scope="shop"'])
        self.assertEqual(routes[0]["receiver"], "telegram-relay")
        self.assertFalse(routes[0].get("continue", False), "the next routes would add aiops")

        shops = yaml.safe_load((SLO_RULES.parent / "shops.yml").read_text(encoding="utf-8"))
        alerts = [r for g in shops["groups"] for r in g["rules"] if "alert" in r]
        self.assertGreater(len(alerts), 0)
        for rule in alerts:
            self.assertEqual(rule["labels"].get("scope"), "shop", rule["alert"])

    def test_dashboard_directory_holds_exactly_the_five_dashboards(self) -> None:
        self.assertEqual(sorted(p.name for p in DASHBOARDS_DIR.glob("*.json")), list(DASHBOARDS))

    def test_grafana_metric_panels_configure_no_value_label(self) -> None:
        for name in DASHBOARDS:
            dash = json.loads((DASHBOARDS_DIR / name).read_text(encoding="utf-8"))
            for panel in data_panels(dash):
                if panel.get("type") in ("logs", "text"):
                    continue
                defaults = panel.get("fieldConfig", {}).get("defaults", {})
                self.assertTrue(
                    isinstance(defaults.get("noValue"), str) and len(defaults["noValue"].strip()) > 0,
                    f"{name} panel '{panel['title']}' missing fieldConfig.defaults.noValue",
                )


if __name__ == "__main__":
    unittest.main()
