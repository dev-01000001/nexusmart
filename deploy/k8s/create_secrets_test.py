"""Tests for deploy/k8s/create-secrets.sh production validation (carrier tokens & service JWT keys)."""

from __future__ import annotations

import json
import os
import pathlib
import stat
import subprocess
import tempfile
import unittest


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
CREATE_SECRETS_SH = REPO_ROOT / "deploy" / "k8s" / "create-secrets.sh"

# Strong non-placeholder production env fixture (matches every require_prod_var in create-secrets.sh).
BASE_PROD_ENV = {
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
    "MEILI_MASTER_KEY": "ProdMeiliMasterKey_2026_99",
    "SMTP_PASSWORD": "re_prod_smtp_key_2026_realvalue",
    "BACKUP_ENCRYPTION_PASSPHRASE": "UHJvZEJhY2t1cEVuY3J5cHRpb25LZXlfMjAyNl94OQ==",
    "VIETQR_MODE": "payos",
    "PAYOS_CLIENT_ID": "prod-payos-client-2026",
    "PAYOS_API_KEY": "prod-payos-api-key-2026",
    "PAYOS_CHECKSUM_KEY": "prod-payos-checksum-key-2026",
}


def make_fake_kubectl(bin_dir: pathlib.Path, captured_dir: pathlib.Path) -> None:
    script = f"""#!/usr/bin/env bash
set -euo pipefail
case "${{1:-}}" in
  get)
    exit 0
    ;;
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
    kubectl_path = bin_dir / "kubectl"
    kubectl_path.write_text(script, encoding="utf-8")
    kubectl_path.chmod(kubectl_path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


class TestCreateSecretsProdCarrierTokens(unittest.TestCase):
    def _run_script(self, namespace: str, extra_env: dict[str, str]):
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            bin_dir = tmp / "bin"
            captured = tmp / "captured"
            bin_dir.mkdir()
            captured.mkdir()
            make_fake_kubectl(bin_dir, captured)

            clean_env = {
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
                "HOME": os.environ.get("HOME", str(tmp)),
            }
            clean_env.update(extra_env)

            res = subprocess.run(
                ["bash", str(CREATE_SECRETS_SH), namespace],
                env=clean_env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            secrets = {
                p.stem: p.read_text(encoding="utf-8")
                for p in captured.glob("*.env")
            }
            return res, secrets

    def test_production_fails_when_ghn_or_ghtk_token_missing(self) -> None:
        res, secrets = self._run_script("nexusmart-production", BASE_PROD_ENV)
        self.assertNotEqual(
            res.returncode,
            0,
            "create-secrets.sh nexusmart-production must fail when GHN_TOKEN/GHTK_TOKEN are unset",
        )
        self.assertIn("GHN_TOKEN", res.stderr)
        self.assertIn("GHTK_TOKEN", res.stderr)
        self.assertEqual(secrets, {}, "no secrets should be applied when validation fails")

    def test_production_rejects_placeholder_ghn_and_ghtk_tokens(self) -> None:
        env = {
            **BASE_PROD_ENV,
            "GHN_TOKEN": "sandbox-ghn-token",
            "GHTK_TOKEN": "sandbox-ghtk-token",
        }
        res, secrets = self._run_script("nexusmart-production", env)
        self.assertNotEqual(
            res.returncode,
            0,
            "create-secrets.sh nexusmart-production must reject placeholder GHN/GHTK tokens",
        )
        self.assertIn("GHN_TOKEN", res.stderr)
        self.assertIn("GHTK_TOKEN", res.stderr)
        self.assertEqual(secrets, {})

    def test_production_succeeds_with_real_ghn_and_ghtk_tokens(self) -> None:
        env = {
            **BASE_PROD_ENV,
            "GHN_TOKEN": "prod-ghn-live-token-2026-abc",
            "GHTK_TOKEN": "prod-ghtk-live-token-2026-xyz",
        }
        res, secrets = self._run_script("nexusmart-production", env)
        self.assertEqual(
            res.returncode,
            0,
            f"create-secrets.sh should pass with full prod env:\nstdout={res.stdout}\nstderr={res.stderr}",
        )
        shipping_secret = secrets.get("nexusmart-shipping-secret", "")
        self.assertIn("GHN_TOKEN=prod-ghn-live-token-2026-abc", shipping_secret)
        self.assertIn("GHTK_TOKEN=prod-ghtk-live-token-2026-xyz", shipping_secret)
        product_secret = secrets.get("nexusmart-product-secret", "")
        self.assertIn(
            "SERVICE_JWT_PRIVATE_KEY=prod-product-svc-seed-material-07",
            product_secret,
        )
        chat_secret = secrets.get("nexusmart-chat-secret", "")
        self.assertIn(
            "SERVICE_JWT_PRIVATE_KEY=prod-chat-svc-seed-material-08",
            chat_secret,
        )

    def test_production_fails_when_chat_service_jwt_private_key_missing(self) -> None:
        env = {
            **BASE_PROD_ENV,
            "GHN_TOKEN": "prod-ghn-live-token-2026-abc",
            "GHTK_TOKEN": "prod-ghtk-live-token-2026-xyz",
        }
        env.pop("CHAT_SERVICE_JWT_PRIVATE_KEY")
        res, secrets = self._run_script("nexusmart-production", env)
        self.assertNotEqual(
            res.returncode,
            0,
            "create-secrets.sh nexusmart-production must fail when CHAT_SERVICE_JWT_PRIVATE_KEY is unset",
        )
        self.assertIn("CHAT_SERVICE_JWT_PRIVATE_KEY", res.stderr)
        self.assertEqual(secrets, {}, "no secrets should be applied when validation fails")

    def test_production_rejects_dev_placeholder_chat_service_jwt_private_key(self) -> None:
        env = {
            **BASE_PROD_ENV,
            "GHN_TOKEN": "prod-ghn-live-token-2026-abc",
            "GHTK_TOKEN": "prod-ghtk-live-token-2026-xyz",
            # Dev seed committed in .env.example must be rejected in production.
            "CHAT_SERVICE_JWT_PRIVATE_KEY": "BbgrPtBINHZVo3CoHH8ryf2qIoYPzUITIhG9l60Nm4Y",
        }
        res, secrets = self._run_script("nexusmart-production", env)
        self.assertNotEqual(
            res.returncode,
            0,
            "create-secrets.sh nexusmart-production must reject .env.example dev key for chat",
        )
        self.assertIn("CHAT_SERVICE_JWT_PRIVATE_KEY", res.stderr)
        self.assertEqual(secrets, {})

    def test_production_fails_when_product_service_jwt_private_key_missing(self) -> None:
        env = {
            **BASE_PROD_ENV,
            "GHN_TOKEN": "prod-ghn-live-token-2026-abc",
            "GHTK_TOKEN": "prod-ghtk-live-token-2026-xyz",
        }
        env.pop("PRODUCT_SERVICE_JWT_PRIVATE_KEY")
        res, secrets = self._run_script("nexusmart-production", env)
        self.assertNotEqual(
            res.returncode,
            0,
            "create-secrets.sh nexusmart-production must fail when PRODUCT_SERVICE_JWT_PRIVATE_KEY is unset",
        )
        self.assertIn("PRODUCT_SERVICE_JWT_PRIVATE_KEY", res.stderr)
        self.assertEqual(secrets, {}, "no secrets should be applied when validation fails")

    def test_production_rejects_dev_placeholder_product_service_jwt_private_key(self) -> None:
        env = {
            **BASE_PROD_ENV,
            "GHN_TOKEN": "prod-ghn-live-token-2026-abc",
            "GHTK_TOKEN": "prod-ghtk-live-token-2026-xyz",
            # Dev seed committed in .env.example must be rejected in production.
            "PRODUCT_SERVICE_JWT_PRIVATE_KEY": "tXJ37t06TYdKF8wxVDYEVKYfrHot-uyD0McJ5vvjJ7w",
        }
        res, secrets = self._run_script("nexusmart-production", env)
        self.assertNotEqual(
            res.returncode,
            0,
            "create-secrets.sh nexusmart-production must reject .env.example dev key for product",
        )
        self.assertIn("PRODUCT_SERVICE_JWT_PRIVATE_KEY", res.stderr)
        self.assertEqual(secrets, {})

    def test_staging_allows_empty_ghn_and_ghtk_tokens(self) -> None:
        res, secrets = self._run_script("nexusmart-staging", {})
        self.assertEqual(
            res.returncode,
            0,
            f"create-secrets.sh nexusmart-staging should allow empty carrier tokens:\nstderr={res.stderr}",
        )
        self.assertIn("nexusmart-shipping-secret", secrets)
        product_lines = dict(
            line.split("=", 1)
            for line in secrets.get("nexusmart-product-secret", "").splitlines()
            if "=" in line
        )
        self.assertTrue(
            product_lines.get("SERVICE_JWT_PRIVATE_KEY"),
            "staging nexusmart-product-secret must contain generated SERVICE_JWT_PRIVATE_KEY",
        )
        chat_lines = dict(
            line.split("=", 1)
            for line in secrets.get("nexusmart-chat-secret", "").splitlines()
            if "=" in line
        )
        self.assertTrue(
            chat_lines.get("SERVICE_JWT_PRIVATE_KEY"),
            "staging nexusmart-chat-secret must contain generated SERVICE_JWT_PRIVATE_KEY",
        )
        product_jwks = json.loads(product_lines.get("SERVICE_PUBLIC_JWKS", "{}"))
        kids = {k.get("kid") for k in product_jwks.get("keys", [])}
        self.assertIn(
            "chat-service",
            kids,
            f"product SERVICE_PUBLIC_JWKS must contain chat-service public key, got kids={kids}",
        )


if __name__ == "__main__":
    unittest.main()
