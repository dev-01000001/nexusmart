"""Tests for tron-bo-0912 env/secret wiring, Helm rendering, compose invariants, and test-db aiops gate."""

from __future__ import annotations

import base64
import os
import pathlib
import stat
import subprocess
import tempfile
import unittest

import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
CREATE_SECRETS_SH = REPO_ROOT / "deploy" / "k8s" / "create-secrets.sh"
HELM_DIR = REPO_ROOT / "deploy" / "helm"
COMPOSE_FILE = REPO_ROOT / "docker-compose.yml"
TEST_DB_SH = REPO_ROOT / "scripts" / "test-db.sh"

DEV_PAYMENT_CRED_KEY = "ZGV2LW9ubHktcGF5bWVudC1jcmVkcy1rZXktMzJieXQ="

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


def _write_exec(path: pathlib.Path, content: str) -> None:
    path.write_text(content, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def _parse_env_file(raw: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in raw.splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            out[k] = v
    return out


class TestTronBo0912InfraWiring(unittest.TestCase):
    def _run_create_secrets(self, namespace: str, extra_env: dict[str, str]):
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            bin_dir = tmp / "bin"
            captured = tmp / "captured"
            bin_dir.mkdir()
            captured.mkdir()
            _write_exec(
                bin_dir / "kubectl",
                f"""#!/usr/bin/env bash
set -euo pipefail
case "${{1:-}}" in
  get) exit 0 ;;
  create)
    if [[ "${{2:-}}" == "secret" ]]; then
      secret_name="$4"
      env_file=""
      for arg in "$@"; do
        if [[ "$arg" == --from-env-file=* ]]; then env_file="${{arg#--from-env-file=}}"; fi
      done
      [[ -n "$env_file" && -f "$env_file" ]] && cp "$env_file" "{captured}/${{secret_name}}.env"
      printf 'apiVersion: v1\\nkind: Secret\\nmetadata:\\n  name: %s\\n' "$secret_name"
    fi
    exit 0
    ;;
  label|apply) cat >/dev/null; exit 0 ;;
esac
exit 0
""",
            )
            env = {
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
                "HOME": os.environ.get("HOME", str(tmp)),
                **extra_env,
            }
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

    def test_create_secrets_enforces_payment_credentials_key_and_routes_optional_secrets(self) -> None:
        # 1. Production fails closed when PAYMENT_CREDENTIALS_KEY is missing.
        missing_env = dict(PROD_ENV)
        missing_env.pop("PAYMENT_CREDENTIALS_KEY")
        res_missing, secrets_missing = self._run_create_secrets("nexusmart-production", missing_env)
        self.assertNotEqual(res_missing.returncode, 0)
        self.assertIn("PAYMENT_CREDENTIALS_KEY", res_missing.stderr)
        self.assertEqual(secrets_missing, {})

        # 2. Production rejects dev-only PAYMENT_CREDENTIALS_KEY from compose/.env.example.
        dev_key_env = {**PROD_ENV, "PAYMENT_CREDENTIALS_KEY": DEV_PAYMENT_CRED_KEY}
        res_dev, secrets_dev = self._run_create_secrets("nexusmart-production", dev_key_env)
        self.assertNotEqual(res_dev.returncode, 0)
        self.assertIn("PAYMENT_CREDENTIALS_KEY", res_dev.stderr)
        self.assertEqual(secrets_dev, {})

        # 3. Production succeeds with real PAYMENT_CREDENTIALS_KEY and injects optional secrets into Secrets.
        full_env = {
            **PROD_ENV,
            "GOOGLE_OAUTH_CLIENT_SECRET": "GOCSPX-prod-secret-value-2026",
            "WEB_PUSH_VAPID_PRIVATE_KEY": "prod-vapid-private-scalar-2026",
            "SMS_HTTP_AUTH_VALUE": "Bearer prod-sms-gateway-token",
            "METRICS_TOKEN": "prod-web-metrics-bearer-token",
        }
        res_ok, secrets_ok = self._run_create_secrets("nexusmart-production", full_env)
        self.assertEqual(res_ok.returncode, 0, res_ok.stderr)
        self.assertEqual(
            secrets_ok["nexusmart-payment-secret"]["PAYMENT_CREDENTIALS_KEY"],
            PROD_ENV["PAYMENT_CREDENTIALS_KEY"],
        )
        self.assertEqual(
            secrets_ok["nexusmart-user-secret"]["GOOGLE_OAUTH_CLIENT_SECRET"],
            full_env["GOOGLE_OAUTH_CLIENT_SECRET"],
        )
        self.assertEqual(
            secrets_ok["nexusmart-notification-secret"]["WEB_PUSH_VAPID_PRIVATE_KEY"],
            full_env["WEB_PUSH_VAPID_PRIVATE_KEY"],
        )
        self.assertEqual(
            secrets_ok["nexusmart-notification-secret"]["SMS_HTTP_AUTH_VALUE"],
            full_env["SMS_HTTP_AUTH_VALUE"],
        )
        self.assertEqual(
            secrets_ok["nexusmart-web-secret"]["METRICS_TOKEN"],
            full_env["METRICS_TOKEN"],
        )

        # 4. Staging auto-generates a 32-byte base64 PAYMENT_CREDENTIALS_KEY and keeps optional secrets empty.
        res_stg, secrets_stg = self._run_create_secrets("nexusmart-staging", {})
        self.assertEqual(res_stg.returncode, 0, res_stg.stderr)
        gen_key = secrets_stg["nexusmart-payment-secret"].get("PAYMENT_CREDENTIALS_KEY", "")
        self.assertEqual(len(base64.b64decode(gen_key)), 32)
        self.assertEqual(secrets_stg["nexusmart-user-secret"].get("GOOGLE_OAUTH_CLIENT_SECRET"), "")
        self.assertEqual(secrets_stg["nexusmart-notification-secret"].get("WEB_PUSH_VAPID_PRIVATE_KEY"), "")
        self.assertEqual(secrets_stg["nexusmart-notification-secret"].get("SMS_HTTP_AUTH_VALUE"), "")
        self.assertEqual(secrets_stg["nexusmart-web-secret"].get("METRICS_TOKEN"), "")

    def test_helm_templates_expose_new_non_secret_envs_and_never_put_secrets_in_configmap(self) -> None:
        helm_env = {
            "PATH": f"{pathlib.Path.home() / '.local' / 'bin'}:/opt/homebrew/bin:{os.environ['PATH']}",
            "HOME": os.environ.get("HOME", "/tmp"),
        }

        def render_cm_and_dep(service: str, values_file: str = "values-production.yaml"):
            res = subprocess.run(
                ["helm", "template", service, str(HELM_DIR / service), "-f", str(HELM_DIR / service / values_file)],
                env=helm_env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(res.returncode, 0, f"helm template {service}: {res.stderr}")
            docs = [d for d in yaml.safe_load_all(res.stdout) if d]
            cm = next(d["data"] for d in docs if d.get("kind") == "ConfigMap")
            dep = next(d for d in docs if d.get("kind") == "Deployment")
            env_from = dep["spec"]["template"]["spec"]["containers"][0]["envFrom"]
            secret_refs = [e["secretRef"] for e in env_from if "secretRef" in e]
            return cm, secret_refs

        chat_cm, _ = render_cm_and_dep("chat")
        self.assertEqual(chat_cm.get("PROMOTION_GRPC_ADDR"), "promotion:50054")
        self.assertEqual(chat_cm.get("ORDER_GRPC_ADDR"), "order:50055")
        self.assertEqual(chat_cm.get("ASSISTANT_GRPC_ADDR"), "assistant:50061")
        self.assertEqual(chat_cm.get("CHAT_RESPONSE_STATS_CACHE_TTL"), "2m")

        promo_cm, _ = render_cm_and_dep("promotion")
        self.assertEqual(promo_cm.get("ORDER_GRPC_ADDR"), "order:50055")
        self.assertEqual(promo_cm.get("USER_GRPC_ADDR"), "user:50051")
        self.assertEqual(promo_cm.get("FLASH_SALE_ADMIT_PER_SECOND"), "50")
        self.assertEqual(promo_cm.get("FLASH_SALE_QUEUE_MAX_SIZE"), "10000")
        self.assertEqual(promo_cm.get("FLASH_SALE_ADMISSION_TTL_SECONDS"), "120")
        self.assertEqual(promo_cm.get("SHOP_DISCOUNT_SWEEP_INTERVAL"), "5s")

        user_cm, _ = render_cm_and_dep("user")
        self.assertIn("GOOGLE_OAUTH_CLIENT_ID", user_cm)
        self.assertIn("GOOGLE_OAUTH_TOKEN_URL", user_cm)
        self.assertIn("GOOGLE_OAUTH_JWKS_URL", user_cm)
        self.assertIn("GOOGLE_OAUTH_ISSUER", user_cm)
        self.assertNotIn("GOOGLE_OAUTH_CLIENT_SECRET", user_cm)

        web_cm, web_secrets = render_cm_and_dep("web")
        self.assertIn("GOOGLE_OAUTH_CLIENT_ID", web_cm)
        self.assertIn("GOOGLE_OAUTH_AUTH_URL", web_cm)
        self.assertIn("GOOGLE_OAUTH_REDIRECT_URI", web_cm)
        self.assertNotIn("METRICS_TOKEN", web_cm)
        self.assertTrue(
            any(sr.get("name") == "nexusmart-web-secret" for sr in web_secrets),
            f"web Deployment must reference nexusmart-web-secret, got {web_secrets}",
        )

        gw_cm, _ = render_cm_and_dep("gateway")
        self.assertEqual(gw_cm.get("S3_PRIVATE_BUCKET"), "nexusmart-media-private")

        pay_cm, _ = render_cm_and_dep("payment")
        self.assertEqual(pay_cm.get("RECONCILIATION_INTERVAL_SECS"), "900")
        self.assertEqual(pay_cm.get("RECONCILIATION_LOOKBACK_DAYS"), "7")
        self.assertNotIn("PAYMENT_CREDENTIALS_KEY", pay_cm)

        notif_cm, _ = render_cm_and_dep("notification")
        self.assertIn("WEB_PUSH_VAPID_PUBLIC_KEY", notif_cm)
        self.assertIn("WEB_PUSH_SUBJECT", notif_cm)
        self.assertEqual(notif_cm.get("SMS_MODE"), "mock")
        self.assertEqual(notif_cm.get("SMS_BRANDNAME"), "NexusMart")
        self.assertEqual(notif_cm.get("SMS_HTTP_TIMEOUT_SECONDS"), "5")
        self.assertNotIn("WEB_PUSH_VAPID_PRIVATE_KEY", notif_cm)
        self.assertNotIn("SMS_HTTP_AUTH_VALUE", notif_cm)

        asst_cm, _ = render_cm_and_dep("assistant")
        self.assertEqual(asst_cm.get("ASSISTANT_PROMPT_VERSION"), "prompt_v1")
        self.assertIn("ASSISTANT_EVAL_HISTORY_PATH", asst_cm)

    def test_compose_avoids_promotion_order_cycle_and_wires_private_bucket_and_dev_key(self) -> None:
        compose = yaml.safe_load(COMPOSE_FILE.read_text(encoding="utf-8"))
        services = compose["services"]

        promo = services["promotion"]
        self.assertEqual(promo["environment"]["ORDER_GRPC_ADDR"], "order:50055")
        self.assertEqual(promo["environment"]["USER_GRPC_ADDR"], "user:50051")
        self.assertNotIn(
            "order",
            promo.get("depends_on") or {},
            "promotion must NEVER depend on order (order depends on promotion -> cycle)",
        )

        self.assertEqual(
            services["gateway"]["environment"]["S3_PRIVATE_BUCKET"],
            "${S3_PRIVATE_BUCKET:-nexusmart-media-private}",
        )
        self.assertEqual(
            services["payment"]["environment"]["PAYMENT_CREDENTIALS_KEY"],
            f"${{PAYMENT_CREDENTIALS_KEY:-{DEV_PAYMENT_CRED_KEY}}}",
        )
        # Verify the dev default key decodes to 32 bytes starting with dev-only-
        raw_dev_key = base64.b64decode(DEV_PAYMENT_CRED_KEY)
        self.assertEqual(len(raw_dev_key), 32)
        self.assertTrue(raw_dev_key.startswith(b"dev-only-"))

    def test_test_db_aiops_gate_fails_on_skip_or_ignored_and_passes_on_clean_run(self) -> None:
        def run_with_fake_cargo(cargo_stdout: str):
            with tempfile.TemporaryDirectory() as tmp_str:
                tmp = pathlib.Path(tmp_str)
                bin_dir = tmp / "bin"
                bin_dir.mkdir()
                _write_exec(
                    bin_dir / "cargo",
                    f"""#!/usr/bin/env bash
cat <<'EOF'
{cargo_stdout}
EOF
exit 0
""",
                )
                # Put fake bin_dir first and override HOME so $HOME/.cargo/bin does not shadow fake cargo.
                env = {
                    "PATH": f"{bin_dir}:/usr/bin:/bin",
                    "HOME": str(tmp),
                }
                return subprocess.run(
                    ["bash", str(TEST_DB_SH), "--run-aiops-only"],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=15,
                )

        # Fail when TEST_AIOPS_DB_URL skip message appears even if cargo exits 0.
        res_skip = run_with_fake_cargo(
            "skipping test_ops_pg_store: TEST_AIOPS_DB_URL not set\n"
            "test result: ok. 5 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out"
        )
        self.assertNotEqual(res_skip.returncode, 0, "aiops gate must fail when TEST_AIOPS_DB_URL skip is printed")
        self.assertIn("skipped/ignored", res_skip.stderr)

        # Fail when any test is ignored.
        res_ignored = run_with_fake_cargo(
            "test result: ok. 5 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out"
        )
        self.assertNotEqual(res_ignored.returncode, 0, "aiops gate must fail when ignored > 0")

        # Pass when tests pass with 0 ignored and no skip message.
        res_ok = run_with_fake_cargo(
            "test result: ok. 12 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out"
        )
        self.assertEqual(res_ok.returncode, 0, f"expected pass, got stderr={res_ok.stderr}")
        self.assertIn("PASS services/aiops (12 Rust tests, 0 ignored)", res_ok.stdout)


if __name__ == "__main__":
    unittest.main()
