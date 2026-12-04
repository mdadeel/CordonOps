"""Tests for Part II SLO edge cases: DATA_GAP, counter resets, per-merchant SLI, low-traffic guard."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

from fastapi.testclient import TestClient

from cha_bagan.api import service
from cha_bagan.core.domain import MetricSeries, RequestObservation
from cha_bagan.core.slo.exclusions import (
    compute_counter_deltas,
    compute_latency_p99,
    compute_merchant_slis,
    compute_timeslices_burn,
    detect_data_gaps,
    is_low_traffic_suppressed,
)
from cha_bagan.main import app


def test_counter_deltas_handles_scrape_gaps_and_resets() -> None:
    # Edge case #1: null scrape points -> gap_count > 0, never treated as 0%
    total_gap, gaps, resets = compute_counter_deltas([100, None, None, 130])
    assert gaps == 2
    assert resets == 0
    assert total_gap == 30.0

    # Edge case #2: pod restart counter reset [1000, 1050, 0, 15] -> 50 + 0 + 15 = 65
    total_reset, gaps2, resets2 = compute_counter_deltas([1000, 1050, 0, 15])
    assert gaps2 == 0
    assert resets2 == 1
    assert total_reset == 65.0


def test_detect_data_gaps_flags_null_series() -> None:
    flags = detect_data_gaps([{"name": "istio_requests_total", "values": [10, None, 20]}])
    assert "DATA_GAP" in flags


def test_compute_merchant_slis_surfaces_m1007_blackout() -> None:
    now = datetime(2026, 12, 3, 2, 0, tzinfo=UTC)
    metrics = [
        MetricSeries("M-1", "payments_requests_total", {"merchant": "M-1007", "outcome": "success"}, now, now, 0.0),
        MetricSeries("M-2", "payments_requests_total", {"merchant": "M-1007", "outcome": "error"}, now, now, 450.0),
        MetricSeries("M-3", "payments_requests_total", {"merchant": "M-1001", "outcome": "success"}, now, now, 1000.0),
    ]
    slis = compute_merchant_slis(metrics)
    by_id = {m["merchant_id"]: m for m in slis}
    assert by_id["M-1007"]["error_rate"] == 1.0
    assert by_id["M-1007"]["status"] == "CRITICAL"
    assert by_id["M-1001"]["status"] == "OK"


def test_low_traffic_route_suppressed() -> None:
    now = datetime(2026, 12, 3, 2, 0, tzinfo=UTC)
    obs = [
        RequestObservation("R-1", now, "/v1/payments/payout", "payments-api", "error", 1, False, False, 500),
        RequestObservation("R-2", now, "/v1/payments/payout", "payments-api", "success", 1, False, False, 40),
    ]
    assert is_low_traffic_suppressed(obs, min_requests=50) is True
    assert is_low_traffic_suppressed(obs, min_requests=2) is False


def test_scenario_m_exposes_merchant_and_data_quality_flags(tmp_path: Path) -> None:
    service.reset_store_for_tests(tmp_path / "slo_edge.db")
    client = TestClient(app)
    res = client.post("/api/scenarios/M/load")
    assert res.status_code == 200
    ind = res.json()["incident"]["indicator"]
    assert "DATA_GAP" in ind["data_quality_flags"]
    assert "COUNTER_RESET" in ind["data_quality_flags"]
    merchants = {m["merchant_id"]: m for m in ind["merchant_slis"]}
    assert "M-1007" in merchants
    assert merchants["M-1007"]["status"] == "CRITICAL"


def test_latency_p99_timeslices_and_openslo_export(tmp_path: Path) -> None:
    now = datetime(2026, 12, 3, 2, 0, tzinfo=UTC)
    buckets = [
        MetricSeries("B-1", "istio_request_duration_milliseconds_bucket", {"le": "100"}, now, now, 90.0),
        MetricSeries("B-2", "istio_request_duration_milliseconds_bucket", {"le": "1000"}, now, now, 100.0),
    ]
    assert compute_latency_p99(buckets, []) == 1000.0
    assert compute_timeslices_burn([999, 900], [1, 100], objective=0.999) > 0

    service.reset_store_for_tests(tmp_path / "slo_export.db")
    client = TestClient(app)
    r_oslo = client.get("/api/slo/export?format=openslo")
    assert r_oslo.status_code == 200
    assert "openslo/v1" in r_oslo.json()["yaml"]

    r_prom = client.get("/api/slo/export?format=prometheus")
    assert r_prom.status_code == 200
    assert "PrometheusRule" in r_prom.json()["yaml"]
