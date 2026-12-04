"""End-to-end FastAPI endpoint tests (scenario load, investigate, approve 409s, kill switch, close)."""

from __future__ import annotations

from fastapi.testclient import TestClient

import cha_bagan.main as main_mod
from cha_bagan.adapters.persistence.sqlite import SqliteStore


def test_full_incident_lifecycle_and_409_conflicts(tmp_path, monkeypatch) -> None:
    test_store = SqliteStore(tmp_path / "api_test.db")
    monkeypatch.setattr(main_mod, "store", test_store)

    client = TestClient(main_mod.app)

    # 1. Load scenario A
    r_load = client.post("/scenarios/A/load")
    assert r_load.status_code == 201
    inc_id = r_load.json()["incident_id"]

    # 2. Investigate
    r_inv = client.post(f"/incidents/{inc_id}/investigate")
    assert r_inv.status_code == 200
    assert r_inv.json()["status"] == "ATTRIBUTING"

    # 3. Kill switch blocks approval with 409
    client.post("/kill-switch", json={"enabled": True, "reason": "freeze", "updated_by": "prattoy"})
    r_ks_block = client.post(f"/incidents/{inc_id}/approve", json={"actor": "prattoy"})
    assert r_ks_block.status_code == 409
    client.post("/kill-switch", json={"enabled": False, "reason": "", "updated_by": "prattoy"})

    # 4. Safety guard blocks approval with 409
    r_guard = client.post(
        f"/incidents/{inc_id}/approve",
        json={"actor": "prattoy", "safety_override_guard": "human_recent"},
    )
    assert r_guard.status_code == 409

    # 5. Valid approval executes remediation + verification
    r_ok = client.post(f"/incidents/{inc_id}/approve", json={"actor": "prattoy"})
    assert r_ok.status_code == 200
    assert r_ok.json()["status"] == "VERIFYING"

    # 6. Close incident (empty note -> 409, valid -> 200, repeat -> 409)
    r_bad_close = client.post(f"/incidents/{inc_id}/close", json={"actor": "prattoy", "note": "  "})
    assert r_bad_close.status_code == 409

    r_close = client.post(f"/incidents/{inc_id}/close", json={"actor": "prattoy", "note": "Verified stable"})
    assert r_close.status_code == 200
    assert r_close.json()["status"] == "RESOLVED"

    r_dup_close = client.post(f"/incidents/{inc_id}/close", json={"actor": "prattoy", "note": "Again"})
    assert r_dup_close.status_code == 409
