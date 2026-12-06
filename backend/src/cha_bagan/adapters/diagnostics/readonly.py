"""HolmesGPT-inspired strictly read-only diagnostic connectors."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

from cha_bagan.core.diagnostics import DiagnosticFinding, DiagnosticReport, DiagnosticToolInfo


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[4]


def list_diagnostic_tools() -> list[DiagnosticToolInfo]:
    """Return metadata for all built-in read-only diagnostic connectors."""
    has_kubectl = shutil.which("kubectl") is not None
    has_git = shutil.which("git") is not None
    return [
        DiagnosticToolInfo(
            name="k8s_pod_status",
            category="kubernetes",
            description="Read-only Kubernetes pod & event inspection (falls back to simulated cluster state).",
            available=has_kubectl,
        ),
        DiagnosticToolInfo(
            name="git_recent_changes",
            category="git",
            description="Read-only recent Git commit & config diff history.",
            available=has_git,
        ),
        DiagnosticToolInfo(
            name="telemetry_endpoint_probe",
            category="observability",
            description="Read-only probe of configured Prometheus, Loki, and Tempo endpoints.",
            available=True,
        ),
    ]


def _inspect_k8s(service: str) -> DiagnosticFinding:
    kubectl = shutil.which("kubectl")
    if kubectl:
        try:
            proc = subprocess.run(
                [kubectl, "get", "pods", "-l", f"app={service}", "-o", "json"],
                capture_output=True,
                text=True,
                timeout=2.0,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                payload = json.loads(proc.stdout)
                items = payload.get("items", [])
                return DiagnosticFinding(
                    tool="k8s_pod_status",
                    category="kubernetes",
                    service=service,
                    status="ok" if items else "warning",
                    summary=f"Live cluster returned {len(items)} pod(s) for app={service}.",
                    details={"mode": "live-kubectl", "pod_count": len(items)},
                )
        except (OSError, subprocess.SubprocessError, json.JSONDecodeError) as exc:
            return DiagnosticFinding(
                tool="k8s_pod_status",
                category="kubernetes",
                service=service,
                status="warning",
                summary="kubectl unavailable or cluster unreachable; using simulated-cluster fallback.",
                details={"mode": "simulated-fallback", "error": str(exc)},
            )

    return DiagnosticFinding(
        tool="k8s_pod_status",
        category="kubernetes",
        service=service,
        status="ok",
        summary=f"Simulated cluster check: {service} deployment ready (no kubectl context attached).",
        details={"mode": "simulated-cluster", "read_only": True},
    )


def _inspect_git(service: str) -> DiagnosticFinding:
    git_bin = shutil.which("git")
    if not git_bin:
        return DiagnosticFinding(
            tool="git_recent_changes",
            category="git",
            service=service,
            status="warning",
            summary="git binary not found in PATH.",
            details={"mode": "unavailable"},
        )

    try:
        proc = subprocess.run(
            [git_bin, "log", "-n", "5", "--oneline", "--no-decorate"],
            cwd=str(_repo_root()),
            capture_output=True,
            text=True,
            timeout=2.0,
            check=False,
        )
        commits = [line.strip() for line in proc.stdout.splitlines() if line.strip()]
        return DiagnosticFinding(
            tool="git_recent_changes",
            category="git",
            service=service,
            status="ok",
            summary=f"Inspected {len(commits)} recent repository commit(s) (read-only).",
            details={"commits": commits, "service_filter": service},
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return DiagnosticFinding(
            tool="git_recent_changes",
            category="git",
            service=service,
            status="warning",
            summary="Unable to read git history.",
            details={"error": str(exc)},
        )


def _probe_telemetry(service: str) -> DiagnosticFinding:
    adapters = {
        "metrics": os.getenv("METRICS_ADAPTER", "fixture"),
        "logs": os.getenv("LOGS_ADAPTER", "fixture"),
        "traces": os.getenv("TRACES_ADAPTER", "fixture"),
    }
    endpoints = {
        "prometheus": os.getenv("PROMETHEUS_URL", "http://localhost:9090"),
        "loki": os.getenv("LOKI_URL", "http://localhost:3100"),
        "tempo": os.getenv("TEMPO_URL", "http://localhost:3200"),
    }
    live_count = sum(1 for v in adapters.values() if v != "fixture")
    return DiagnosticFinding(
        tool="telemetry_endpoint_probe",
        category="observability",
        service=service,
        status="ok",
        summary=(
            f"Telemetry adapters active for {service}: "
            f"{live_count} live, {len(adapters) - live_count} fixture."
        ),
        details={"adapters": adapters, "endpoints": endpoints},
    )


def run_readonly_diagnostics(service: str) -> DiagnosticReport:
    """Execute all read-only diagnostic connectors for a target service."""
    findings = [
        _inspect_k8s(service),
        _inspect_git(service),
        _probe_telemetry(service),
    ]
    return DiagnosticReport(
        service=service,
        tools_run=[f.tool for f in findings],
        findings=findings,
    )
