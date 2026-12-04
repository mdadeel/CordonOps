"""Correlator on scenario A (real joins) plus synthetic gap and trap cases."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime, timezone

import pytest
from helpers import CORRECTED

from cha_bagan.adapters.telemetry.fixture import (
    FixtureLogs,
    FixtureScenario,
    FixtureTraces,
)
from cha_bagan.core.domain import LogLine, MetricSeries, TraceSpan, Window
from cha_bagan.core.stages.correlate import (
    callee_identity,
    cluster_host,
    correlate,
    normalise_span,
)


@pytest.fixture(scope="module")
def scenario_a() -> FixtureScenario:
    return FixtureScenario.load(CORRECTED / "scenario-A.compact.json")


class NoLogs:
    def query(self, service: str, window: Window, flags: Sequence[str] | None = None) -> list[LogLine]:
        return []


class NoSpans:
    def by_trace(self, trace_id: str) -> list[TraceSpan]:
        return []

    def failing_client_spans(self, window: Window) -> list[TraceSpan]:
        return []

    def orphans(self, window: Window) -> list[TraceSpan]:
        return []


class StaticSpans:
    def __init__(self, spans: list[TraceSpan]) -> None:
        self._spans = spans

    def by_trace(self, trace_id: str) -> list[TraceSpan]:
        return [s for s in self._spans if s.trace_id == trace_id]

    def failing_client_spans(self, window: Window) -> list[TraceSpan]:
        return [s for s in self._spans if s.span_kind == "CLIENT" and s.status_code == "ERROR"]

    def orphans(self, window: Window) -> list[TraceSpan]:
        return []


def _span(**kw: object) -> TraceSpan:
    base: dict[str, object] = {
        "id": "SPN-X", "trace_id": "tr-x", "span_id": "x", "parent_span_id": "p",
        "service": "payments-api", "span_kind": "CLIENT", "status_code": "ERROR", "attributes": {},
    }
    base.update(kw)
    return TraceSpan(**base)  # type: ignore[arg-type]


def test_scenario_a_failing_client_span_resolves_ledger_with_uo_flag(scenario_a: FixtureScenario) -> None:
    bundle = correlate(
        scenario_a.window,
        traces=FixtureTraces(scenario_a),
        logs=FixtureLogs(scenario_a),
        metrics=scenario_a.metrics,
        observations=scenario_a.observations,
        changes=scenario_a.changes,
    )
    assert set(bundle.failing_groups) == {"ledger-service"}
    group = bundle.failing_groups["ledger-service"]
    assert group.status == "failing"
    assert group.span_ids == ["SPN-A3"]
    assert group.response_flags_histogram == {"UO": 1}
    assert group.status_histogram == {"503": 1}
    assert "envoy_cluster_upstream_rq_pending_overflow" in group.metric_names
    assert "MET-A4" in group.metric_ids


def test_scenario_a_joins_log_by_trace_id(scenario_a: FixtureScenario) -> None:
    bundle = correlate(
        scenario_a.window, traces=FixtureTraces(scenario_a), logs=FixtureLogs(scenario_a),
        metrics=scenario_a.metrics,
    )
    assert [line.id for line in bundle.joined_logs["tr-a01"]] == ["LOG-A1"]
    assert "tr-a01" in bundle.trace_spans
    assert "SPN-A3" in {s.id for s in bundle.trace_spans["tr-a01"]}


def test_scenario_a_healthy_trace_grouped_separately_and_orphan_flagged(scenario_a: FixtureScenario) -> None:
    bundle = correlate(
        scenario_a.window, traces=FixtureTraces(scenario_a), logs=FixtureLogs(scenario_a),
        metrics=scenario_a.metrics,
    )
    assert "ledger-service" in bundle.healthy_groups
    healthy = bundle.healthy_groups["ledger-service"]
    assert healthy.status == "ok"
    assert healthy.span_ids == ["SPN-A4"]
    assert healthy.status_histogram == {"200": 1}
    assert [line.id for line in bundle.joined_logs["tr-a03"]] == ["LOG-A3"]
    assert [o.span.id for o in bundle.orphans] == ["SPN-A4"]
    assert all(o.orphan for o in bundle.orphans)
    assert "SPN-A4" in bundle.evidence_ids()


def test_scenario_a_has_no_missing_log_or_metric_gaps(scenario_a: FixtureScenario) -> None:
    bundle = correlate(
        scenario_a.window, traces=FixtureTraces(scenario_a), logs=FixtureLogs(scenario_a),
        metrics=scenario_a.metrics, observations=scenario_a.observations,
    )
    assert [g for g in bundle.gaps if g.kind in ("missing_log", "missing_metric")] == []


def test_trace_without_logs_yields_missing_log_gap(scenario_a: FixtureScenario) -> None:
    bundle = correlate(
        scenario_a.window, traces=FixtureTraces(scenario_a), logs=NoLogs(), metrics=scenario_a.metrics,
    )
    gaps = [g for g in bundle.gaps if g.kind == "missing_log"]
    assert gaps and "tr-a01" in gaps[0].detail
    assert bundle.joined_logs["tr-a01"] == []


def test_empty_spans_with_errors_yields_missing_trace_listing_changes(scenario_a: FixtureScenario) -> None:
    bundle = correlate(
        scenario_a.window,
        traces=NoSpans(),
        logs=FixtureLogs(scenario_a),
        metrics=scenario_a.metrics,
        observations=scenario_a.observations,
        changes=scenario_a.changes,
    )
    assert not bundle.failing_groups
    missing = [g for g in bundle.gaps if g.kind == "missing_trace"]
    assert missing, "errors without failing spans must be a gap"
    listed = " ".join(g.detail for g in missing)
    for change in scenario_a.changes:
        assert change.id in listed
    assert "unverifiable" in listed


def test_fx_rates_cache_never_matches_fx_rates_service_metrics() -> None:
    cache_span = _span(id="SPN-C", trace_id="tr-c", attributes={"server.address": "fx-rates-cache",
                                                              "http.status_code": 503,
                                                              "response_flags": "UO"})
    service_metric = MetricSeries(
        id="MET-SVC", name="envoy_cluster_upstream_rq_pending_overflow",
        labels={"cluster": "outbound|8080||fx-rates-service.payments.svc.cluster.local"},
        window_start=datetime(2026, 12, 2, 20, tzinfo=timezone.utc),
        window_end=datetime(2026, 12, 2, 20, 5, tzinfo=timezone.utc),
        value=10.0,
    )
    window = Window(datetime(2026, 12, 2, 20, tzinfo=timezone.utc),
                    datetime(2026, 12, 2, 20, 5, tzinfo=timezone.utc))
    bundle = correlate(window, traces=StaticSpans([cache_span]), logs=NoLogs(), metrics=[service_metric])
    group = bundle.failing_groups["fx-rates-cache"]
    assert group.metric_ids == []
    assert any(g.kind == "missing_metric" and "fx-rates-cache" in g.detail for g in bundle.gaps)


def test_alias_attribute_normalised_and_counted_by_exact_string() -> None:
    span = _span(attributes={"http.status_code": 503, "server.address": "ledger-service"})
    normalised = normalise_span(span)
    assert normalised.attributes["http.response.status_code"] == 503
    assert "http.status_code" not in normalised.attributes


def test_cluster_host_and_callee_identity() -> None:
    assert cluster_host("outbound|8080||ledger-service.payments.svc.cluster.local") == "ledger-service"
    assert callee_identity(_span(attributes={"upstream_cluster": "outbound|80||kyc-service.x.svc"})) == "kyc-service"
    assert callee_identity(_span(attributes={})) is None


def test_request_id_fallback_joins_log_without_trace_id() -> None:
    span = _span(id="SPN-R", trace_id="tr-r", attributes={"server.address": "ledger-service",
                                                         "x-request-id": "req-77"})

    class OneLog:
        def query(self, service: str, window: Window, flags: Sequence[str] | None = None) -> list[LogLine]:
            return [LogLine(id="LOG-R", timestamp=datetime(2026, 12, 2, 20, tzinfo=timezone.utc),
                            service=service, level="warn", message="m", trace_id=None,
                            request_id="req-77")]

    window = Window(datetime(2026, 12, 2, 20, tzinfo=timezone.utc),
                    datetime(2026, 12, 2, 21, tzinfo=timezone.utc))
    bundle = correlate(window, traces=StaticSpans([span]), logs=OneLog(), metrics=[])
    assert [line.id for line in bundle.joined_logs["tr-r"]] == ["LOG-R"]
