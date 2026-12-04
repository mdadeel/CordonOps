"""Tests for R13 self-telemetry (14B alerts, dead-man's switch) and R14 calibration + PIR."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from cha_bagan.api import service
from cha_bagan.main import app
from cha_bagan.obs.telemetry import SELF_TELEMETRY


def test_obs_health_calibration_and_pir(tmp_path: Path) -> None:
    service.reset_store_for_tests(tmp_path / "obs_learn.db")
    client = TestClient(app)

    inc = client.post("/api/scenarios/A/load").json()["incident"]
    inc_id = inc["id"]

    r_obs = client.get("/api/obs/health")
    assert r_obs.status_code == 200
    obs = r_obs.json()
    assert obs["dead_mans_switch"]["status"] == "alive"
    assert len(obs["alerts"]) == 3

    r_cal = client.get("/api/calibration")
    assert r_cal.status_code == 200
    assert r_cal.json()["total_incidents"] >= 1
    assert r_cal.json()["attribution_completeness"] == 1.0
    assert r_cal.json()["attribution_precision"] == r_cal.json()["attribution_completeness"]
    assert r_cal.json()["evidence_path_validity"] == 1.0

    r_pir = client.get(f"/api/incidents/{inc_id}/pir")
    assert r_pir.status_code == 200
    assert f"Post-Incident Review: {inc_id}" in r_pir.json()["markdown"]


def test_dead_mans_switch_reports_stale_heartbeat() -> None:
    from datetime import UTC, datetime, timedelta

    from cha_bagan.obs.telemetry import SelfTelemetry

    telemetry = SelfTelemetry(heartbeat_timeout_seconds=60)
    telemetry.last_heartbeat_at = (datetime.now(UTC) - timedelta(seconds=120)).isoformat()
    assert telemetry.snapshot()["dead_mans_switch"]["status"] == "stale"
    telemetry.record_span("test", "stage")
    assert telemetry.snapshot()["dead_mans_switch"]["status"] == "alive"


def test_metrics_endpoint_exposes_prometheus_scrape_text() -> None:
    telemetry = SELF_TELEMETRY
    telemetry.record_span("metrics-endpoint-test", "stage", status="OK")
    response = TestClient(app).get("/metrics")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    assert "cha_bagan_dead_mans_switch_up" in response.text
    assert "cha_bagan_spans_by_kind_status" in response.text
