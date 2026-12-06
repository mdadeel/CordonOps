"""Tests for HolmesGPT-inspired read-only diagnostic connectors."""

from __future__ import annotations

from fastapi.testclient import TestClient

from cha_bagan.adapters.diagnostics import list_diagnostic_tools, run_readonly_diagnostics
from cha_bagan.main import app


def test_list_diagnostic_tools_all_readonly() -> None:
    tools = list_diagnostic_tools()
    assert len(tools) == 3
    assert all(t.read_only is True for t in tools)
    names = {t.name for t in tools}
    assert names == {"k8s_pod_status", "git_recent_changes", "telemetry_endpoint_probe"}


def test_run_readonly_diagnostics_returns_all_findings() -> None:
    report = run_readonly_diagnostics("payments-api")
    assert report.service == "payments-api"
    assert report.read_only is True
    assert len(report.findings) == 3
    assert set(report.tools_run) == {"k8s_pod_status", "git_recent_changes", "telemetry_endpoint_probe"}


def test_diagnostics_api_endpoints() -> None:
    client = TestClient(app)
    tools_resp = client.get("/api/diagnostics/tools")
    assert tools_resp.status_code == 200
    assert len(tools_resp.json()["tools"]) == 3

    run_resp = client.get("/api/diagnostics/run", params={"service_id": "gateway-edge"})
    assert run_resp.status_code == 200
    payload = run_resp.json()
    assert payload["service"] == "gateway-edge"
    assert payload["read_only"] is True
    assert len(payload["findings"]) == 3
