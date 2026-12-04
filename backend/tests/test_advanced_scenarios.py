"""Tests for R10 advanced scenarios (I-P) and R11 Git PR Saga remediation."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from cha_bagan.adapters.remediation.git_pr import GitPRSagaRemediation
from cha_bagan.api import service
from cha_bagan.main import app


def test_git_pr_saga_forward_and_reverse_compensation() -> None:
    saga = GitPRSagaRemediation()
    ok = saga.execute_saga(
        target="DestinationRule/ledger-service",
        field_name="maxConnections",
        previous_value="200",
        current_value="20",
        actor="sre",
    )
    assert ok["ok"] is True
    assert ok["simulation_only"] is True
    assert len(ok["steps"]) == 3

    failed = saga.execute_saga(
        target="DestinationRule/ledger-service",
        field_name="maxConnections",
        previous_value="200",
        current_value="20",
        actor="sre",
        fail_at_step="sync_confirmed",
    )
    assert failed["ok"] is False
    assert any(c.startswith("close_pr:") for c in failed["compensated"])


def test_advanced_scenarios_sources_searched_and_git_pr_adapter(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("REMEDIATION_ADAPTER", "git_pr")
    service.reset_store_for_tests(tmp_path / "adv.db")
    client = TestClient(app)

    for sid in ("I", "J", "K", "L", "O", "P"):
        r = client.post(f"/api/scenarios/{sid}/load")
        assert r.status_code == 200
        inc = r.json()["incident"]
        assert set(inc["attribution"]["sources_searched"]) >= {"git", "gitops", "k8s_audit", "feature_flag"}

    r_a = client.post("/api/scenarios/A/load")
    inc_id = r_a.json()["incident"]["id"]
    client.post(f"/api/incidents/{inc_id}/approve", json={"actor": "sre"})
    r_exec = client.post(f"/api/incidents/{inc_id}/execute", json={"idempotency_key": "saga-1", "actor": "sre"})
    assert r_exec.status_code == 200
    assert r_exec.json()["incident"]["remediation_result"]["saga"]["adapter"] == "git_pr_saga"
