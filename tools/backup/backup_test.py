"""Executable tests for O5 (UC-OPS09): backup.sh (COMPOSE_PROJECT_NAME, search_db) & restore-drill.sh (S3 + decrypt)."""

from __future__ import annotations

import hashlib
import hmac
import os
import pathlib
import shutil
import stat
import subprocess
import tempfile
import unittest


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
BACKUP_DIR_SRC = REPO_ROOT / "tools" / "backup"
BACKUP_SH = BACKUP_DIR_SRC / "backup.sh"
RESTORE_SH = BACKUP_DIR_SRC / "restore-drill.sh"
CRON_FILE = BACKUP_DIR_SRC / "daily-backup.cron"


def bash_major_version(bash_path: str) -> int | None:
    if not pathlib.Path(bash_path).is_file():
        return None
    res = subprocess.run(
        [bash_path, "-c", 'printf "%s" "${BASH_VERSINFO[0]:-0}"'],
        capture_output=True,
        text=True,
        timeout=5,
    )
    if res.returncode != 0 or not res.stdout.strip().isdigit():
        return None
    return int(res.stdout.strip())


def find_bash4() -> str:
    candidates: list[str] = []
    which_bash = shutil.which("bash")
    if which_bash:
        candidates.append(which_bash)
    candidates.extend(["/opt/homebrew/bin/bash", "/usr/local/bin/bash", "/bin/bash"])
    for candidate in candidates:
        major = bash_major_version(candidate)
        if major is not None and major >= 4:
            return candidate
    raise unittest.SkipTest("bash >= 4 not available on this host")


def find_bash3() -> str | None:
    for candidate in ("/bin/bash", "/usr/bin/bash"):
        major = bash_major_version(candidate)
        if major == 3:
            return candidate
    return None


