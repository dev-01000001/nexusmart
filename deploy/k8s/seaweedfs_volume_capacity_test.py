"""Tests for SeaweedFS volume slot capacity in docker-compose.yml (S3_BUCKET + S3_PRIVATE_BUCKET)."""

from __future__ import annotations

import pathlib
import shlex
import unittest

import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
COMPOSE_FILE = REPO_ROOT / "docker-compose.yml"

# SeaweedFS upstream default master.volume_growth.copy_1 for single-copy (000) replication.
DEFAULT_SEAWEEDFS_COPY1_GROWTH = 7


def _command_tokens(cmd: object) -> list[str]:
    if isinstance(cmd, list):
        return [str(tok) for tok in cmd]
    if isinstance(cmd, str):
        return shlex.split(cmd)
    return []


def _extract_flag_int(tokens: list[str], flag_name: str) -> int | None:
    prefix = f"{flag_name}="
    for idx, tok in enumerate(tokens):
        if tok.startswith(prefix):
            return int(tok[len(prefix) :].strip())
        if tok == flag_name and idx + 1 < len(tokens):
            return int(tokens[idx + 1].strip())
    return None


def _env_map(svc_cfg: dict) -> dict[str, str]:
    raw = svc_cfg.get("environment") or {}
    if isinstance(raw, dict):
        return {str(k): str(v) for k, v in raw.items()}
    out: dict[str, str] = {}
    for item in raw:
        if "=" in str(item):
            k, v = str(item).split("=", 1)
            out[k] = v
    return out


def _compose_default_value(expr: str) -> str:
    s = expr.strip()
    if s.startswith("${") and s.endswith("}") and ":-" in s:
        return s.split(":-", 1)[1][:-1]
    return s


class TestSeaweedfsVolumeCapacity(unittest.TestCase):
    def test_seaweedfs_volume_max_covers_public_private_buckets_with_headroom(self) -> None:
        compose = yaml.safe_load(COMPOSE_FILE.read_text(encoding="utf-8"))
        services = compose["services"]

        gw_env = _env_map(services["gateway"])
        bucket_names = {
            _compose_default_value(gw_env[k])
            for k in ("S3_BUCKET", "S3_PRIVATE_BUCKET")
            if k in gw_env and _compose_default_value(gw_env[k])
        }
        self.assertGreaterEqual(
            len(bucket_names),
            2,
            f"gateway must configure at least 2 distinct S3 buckets, got {bucket_names}",
        )

        seaweed = services["seaweedfs"]
        tokens = _command_tokens(seaweed.get("command"))
        volume_max = _extract_flag_int(tokens, "-volume.max")
        size_limit_mb = _extract_flag_int(tokens, "-master.volumeSizeLimitMB")

        self.assertIsNotNone(volume_max, "seaweedfs command must define -volume.max")
        self.assertEqual(
            size_limit_mb,
            256,
            "seaweedfs must preserve -master.volumeSizeLimitMB=256",
        )

        seaweed_env = _env_map(seaweed)
        raw_copy1 = seaweed_env.get("WEED_MASTER_VOLUME_GROWTH_COPY_1")
        growth_per_collection = (
            int(_compose_default_value(raw_copy1))
            if raw_copy1 is not None and _compose_default_value(raw_copy1).isdigit()
            else DEFAULT_SEAWEEDFS_COPY1_GROWTH
        )
        self.assertGreaterEqual(growth_per_collection, 1)

        assert volume_max is not None
        # -volume.max=0 means unbounded/auto-sized by free disk; positive cap must fit all S3 buckets
        # plus at least 1 extra collection slot (default/filer or backup headroom).
        min_for_buckets = len(bucket_names) * growth_per_collection
        min_with_headroom = (len(bucket_names) + 1) * growth_per_collection
        if volume_max != 0:
            self.assertGreaterEqual(
                volume_max,
                min_for_buckets,
                f"-volume.max={volume_max} cannot fit {len(bucket_names)} buckets x {growth_per_collection} volumes/growth ({min_for_buckets})",
            )
            self.assertGreaterEqual(
                volume_max,
                min_with_headroom,
                f"-volume.max={volume_max} leaves insufficient headroom beyond {len(bucket_names)} buckets + default collection ({min_with_headroom})",
            )


if __name__ == "__main__":
    unittest.main()
