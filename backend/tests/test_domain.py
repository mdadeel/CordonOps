"""Domain records built from real fixture rows; UTC normalisation; derived ids."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

import pytest
from helpers import load_scenario

from cha_bagan.core.domain import (
    Attribution,
    ConfigRevision,
    HistoryEvent,
    IndicatorReport,
    LogLine,
    MetricSeries,
    RequestObservation,
    Slo,
    TraceSpan,
    from_fixture_row,
    to_utc,
)
from cha_bagan.core.evidence import EvidenceRef

PLUS_SIX = timezone(timedelta(hours=6))


def _window(data: dict) -> tuple[datetime, datetime]:
    return (
        datetime.fromisoformat(data["window"]["start"]),
        datetime.fromisoformat(data["window"]["end"]),
    )


def test_first_row_of_scenario_a_builds_request_observation() -> None:
    data = load_scenario("A")
    start, _ = _window(data)
    obs_table = data["request_observations"]
    obs = from_fixture_row(obs_table["columns"], obs_table["rows"][0], 1, start)
    assert isinstance(obs, RequestObservation)
    assert obs.id == "REQ-00001"
    assert obs.route == "/v1/payments/charge"
    assert obs.service == "payments-api"
    assert obs.outcome == "success"
    assert obs.attempt_number == 1 and obs.is_canary is False and obs.mesh_rejected is False
    assert obs.timestamp == datetime(2026, 12, 2, 20, 0, 0, tzinfo=UTC)  # 02:00+06:00 in UTC


def test_offset_timestamp_is_window_start_plus_seconds() -> None:
    data = load_scenario("A")
    start, _ = _window(data)
    columns = data["request_observations"]["columns"]
    row = [42, "/v1/payments/charge", "payments-api", "error", 2, True, False, 900]
    obs = from_fixture_row(columns, row, 7, start)
    assert obs.id == "REQ-00007"
    assert obs.timestamp == datetime(2026, 12, 2, 20, 0, 42, tzinfo=UTC)
    assert obs.attempt_number == 2 and obs.is_canary


def test_plus_six_converts_to_utc() -> None:
    local = datetime(2026, 12, 3, 2, 0, tzinfo=PLUS_SIX)
    assert to_utc(local) == datetime(2026, 12, 2, 20, 0, tzinfo=UTC)
    assert to_utc(local).utcoffset() == timedelta(0)


def test_naive_datetime_is_rejected() -> None:
    with pytest.raises(ValueError, match="naive datetime"):
        to_utc(datetime(2026, 12, 3, 2, 0))  # noqa: DTZ001 - naive on purpose


def test_every_record_constructs_from_scenario_a() -> None:
    data = load_scenario("A")
    start, end = _window(data)
    metric = data["metric_series"][0]
    log = data["log_lines"][0]
    span = data["trace_spans"][0]
    rev = next(r for r in data["config_revisions"] if r["id"] == "CFG-014")  # the commit under test

    series = MetricSeries(
        id=metric["id"],
        name=metric["name"],
        labels=metric["labels"],
        window_start=datetime.fromisoformat(metric["window_start"]),
        window_end=datetime.fromisoformat(metric["window_end"]),
        value=float(metric["value"]),
    )
    assert series.value == 30000.0

    line = LogLine(
        id=log["id"],
        timestamp=datetime.fromisoformat(log["timestamp"]),
        service=log["service"],
        level=log["level"],
        message=log["message"],
        trace_id=log["trace_id"],
        response_flags=log["response_flags"],
        upstream_cluster=log["upstream_cluster"],
        request_id=log["request_id"],
        reporter=log["reporter"],
    )
    assert line.response_flags == "UO" and line.reporter == "source"

    trace = TraceSpan(
        id=span["id"],
        trace_id=span["trace_id"],
        span_id=span["span_id"],
        parent_span_id=span["parent_span_id"],
        service=span["service"],
        span_kind=span["span_kind"],
        status_code=span["status_code"],
        attributes=span["attributes"],
    )
    assert trace.parent_span_id is None and trace.span_kind == "SERVER"

    revision = ConfigRevision(
        id=rev["id"],
        repository=rev["repository"],
        path=rev["path"],
        object_kind=rev["object_kind"],
        object_name=rev["object_name"],
        field=rev["field"],
        previous_value=rev["previous_value"],
        current_value=rev["current_value"],
        commit_sha=rev["commit_sha"],
        author=rev["author"],
        committed_at=datetime.fromisoformat(rev["committed_at"]),
        message=rev["message"],
        is_emergency=rev["is_emergency"],
        merged_at=datetime.fromisoformat(rev["merged_at"]),
        synced_at=datetime.fromisoformat(rev["synced_at"]),
    )
    assert (revision.previous_value, revision.current_value) == ("200", "20")
    assert revision.source == "git" and revision.merged_by is None

    slo = Slo(
        service="payments-api",
        objective=0.999,
        window_days=30,
        exclusions=("canary-route", "mesh-local-rate-limit", "retried-attempt"),
        budgeting_method="occurrences",
    )
    report = IndicatorReport(
        service="payments-api",
        window_start=start,
        window_end=end,
        raw_error_rate=0.142,
        user_visible_error_rate=0.142,
        user_visible_requests=30000,
        user_visible_errors=4260,
        excluded={"canary-route": 0},
        without_each_exclusion={"canary-route": 0.142},
        burn_rate=142.0,
        long_window_burn=None,
        short_window_burn=142.0,
        tier=1,
        page=True,
    )
    ref = EvidenceRef(
        kind="metric",
        id=metric["id"],
        query="http_requests_errors_total{service='payments-api'}",
        snapshot={"value": 4260},
        captured_at=datetime(2026, 12, 3, 20, 5, tzinfo=UTC),
    )
    attribution = Attribution(
        object_ref="DestinationRule/ledger-service",
        field="trafficPolicy.connectionPool.tcp.maxConnections",
        previous_value="200",
        current_value="20",
        change_event="a41f9c2",
        evidence=[ref],
        ruled_out=["CFG-009 (commit 7c21e0b) does not touch the constrained pool"],
        status="attributed",
    )
    event = HistoryEvent(
        id="HIST-1",
        entity_id="INC-A",
        event_type="cause_attributed",
        actor="rules",
        timestamp=datetime(2026, 12, 3, 20, 6, tzinfo=UTC),
        note="attributed",
        before=None,
        after={"status": "ATTRIBUTED"},
    )
    assert report.page and slo.objective == 0.999
    assert attribution.status == "attributed" and event.event_type == "cause_attributed"


def test_frozen_records_reject_mutation() -> None:
    obs = RequestObservation(
        id="REQ-00001",
        timestamp=datetime(2026, 12, 2, 20, tzinfo=UTC),
        route="/x",
        service="payments-api",
        outcome="success",
        attempt_number=1,
        is_canary=False,
        mesh_rejected=False,
        latency_ms=10,
    )
    with pytest.raises(AttributeError):
        obs.outcome = "error"  # type: ignore[misc]


@pytest.mark.parametrize(
    ("factory", "message"),
    [
        (lambda: TraceSpan("S", "t", "s", None, "svc", "PRODUCER", "OK"), "span_kind"),
        (lambda: HistoryEvent("H", "E", "made_up", "a", datetime.now(UTC), "n"), "event type"),
        (
            lambda: ConfigRevision(
                "C", "r", "p", "k", "n", "f", "1", "2", "sha", "a",
                datetime.now(UTC), "m", False, source="slack",
            ),
            "source",
        ),
    ],
)
def test_invalid_enum_values_rejected(factory: object, message: str) -> None:
    with pytest.raises(ValueError, match=message):
        factory()  # type: ignore[operator]
