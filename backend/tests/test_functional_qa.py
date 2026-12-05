"""Regression tests for console failure states and fixture workflows."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from cha_bagan import main
from cha_bagan.api import service


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    service.reset_store_for_tests(tmp_path / "qa.db")
    monkeypatch.setattr(main, "store", service.get_store())
    return TestClient(main.app)


@pytest.mark.parametrize(
    "params",
    [
        {"total_requests": 10, "raw_failures": 20},
        {"total_requests": 0, "raw_failures": 1},
        {"raw_failures": -1},
        {"raw_failures": 3, "canary_excluded": 2, "retry_excluded": 2},
    ],
)
def test_observations_reject_impossible_counts(client: TestClient, params: dict[str, int]) -> None:
    response = client.get("/api/observations", params=params)
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], str)


def test_observations_accept_zero_traffic(client: TestClient) -> None:
    response = client.get("/api/observations", params={"total_requests": 0, "raw_failures": 0})
    assert response.status_code == 200
    assert response.json()["low_traffic_guarded"] is True
    assert response.json()["page"] is False
    assert response.json()["raw_error_rate"] == 0


def test_zero_failure_calculation_is_independent_of_loaded_incidents(client: TestClient) -> None:
    assert client.post("/api/scenarios/A/load").status_code == 200
    data = client.get("/api/observations", params={"raw_failures": 0}).json()
    assert data["burn_rate"] == 0
    assert data["error_budget_remaining"] == 1


def test_bad_fixture_does_not_create_an_incident(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    bad = tmp_path / "scenario-Z.json"
    bad.write_text("{broken", encoding="utf-8")
    monkeypatch.setattr(service, "_find_fixture_file", lambda _scenario_id: bad)
    response = client.post("/api/scenarios/Z/load")
    assert response.status_code == 503
    assert response.json()["code"] == "SCENARIO_FIXTURE_INVALID"
    assert client.get("/api/incidents").json()["incidents"] == []
    assert client.get("/api/scenarios").json()["active_scenario"] is None


def test_investigate_processes_only_the_selected_job(client: TestClient) -> None:
    older = client.post("/scenarios/A/load").json()["incident_id"]
    newer = client.post("/scenarios/B/load").json()["incident_id"]
    first = client.post(f"/incidents/{newer}/investigate")
    assert first.status_code == 200
    assert first.json()["status"] == "ATTRIBUTING"
    assert client.get(f"/incidents/{older}").json()["status"] == "DETECTED"
    assert client.post(f"/incidents/{newer}/investigate").json() == first.json()
    assert client.post(f"/incidents/{older}/investigate").status_code == 200


def test_audit_and_pir_ignore_unrelated_event_volume(client: TestClient) -> None:
    inc_id = client.post("/api/scenarios/A/load").json()["incident"]["id"]
    store = service.get_store()
    for _ in range(201):
        service._append_audit(store, "OTHER", "action_refused", "unrelated", {})
    events = client.get("/api/audit-logs", params={"incident_id": inc_id, "limit": 1}).json()["events"]
    assert len(events) == 1
    assert events[0]["entity_id"] == inc_id
    pir = client.get(f"/api/incidents/{inc_id}/pir").json()["markdown"]
    assert "incident_detected" in pir
    assert "unrelated" not in pir
