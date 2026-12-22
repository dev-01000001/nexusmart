"""Tests for D11 assistant-service JWT private key wiring in Compose, Helm, and create-secrets.sh."""

from __future__ import annotations

import json
import os
import pathlib
import stat
import subprocess
import tempfile
import unittest

import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
COMPOSE_FILE = REPO_ROOT / "docker-compose.yml"
HELM_ASSISTANT_DIR = REPO_ROOT / "deploy" / "helm" / "assistant"
CREATE_SECRETS_SH = REPO_ROOT / "deploy" / "k8s" / "create-secrets.sh"

FULL_PROD_ENV = {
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


class TestD11AssistantServiceJWTWiring(unittest.TestCase):
    def _run_create_secrets(self, namespace: str, extra_env: dict[str, str]):
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            bin_dir = tmp / "bin"
            captured = tmp / "captured"
            bin_dir.mkdir()
            captured.mkdir()
            _make_fake_kubectl(bin_dir, captured)

            clean_env = {
                "PATH": f"{bin_dir}:/opt/homebrew/bin:{os.environ['PATH']}",
                "HOME": os.environ.get("HOME", str(tmp)),
            }
            clean_env.update(extra_env)

            res = subprocess.run(
                ["bash", str(CREATE_SECRETS_SH), namespace],
                env=clean_env,
                capture_output=True,
                text=True,
                timeout=60,
            )
            secrets = {
                p.stem: p.read_text(encoding="utf-8")
                for p in captured.glob("*.env")
            }
            return res, secrets

    def test_compose_assistant_receives_service_jwt_private_key(self) -> None:
        compose = yaml.safe_load(COMPOSE_FILE.read_text(encoding="utf-8"))
        asst_env = compose["services"]["assistant"]["environment"]
        self.assertEqual(
            asst_env.get("SERVICE_JWT_PRIVATE_KEY"),
            "${ASSISTANT_SERVICE_JWT_PRIVATE_KEY:?ASSISTANT_SERVICE_JWT_PRIVATE_KEY is required}",
        )

    def test_create_secrets_production_requires_and_injects_assistant_key(self) -> None:
        res_ok, secrets_ok = self._run_create_secrets("nexusmart-production", FULL_PROD_ENV)
        self.assertEqual(
            res_ok.returncode,
            0,
            f"create-secrets.sh production should pass with ASSISTANT_SERVICE_JWT_PRIVATE_KEY:\nstderr={res_ok.stderr}",
        )
        asst_secret = _parse_env_file(secrets_ok.get("nexusmart-assistant-secret", ""))
        self.assertEqual(
            asst_secret.get("SERVICE_JWT_PRIVATE_KEY"),
            "prod-assistant-svc-seed-material-09",
        )

        env_missing = dict(FULL_PROD_ENV)
        env_missing.pop("ASSISTANT_SERVICE_JWT_PRIVATE_KEY")
        res_missing, secrets_missing = self._run_create_secrets("nexusmart-production", env_missing)
        self.assertNotEqual(
            res_missing.returncode,
            0,
            "create-secrets.sh nexusmart-production must fail when ASSISTANT_SERVICE_JWT_PRIVATE_KEY is unset",
        )
        self.assertIn("ASSISTANT_SERVICE_JWT_PRIVATE_KEY", res_missing.stderr)
        self.assertEqual(secrets_missing, {})

        env_dev = {
            **FULL_PROD_ENV,
            "ASSISTANT_SERVICE_JWT_PRIVATE_KEY": "ansl7UnYo1apKDUKUGPL52bgU2oGWoZVEzr_tuT9wpI",
        }
        res_dev, secrets_dev = self._run_create_secrets("nexusmart-production", env_dev)
        self.assertNotEqual(
            res_dev.returncode,
            0,
            "create-secrets.sh nexusmart-production must reject .env.example dev key for assistant",
        )
        self.assertIn("ASSISTANT_SERVICE_JWT_PRIVATE_KEY", res_dev.stderr)
        self.assertEqual(secrets_dev, {})

    def test_create_secrets_staging_injects_generated_assistant_key(self) -> None:
        res, secrets = self._run_create_secrets("nexusmart-staging", {})
        self.assertEqual(res.returncode, 0, f"create-secrets.sh staging failed:\nstderr={res.stderr}")
        asst_secret = _parse_env_file(secrets.get("nexusmart-assistant-secret", ""))
        self.assertTrue(
            asst_secret.get("SERVICE_JWT_PRIVATE_KEY"),
            "staging nexusmart-assistant-secret must contain generated SERVICE_JWT_PRIVATE_KEY",
        )
        jwks = json.loads(asst_secret.get("SERVICE_PUBLIC_JWKS", "{}"))
        kids = {k.get("kid") for k in jwks.get("keys", [])}
        self.assertIn("assistant-service", kids)

    def test_helm_assistant_configures_product_grpc_and_secret(self) -> None:
        helm_env = {
            "PATH": f"{pathlib.Path.home() / '.local' / 'bin'}:/opt/homebrew/bin:{os.environ['PATH']}",
            "HOME": os.environ.get("HOME", "/tmp"),
        }
        for env_name in ("staging", "production"):
            res = subprocess.run(
                [
                    "helm",
                    "template",
                    "assistant",
                    str(HELM_ASSISTANT_DIR),
                    "-f",
                    str(HELM_ASSISTANT_DIR / f"values-{env_name}.yaml"),
                ],
                env=helm_env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(res.returncode, 0, f"helm template assistant ({env_name}): {res.stderr}")
            docs = [d for d in yaml.safe_load_all(res.stdout) if d]
            cm = next(d["data"] for d in docs if d.get("kind") == "ConfigMap")
            dep = next(d for d in docs if d.get("kind") == "Deployment")
            self.assertEqual(cm.get("PRODUCT_GRPC_ADDR"), "product:50052")
            env_from = dep["spec"]["template"]["spec"]["containers"][0]["envFrom"]
            secret_refs = [item["secretRef"] for item in env_from if "secretRef" in item]
            self.assertTrue(
                any(
                    sr.get("name") == "nexusmart-assistant-secret" and sr.get("optional") is False
                    for sr in secret_refs
                ),
                f"assistant ({env_name}) Deployment must mount nexusmart-assistant-secret (optional: false)",
            )


if __name__ == "__main__":
    unittest.main()
