"""Tests for UC-OPS05 & UC-AI13 CI detect-changes filtering, python-tests CI job, and CD deploy gates."""

from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

import yaml


REPO_ROOT = pathlib.Path(__file__).resolve().parents[3]
DETECT_CHANGES_PY = REPO_ROOT / "deploy" / "k8s" / "scripts" / "detect-changes.py"
WORKFLOWS_DIR = REPO_ROOT / ".github" / "workflows"


def _load_workflow(name: str) -> dict:
    data = yaml.safe_load((WORKFLOWS_DIR / name).read_text(encoding="utf-8"))
    if True in data and "on" not in data:
        data["on"] = data.pop(True)
    return data


def _git(repo: pathlib.Path, *args: str) -> str:
    env = {
        **os.environ,
        "GIT_AUTHOR_NAME": "Test",
        "GIT_AUTHOR_EMAIL": "test@example.com",
        "GIT_COMMITTER_NAME": "Test",
        "GIT_COMMITTER_EMAIL": "test@example.com",
    }
    proc = subprocess.run(
        ["git", "-C", str(repo), *args],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    return proc.stdout.strip()


class TestDetectChangesScript(unittest.TestCase):
    def _init_repo(self, root: pathlib.Path) -> str:
        _git(root, "init", "-q")
        (root / "README.md").write_text("init\n", encoding="utf-8")
        _git(root, "add", "README.md")
        _git(root, "commit", "-q", "-m", "initial")
        return _git(root, "rev-parse", "HEAD")

    def _run_detector(self, repo: pathlib.Path, base_ref: str):
        out_file = repo / "github_output.txt"
        proc = subprocess.run(
            [
                sys.executable,
                "-I",
                str(DETECT_CHANGES_PY),
                "--repo-root",
                str(repo),
                "--base-ref",
                base_ref,
                "--github-output",
                str(out_file),
            ],
            capture_output=True,
            text=True,
            timeout=15,
        )
        gh_out: dict[str, str] = {}
        if out_file.exists():
            for line in out_file.read_text(encoding="utf-8").splitlines():
                if "=" in line:
                    k, v = line.split("=", 1)
                    gh_out[k] = v
        return proc, gh_out

    def test_empty_base_ref_runs_full_matrix(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = pathlib.Path(tmp)
            self._init_repo(repo)
            proc, gh_out = self._run_detector(repo, "")
            self.assertEqual(proc.returncode, 0, proc.stderr)
            sel = json.loads(proc.stdout)
            self.assertEqual(len(sel["go_modules"]), 13)
            self.assertEqual(sel["rust_services"], ["payment", "aiops"])
            self.assertGreaterEqual(len(sel["docker_targets"]), 14)
            self.assertEqual(gh_out["run_go"], "true")
            self.assertEqual(gh_out["run_rust"], "true")
            self.assertEqual(gh_out["run_web"], "true")
            self.assertEqual(gh_out["run_python_tests"], "true")
            self.assertEqual(gh_out["run_eval_assistant"], "true")

    def test_single_go_service_change_filters_matrix(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = pathlib.Path(tmp)
            base_sha = self._init_repo(repo)
            order_file = repo / "services" / "order" / "main.go"
            order_file.parent.mkdir(parents=True)
            order_file.write_text("package main\n", encoding="utf-8")
            _git(repo, "add", ".")
            _git(repo, "commit", "-q", "-m", "touch order")

            proc, gh_out = self._run_detector(repo, base_sha)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual(json.loads(gh_out["go_matrix"]), {"module": ["services/order"]})
            self.assertEqual(gh_out["run_go"], "true")
            self.assertEqual(gh_out["run_rust"], "false")
            self.assertEqual(gh_out["run_web"], "false")
            self.assertEqual(gh_out["run_eval_assistant"], "false")
            docker_svcs = [t["service"] for t in json.loads(gh_out["docker_matrix"])["target"]]
            self.assertEqual(docker_svcs, ["order"])

    def test_proto_change_fans_out_to_go_and_rust_payment_and_eval(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = pathlib.Path(tmp)
            base_sha = self._init_repo(repo)
            proto_file = repo / "proto" / "nexusmart" / "order" / "v1" / "order.proto"
            proto_file.parent.mkdir(parents=True)
            proto_file.write_text('syntax = "proto3";\n', encoding="utf-8")
            _git(repo, "add", ".")
            _git(repo, "commit", "-q", "-m", "touch proto")

            proc, gh_out = self._run_detector(repo, base_sha)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual(gh_out["run_proto_lint"], "true")
            self.assertEqual(len(json.loads(gh_out["go_matrix"])["module"]), 13)
            self.assertEqual(json.loads(gh_out["rust_matrix"]), {"service": ["payment"]})
            self.assertEqual(gh_out["run_eval_assistant"], "true")
            self.assertEqual(gh_out["run_web"], "false")

    def test_web_and_tools_change_selects_web_and_python_tests_only(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = pathlib.Path(tmp)
            base_sha = self._init_repo(repo)
            web_file = repo / "web" / "src" / "app" / "page.tsx"
            web_file.parent.mkdir(parents=True)
            web_file.write_text("export default function Page() { return null; }\n", encoding="utf-8")
            backup_file = repo / "tools" / "backup" / "backup.sh"
            backup_file.parent.mkdir(parents=True)
            backup_file.write_text("#!/usr/bin/env bash\n", encoding="utf-8")
            _git(repo, "add", ".")
            _git(repo, "commit", "-q", "-m", "touch web and backup")

            proc, gh_out = self._run_detector(repo, base_sha)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual(gh_out["run_web"], "true")
            self.assertEqual(gh_out["run_python_tests"], "true")
            self.assertEqual(gh_out["run_go"], "false")
            self.assertEqual(gh_out["run_rust"], "false")
            docker_svcs = [t["service"] for t in json.loads(gh_out["docker_matrix"])["target"]]
            self.assertEqual(docker_svcs, ["web", "pg-backup"])

    def test_invalid_base_ref_fails_cleanly(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            repo = pathlib.Path(tmp)
            self._init_repo(repo)
            proc, _ = self._run_detector(repo, "nonexistent-ref-99999")
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("git diff", proc.stderr)


class TestOps05WorkflowWiring(unittest.TestCase):
    def test_ci_wires_detect_changes_and_python_tests_with_workflow_dispatch_only(self) -> None:
        ci = _load_workflow("ci.yml")
        self.assertEqual(set(ci["on"].keys()), {"workflow_dispatch"})
        self.assertIn("base_ref", ci["on"]["workflow_dispatch"]["inputs"])

        jobs = ci["jobs"]
        self.assertIn("detect-changes", jobs)
        self.assertIn("python-tests", jobs)
        py_runs = "\n".join(s.get("run", "") for s in jobs["python-tests"]["steps"])
        self.assertIn("make test-py", py_runs)
        self.assertIn("python-tests", jobs["docker-build"]["needs"])
        self.assertIn("detect-changes", jobs["docker-build"]["needs"])
        self.assertIn("fromJson(needs.detect-changes.outputs.go_matrix)", str(jobs["go-lint-and-test"]["strategy"]["matrix"]))
        self.assertIn("fromJson(needs.detect-changes.outputs.docker_matrix)", str(jobs["docker-build"]["strategy"]["matrix"]))

    def test_deploy_wires_eval_assistant_staging_e2e_and_prometheus_5m_gate(self) -> None:
        deploy = _load_workflow("deploy.yml")
        self.assertEqual(set(deploy["on"].keys()), {"workflow_dispatch"})
        inputs = deploy["on"]["workflow_dispatch"]["inputs"]
        self.assertIn("prometheus_error_rate_threshold", inputs)
        self.assertIn("prometheus_p95_threshold", inputs)
        self.assertEqual(inputs["prometheus_watch_seconds"]["default"], "300")

        jobs = deploy["jobs"]
        self.assertIn("eval-assistant", jobs)
        self.assertIn("eval-assistant", jobs["deploy-staging"]["needs"])
        self.assertIn("eval-assistant", jobs["deploy-production"]["needs"])
        self.assertIn("needs.eval-assistant.result == 'success'", jobs["deploy-staging"]["if"])
        self.assertIn("needs.eval-assistant.result == 'success'", jobs["deploy-production"]["if"])

        staging_steps = jobs["deploy-staging"]["steps"]
        e2e_step = next((s for s in staging_steps if s.get("id") == "e2e_staging"), None)
        self.assertIsNotNone(e2e_step, "deploy-staging must include staging E2E subset step")
        assert e2e_step is not None
        self.assertEqual(e2e_step.get("working-directory"), "tests/e2e")
        self.assertIn("go test", e2e_step.get("run", ""))

        for job_name in ("deploy-staging", "deploy-production"):
            steps = jobs[job_name]["steps"]
            prom_step = next((s for s in steps if s.get("id") == "prom_gate"), None)
            self.assertIsNotNone(prom_step, f"{job_name} must include post-deploy Prometheus gate")
            assert prom_step is not None
            self.assertEqual(prom_step["env"].get("PROMETHEUS_WINDOW"), "5m")
            self.assertIn("PROMETHEUS_ERROR_RATE_THRESHOLD", prom_step["env"])
            self.assertIn("--auto-on-metrics", prom_step.get("run", ""))


if __name__ == "__main__":
    unittest.main()
