"""Regression tests for the remediation plan (docs/REMEDIATION_PLAN.md): access control, DB path, leases, kill switch."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from cha_bagan.adapters.persistence.sqlite import SqliteStore
from cha_bagan.api import service
from cha_bagan.config import database_path
from cha_bagan.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.delenv("APP_ENV", raising=False)
    service.reset_store_for_tests(tmp_path / "remediation.db")
    return TestClient(app)


# --- P1.2a: alert ingest requires an operator --------------------------------------------------------

_ALERT = {"source": "prometheus", "service": "payments-api", "title": "Burn rate > 14x", "severity": "SEV-1"}


def test_alert_ingest_rejects_viewer_header(client: TestClient) -> None:
    r = client.post("/api/alerts/ingest", json={"alerts": [_ALERT]}, headers={"X-Actor": "viewer"})
    assert r.status_code == 403
    assert client.get("/api/alerts/groups").json()["total_groups"] == 0


def test_alert_ingest_rejects_viewer_body_actor(client: TestClient) -> None:
    r = client.post("/api/alerts/ingest", json={"alerts": [_ALERT], "actor": "read-only"})
    assert r.status_code == 403


def test_alert_ingest_allows_operator(client: TestClient) -> None:
    r = client.post("/api/alerts/ingest", json={"alerts": [_ALERT]}, headers={"X-Actor": "sre"})
    assert r.status_code == 200
    assert r.json()["ingested"] == 1


# --- P1.2b: demo reset keeps the audit log and is disabled in production -----------------------------


def test_demo_reset_preserves_audit_log(client: TestClient) -> None:
    store = service.get_store()
    service._append_audit(store, "INC-1", "action_refused", "sre", {"note": "keep me"})
    before = store.all_audit_events(limit=500)
    assert any(e.get("event_type") == "action_refused" for e in before)

    assert client.post("/api/demo/reset").status_code == 200

    after = store.all_audit_events(limit=500)
    assert any(e.get("event_type") == "action_refused" for e in after)


def test_demo_reset_forbidden_in_production(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    r = client.post("/api/demo/reset")
    assert r.status_code == 403
    assert r.json()["detail"]["code"] == "FORBIDDEN"


def test_demo_reset_allowed_in_development(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    assert client.post("/api/demo/reset").status_code == 200


# --- P2.3: one database path for API and worker ------------------------------------------------------


def test_worker_and_api_resolve_same_database_from_database_url(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CHA_BAGAN_DB", raising=False)
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.setenv("DATABASE_URL", "sqlite:////tmp/shared-cordon.db")
    assert database_path() == "/tmp/shared-cordon.db"
    assert service._db_path() == database_path()


def test_cha_bagan_db_takes_precedence(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CHA_BAGAN_DB", "/tmp/explicit.db")
    monkeypatch.setenv("DATABASE_URL", "sqlite:////tmp/other.db")
    assert database_path() == "/tmp/explicit.db"


# --- P2.4: idempotency leases ------------------------------------------------------------------------


def _age_claim(store: SqliteStore, key: str, seconds: float) -> None:
    old = (datetime.now(UTC) - timedelta(seconds=seconds)).isoformat()
    with store._connect() as conn:
        conn.execute("UPDATE idempotency_keys SET created_at = ? WHERE key = ?", (old, key))
        conn.commit()


def test_stale_execution_claim_is_taken_over(tmp_path: Path) -> None:
    store = SqliteStore(tmp_path / "lease.db")
    assert store.claim_idempotent("exec-1", lease_seconds=300)[0] == "claimed"
    _age_claim(store, "exec-1", 900)
    assert store.claim_idempotent("exec-1", lease_seconds=300)[0] == "claimed"


def test_fresh_execution_claim_is_not_taken_over(tmp_path: Path) -> None:
    store = SqliteStore(tmp_path / "lease.db")
    assert store.claim_idempotent("exec-2", lease_seconds=300)[0] == "claimed"
    assert store.claim_idempotent("exec-2", lease_seconds=300) == ("in_progress", None)


def test_claim_without_lease_never_expires(tmp_path: Path) -> None:
    # Agent action-budget slots rely on this: an in-progress claim must hold indefinitely.
    store = SqliteStore(tmp_path / "lease.db")
    assert store.claim_idempotent("budget-slot")[0] == "claimed"
    _age_claim(store, "budget-slot", 10_000)
    assert store.claim_idempotent("budget-slot") == ("in_progress", None)


def test_completed_claim_is_replayed_even_when_old(tmp_path: Path) -> None:
    store = SqliteStore(tmp_path / "lease.db")
    store.claim_idempotent("done-1", lease_seconds=300)
    store.complete_idempotent("done-1", {"ok": True})
    _age_claim(store, "done-1", 10_000)
    state, payload = store.claim_idempotent("done-1", lease_seconds=300)
    assert state == "done"
    assert payload == {"ok": True}


# --- P2.11: kill switch is re-checked after the idempotency claim -------------------------------------


def test_kill_switch_enabled_after_first_check_still_refuses(client: TestClient, monkeypatch) -> None:
    inc_id = client.post("/api/scenarios/A/load").json()["incident"]["id"]
    client.post(f"/api/incidents/{inc_id}/approve", json={"actor": "sre"})

    store = service.get_store()
    real_get = store.get_kill_switch
    calls = {"n": 0}

    def flip_after_first_check() -> dict:
        calls["n"] += 1
        if calls["n"] == 1:
            return {"enabled": False, "reason": ""}
        return {"enabled": True, "reason": "flipped mid-request"}

    monkeypatch.setattr(store, "get_kill_switch", flip_after_first_check)
    r = client.post(f"/api/incidents/{inc_id}/execute", json={"idempotency_key": "race-1"})
    monkeypatch.setattr(store, "get_kill_switch", real_get)

    assert r.status_code == 409
    assert r.json()["code"] == "KILL_SWITCH_ACTIVE"
    assert calls["n"] >= 2

    # The refusal must release the claim, so the same key can be retried once the switch is off.
    r_retry = client.post(f"/api/incidents/{inc_id}/execute", json={"idempotency_key": "race-1"})
    assert r_retry.status_code == 200
    assert r_retry.json()["replayed"] is False
