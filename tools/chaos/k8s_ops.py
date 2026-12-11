"""Kubernetes (`kubectl`) adapter for NexusMart chaos fault injection (UC-OPS08).

Uses only Python 3 standard library. Targets a staging namespace (default:
`nexusmart-staging`) and supports:
  - `kubectl delete pod` for pod disruption (`stop-order`, `nats-outage`)
  - Bounded non-root memory/CPU stress Pods (`memory-pressure`, `search-high-cpu`)
  - `kubectl exec` for isolated database fault injection (`promotion-db-error`)

In `dry_run` mode, zero `kubectl` commands are executed; all actions are logged safely.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from typing import Callable, Optional, Sequence, TextIO

try:
    from .docker_ops import CommandResult
except ImportError:
    from docker_ops import CommandResult


DEFAULT_K8S_NAMESPACE = "nexusmart-staging"


class K8sCommandError(RuntimeError):
    """Raised when a required kubectl operation fails."""


def default_k8s_namespace() -> str:
    """Resolve target Kubernetes namespace from K8S_NAMESPACE, defaulting to nexusmart-staging."""
    return (os.environ.get("K8S_NAMESPACE") or "").strip() or DEFAULT_K8S_NAMESPACE


class K8sOps:
    """Safe wrapper around kubectl chaos operations with dry-run and fake-runner support."""

    runtime_name = "k8s"

    def __init__(
        self,
        *,
        dry_run: bool = False,
        namespace: Optional[str] = None,
        kube_context: Optional[str] = None,
        log_stream: Optional[TextIO] = None,
        run_fn: Optional[Callable[..., subprocess.CompletedProcess[str]]] = None,
    ) -> None:
        self.dry_run = dry_run
        self.namespace = (namespace or "").strip() or default_k8s_namespace()
        self.kube_context = (kube_context or "").strip()
        self.log_stream = log_stream if log_stream is not None else sys.stderr
        self._run_fn = run_fn or subprocess.run

    def _log(self, msg: str) -> None:
        if self.log_stream is not None:
            prefix = "[k8s:dry-run]" if self.dry_run else "[k8s]"
            print(f"{prefix} {msg}", file=self.log_stream, flush=True)

    def _base_cmd(self) -> list[str]:
        cmd = ["kubectl"]
        if self.kube_context:
            cmd.extend(["--context", self.kube_context])
        cmd.extend(["--namespace", self.namespace])
        return cmd

    def run_cli(
        self,
        args: Sequence[str],
        *,
        check: bool = True,
        timeout: float = 60.0,
        input_text: Optional[str] = None,
    ) -> CommandResult:
        cmd = [*self._base_cmd(), *args]
        if self.dry_run:
            self._log(f"would run: {' '.join(cmd)}")
            return CommandResult(returncode=0, stdout="", stderr="")

        proc = self._run_fn(
            cmd,
            input=input_text,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        res = CommandResult(
            returncode=proc.returncode,
            stdout=(proc.stdout or "").strip(),
            stderr=(proc.stderr or "").strip(),
        )
        if check and res.returncode != 0:
            raise K8sCommandError(
                f"Command failed (rc={res.returncode}): {' '.join(cmd)}\n"
                f"stderr: {res.stderr}\nstdout: {res.stdout}"
            )
        return res

    def container_name(self, service: str) -> str:
        return service

    def resolve_service_url(
        self,
        container: str,
        container_port: int,
        fallback_url: str,
    ) -> str:
        return fallback_url

    def delete_pod(
        self,
        service: str,
        *,
        label_selector: Optional[str] = None,
        force: bool = False,
    ) -> CommandResult:
        selector = label_selector or f"app.kubernetes.io/name={service}"
        args = ["delete", "pod", "-l", selector, "--ignore-not-found=true"]
        if force:
            args.extend(["--grace-period=0", "--force"])
        self._log(f"deleting pod(s) matching {selector} in namespace {self.namespace}")
        return self.run_cli(args, check=True, timeout=60.0)

    def stop_container(self, container: str, *, timeout_secs: int = 2) -> None:
        self.delete_pod(container, force=timeout_secs <= 2)

    def start_container(self, container: str) -> None:
        self._log(f"waiting for deployment/{container} recreation in namespace {self.namespace}")
        self.run_cli(
            ["rollout", "status", f"deployment/{container}", "--timeout=60s"],
            check=False,
            timeout=65.0,
        )

    def container_exists(self, container: str) -> bool:
        if self.dry_run:
            return False
        res = self.run_cli(
            ["get", "pod", container, "--ignore-not-found", "-o", "name"],
            check=False,
            timeout=15.0,
        )
        return res.returncode == 0 and bool(res.stdout.strip())

    def container_is_running(self, container: str) -> bool:
        if self.dry_run:
            return True
        res = self.run_cli(
            [
                "get",
                "pods",
                "-l",
                f"app.kubernetes.io/name={container}",
                "-o",
                "jsonpath={.items[*].status.phase}",
            ],
            check=False,
            timeout=15.0,
        )
        return res.returncode == 0 and "Running" in res.stdout.split()

    def has_shell(self, container: str) -> bool:
        # Prefer isolated bounded stress Pods in Kubernetes rather than execing into app pods.
        return False

    def remove_container_force(self, container: str) -> None:
        self._log(f"deleting chaos pod {container} in namespace {self.namespace}")
        self.run_cli(
            [
                "delete",
                "pod",
                container,
                "--ignore-not-found=true",
                "--grace-period=0",
                "--force",
            ],
            check=False,
            timeout=30.0,
        )

    def pause_container(self, container: str) -> bool:
        self._log(f"k8s runtime does not support cgroup pause on {container}; skipping pause")
        return True

    def unpause_container(self, container: str) -> bool:
        return True

    def try_apply_tc_netem(
        self,
        container: str,
        *,
        delay_ms: int = 1200,
        jitter_ms: int = 100,
        candidate_images: Sequence[str] = (),
    ) -> Optional[str]:
        self._log(
            f"k8s runtime skips privileged tc netem on {container} "
            f"(delay_ms={delay_ms}, jitter_ms={jitter_ms})"
        )
        return None

    def remove_tc_netem(self, container: str, netem_image: str) -> bool:
        return True

    def exec_psql(
        self,
        postgres_container: str,
        *,
        user: str,
        database: str,
        sql: str,
    ) -> CommandResult:
        target = (
            postgres_container
            if "/" in postgres_container
            else f"statefulset/{postgres_container}"
        )
        self._log(f"kubectl exec psql ({target}, db={database}): {sql}")
        return self.run_cli(
            [
                "exec",
                target,
                "--",
                "psql",
                "-v",
                "ON_ERROR_STOP=1",
                "-U",
                user,
                "-d",
                database,
                "-c",
                sql,
            ],
            check=True,
            timeout=20.0,
        )

    def start_memory_standin(
        self,
        *,
        name: str = "e-test-memory",
        image: str = "alpine:3.20",
        target_service: str = "cart",
        alloc_mb: int = 544,
        mem_limit_mb: int = 640,
        max_duration_secs: int = 180,
    ) -> None:
        """Create a bounded non-root memory stress Pod in the target staging namespace."""
        self.remove_container_force(name)
        script = (
            "trap 'rm -f /chaos-mem/fill; exit 0' TERM INT; "
            f"dd if=/dev/zero of=/chaos-mem/fill bs=1M count={alloc_mb} 2>/dev/null; "
            f"sleep {max_duration_secs}; "
            "rm -f /chaos-mem/fill"
        )
        pod_manifest = {
            "apiVersion": "v1",
            "kind": "Pod",
            "metadata": {
                "name": name,
                "namespace": self.namespace,
                "labels": {
                    "app.kubernetes.io/name": target_service,
                    "app.kubernetes.io/part-of": "nexusmart",
                    "nexusmart.io/chaos": "true",
                    "nexusmart.io/chaos-scenario": "memory-pressure",
                },
            },
            "spec": {
                "restartPolicy": "Never",
                "activeDeadlineSeconds": max_duration_secs,
                "automountServiceAccountToken": False,
                "securityContext": {
                    "runAsNonRoot": True,
                    "runAsUser": 10001,
                    "runAsGroup": 10001,
                    "seccompProfile": {"type": "RuntimeDefault"},
                },
                "containers": [
                    {
                        "name": "memory-stress",
                        "image": image,
                        "imagePullPolicy": "IfNotPresent",
                        "command": ["/bin/sh", "-c", script],
                        "resources": {
                            "requests": {"cpu": "50m", "memory": f"{alloc_mb}Mi"},
                            "limits": {"cpu": "500m", "memory": f"{mem_limit_mb}Mi"},
                        },
                        "securityContext": {
                            "allowPrivilegeEscalation": False,
                            "readOnlyRootFilesystem": True,
                            "capabilities": {"drop": ["ALL"]},
                        },
                        "volumeMounts": [
                            {"name": "chaos-mem", "mountPath": "/chaos-mem"},
                        ],
                    }
                ],
                "volumes": [
                    {
                        "name": "chaos-mem",
                        "emptyDir": {
                            "medium": "Memory",
                            "sizeLimit": f"{mem_limit_mb}Mi",
                        },
                    }
                ],
            },
        }
        self._log(
            f"creating bounded memory stress pod {name} in namespace {self.namespace} "
            f"(service={target_service}, alloc={alloc_mb}Mi, limit={mem_limit_mb}Mi, ttl={max_duration_secs}s)"
        )
        self.run_cli(
            ["apply", "-f", "-"],
            check=True,
            timeout=30.0,
            input_text=json.dumps(pod_manifest),
        )

    def start_search_standin(
        self,
        *,
        name: str = "e-test-search",
        image: str = "alpine:3.20",
        workers: int = 2,
        cpus: str = "1.5",
        max_duration_secs: int = 180,
    ) -> None:
        """Create a bounded non-root CPU stress Pod in the target staging namespace."""
        self.remove_container_force(name)
        script = f"for i in $(seq 1 {workers}); do (while :; do :; done) & done; wait"
        pod_manifest = {
            "apiVersion": "v1",
            "kind": "Pod",
            "metadata": {
                "name": name,
                "namespace": self.namespace,
                "labels": {
                    "app.kubernetes.io/name": "search",
                    "app.kubernetes.io/part-of": "nexusmart",
                    "nexusmart.io/chaos": "true",
                    "nexusmart.io/chaos-scenario": "search-high-cpu",
                },
            },
            "spec": {
                "restartPolicy": "Never",
                "activeDeadlineSeconds": max_duration_secs,
                "automountServiceAccountToken": False,
                "securityContext": {
                    "runAsNonRoot": True,
                    "runAsUser": 10001,
                    "runAsGroup": 10001,
                    "seccompProfile": {"type": "RuntimeDefault"},
                },
                "containers": [
                    {
                        "name": "cpu-stress",
                        "image": image,
                        "imagePullPolicy": "IfNotPresent",
                        "command": ["/bin/sh", "-c", script],
                        "resources": {
                            "requests": {"cpu": "250m", "memory": "32Mi"},
                            "limits": {"cpu": cpus, "memory": "128Mi"},
                        },
                        "securityContext": {
                            "allowPrivilegeEscalation": False,
                            "readOnlyRootFilesystem": True,
                            "capabilities": {"drop": ["ALL"]},
                        },
                    }
                ],
            },
        }
        self._log(
            f"creating bounded CPU stress pod {name} in namespace {self.namespace} "
            f"(workers={workers}, cpu_limit={cpus})"
        )
        self.run_cli(
            ["apply", "-f", "-"],
            check=True,
            timeout=30.0,
            input_text=json.dumps(pod_manifest),
        )

    def wait_container_healthy(
        self,
        container: str,
        *,
        timeout: float = 90.0,
        poll_interval: float = 2.0,
    ) -> bool:
        if self.dry_run:
            return True
        secs = max(5, int(timeout))
        res = self.run_cli(
            ["rollout", "status", f"deployment/{container}", f"--timeout={secs}s"],
            check=False,
            timeout=float(secs) + 10.0,
        )
        return res.returncode == 0
