"""End-to-end FastAPI endpoint tests (scenario load, investigate, approve 409s, kill switch, close)."""

from __future__ import annotations

from fastapi.testclient import TestClient

import cha_bagan.main as main_mod
from cha_bagan.adapters.persistence.sqlite import SqliteStore


def test_legacy_incident_routes_cannot_bypass_evidence_bound_workflow(tmp_path, monkeypatch) -> None:
    test_store = SqliteStore(tmp_path / "api_test.db")
    monkeypatch.setattr(main_mod, "store", test_store)

    client = TestClient(main_mod.app)

    # Legacy records lack the evidence-bound attribution contract required for remediation.
    r_load = client.post("/scenarios/A/load")
    assert r_load.status_code == 201
    inc_id = r_load.json()["incident_id"]
    r_inv = client.post(f"/incidents/{inc_id}/investigate")
    assert r_inv.status_code == 200
    assert r_inv.json()["status"] == "ATTRIBUTING"

    # Kill switch still blocks the legacy mutation endpoint.
    client.post("/kill-switch", json={"enabled": True, "reason": "freeze", "updated_by": "operator"})
    r_ks_block = client.post(f"/incidents/{inc_id}/approve", json={"actor": "operator"})
    assert r_ks_block.status_code == 409
    client.post("/kill-switch", json={"enabled": False, "reason": "", "updated_by": "operator"})

    # No generic replica change is allowed without evidence-bound attribution.
    r_no_evidence = client.post(f"/incidents/{inc_id}/approve", json={"actor": "operator"})
    assert r_no_evidence.status_code == 409
    assert r_no_evidence.json()["detail"]["code"] == "INSUFFICIENT_EVIDENCE"

    r_close = client.post(
        f"/incidents/{inc_id}/close",
        json={"actor": "operator", "note": "not verified"},
    )
    assert r_close.status_code == 409