def make_executable(path: pathlib.Path, content: str) -> None:
    path.write_text(content, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def build_fake_docker_and_aws(bin_dir: pathlib.Path, log_file: pathlib.Path, s3_root: pathlib.Path) -> None:
    """Create minimal fake `docker`, `aws`, and logging `openssl` shims for offline testing."""
    real_openssl = shutil.which("openssl") or "/usr/bin/openssl"
    logging_openssl = f"""#!/usr/bin/env bash
set -euo pipefail
printf 'openssl %s\\n' "$*" >> "{log_file}"
exec "{real_openssl}" "$@"
"""
    make_executable(bin_dir / "openssl", logging_openssl)
    fake_docker = f"""#!/usr/bin/env bash
set -euo pipefail
printf 'docker %s\\n' "$*" >> "{log_file}"
case "${{1:-}}" in
  inspect)
    # Report running for any *-postgres-1 or *-search-postgres-1 container
    target="${{@: -1}}"
    if [[ "$target" == *-postgres-1 || "$target" == *-search-postgres-1 ]]; then
      echo "true"
      exit 0
    fi
    echo "false"
    exit 1
    ;;
  exec)
    shift
    if [[ "${{1:-}}" == "-i" ]]; then shift; fi
    container="$1"; shift
    cmd="$1"; shift
    case "$cmd" in
      psql)
        all_args="$*"
        if [[ "$all_args" == *"server_version"* ]]; then
          echo "16.4"
          exit 0
        fi
        if [[ "$all_args" == *"pg_database"* ]]; then
          if [[ "$container" == *search-postgres* ]]; then
            echo "search_db"
          else
            printf 'order_db\\nuser_db\\n'
          fi
          exit 0
        fi
        # Coproc MVCC snapshot transaction simulation
        db="unknown"
        while [[ $# -gt 0 ]]; do
          if [[ "$1" == "-d" && $# -ge 2 ]]; then db="$2"; shift 2; else shift; fi
        done
        while IFS= read -r line; do
          if [[ "$line" == *"pg_export_snapshot"* ]]; then
            echo "00000001-00000001-1"
          elif [[ "$line" == *"pg_class"* ]]; then
            printf 'public.%s_items\\t42\\n' "$db"
          elif [[ "$line" == *"\\q"* ]]; then
            break
          fi
        done
        exit 0
        ;;
      pg_dump)
        printf 'PGDMP_FAKE_CONTENT_%s\\n' "$*"
        exit 0
        ;;
      pg_dumpall)
        printf -- '-- fake globals for %s\\n' "$container"
        exit 0
        ;;
    esac
    ;;
esac
echo "unexpected fake docker args: $*" >&2
exit 1
"""
    make_executable(bin_dir / "docker", fake_docker)

    fake_aws = f"""#!/usr/bin/env bash
set -euo pipefail
printf 'aws %s\\n' "$*" >> "{log_file}"
# Strip optional --endpoint-url <url>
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
  shift 2
  recursive="false"
  positional=()
  for a in "$@"; do
    if [[ "$a" == "--recursive" ]]; then
      recursive="true"
    else
      positional+=("$a")
    fi
  done
  src="${{positional[0]}}"
  dst="${{positional[1]}}"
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
  if [[ "$recursive" == "true" ]]; then
    mkdir -p "$real_dst"
    cp -r "${{real_src%/}}/." "$real_dst/"
  else
    mkdir -p "$(dirname "$real_dst")"
    cp "$real_src" "$real_dst"
  fi
  exit 0
fi
echo "unexpected fake aws args: $*" >&2
exit 1
"""
    make_executable(bin_dir / "aws", fake_aws)


class TestBackupO5(unittest.TestCase):
    def test_daily_cron_does_not_hardcode_nexus_ecom(self) -> None:
        text = CRON_FILE.read_text(encoding="utf-8")
        self.assertNotIn("nexus_ecom", text, "daily-backup.cron must not hardcode nexus_ecom")

    def test_backup_uses_compose_project_includes_search_db_and_restore_drill_decrypts_from_s3(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            bin_dir = tmp / "bin"
            bin_dir.mkdir()
            s3_root = tmp / "s3"
            s3_root.mkdir()
            backup_root = tmp / "backups"
            log_file = tmp / "cli.log"
            key_passphrase = "test-backup-passphrase-2026-strong"
            key_file = tmp / "enc.key"
            # Multi-line key file: line 2 is ignored by `openssl enc -pass file:` and must also be ignored by HMAC.
            key_file.write_text(f"{key_passphrase}\n# ignored comment line\n", encoding="utf-8")
            key_file.chmod(0o600)
            key_no_newline = tmp / "enc-no-nl.key"
            key_no_newline.write_text(key_passphrase, encoding="utf-8")
            key_no_newline.chmod(0o600)
            key_crlf = tmp / "enc-crlf.key"
            key_crlf.write_bytes(f"{key_passphrase}\r\n".encode("utf-8"))
            key_crlf.chmod(0o600)
            wrong_key_file = tmp / "wrong.key"
            wrong_key_file.write_text("wrong-passphrase-value\n", encoding="utf-8")
            wrong_key_file.chmod(0o600)

            build_fake_docker_and_aws(bin_dir, log_file, s3_root)
            env = {
                **os.environ,
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
                "COMPOSE_PROJECT_NAME": "nexusmart-audit",
                "BACKUP_DIR": str(backup_root),
            }
            # Remove any ambient PG_CONTAINER so default derivation from COMPOSE_PROJECT_NAME is tested.
            env.pop("PG_CONTAINER", None)
            env.pop("SEARCH_PG_CONTAINER", None)

            bash4 = find_bash4()

            # 1. Run backup.sh with encryption + S3 upload
            res = subprocess.run(
                [
                    bash4,
                    str(BACKUP_SH),
                    "--upload-s3",
                    "--s3-bucket",
                    "nm-backups",
                    "--s3-endpoint",
                    "http://127.0.0.1:8333",
                    "--encrypt-key-file",
                    str(key_file),
                ],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(
                res.returncode,
                0,
                f"backup.sh failed:\nstdout={res.stdout}\nstderr={res.stderr}",
            )

            cli_log = log_file.read_text(encoding="utf-8")
            self.assertIn("nexusmart-audit-postgres-1", cli_log)
            self.assertIn("nexusmart-audit-search-postgres-1", cli_log)
            self.assertNotIn("nexus_ecom", cli_log)

            latest = (backup_root / "latest").resolve()
            self.assertTrue((latest / "order_db.dump").is_file())
            self.assertTrue((latest / "user_db.dump").is_file())
            self.assertTrue(
                (latest / "search_db.dump").is_file(),
                "backup snapshot must include search_db.dump from search-postgres",
            )
            manifest = (latest / "manifest.tsv").read_text(encoding="utf-8")
            self.assertIn("search_db\tpublic.search_db_items\t42", manifest)

            # Find encrypted object uploaded to fake S3
            enc_files = list((s3_root / "nm-backups" / "postgres-backups").glob("*.tar.gz.enc"))
            self.assertEqual(len(enc_files), 1, "expected encrypted archive in S3")
            enc_name = enc_files[0].name
            s3_uri = f"s3://nm-backups/postgres-backups/{enc_name}"

            # 2. Run restore-drill.sh downloading & decrypting from S3 (--verify-archive-only)
            # Must succeed with the original multi-line key, a single-line no-newline key, AND a CRLF key.
            for label, kf in (
                ("multiline", key_file),
                ("single-line-no-newline", key_no_newline),
                ("crlf", key_crlf),
            ):
                drill_ok = subprocess.run(
                    [
                        bash4,
                        str(RESTORE_SH),
                        "--from-s3",
                        s3_uri,
                        "--s3-endpoint",
                        "http://127.0.0.1:8333",
                        "--decrypt-key-file",
                        str(kf),
                        "--verify-archive-only",
                    ],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=30,
                )
                self.assertEqual(
                    drill_ok.returncode,
                    0,
                    f"restore-drill.sh S3 decrypt ({label}) failed:\nstdout={drill_ok.stdout}\nstderr={drill_ok.stderr}",
                )
                self.assertIn("search_db.dump", drill_ok.stdout)

            # Verify no secret or HMAC hexkey ever leaked into openssl CLI argv (/proc/<pid>/cmdline).
            full_cli_log = log_file.read_text(encoding="utf-8")
            self.assertNotIn("hexkey:", full_cli_log, "HMAC hexkey must not be passed in CLI argv")
            self.assertNotIn(key_passphrase, full_cli_log, "passphrase must not appear in CLI argv")
            derived_first_hex = hashlib.sha256(key_passphrase.encode("utf-8")).hexdigest()
            derived_full_hex = hashlib.sha256(key_file.read_bytes()).hexdigest()
            self.assertNotIn(derived_first_hex, full_cli_log, "derived HMAC key must not appear in CLI argv")
            self.assertNotIn(derived_full_hex, full_cli_log, "derived full-file HMAC key must not appear in CLI argv")

            # 3. Wrong decryption key must fail HMAC verification before decrypting
            drill_wrong_key = subprocess.run(
                [
                    bash4,
                    str(RESTORE_SH),
                    "--from-s3",
                    s3_uri,
                    "--decrypt-key-file",
                    str(wrong_key_file),
                    "--verify-archive-only",
                ],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(
                drill_wrong_key.returncode,
                0,
                "restore-drill.sh must reject wrong key via HMAC verification",
            )

            # 4. Legacy full-file HMAC archive must fail with a clear diagnostic explaining the mismatch
            hmac_file = enc_files[0].with_suffix(".enc.hmac")
            orig_hmac_text = hmac_file.read_text(encoding="utf-8")
            legacy_mac = hmac.new(
                hashlib.sha256(key_file.read_bytes()).digest(),
                enc_files[0].read_bytes(),
                hashlib.sha256,
            ).hexdigest()
            hmac_file.write_text(f"{legacy_mac}  {enc_name}\n", encoding="utf-8")
            drill_legacy = subprocess.run(
                [
                    bash4,
                    str(RESTORE_SH),
                    "--from-s3",
                    s3_uri,
                    "--decrypt-key-file",
                    str(key_file),
                    "--verify-archive-only",
                ],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(
                drill_legacy.returncode,
                0,
                "restore-drill.sh must fail on legacy full-file HMAC mismatch",
            )
            self.assertIn(
                "legacy",
                drill_legacy.stderr.lower(),
                f"expected clear legacy HMAC diagnostic in stderr, got: {drill_legacy.stderr}",
            )
            hmac_file.write_text(orig_hmac_text, encoding="utf-8")

            # 5. Tampered ciphertext must fail verification
            data = bytearray(enc_files[0].read_bytes())
            data[-1] ^= 0xFF
            enc_files[0].write_bytes(bytes(data))
            drill_tampered = subprocess.run(
                [
                    bash4,
                    str(RESTORE_SH),
                    "--from-s3",
                    s3_uri,
                    "--decrypt-key-file",
                    str(key_file),
                    "--verify-archive-only",
                ],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(
                drill_tampered.returncode,
                0,
                "restore-drill.sh must reject tampered ciphertext",
            )

    def test_backup_rejects_bash3_with_exit_2_and_clear_message(self) -> None:
        bash3 = find_bash3()
        if bash3 is None:
            self.skipTest("bash 3.x is not installed on this host")

        with tempfile.TemporaryDirectory() as tmp_str:
            backup_root = pathlib.Path(tmp_str) / "backups"
            res = subprocess.run(
                [bash3, str(BACKUP_SH), "--backup-dir", str(backup_root)],
                capture_output=True,
                text=True,
                timeout=15,
            )
            self.assertEqual(
                res.returncode,
                2,
                f"backup.sh under {bash3} must exit 2, got {res.returncode}\nstdout={res.stdout}\nstderr={res.stderr}",
            )
            self.assertIn(
                "backup.sh cần bash >= 4 (coproc); trên macOS dùng /opt/homebrew/bin/bash",
                res.stderr,
                f"expected clear bash >= 4 message on stderr, got: {res.stderr}",
            )
            self.assertFalse(
                (backup_root / "latest").exists() or (backup_root / "latest").is_symlink(),
                "failed bash 3.2 run must not create latest symlink",
            )

    def test_backup_mid_run_failure_exits_nonzero_and_preserves_latest(self) -> None:
        bash4 = find_bash4()
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            bin_dir = tmp / "bin"
            bin_dir.mkdir()
            s3_root = tmp / "s3"
            s3_root.mkdir()
            backup_root = tmp / "backups"
            prev_snap = backup_root / "20260101T000000Z"
            prev_snap.mkdir(parents=True)
            (backup_root / "latest").symlink_to("20260101T000000Z")
            log_file = tmp / "cli.log"

            build_fake_docker_and_aws(bin_dir, log_file, s3_root)
            # Replace fake docker so pg_dump succeeds on order_db but fails mid-run on user_db.
            orig_docker = (bin_dir / "docker").read_text(encoding="utf-8")
            failing_docker = orig_docker.replace(
                '      pg_dump)\n        printf \'PGDMP_FAKE_CONTENT_%s\\n\' "$*"\n        exit 0\n',
                '      pg_dump)\n        if [[ "$*" == *"user_db"* ]]; then\n          echo "simulated pg_dump crash on user_db" >&2\n          exit 1\n        fi\n        printf \'PGDMP_FAKE_CONTENT_%s\\n\' "$*"\n        exit 0\n',
            )
            make_executable(bin_dir / "docker", failing_docker)

            env = {
                **os.environ,
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
                "COMPOSE_PROJECT_NAME": "nexusmart-audit",
                "BACKUP_DIR": str(backup_root),
            }
            env.pop("PG_CONTAINER", None)
            env.pop("SEARCH_PG_CONTAINER", None)

            res = subprocess.run(
                [bash4, str(BACKUP_SH), "--no-search-db"],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(
                res.returncode,
                0,
                f"backup.sh must exit non-zero on mid-run pg_dump failure\nstdout={res.stdout}\nstderr={res.stderr}",
            )
            self.assertEqual(
                os.readlink(backup_root / "latest"),
                "20260101T000000Z",
                "mid-run failure must not repoint latest to an incomplete snapshot",
            )
            entries = sorted(p.name for p in backup_root.iterdir())
            self.assertEqual(
                entries,
                ["20260101T000000Z", "latest"],
                f"mid-run failure must clean up staging dir and leave no partial snapshot, got {entries}",
            )


if __name__ == "__main__":
    unittest.main()
