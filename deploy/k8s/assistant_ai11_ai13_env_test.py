"""Tests for UC-AI11 & UC-AI13 assistant embedding env/Secret and eval history wiring."""

from __future__ import annotations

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
ENV_EXAMPLE = REPO_ROOT / ".env.example"


def _parse_env_file(raw: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in raw.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        k, v = stripped.split("=", 1)
        out[k.strip()] = v.strip()
    return out


class TestAssistantAi11Ai13EnvWiring(unittest.TestCase):
    def test_compose_assistant_wires_shared_embedding_and_eval_history_without_dead_voyage(
        self,
    ) -> None:
        compose = yaml.safe_load(COMPOSE_FILE.read_text(encoding="utf-8"))
        asst_env = compose["services"]["assistant"]["environment"]

        self.assertEqual(asst_env.get("EMBEDDING_MODE"), "${EMBEDDING_MODE:-mock}")
        self.assertEqual(
            asst_env.get("EMBEDDING_MODEL"),
            "${EMBEDDING_MODEL:-text-embedding-3-small}",
        )
        self.assertEqual(asst_env.get("EMBEDDING_DIM"), "${EMBEDDING_DIM:-1536}")
        self.assertEqual(
            asst_env.get("EMBEDDING_BASE_URL"),
            "${EMBEDDING_BASE_URL:-https://api.openai.com/v1}",
        )
        self.assertEqual(asst_env.get("EMBEDDING_API_KEY"), "${EMBEDDING_API_KEY:-}")
        self.assertEqual(
            asst_env.get("ASSISTANT_EVAL_HISTORY_PATH"),
            "${ASSISTANT_EVAL_HISTORY_PATH:-/app/evals/history.jsonl}",
        )

        for dead_key in ("EMBED_MODE", "VOYAGE_API_KEY", "VOYAGE_MODEL"):
            self.assertNotIn(
                dead_key,
                asst_env,
                f"assistant compose environment must not contain dead env {dead_key}",
            )

    def test_helm_assistant_configmap_and_secret_wire_embedding_and_eval_history(self) -> None:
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

            self.assertEqual(cm.get("EMBEDDING_MODE"), "mock")
            self.assertEqual(cm.get("EMBEDDING_MODEL"), "text-embedding-3-small")
            self.assertEqual(cm.get("EMBEDDING_BASE_URL"), "https://api.openai.com/v1")
            self.assertEqual(cm.get("EMBEDDING_DIM"), "1536")
            self.assertEqual(cm.get("ASSISTANT_EVAL_HISTORY_PATH"), "/app/evals/history.jsonl")

            self.assertNotIn(
                "EMBEDDING_API_KEY",
                cm,
                "EMBEDDING_API_KEY must be injected via Kubernetes Secret, never ConfigMap",
            )
            for dead_key in ("EMBED_MODE", "VOYAGE_API_KEY", "VOYAGE_MODEL"):
                self.assertNotIn(
                    dead_key,
                    cm,
                    f"assistant ({env_name}) ConfigMap must not contain dead env {dead_key}",
                )

            env_from = dep["spec"]["template"]["spec"]["containers"][0]["envFrom"]
            secret_refs = [item["secretRef"] for item in env_from if "secretRef" in item]
            self.assertTrue(
                any(
                    sr.get("name") == "nexusmart-assistant-secret" and sr.get("optional") is False
                    for sr in secret_refs
                ),
                f"assistant ({env_name}) Deployment must mount nexusmart-assistant-secret",
            )

    def test_create_secrets_routes_embedding_api_key_to_assistant_secret_without_voyage(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as tmp_str:
            tmp = pathlib.Path(tmp_str)
            bin_dir = tmp / "bin"
            captured = tmp / "captured"
            bin_dir.mkdir()
            captured.mkdir()

            kubectl = bin_dir / "kubectl"
            kubectl.write_text(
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
                encoding="utf-8",
            )
            kubectl.chmod(kubectl.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

            env = {
                "PATH": f"{bin_dir}:/opt/homebrew/bin:{os.environ['PATH']}",
                "HOME": os.environ.get("HOME", str(tmp)),
                "EMBEDDING_API_KEY": "sk-test-shared-embedding-key-2026",
            }
            res = subprocess.run(
                ["bash", str(CREATE_SECRETS_SH), "nexusmart-staging"],
                env=env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(res.returncode, 0, f"create-secrets.sh failed: {res.stderr}")
            asst_secret = _parse_env_file(
                (captured / "nexusmart-assistant-secret.env").read_text(encoding="utf-8")
            )
            search_secret = _parse_env_file(
                (captured / "nexusmart-search-secret.env").read_text(encoding="utf-8")
            )
            self.assertEqual(
                asst_secret.get("EMBEDDING_API_KEY"),
                "sk-test-shared-embedding-key-2026",
            )
            self.assertEqual(
                search_secret.get("EMBEDDING_API_KEY"),
                "sk-test-shared-embedding-key-2026",
            )
            self.assertNotIn("VOYAGE_API_KEY", asst_secret)

    def test_env_example_defines_shared_embedding_and_eval_history_defaults(self) -> None:
        env_map = _parse_env_file(ENV_EXAMPLE.read_text(encoding="utf-8"))
        self.assertEqual(env_map.get("EMBEDDING_MODE"), "mock")
        self.assertEqual(env_map.get("EMBEDDING_MODEL"), "text-embedding-3-small")
        self.assertEqual(env_map.get("EMBEDDING_DIM"), "1536")
        self.assertEqual(env_map.get("EMBEDDING_BASE_URL"), "https://api.openai.com/v1")
        self.assertIn("EMBEDDING_API_KEY", env_map)
        self.assertEqual(env_map.get("ASSISTANT_EVAL_HISTORY_PATH"), "/app/evals/history.jsonl")
        for dead_key in ("EMBED_MODE", "VOYAGE_API_KEY", "VOYAGE_MODEL"):
            self.assertNotIn(dead_key, env_map, f".env.example must not keep dead key {dead_key}")


if __name__ == "__main__":
    unittest.main()
