"""Tests for AIOps database secret, Helm rendered manifests, and compose env wiring."""

from __future__ import annotations

import os
import pathlib
import stat
import subprocess
import tempfile
import unittest

import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
CREATE_SECRETS_SH = REPO_ROOT / "deploy" / "k8s" / "create-secrets.sh"
AIOPS_CHART = REPO_ROOT / "deploy" / "helm" / "aiops"
COMPOSE_FILE = REPO_ROOT / "docker-compose.yml"

PROD_ENV = {
    "POSTGRES_PASSWORD": "ProdPgStrongPassword_2026_x9!",
    "REDIS_PASSWORD": "ProdRedisStrongPassword_2026_x9!",
    "S3_ACCESS_KEY": "ProdS3AccessKey_2026_abc",
    "S3_SECRET_KEY": "ProdS3SecretKey_2026_xyz987",
    "AIOPS_API_TOKEN": "ProdAiopsBearerToken_2026_strong",
    "USER_JWT_KID": "prod-ed25519-2026-01",
    "USER_JWT_PRIVATE_KEY": "prod-user-ed25519-seed-material-abc",
    "USER_JWT_PUBLIC_JWKS": '{"keys":[{"kty":"OKP","crv":"Ed25519","kid":"prod-ed25519-2026-01","x":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}]}',
    "SERVICE_PUBLIC_JWKS": '{"keys":[{"kty":"OKP","crv":"Ed25519","kid":"svc-prod-1","x":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"}]}',
    "USER_SERVICE_JWT_PRIVATE_KEY": "prod-user-svc-seed-material-10",
    "ORDER_SERVICE_JWT_PRIVATE_KEY": "prod-order-svc-seed-material-01",
    "PRODUCT_SERVICE_JWT_PRIVATE_KEY": "prod-product-svc-seed-material-07",
    "PROMOTION_SERVICE_JWT_PRIVATE_KEY": "prod-promotion-svc-seed-material-02",
    "PAYMENT_SERVICE_JWT_PRIVATE_KEY": "prod-payment-svc-seed-material-03",
    "SHIPPING_SERVICE_JWT_PRIVATE_KEY": "prod-shipping-svc-seed-material-04",
    "NOTIFICATION_SERVICE_JWT_PRIVATE_KEY": "prod-notification-svc-seed-material-05",
    "SEARCH_SERVICE_JWT_PRIVATE_KEY": "prod-search-svc-seed-material-06",
    "CHAT_SERVICE_JWT_PRIVATE_KEY": "prod-chat-svc-seed-material-08",
    "ASSISTANT_SERVICE_JWT_PRIVATE_KEY": "prod-assistant-svc-seed-material-09",
    "CHAT_WS_TICKET_SECRET": "ProdChatWsTicketHmacSecret_2026_99",
    "ADMIN_BOOTSTRAP_PASSWORD": "ProdAdminStrongPassword_2026!",
    "BANK_ACCOUNT_KEY": "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
    "PAYMENT_WEBHOOK_SECRET": "ProdPaymentWebhookSecret_2026_99",
    "PAYMENT_CREDENTIALS_KEY": "cHJvZC1wYXltZW50LWNyZWRlbnRpYWxzLWtleS0zMmI=",
    "ZALOPAY_APP_ID": "2554001",
    "ZALOPAY_KEY1": "ProdZaloPayKey1_2026_realvalue",
    "ZALOPAY_KEY2": "ProdZaloPayKey2_2026_realvalue",
    "SHIPPING_WEBHOOK_SECRET": "ProdShippingWebhookSecret_2026_99",
    "SHIPPING_CONFIG_KEY": "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=",
    "GHN_TOKEN": "prod-ghn-live-token-2026-abc",
    "GHTK_TOKEN": "prod-ghtk-live-token-2026-xyz",
    "MEILI_MASTER_KEY": "ProdMeiliMasterKey_2026_99",
    "SMTP_PASSWORD": "re_prod_smtp_key_2026_realvalue",
    "BACKUP_ENCRYPTION_PASSPHRASE": "UHJvZEJhY2t1cEVuY3J5cHRpb25LZXlfMjAyNl94OQ==",
    "VIETQR_MODE": "payos",
    "PAYOS_CLIENT_ID": "prod-payos-client-2026",
    "PAYOS_API_KEY": "prod-payos-api-key-2026",
    "PAYOS_CHECKSUM_KEY": "prod-payos-checksum-key-2026",
}


