"""The default AI quota of a shop is written twice: in the assistant and in the query that publishes it."""

import pathlib
import re
import unittest

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[2]
ENV = "ASSISTANT_SHOP_DAILY_COST_LIMIT_VND"


class QuotaDefaultTest(unittest.TestCase):
    def test_exporter_uses_the_default_of_the_assistant(self) -> None:
        config = (REPO / "services/assistant/internal/config/config.go").read_text(encoding="utf-8")
        exporter = (HERE / "sql_exporter.yml").read_text(encoding="utf-8")
        assistant = re.findall(rf'"{ENV}", (\d+)\)', config)
        self.assertEqual(len(assistant), 1, f"{ENV} is not read in config.go as before")
        self.assertEqual(re.findall(r"NULLIF\(p\.daily_cost_limit_vnd, 0\), (\d+)\)", exporter), assistant)

    def test_no_deployment_overrides_the_default(self) -> None:
        files = [REPO / "docker-compose.yml", *(REPO / "deploy/helm/assistant").rglob("*.yaml"), *(REPO / "deploy/k3s").glob("*.yaml")]
        for f in files:
            self.assertNotIn(ENV, f.read_text(encoding="utf-8"), f"{f} sets {ENV}: sql_exporter.yml has to use the same number")


if __name__ == "__main__":
    unittest.main()
