"""Tests for UC-OPS09 CloudNativePG manifests, backup PVC, 4 backup Secrets, stale alerts, and PITR drill."""

from __future__ import annotations

import json
import os
import pathlib
import shutil
import stat
import subprocess
import tempfile
import unittest

import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
CNPG_DIR = REPO_ROOT / "deploy" / "k8s" / "cnpg"
PVC_YAML = REPO_ROOT / "deploy" / "k8s" / "backup-pvc.yaml"
CRONJOB_YAML = REPO_ROOT / "tools" / "backup" / "k8s-cronjob.yaml"
BACKUP_RULES_YML = REPO_ROOT / "deploy" / "observability" / "prometheus" / "rules" / "backup.yml"
PITR_DRILL_SH = REPO_ROOT / "tools" / "backup" / "pitr-drill.sh"
CREATE_SECRETS_SH = REPO_ROOT / "deploy" / "k8s" / "create-secrets.sh"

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


class TestOps09CnpgPitrAndBackupInfra(unittest.TestCase):
    def test_cnpg_manifests_configure_wal_pitr_aes256_all_dbs_and_zero_secrets(self) -> None:
        yaml_files = sorted(CNPG_DIR.glob("*.yaml")) + [PVC_YAML]
        self.assertGreaterEqual(len(yaml_files), 4)
        self.assertFalse(
            (CNPG_DIR / "backup-alerts.yaml").exists(),
            "backup alerts must live solely in deploy/observability/prometheus/rules/backup.yml",
        )
        for yf in yaml_files:
            docs = [d for d in yaml.safe_load_all(yf.read_text(encoding="utf-8")) if d]
            self.assertTrue(docs, f"{yf} must contain valid YAML documents")
            for doc in docs:
                self.assertNotEqual(doc.get("kind"), "Secret", f"must never commit kind: Secret in {yf}")

        cluster = yaml.safe_load((CNPG_DIR / "cluster.yaml").read_text(encoding="utf-8"))
        self.assertEqual(cluster["apiVersion"], "postgresql.cnpg.io/v1")
        self.assertEqual(cluster["kind"], "Cluster")
        self.assertIn("pgvector", cluster["spec"]["imageName"])
        self.assertFalse(cluster["spec"]["enableSuperuserAccess"])
        self.assertEqual(cluster["spec"]["bootstrap"]["initdb"]["secret"]["name"], "nexusmart-postgres-credentials")

        init_sql = "\n".join(cluster["spec"]["bootstrap"]["initdb"]["postInitSQL"])
        for db_name in (
            "user_db",
            "product_db",
            "promotion_db",
            "order_db",
            "payment_db",
            "shipping_db",
            "notification_db",
            "search_db",
            "chat_db",
            "assistant_db",
            "aiops_db",
        ):
            self.assertIn(db_name, init_sql, f"CNPG Cluster postInitSQL missing {db_name}")

        barman = cluster["spec"]["backup"]["barmanObjectStore"]
        self.assertTrue(barman["destinationPath"].startswith("s3://"))
        self.assertEqual(barman["s3Credentials"]["accessKeyId"]["name"], "nexusmart-backup-s3")
        self.assertEqual(barman["s3Credentials"]["secretAccessKey"]["name"], "nexusmart-backup-s3")
        self.assertEqual(barman["wal"]["encryption"], "AES256")
        self.assertEqual(barman["data"]["encryption"], "AES256")
        self.assertTrue(cluster["spec"]["monitoring"]["enablePodMonitor"])

        sched = yaml.safe_load((CNPG_DIR / "scheduled-backup.yaml").read_text(encoding="utf-8"))
        self.assertEqual(sched["kind"], "ScheduledBackup")
        self.assertEqual(sched["spec"]["cluster"]["name"], cluster["metadata"]["name"])
        self.assertEqual(sched["spec"]["method"], "barmanObjectStore")

        alerts_doc = yaml.safe_load(BACKUP_RULES_YML.read_text(encoding="utf-8"))
        rules = [
            r for g in alerts_doc["groups"] for r in g["rules"] if "alert" in r
        ]
        by_name = {r["alert"]: r for r in rules}
        self.assertIn("NexusMartPostgresBackupFailed", by_name)
        self.assertIn("NexusMartPostgresBackupStale", by_name)
        self.assertIn("86400", by_name["NexusMartPostgresBackupStale"]["expr"])
        self.assertIn("NexusMartCnpgBackupStale", by_name)
        self.assertIn("86400", by_name["NexusMartCnpgBackupStale"]["expr"])
        self.assertIn("NexusMartCnpgWalArchivingFailing", by_name)

    def test_backup_pvc_matches_cronjob_claim_and_passes_kubeconform(self) -> None:
        pvc = yaml.safe_load(PVC_YAML.read_text(encoding="utf-8"))
        cron = yaml.safe_load(CRONJOB_YAML.read_text(encoding="utf-8"))
        self.assertEqual(pvc["kind"], "PersistentVolumeClaim")
        cron_vols = cron["spec"]["jobTemplate"]["spec"]["template"]["spec"]["volumes"]
        pvc_vol = next(v for v in cron_vols if "persistentVolumeClaim" in v)
        self.assertEqual(
            pvc["metadata"]["name"],
            pvc_vol["persistentVolumeClaim"]["claimName"],
        )
        self.assertEqual(pvc["metadata"]["namespace"], cron["metadata"]["namespace"])

        kubeconform = shutil.which("kubeconform") or str(
            pathlib.Path.home() / ".local" / "bin" / "kubeconform"
        )
        if pathlib.Path(kubeconform).is_file():
            res = subprocess.run(
                [kubeconform, "-strict", "-summary", "-kubernetes-version", "1.31.0", str(PVC_YAML)],
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertEqual(res.returncode, 0, f"kubeconform failed: {res.stdout}\n{res.stderr}")

    def test_create_secrets_creates_all_four_backup_secrets_and_enforces_prod_passphrase(self) -> None:
        def run_create_secrets(namespace: str, extra_env: dict[str, str]):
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

        # Missing BACKUP_ENCRYPTION_PASSPHRASE in production must fail closed
        env_missing_pass = dict(PROD_ENV)
        env_missing_pass.pop("BACKUP_ENCRYPTION_PASSPHRASE")
        res_fail, secrets_fail = run_create_secrets("nexusmart-production", env_missing_pass)
        self.assertNotEqual(res_fail.returncode, 0)
        self.assertIn("BACKUP_ENCRYPTION_PASSPHRASE", res_fail.stderr)
        self.assertEqual(secrets_fail, {})

        # Full production env creates all 4 backup secrets with exact keys referenced by CronJob & CNPG
        res_ok, secrets_ok = run_create_secrets("nexusmart-production", PROD_ENV)
        self.assertEqual(res_ok.returncode, 0, res_ok.stderr)
        self.assertEqual(
            set(secrets_ok["nexusmart-postgres-credentials"].keys()),
            {"host", "port", "username", "password"},
        )
        self.assertEqual(
            set(secrets_ok["nexusmart-search-postgres-credentials"].keys()),
            {"host", "port", "username", "password"},
        )
        self.assertEqual(
            secrets_ok["nexusmart-backup-encryption-key"]["passphrase"],
            PROD_ENV["BACKUP_ENCRYPTION_PASSPHRASE"],
        )
        s3_sec = secrets_ok["nexusmart-backup-s3"]
        for k in ("bucket", "endpoint", "prefix", "region", "access_key_id", "secret_access_key"):
            self.assertTrue(s3_sec.get(k), f"nexusmart-backup-s3 missing key {k}")
        self.assertEqual(s3_sec["access_key_id"], PROD_ENV["S3_ACCESS_KEY"])
        self.assertEqual(s3_sec["secret_access_key"], PROD_ENV["S3_SECRET_KEY"])

    def test_pitr_drill_blocks_non_isolated_namespaces_and_renders_valid_recovery_manifest(self) -> None:
        # 1. Refuses production & staging namespaces
        for bad_ns in ("nexusmart-production", "nexusmart-staging", "default"):
            res = subprocess.run(
                [
                    "bash",
                    str(PITR_DRILL_SH),
                    "--target-time",
                    "2026-12-09T02:15:00Z",
                    "--namespace",
                    bad_ns,
                    "--dry-run",
                ],
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertNotEqual(res.returncode, 0, f"pitr-drill.sh must block namespace {bad_ns}")
            self.assertIn("REFUSING", res.stderr)

        # 2. --dry-run renders valid CNPG recovery Cluster YAML targeting restore-drill
        dry = subprocess.run(
            [
                "bash",
                str(PITR_DRILL_SH),
                "--target-time",
                "2026-12-09T02:15:00Z",
                "--dry-run",
            ],
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(dry.returncode, 0, dry.stderr)
        docs = [d for d in yaml.safe_load_all(dry.stdout) if d]
        self.assertEqual(len(docs), 2)
        self.assertEqual(docs[0]["kind"], "Namespace")
        self.assertEqual(docs[0]["metadata"]["name"], "restore-drill")
        cluster = docs[1]
        self.assertEqual(cluster["kind"], "Cluster")
        self.assertEqual(cluster["metadata"]["namespace"], "restore-drill")
        self.assertEqual(
            cluster["spec"]["bootstrap"]["recovery"]["recoveryTarget"]["targetTime"],
            "2026-12-09 02:15:00+00",
        )

    def test_pitr_drill_executes_recovery_measures_rto_and_cleans_up_with_fake_kubectl(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            bin_dir = tmp / "bin"
            bin_dir.mkdir()
            log_file = tmp / "kubectl.log"
            report_file = tmp / "rto-report.json"

            _write_exec(
                bin_dir / "kubectl",
                f"""#!/usr/bin/env bash
set -euo pipefail
printf 'kubectl %s\\n' "$*" >> {str(log_file)!r}
args="$*"
if [[ "$args" == *"create namespace"* ]]; then
  printf 'apiVersion: v1\\nkind: Namespace\\nmetadata:\\n  name: restore-drill\\n'
  exit 0
fi
if [[ "$args" == *"get secret nexusmart-backup-s3"* ]]; then
  exit 0
fi
if [[ "$args" == *"apply -f -"* ]]; then
  cat >/dev/null || true
  exit 0
fi
if [[ "$args" == *"apply -f"* ]]; then
  exit 0
fi
if [[ "$args" == *"wait cluster/"* ]]; then
  exit 0
fi
if [[ "$args" == *"get cluster"* ]]; then
  printf 'nexusmart-postgres-pitr-drill-1'
  exit 0
fi
if [[ "$args" == *"pg_is_in_recovery"* ]]; then
  printf 'f\\n'
  exit 0
fi
if [[ "$args" == *"information_schema.tables"* ]]; then
  printf '14\\n'
  exit 0
fi
exit 0
""",
            )
            env = {
                **os.environ,
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
            }
            res = subprocess.run(
                [
                    "bash",
                    str(PITR_DRILL_SH),
                    "--target-time",
                    "2026-12-09 02:15:00+00",
                    "--report-file",
                    str(report_file),
                ],
                env=env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(res.returncode, 0, f"stdout={res.stdout}\nstderr={res.stderr}")
            self.assertIn("PITR_STATUS=PASS", res.stdout)
            self.assertIn("VERIFY_RESULT=14", res.stdout)
            self.assertTrue(report_file.is_file())
            report = json.loads(report_file.read_text(encoding="utf-8"))
            self.assertEqual(report["status"], "PASS")
            self.assertEqual(report["namespace"], "restore-drill")
            self.assertEqual(report["verify_result"], "14")
            self.assertIsInstance(report["rto_seconds"], int)

            logged = log_file.read_text(encoding="utf-8")
            self.assertIn("delete cluster nexusmart-postgres-pitr-drill", logged)


if __name__ == "__main__":
    unittest.main()