def _make_fake_kubectl(bin_dir: pathlib.Path, captured_dir: pathlib.Path) -> None:
    script = f"""#!/usr/bin/env bash
set -euo pipefail
case "${{1:-}}" in
  get) exit 0 ;;
  create)
    if [[ "${{2:-}}" == "secret" ]]; then
      secret_name="$4"
      env_file=""
      for arg in "$@"; do
        if [[ "$arg" == --from-env-file=* ]]; then
          env_file="${{arg#--from-env-file=}}"
        fi
      done
      if [[ -n "$env_file" && -f "$env_file" ]]; then
        cp "$env_file" "{captured_dir}/${{secret_name}}.env"
      fi
      printf 'apiVersion: v1\\nkind: Secret\\nmetadata:\\n  name: %s\\n' "$secret_name"
      exit 0
    fi
    exit 0
    ;;
  label|apply)
    cat >/dev/null
    exit 0
    ;;
esac
exit 0
"""
    kubectl = bin_dir / "kubectl"
    kubectl.write_text(script, encoding="utf-8")
    kubectl.chmod(kubectl.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def _parse_env_file(raw: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in raw.splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            out[k] = v
    return out


class TestAiopsInfra(unittest.TestCase):
    def _run_create_secrets(self, namespace: str, extra_env: dict[str, str]):
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            bin_dir = tmp / "bin"
            captured = tmp / "captured"
            bin_dir.mkdir()
            captured.mkdir()
            _make_fake_kubectl(bin_dir, captured)
            env = {
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
                "HOME": os.environ.get("HOME", str(tmp)),
            }
            env.update(extra_env)
            res = subprocess.run(
                ["bash", str(CREATE_SECRETS_SH), namespace],
                env=env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            secrets = {
                p.stem: _parse_env_file(p.read_text(encoding="utf-8"))
                for p in captured.glob("*.env")
            }
            return res, secrets

    def test_create_secrets_populates_aiops_database_url_for_staging_and_prod(self) -> None:
        res_s, secrets_s = self._run_create_secrets("nexusmart-staging", {})
        self.assertEqual(res_s.returncode, 0, res_s.stderr)
        aiops_s = secrets_s["nexusmart-aiops-secret"]
        self.assertTrue(
            aiops_s.get("AIOPS_DATABASE_URL", "").endswith("/aiops_db?sslmode=disable"),
            f"staging AIOPS_DATABASE_URL unexpected: {aiops_s.get('AIOPS_DATABASE_URL')!r}",
        )

        res_p, secrets_p = self._run_create_secrets("nexusmart-production", PROD_ENV)
        self.assertEqual(res_p.returncode, 0, res_p.stderr)
        aiops_p = secrets_p["nexusmart-aiops-secret"]
        self.assertEqual(
            aiops_p.get("AIOPS_DATABASE_URL"),
            f"postgres://nexusmart:{PROD_ENV['POSTGRES_PASSWORD']}@postgres:5432/aiops_db?sslmode=require",
        )

    def test_aiops_helm_renders_expected_config_and_secret_ref(self) -> None:
        helm_env = {
            "PATH": f"{pathlib.Path.home() / '.local' / 'bin'}:{os.environ['PATH']}",
            "HOME": os.environ.get("HOME", "/tmp"),
        }
        cases = [
            ([], "http://localhost:3400"),
            (["-f", str(AIOPS_CHART / "values-staging.yaml")], "http://localhost:3400"),
            (["-f", str(AIOPS_CHART / "values-production.yaml")], "https://grafana.nexusmart.vn"),
        ]
        for extra_args, expected_grafana in cases:
            res = subprocess.run(
                ["helm", "template", "aiops", str(AIOPS_CHART), *extra_args],
                env=helm_env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(res.returncode, 0, res.stderr)
            docs = [d for d in yaml.safe_load_all(res.stdout) if d]
            by_kind = {d["kind"]: d for d in docs}
            cm_data = by_kind["ConfigMap"]["data"]
            self.assertEqual(cm_data.get("GRAFANA_URL"), expected_grafana)
            self.assertEqual(cm_data.get("ALERTMANAGER_URL"), "http://alertmanager:9093")
            self.assertEqual(cm_data.get("AIOPS_BASELINE_DAYS"), "3")
            self.assertNotIn(
                "AIOPS_DATABASE_URL",
                cm_data,
                "AIOPS_DATABASE_URL contains DB credentials and must come from Secret, not ConfigMap",
            )
            env_from = by_kind["Deployment"]["spec"]["template"]["spec"]["containers"][0]["envFrom"]
            secret_refs = [e["secretRef"]["name"] for e in env_from if "secretRef" in e]
            self.assertIn("nexusmart-aiops-secret", secret_refs)

    def test_compose_aiops_declares_db_grafana_alertmanager_and_baseline_envs(self) -> None:
        compose = yaml.safe_load(COMPOSE_FILE.read_text(encoding="utf-8"))
        aiops = compose["services"]["aiops"]
        env = aiops["environment"]
        self.assertIn("/aiops_db?", env["AIOPS_DATABASE_URL"])
        self.assertEqual(env["GRAFANA_URL"], "${GRAFANA_URL:-http://localhost:3400}")
        self.assertEqual(env["ALERTMANAGER_URL"], "${ALERTMANAGER_URL:-http://alertmanager:9093}")
        self.assertEqual(env["AIOPS_BASELINE_DAYS"], "${AIOPS_BASELINE_DAYS:-3}")
        self.assertIn("postgres", aiops["depends_on"])


if __name__ == "__main__":
    unittest.main()
