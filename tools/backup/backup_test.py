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
import time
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

    def _build_verify_fake_docker(
        self,
        bin_dir: pathlib.Path,
        log_file: pathlib.Path,
        s3_root: pathlib.Path,
        *,
        fail_restore: bool = False,
    ) -> None:
        build_fake_docker_and_aws(bin_dir, log_file, s3_root)
        fail_flag = "true" if fail_restore else "false"
        verify_docker = f"""#!/usr/bin/env bash
set -euo pipefail
printf 'docker %s\\n' "$*" >> "{log_file}"
case "${{1:-}}" in
  inspect)
    target="${{@: -1}}"
    if [[ "$target" == *-postgres-1 || "$target" == *-search-postgres-1 ]]; then
      echo "true"
      exit 0
    fi
    echo "false"
    exit 1
    ;;
  ps)
    exit 0
    ;;
  run)
    echo "fake-restore-container-id"
    exit 0
    ;;
  rm)
    exit 0
    ;;
  exec)
    shift
    if [[ "${{1:-}}" == "-i" ]]; then shift; fi
    container="$1"; shift
    cmd="$1"; shift
    case "$cmd" in
      pg_isready)
        exit 0
        ;;
      psql)
        all_args="$*"
        if [[ "$all_args" == *"server_version"* ]]; then
          echo "16.4"
          exit 0
        fi
        if [[ "$all_args" == *"pg_database"* ]]; then
          printf 'order_db\\nuser_db\\n'
          exit 0
        fi
        if [[ "$all_args" == *"SELECT 1;"* ]]; then
          echo "1"
          exit 0
        fi
        if [[ "$all_args" == *"pg_available_extensions"* ]]; then
          echo "plpgsql"
          exit 0
        fi
        if [[ "$all_args" == *"dbname="* ]]; then
          cat >/dev/null
          exit 0
        fi
        db="unknown"
        while [[ $# -gt 0 ]]; do
          if [[ "$1" == "-d" && $# -ge 2 ]]; then db="$2"; shift 2; else shift; fi
        done
        if [[ "$container" == "f-test-restore-pg" ]]; then
          cat >/dev/null
          if [[ "{fail_flag}" == "true" && "$db" == "user_db" ]]; then
            printf 'public.%s_items\\t0\\n' "$db"
          else
            printf 'public.%s_items\\t42\\n' "$db"
          fi
          exit 0
        fi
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
      pg_restore)
        cat >/dev/null
        exit 0
        ;;
    esac
    ;;
esac
echo "unexpected fake docker args: $*" >&2
exit 1
"""
        make_executable(bin_dir / "docker", verify_docker)

    def test_backup_verify_failure_exits_nonzero_and_preserves_latest_while_success_updates_latest(
        self,
    ) -> None:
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
            expired_snap = backup_root / "20250101T000000Z"
            expired_snap.mkdir(parents=True)
            old_ts = time.time() - 5 * 86400
            os.utime(prev_snap, (old_ts, old_ts))
            os.utime(expired_snap, (old_ts, old_ts))
            (backup_root / "latest").symlink_to("20260101T000000Z")
            log_file = tmp / "cli.log"

            env = {
                **os.environ,
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
                "COMPOSE_PROJECT_NAME": "nexusmart-audit",
                "BACKUP_DIR": str(backup_root),
                "RESTORE_CONTAINER": "f-test-restore-pg",
            }
            env.pop("PG_CONTAINER", None)
            env.pop("SEARCH_PG_CONTAINER", None)
            env.pop("MEDIA_CONTAINER", None)

            # 1. Restore drill (--verify) fails -> non-zero exit AND latest still points to previous snapshot.
            self._build_verify_fake_docker(bin_dir, log_file, s3_root, fail_restore=True)
            res_fail = subprocess.run(
                [bash4, str(BACKUP_SH), "--no-search-db", "--no-media", "--retention-days", "1", "--verify"],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(
                res_fail.returncode,
                0,
                f"backup.sh --verify must exit non-zero on drill failure\nstdout={res_fail.stdout}\nstderr={res_fail.stderr}",
            )
            self.assertIn("Running post-backup restore drill (--verify)", res_fail.stdout)
            self.assertIn("Restore drill FAILED", res_fail.stderr)
            self.assertEqual(
                os.readlink(backup_root / "latest"),
                "20260101T000000Z",
                "failed --verify must preserve previous latest symlink",
            )
            self.assertTrue(
                prev_snap.is_dir(),
                "retention must not prune the existing latest target before the new snapshot succeeds",
            )
            self.assertFalse(
                expired_snap.exists(),
                "retention should still prune expired snapshots that are not latest or the new snapshot",
            )
            failed_snaps = {
                p.name for p in backup_root.iterdir() if p.name not in ("20260101T000000Z", "latest")
            }
            self.assertEqual(len(failed_snaps), 1)

            # 2. Restore drill (--verify) succeeds -> exit 0 AND latest advances to the new verified snapshot.
            self._build_verify_fake_docker(bin_dir, log_file, s3_root, fail_restore=False)
            res_ok = subprocess.run(
                [bash4, str(BACKUP_SH), "--no-search-db", "--no-media", "--retention-days", "1", "--verify"],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(
                res_ok.returncode,
                0,
                f"backup.sh --verify should succeed when restore drill passes\nstdout={res_ok.stdout}\nstderr={res_ok.stderr}",
            )
            self.assertIn("Restore drill PASSED", res_ok.stdout)
            new_target = os.readlink(backup_root / "latest")
            self.assertNotEqual(new_target, "20260101T000000Z")
            self.assertNotIn(new_target, failed_snaps)
            new_snap_dir = backup_root / new_target
            self.assertTrue(new_snap_dir.is_dir(), "retention must not prune newly created snapshot")
            self.assertTrue((new_snap_dir / "order_db.dump").is_file())
            self.assertTrue((new_snap_dir / "user_db.dump").is_file())
            self.assertTrue((new_snap_dir / "SHA256SUMS").is_file())

    def _build_media_fake_docker(
        self,
        bin_dir: pathlib.Path,
        log_file: pathlib.Path,
        s3_root: pathlib.Path,
        media_secret_ak: str,
        media_secret_sk: str,
        *,
        seaweedfs_running: bool = True,
        fail_bucket: str = "",
        env_check_log: pathlib.Path | None = None,
    ) -> None:
        build_fake_docker_and_aws(bin_dir, log_file, s3_root)
        env_log_str = str(env_check_log) if env_check_log else "/dev/null"
        sw_running = "true" if seaweedfs_running else "false"
        media_docker = f"""#!/usr/bin/env bash
set -euo pipefail
printf 'docker %s\\n' "$*" >> "{log_file}"
case "${{1:-}}" in
  inspect)
    fmt=""
    if [[ "${{2:-}}" == "-f" ]]; then
      fmt="$3"
      target="$4"
    else
      target="${{@: -1}}"
    fi
    if [[ "$target" == *-seaweedfs-1 ]]; then
      if [[ "{sw_running}" != "true" ]]; then
        echo "false"
        exit 1
      fi
      case "$fmt" in
        *State.Running*)
          echo "true"
          exit 0
          ;;
        *NetworkSettings.Networks*)
          echo "nexusmart-audit_default"
          exit 0
          ;;
        *Config.Env*)
          printf 'PATH=/usr/local/sbin:/usr/local/bin\\n'
          printf 'AWS_ACCESS_KEY_ID=%s\\n' "{media_secret_ak}"
          printf 'AWS_SECRET_ACCESS_KEY=%s\\n' "{media_secret_sk}"
          exit 0
          ;;
      esac
    fi
    if [[ "$target" == *-postgres-1 || "$target" == *-search-postgres-1 ]]; then
      echo "true"
      exit 0
    fi
    echo "false"
    exit 1
    ;;
  run)
    shift
    net=""
    user_spec=""
    env_file=""
    vol_spec=""
    endpoint=""
    bucket_uri=""
    out_target=""
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --rm) shift ;;
        --network) net="$2"; shift 2 ;;
        --user) user_spec="$2"; shift 2 ;;
        --env-file) env_file="$2"; shift 2 ;;
        -v) vol_spec="$2"; shift 2 ;;
        --endpoint-url) endpoint="$2"; shift 2 ;;
        s3://*) bucket_uri="$1"; shift ;;
        /out/*) out_target="$1"; shift ;;
        *) shift ;;
      esac
    done
    if [[ -z "$net" || -z "$user_spec" || -z "$env_file" || -z "$vol_spec" || -z "$endpoint" ]]; then
      echo "missing required docker run flags" >&2
      exit 1
    fi
    if [[ ! -f "$env_file" ]]; then
      echo "missing env file: $env_file" >&2
      exit 1
    fi
    python3 - "$env_file" "{env_log_str}" "{media_secret_ak}" "{media_secret_sk}" <<'PY'
import os, stat, sys
env_path, out_log, exp_ak, exp_sk = sys.argv[1:5]
mode = stat.S_IMODE(os.stat(env_path).st_mode)
content = open(env_path, "r", encoding="utf-8").read()
assert mode == 0o600, f"expected env-file mode 0600, got {{oct(mode)}}"
assert f"AWS_ACCESS_KEY_ID={{exp_ak}}" in content, "missing AWS_ACCESS_KEY_ID in env-file"
assert f"AWS_SECRET_ACCESS_KEY={{exp_sk}}" in content, "missing AWS_SECRET_ACCESS_KEY in env-file"
assert "AWS_DEFAULT_REGION=" in content, "missing AWS_DEFAULT_REGION in env-file"
if out_log != "/dev/null":
    with open(out_log, "a", encoding="utf-8") as fh:
        fh.write(f"verified_env_mode={{oct(mode)}}\\n")
PY
    bucket="${{bucket_uri#s3://}}"
    if [[ -n "{fail_bucket}" && "$bucket" == "{fail_bucket}" ]]; then
      echo "simulated s3 sync error on bucket $bucket" >&2
      exit 1
    fi
    host_media_dir="${{vol_spec%:/out}}"
    rel_out="${{out_target#/out/}}"
    target_dir="${{host_media_dir}}/${{rel_out}}"
    mkdir -p "$target_dir"
    if [[ "$bucket" == "nexusmart-media-public" ]]; then
      mkdir -p "${{target_dir}}/products/p1"
      printf 'fake-webp-product-hero-image-bytes' > "${{target_dir}}/products/p1/hero.webp"
      printf 'fake-shop-logo-png' > "${{target_dir}}/shop-logo.png"
    elif [[ "$bucket" == "nexusmart-media-private" ]]; then
      mkdir -p "${{target_dir}}/kyc/shop-1"
      printf 'fake-kyc-business-license-pdf-bytes' > "${{target_dir}}/kyc/shop-1/license.pdf"
    fi
    exit 0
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
          printf 'order_db\\nuser_db\\n'
          exit 0
        fi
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
        make_executable(bin_dir / "docker", media_docker)

    def test_media_backup_syncs_buckets_writes_manifest_without_leaking_secrets_and_drill_detects_tamper(
        self,
    ) -> None:
        bash4 = find_bash4()
        secret_ak = "fake_media_ak_987654_do_not_leak"
        secret_sk = "fake_media_sk_supersecret_xyz_999"

        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            bin_dir = tmp / "bin"
            bin_dir.mkdir()
            s3_root = tmp / "s3"
            s3_root.mkdir()
            backup_root = tmp / "backups"
            log_file = tmp / "cli.log"
            env_check_log = tmp / "env_check.log"

            self._build_media_fake_docker(
                bin_dir,
                log_file,
                s3_root,
                secret_ak,
                secret_sk,
                seaweedfs_running=True,
                env_check_log=env_check_log,
            )
            env = {
                **os.environ,
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
                "COMPOSE_PROJECT_NAME": "nexusmart-audit",
                "BACKUP_DIR": str(backup_root),
            }
            env.pop("PG_CONTAINER", None)
            env.pop("SEARCH_PG_CONTAINER", None)
            env.pop("MEDIA_CONTAINER", None)

            # (a) SeaweedFS running -> syncs both buckets, writes MANIFEST.tsv + SHA256SUMS, zero secret leaks.
            res = subprocess.run(
                [bash4, str(BACKUP_SH), "--no-search-db"],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(
                res.returncode,
                0,
                f"backup.sh with media failed:\nstdout={res.stdout}\nstderr={res.stderr}",
            )

            cli_log = log_file.read_text(encoding="utf-8")
            self.assertIn("amazon/aws-cli", cli_log)
            self.assertIn("--network nexusmart-audit_default", cli_log)
            self.assertIn(f"--user {os.getuid()}:{os.getgid()}", cli_log)
            self.assertIn("s3://nexusmart-media-public /out/nexusmart-media-public", cli_log)
            self.assertIn("s3://nexusmart-media-private /out/nexusmart-media-private", cli_log)
            self.assertEqual(
                env_check_log.read_text(encoding="utf-8").splitlines(),
                ["verified_env_mode=0o600", "verified_env_mode=0o600"],
            )

            # Secrets must never appear in CLI argv log, stdout, or stderr.
            for blob in (cli_log, res.stdout, res.stderr):
                self.assertNotIn(secret_ak, blob, "AWS_ACCESS_KEY_ID leaked in argv/output")
                self.assertNotIn(secret_sk, blob, "AWS_SECRET_ACCESS_KEY leaked in argv/output")

            latest = (backup_root / "latest").resolve()
            manifest_path = latest / "media" / "MANIFEST.tsv"
            self.assertTrue(manifest_path.is_file(), "media/MANIFEST.tsv missing")
            manifest_lines = manifest_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(manifest_lines[0], "bucket\tkey\tsize\tsha256")
            self.assertEqual(len(manifest_lines), 4, f"expected header + 3 media rows, got {manifest_lines}")
            self.assertTrue(any("nexusmart-media-public\tproducts/p1/hero.webp\t" in l for l in manifest_lines))
            self.assertTrue(any("nexusmart-media-private\tkyc/shop-1/license.pdf\t" in l for l in manifest_lines))

            sha_text = (latest / "SHA256SUMS").read_text(encoding="utf-8")
            self.assertIn("media/MANIFEST.tsv", sha_text)
            self.assertIn("media/nexusmart-media-public/products/p1/hero.webp", sha_text)
            self.assertIn("media/nexusmart-media-private/kyc/shop-1/license.pdf", sha_text)

            # Valid snapshot passes restore-drill.sh --verify-archive-only with media summary PASS.
            drill_ok = subprocess.run(
                [bash4, str(RESTORE_SH), "--verify-archive-only", str(latest)],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(
                drill_ok.returncode,
                0,
                f"restore-drill.sh failed on valid media snapshot:\nstdout={drill_ok.stdout}\nstderr={drill_ok.stderr}",
            )
            self.assertIn("nexusmart-media-public", drill_ok.stdout)
            self.assertIn("nexusmart-media-private", drill_ok.stdout)
            self.assertIn("PASS", drill_ok.stdout)

            # (d1) Tamper media file directly -> restore-drill must FAIL (caught by SHA256SUMS).
            hero_path = latest / "media" / "nexusmart-media-public" / "products" / "p1" / "hero.webp"
            orig_hero = hero_path.read_bytes()
            hero_path.write_bytes(orig_hero + b"TAMPERED")
            drill_tamper_sha = subprocess.run(
                [bash4, str(RESTORE_SH), "--verify-archive-only", str(latest)],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(
                drill_tamper_sha.returncode,
                0,
                "restore-drill.sh must FAIL when media file bytes are tampered",
            )

            # (d2) Even if SHA256SUMS is recomputed for the tampered file, media/MANIFEST.tsv check must FAIL.
            orig_sha_text = sha_text
            new_hero_sha = hashlib.sha256(hero_path.read_bytes()).hexdigest()
            old_hero_sha = hashlib.sha256(orig_hero).hexdigest()
            (latest / "SHA256SUMS").write_text(
                orig_sha_text.replace(old_hero_sha, new_hero_sha),
                encoding="utf-8",
            )
            drill_tamper_manifest = subprocess.run(
                [bash4, str(RESTORE_SH), "--verify-archive-only", str(latest)],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(
                drill_tamper_manifest.returncode,
                0,
                "restore-drill.sh must FAIL when media file disagrees with media/MANIFEST.tsv",
            )
            self.assertIn("FAIL(media)", drill_tamper_manifest.stdout)

            # (d3) Restore original file + SHA256SUMS, drop an untracked extra file -> object count mismatch FAIL.
            hero_path.write_bytes(orig_hero)
            (latest / "SHA256SUMS").write_text(orig_sha_text, encoding="utf-8")
            extra_file = latest / "media" / "nexusmart-media-private" / "untracked.bin"
            extra_file.write_bytes(b"extra")
            drill_extra = subprocess.run(
                [bash4, str(RESTORE_SH), "--verify-archive-only", str(latest)],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(
                drill_extra.returncode,
                0,
                "restore-drill.sh must FAIL when extra untracked media object is present",
            )
            self.assertIn("FAIL(media)", drill_extra.stdout)

    def test_media_sync_failure_exits_nonzero_and_preserves_latest(self) -> None:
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

            # (b) Sync fails on second bucket (nexusmart-media-private) -> non-zero exit, latest preserved.
            self._build_media_fake_docker(
                bin_dir,
                log_file,
                s3_root,
                "fake_ak_failcase",
                "fake_sk_failcase",
                seaweedfs_running=True,
                fail_bucket="nexusmart-media-private",
            )
            env = {
                **os.environ,
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
                "COMPOSE_PROJECT_NAME": "nexusmart-audit",
                "BACKUP_DIR": str(backup_root),
            }
            env.pop("PG_CONTAINER", None)
            env.pop("SEARCH_PG_CONTAINER", None)
            env.pop("MEDIA_CONTAINER", None)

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
                f"backup.sh must exit non-zero when media sync fails\nstdout={res.stdout}\nstderr={res.stderr}",
            )
            self.assertEqual(os.readlink(backup_root / "latest"), "20260101T000000Z")
            self.assertEqual(sorted(p.name for p in backup_root.iterdir()), ["20260101T000000Z", "latest"])

            # Also verify REQUIRE_MEDIA=true fails when seaweedfs container is not running.
            self._build_media_fake_docker(
                bin_dir,
                log_file,
                s3_root,
                "fake_ak_missing",
                "fake_sk_missing",
                seaweedfs_running=False,
            )
            res_req = subprocess.run(
                [bash4, str(BACKUP_SH), "--no-search-db"],
                env={**env, "REQUIRE_MEDIA": "true"},
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertNotEqual(
                res_req.returncode,
                0,
                "backup.sh must fail when REQUIRE_MEDIA=true and seaweedfs container is not running",
            )
            self.assertEqual(os.readlink(backup_root / "latest"), "20260101T000000Z")

    def test_kube_namespace_reads_pods_through_kubectl_only(self) -> None:
        bash_bin = find_bash4()
        with tempfile.TemporaryDirectory(prefix="backup-kube-test-") as tmp:
            tmp_path = pathlib.Path(tmp)
            bin_dir = tmp_path / "bin"
            bin_dir.mkdir()
            log_file = tmp_path / "commands.log"
            build_fake_docker_and_aws(bin_dir, log_file, tmp_path / "s3")
            # kubectl -n <ns> get pod <pod> ... | kubectl -n <ns> exec [-i] <pod> -- <cmd>, answered by the docker fake under another name.
            (bin_dir / "docker").rename(tmp_path / "pod-shell")
            make_executable(bin_dir / "docker", "#!/bin/sh\necho 'docker must not be used' >&2; exit 1\n")
            make_executable(bin_dir / "kubectl", f"""#!/usr/bin/env bash
set -euo pipefail
[[ "$1 $2" == "-n shop" ]] || exit 9
verb="$3"; shift 3
if [[ "$verb" == get ]]; then echo Running; exit 0; fi
stdin=(); if [[ "$1" == -i ]]; then stdin=(-i); shift; fi
pod="$1"; [[ "$2" == -- ]] || exit 9; shift 2
exec "{tmp_path}/pod-shell" exec "${{stdin[@]}}" "$pod" "$@"
""")
            env = {k: v for k, v in os.environ.items() if not k.startswith(("PG", "SEARCH_PG", "MEDIA", "COMPOSE"))}
            env.update({"PATH": f"{bin_dir}:{env['PATH']}", "KUBE_NAMESPACE": "shop", "REQUIRE_SEARCH_DB": "true"})
            backups = tmp_path / "out"
            res = subprocess.run(
                [bash_bin, str(BACKUP_SH), "--backup-dir", str(backups), "--no-media"],
                capture_output=True, text=True, timeout=60, env=env,
            )
            self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
            self.assertEqual(
                sorted(p.name for p in (backups / "latest").glob("*.dump")),
                ["order_db.dump", "search_db.dump", "user_db.dump"],
            )
            self.assertIn("source=k8s:postgres-0", res.stdout)

    def test_no_media_flag_skips_aws_cli_sync(self) -> None:
        bash4 = find_bash4()
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            bin_dir = tmp / "bin"
            bin_dir.mkdir()
            s3_root = tmp / "s3"
            s3_root.mkdir()
            backup_root = tmp / "backups"
            log_file = tmp / "cli.log"

            # (c) SeaweedFS running, but --no-media passed -> aws-cli container never invoked.
            self._build_media_fake_docker(
                bin_dir,
                log_file,
                s3_root,
                "fake_ak_nomedia",
                "fake_sk_nomedia",
                seaweedfs_running=True,
            )
            env = {
                **os.environ,
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
                "COMPOSE_PROJECT_NAME": "nexusmart-audit",
                "BACKUP_DIR": str(backup_root),
            }
            env.pop("PG_CONTAINER", None)
            env.pop("SEARCH_PG_CONTAINER", None)
            env.pop("MEDIA_CONTAINER", None)

            res = subprocess.run(
                [bash4, str(BACKUP_SH), "--no-search-db", "--no-media"],
                env=env,
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(
                res.returncode,
                0,
                f"backup.sh --no-media failed:\nstdout={res.stdout}\nstderr={res.stderr}",
            )
            cli_log = log_file.read_text(encoding="utf-8")
            self.assertNotIn("amazon/aws-cli", cli_log)
            self.assertNotIn("docker run", cli_log)
            latest = (backup_root / "latest").resolve()
            self.assertFalse((latest / "media").exists())


if __name__ == "__main__":
    unittest.main()
