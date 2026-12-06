"""Unit and API tests for Keep-inspired alert deduplication & correlation."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from cha_bagan.core.alerts import AlertDeduplicator, AlertPayload, compute_fingerprint
from cha_bagan.main import app


def test_fingerprint_deterministic_across_label_order() -> None:
    fp1 = compute_fingerprint("payments-api", "High 5xx", {"env": "prod", "region": "us-east"})
    fp2 = compute_fingerprint("payments-api", "high 5xx", {"region": "us-east", "env": "prod"})
    assert fp1 == fp2


def test_deduplicator_merges_sources_and_upgrades_severity() -> None:
    t0 = datetime(2026, 12, 6, 12, 0, tzinfo=UTC)
    alerts = [
        AlertPayload(
            source="prometheus",
            service="payments-api",
            title="High 5xx error rate",
            severity="SEV-2",
            fired_at=t0,
        ),
        AlertPayload(
            source="loki",
            service="payments-api",
            title="High 5xx error rate",
            severity="SEV-1",
            fired_at=t0 + timedelta(seconds=45),
        ),
        AlertPayload(
            source="datadog",
            service="payments-api",
            title="High 5xx error rate",
            severity="SEV-3",
            fired_at=t0 + timedelta(seconds=90),
        ),
    ]

    dedup = AlertDeduplicator(window_seconds=300)
    groups, created, suppressed = dedup.ingest(alerts)

    assert len(groups) == 1
    assert created == 1
    assert suppressed == 2
    g = groups[0]
    assert g.count == 3
    assert g.suppressed_count == 2
    assert g.severity == "SEV-1"
    assert g.sources == ["prometheus", "loki", "datadog"]


def test_deduplicator_opens_new_group_outside_window() -> None:
    t0 = datetime(2026, 12, 6, 12, 0, tzinfo=UTC)
    dedup = AlertDeduplicator(window_seconds=60)
    groups, created, suppressed = dedup.ingest(
        [
            AlertPayload(service="ledger-service", title="DB timeout", fired_at=t0),
            AlertPayload(service="ledger-service", title="DB timeout", fired_at=t0 + timedelta(seconds=120)),
        ]
    )
    assert len(groups) == 2
    assert created == 2
    assert suppressed == 0


def test_alert_ingest_and_resolve_endpoints(tmp_path) -> None:
    from cha_bagan.api import service

    service.reset_store_for_tests(tmp_path / "alerts.db")
    client = TestClient(app)

    resp = client.post(
        "/api/alerts/ingest",
        json={
            "alerts": [
                {"source": "prometheus", "service": "payments-api", "title": "Burn rate > 14x", "severity": "SEV-1"},
                {"source": "loki", "service": "payments-api", "title": "Burn rate > 14x", "severity": "SEV-1"},
                {"source": "pagerduty", "service": "fx-rates-service", "title": "Latency p99 > 800ms", "severity": "SEV-2"},
            ]
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["ingested"] == 3
    assert data["created_groups"] == 2
    assert data["suppressed_duplicates"] == 1
    assert data["total_raw"] == 3
    assert data["total_groups"] == 2

    groups_resp = client.get("/api/alerts/groups")
    assert groups_resp.status_code == 200
    gid = groups_resp.json()["groups"][0]["group_id"]

    res_resp = client.post(f"/api/alerts/groups/{gid}/resolve", json={"actor": "operator"})
    assert res_resp.status_code == 200
    assert res_resp.json()["group"]["status"] == "resolved"
