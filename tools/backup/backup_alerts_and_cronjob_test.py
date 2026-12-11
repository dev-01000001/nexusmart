"""Tests for UC-OPS09 remaining items: K8s CronJob encryption/S3, Prometheus backup alert, and backup.sh failure webhook."""

from __future__ import annotations

import http.server
import json
import os
import pathlib
import shutil
import stat
import subprocess
import tempfile
import threading
import unittest
import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
BACKUP_DIR_SRC = REPO_ROOT / "tools" / "backup"
BACKUP_SH = BACKUP_DIR_SRC / "backup.sh"
RESTORE_SH = BACKUP_DIR_SRC / "restore-drill.sh"
CRONJOB_YAML = BACKUP_DIR_SRC / "k8s-cronjob.yaml"
BACKUP_DOCKERFILE = BACKUP_DIR_SRC / "Dockerfile"
BACKUP_RULES_YAML = REPO_ROOT / "deploy" / "observability" / "prometheus" / "rules" / "backup.yml"


def find_bash4() -> str:
    candidates: list[str] = []
    which_bash = shutil.which("bash")
    if which_bash:
        candidates.append(which_bash)
    candidates.extend(["/opt/homebrew/bin/bash", "/usr/local/bin/bash", "/bin/bash"])
    for candidate in candidates:
        if not pathlib.Path(candidate).is_file():
            continue
        res = subprocess.run(
            [candidate, "-c", 'printf "%s" "${BASH_VERSINFO[0]:-0}"'],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if res.returncode == 0 and res.stdout.strip().isdigit() and int(res.stdout.strip()) >= 4:
            return candidate
    raise unittest.SkipTest("bash >= 4 not available on this host")


def make_executable(path: pathlib.Path, content: str) -> None:
    path.write_text(content, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def start_mock_server(handler_cls):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def create_direct_pg_and_aws_shims(
    bin_dir: pathlib.Path, log_file: pathlib.Path, s3_root: pathlib.Path
) -> None:
    real_openssl = shutil.which("openssl") or "/usr/bin/openssl"
    make_executable(
        bin_dir / "openssl",
        f"""#!/usr/bin/env bash
set -euo pipefail
printf 'openssl %s\\n' "$*" >> "{log_file}"
exec "{real_openssl}" "$@"
""",
    )
    make_executable(
        bin_dir / "psql",
        """#!/usr/bin/env bash
set -euo pipefail
all_args="$*"
if [[ "$all_args" == *"pg_database"* ]]; then
  printf 'order_db\\nuser_db\\n'
  exit 0
fi
db="unknown"
while [[ $# -gt 0 ]]; do
  if [[ "$1" == "-d" && $# -ge 2 ]]; then db="$2"; shift 2; else shift; fi
done
while IFS= read -r line; do
  if [[ "$line" == *"pg_export_snapshot"* ]]; then
    echo "00000001-00000002-1"
  elif [[ "$line" == *"pg_class"* ]]; then
    printf 'public.%s_rows\\t17\\n' "$db"
  elif [[ "$line" == *"\\q"* ]]; then
    break
  fi
done
exit 0
""",
    )
    make_executable(
        bin_dir / "pg_dump",
        """#!/usr/bin/env bash
printf 'PGDMP_K8S_FAKE_%s\\n' "$*"
""",
    )
    make_executable(
        bin_dir / "pg_dumpall",
        """#!/usr/bin/env bash
printf -- '-- fake k8s globals\\n'
""",
    )
    make_executable(
        bin_dir / "aws",
        f"""#!/usr/bin/env bash
set -euo pipefail
printf 'aws %s\\n' "$*" >> "{log_file}"
args=()
while [[ $# -gt 0 ]]; do
  if [[ "$1" == "--endpoint-url" ]]; then
    shift 2
  elif [[ "$1" == "--only-show-errors" ]]; then
    shift
  else
    args+=("$1")
    shift
  fi
done
set -- "${{args[@]}}"
if [[ "$1" == "s3" && "$2" == "cp" ]]; then
  src="$3"
  dst="$4"
  map_s3() {{
    local p="$1"
    if [[ "$p" == s3://* ]]; then
      printf '%s/%s' "{s3_root}" "${{p#s3://}}"
    else
      printf '%s' "$p"
    fi
  }}
  real_src="$(map_s3 "$src")"
  real_dst="$(map_s3 "$dst")"
  mkdir -p "$(dirname "$real_dst")"
  cp "$real_src" "$real_dst"
  exit 0
fi
echo "unexpected aws args: $*" >&2
exit 1
""",
    )


class TestOps09BackupAlertsAndCronJob(unittest.TestCase):
    def test_k8s_cronjob_mounts_key_secret_uses_s3_secrets_and_has_no_committed_secret(self) -> None:
        docs = [d for d in yaml.safe_load_all(CRONJOB_YAML.read_text(encoding="utf-8")) if d]
        self.assertEqual(len(docs), 1)
        for doc in docs:
            self.assertNotEqual(doc.get("kind"), "Secret", "must never commit kind: Secret")

        cronjob = docs[0]
        self.assertEqual(cronjob["kind"], "CronJob")
        self.assertEqual(cronjob["metadata"]["name"], "nexusmart-postgres-backup")

        pod_spec = cronjob["spec"]["jobTemplate"]["spec"]["template"]["spec"]
        container = pod_spec["containers"][0]
        self.assertTrue(container["securityContext"]["readOnlyRootFilesystem"])
        self.assertFalse(container["securityContext"]["allowPrivilegeEscalation"])

        # F-20: CronJob must not use bare postgres:16-alpine (missing python3/awscli);
        # must reference dedicated multi-stage non-root backup image backed by tools/backup/Dockerfile.
        self.assertNotEqual(
            container["image"],
            "postgres:16-alpine",
            "F-20: k8s-cronjob.yaml must not default to bare postgres:16-alpine lacking python3/aws",
        )
        self.assertTrue(
            BACKUP_DOCKERFILE.is_file(),
            "F-20: tools/backup/Dockerfile must exist for the pg-backup CronJob image",
        )
        df_text = BACKUP_DOCKERFILE.read_text(encoding="utf-8")
        self.assertGreaterEqual(
            sum(1 for line in df_text.splitlines() if line.strip().upper().startswith("FROM ")),
            2,
            "tools/backup/Dockerfile must be multi-stage",
        )
        self.assertIn("USER 70", df_text, "tools/backup/Dockerfile must run as non-root UID 70")
        for tool in ("openssl", "python3", "aws-cli"):
            self.assertIn(tool, df_text, f"tools/backup/Dockerfile must install {tool}")

        env_by_name = {e["name"]: e for e in container["env"]}
        for secret_env in (
            "BACKUP_S3_BUCKET",
            "BACKUP_S3_ENDPOINT",
            "AWS_ACCESS_KEY_ID",
            "AWS_SECRET_ACCESS_KEY",
            "SEARCH_PGHOST",
            "SEARCH_PGUSER",
            "SEARCH_PGPASSWORD",
        ):
            self.assertIn(secret_env, env_by_name, f"CronJob missing env {secret_env}")
            self.assertIn(
                "secretKeyRef",
                env_by_name[secret_env].get("valueFrom", {}),
                f"{secret_env} must come from a Kubernetes Secret",
            )
        self.assertIn("BACKUP_ENCRYPTION_KEY_FILE", env_by_name)
        self.assertEqual(env_by_name.get("SEARCH_PG_DB", {}).get("value"), "search_db")
        self.assertEqual(env_by_name.get("REQUIRE_SEARCH_DB", {}).get("value"), "true")

        secret_vols = [v for v in pod_spec.get("volumes", []) if "secret" in v]
        self.assertTrue(secret_vols, "CronJob must mount encryption key from a Secret volume")
        key_vol_name = secret_vols[0]["name"]
        mounts = {m["name"]: m for m in container.get("volumeMounts", [])}
        self.assertIn(key_vol_name, mounts)
        self.assertTrue(mounts[key_vol_name].get("readOnly"), "key volumeMount must be readOnly")

        kubeconform = shutil.which("kubeconform") or str(
            pathlib.Path.home() / ".local" / "bin" / "kubeconform"
        )
        if pathlib.Path(kubeconform).is_file():
            kc = subprocess.run(
                [kubeconform, "-strict", "-summary", "-kubernetes-version", "1.31.0", str(CRONJOB_YAML)],
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertEqual(kc.returncode, 0, f"kubeconform failed: {kc.stdout}\n{kc.stderr}")

    def test_k8s_cronjob_embedded_script_encrypts_and_uploads_to_s3_compatible_with_restore_drill(
        self,
    ) -> None:
        cronjob = yaml.safe_load(CRONJOB_YAML.read_text(encoding="utf-8"))
        cmd = cronjob["spec"]["jobTemplate"]["spec"]["template"]["spec"]["containers"][0]["command"]
        script_body = cmd[-1]

        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            bin_dir = tmp / "bin"
            bin_dir.mkdir()
            s3_root = tmp / "s3"
            s3_root.mkdir()
            backup_root = tmp / "backups"
            backup_root.mkdir()
            tmp_dir = tmp / "tmp"
            tmp_dir.mkdir()
            log_file = tmp / "cli.log"
            passphrase = "k8s-cronjob-passphrase-2026"
            key_file = tmp / "backup.key"
            key_file.write_text(f"{passphrase}\n# comment line\n", encoding="utf-8")
            key_file.chmod(0o600)

            create_direct_pg_and_aws_shims(bin_dir, log_file, s3_root)
            env = {
                **os.environ,
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
                "PGHOST": "postgres",
                "PGPORT": "5432",
                "PGUSER": "nexusmart",
                "PGPASSWORD": "test-pg-password",
                "SEARCH_PGHOST": "search-postgres",
                "SEARCH_PGPORT": "5432",
                "SEARCH_PGUSER": "nexusmart",
                "SEARCH_PGPASSWORD": "test-search-pg-password",
                "SEARCH_PG_DB": "search_db",
                "REQUIRE_SEARCH_DB": "true",
                "BACKUP_DIR": str(backup_root),
                "RETENTION_DAYS": "7",
                "TMPDIR": str(tmp_dir),
                "BACKUP_ENCRYPTION_KEY_FILE": str(key_file),
                "BACKUP_S3_BUCKET": "nm-prod-backups",
                "BACKUP_S3_ENDPOINT": "https://s3.internal:8333",
                "BACKUP_S3_PREFIX": "k8s-pg",
                "AWS_ACCESS_KEY_ID": "test-ak",
                "AWS_SECRET_ACCESS_KEY": "test-sk",
            }
            bash4 = find_bash4()
            res = subprocess.run(
                [bash4, "-euo", "pipefail", "-c", script_body],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(
                res.returncode,
                0,
                f"k8s-cronjob script failed:\nstdout={res.stdout}\nstderr={res.stderr}",
            )

            cli_log = log_file.read_text(encoding="utf-8")
            self.assertNotIn("hexkey:", cli_log, "CronJob must not leak HMAC hexkey in argv")
            self.assertNotIn(passphrase, cli_log, "CronJob must not leak passphrase in argv")

            # F-20: ZERO plaintext dumps/dirs may remain on PVC (/backups) or /tmp after upload
            leftover_plaintext = [
                p
                for p in list(backup_root.rglob("*")) + list(tmp_dir.rglob("*"))
                if p.suffix in (".dump", ".sql", ".tsv") or p.name == "SHA256SUMS"
            ]
            self.assertEqual(
                leftover_plaintext,
                [],
                f"F-20: CronJob left plaintext backup files on PVC/tmp: {leftover_plaintext}",
            )
            pvc_enc_files = list(backup_root.glob("*.tar.gz.enc"))
            self.assertEqual(
                len(pvc_enc_files),
                1,
                f"PVC should retain encrypted archive (.tar.gz.enc) only, got: {list(backup_root.iterdir())}",
            )

            enc_files = list((s3_root / "nm-prod-backups" / "k8s-pg").glob("*.tar.gz.enc"))
            self.assertEqual(len(enc_files), 1, "CronJob must upload encrypted archive to S3")
            enc_name = enc_files[0].name
            self.assertTrue((enc_files[0].with_suffix(".enc.sha256")).is_file())
            self.assertTrue((enc_files[0].with_suffix(".enc.hmac")).is_file())

            # Verify restore-drill.sh can download, verify HMAC/SHA256, and decrypt the CronJob archive
            # including BOTH primary DBs and search_db (F-20).
            drill = subprocess.run(
                [
                    bash4,
                    str(RESTORE_SH),
                    "--from-s3",
                    f"s3://nm-prod-backups/k8s-pg/{enc_name}",
                    "--s3-endpoint",
                    "https://s3.internal:8333",
                    "--decrypt-key-file",
                    str(key_file),
                    "--verify-archive-only",
                ],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(
                drill.returncode,
                0,
                f"restore-drill.sh failed on K8s CronJob archive:\nstdout={drill.stdout}\nstderr={drill.stderr}",
            )
            self.assertIn("order_db.dump", drill.stdout)
            self.assertIn("search_db.dump", drill.stdout, "F-20: CronJob archive must include search_db.dump")

            # F-20 fail-closed: REQUIRE_SEARCH_DB=true with missing SEARCH_PGHOST must fail cleanly
            env_no_search = {**env, "SEARCH_PGHOST": ""}
            res_no_search = subprocess.run(
                [bash4, "-euo", "pipefail", "-c", script_body],
                env=env_no_search,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(
                res_no_search.returncode,
                0,
                "CronJob must fail when REQUIRE_SEARCH_DB=true and SEARCH_PGHOST is unset",
            )
            self.assertIn("SEARCH_PGHOST", res_no_search.stderr)

    def test_prometheus_backup_alert_rule_monitors_kube_job_status_failed(self) -> None:
        self.assertTrue(BACKUP_RULES_YAML.is_file(), f"missing {BACKUP_RULES_YAML}")
        data = yaml.safe_load(BACKUP_RULES_YAML.read_text(encoding="utf-8"))
        alerts = [
            rule
            for group in data.get("groups", [])
            for rule in group.get("rules", [])
            if "alert" in rule
        ]
        matching = [
            a
            for a in alerts
            if "kube_job_status_failed" in a.get("expr", "")
            and "nexusmart-postgres-backup" in a.get("expr", "")
        ]
        self.assertTrue(
            matching,
            "Prometheus rules must alert on kube_job_status_failed for nexusmart-postgres-backup CronJob",
        )
        self.assertEqual(matching[0].get("labels", {}).get("severity"), "critical")

    def test_backup_sh_sends_alert_webhook_on_failure_and_never_leaks_secrets(self) -> None:
        received = []

        class WebhookHandler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8")
                received.append({"path": self.path, "body": json.loads(raw)})
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"ok":true}')

            def log_message(self, fmt, *args):
                pass

        server = start_mock_server(WebhookHandler)
        try:
            port = server.server_address[1]
            with tempfile.TemporaryDirectory() as tmp_str:
                tmp = pathlib.Path(tmp_str)
                bin_dir = tmp / "bin"
                bin_dir.mkdir()
                # Fake docker reporting container not running to trigger backup failure cleanly
                make_executable(
                    bin_dir / "docker",
                    "#!/usr/bin/env bash\necho 'false'\nexit 1\n",
                )
                secret_tok = "webhook_secret_token_ops09_999"
                secret_pg = "pg_secret_pass_ops09_888"
                env = {
                    **os.environ,
                    "PATH": f"{bin_dir}:{os.environ['PATH']}",
                    "PG_CONTAINER": "nexusmart-missing-postgres-1",
                    "PGPASSWORD": secret_pg,
                    "BACKUP_ALERT_WEBHOOK_URL": f"http://127.0.0.1:{port}/webhook?token={secret_tok}",
                    "BACKUP_ALERT_TIMEOUT": "3",
                }
                bash4 = find_bash4()
                res = subprocess.run(
                    [bash4, str(BACKUP_SH), "--backup-dir", str(tmp / "out")],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertNotEqual(res.returncode, 0, "backup.sh must exit non-zero on failure")
                self.assertEqual(len(received), 1, f"expected 1 failure alert POST, got {len(received)}")
                body = received[0]["body"]
                self.assertEqual(body["status"], "firing")
                self.assertEqual(body["alerts"][0]["labels"]["alertname"], "NexusMartPostgresBackupFailed")
                self.assertIn("not running", body["alerts"][0]["annotations"]["description"])

                # Ensure secrets never appear in stdout, stderr, or alert body
                for blob in (res.stdout, res.stderr, json.dumps(body)):
                    self.assertNotIn(secret_tok, blob)
                    self.assertNotIn(secret_pg, blob)

                # Unreachable webhook with embedded creds must still exit non-zero and scrub creds from logs
                bad_env = {
                    **env,
                    "BACKUP_ALERT_WEBHOOK_URL": f"http://user:{secret_tok}@127.0.0.1:1/hook?key={secret_tok}",
                    "BACKUP_ALERT_TIMEOUT": "2",
                }
                res_bad = subprocess.run(
                    [bash4, str(BACKUP_SH), "--backup-dir", str(tmp / "out2")],
                    env=bad_env,
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertNotEqual(res_bad.returncode, 0)
                self.assertNotIn(secret_tok, res_bad.stdout)
                self.assertNotIn(secret_tok, res_bad.stderr)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
