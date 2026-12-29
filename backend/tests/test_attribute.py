"""Attribution: failure modes, mechanism-first ranking, decline path, noise traps."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

import pytest
from helpers import CORRECTED

from cha_bagan.adapters.telemetry.fixture import FixtureLogs, FixtureScenario, FixtureTraces
from cha_bagan.core.domain import ConfigRevision, LogLine, MetricSeries, TraceSpan, Window
from cha_bagan.core.stages.attribute import (
    AttributionGroup,
    FailureMode,
    authorship,
    classify_failure_mode,
    propose_attribution,
    rank_candidates,
)
from cha_bagan.core.stages.correlate import CalleeGroup, correlate

INCIDENT = datetime(2026, 12, 2, 20, 1, tzinfo=UTC)  # 02:01 +06:00


class StubReasoning:
    """Reasoning port stub: cites every evidence id it was offered."""

    def __init__(self, cite: Sequence[str] | None = None) -> None:
        self.cite = cite
        self.context: dict[str, object] = {}

    def classify_failure_mode(self, logs, spans):  # type: ignore[no-untyped-def]
        return {}

    def assess_change_intent(self, revision_context):  # type: ignore[no-untyped-def]
        return {}

    def attribute_trace_owner(self, span_graph):  # type: ignore[no-untyped-def]
        return {}

    def narrate(self, incident_context):  # type: ignore[no-untyped-def]
        self.context = dict(incident_context)
        return {
            "narrative": "pool overflow at ledger-service after a connection cut",
            "evidence_ids": list(self.cite) if self.cite is not None else list(incident_context["evidence_ids"]),
        }


@pytest.fixture(scope="module")
def scenario_a() -> FixtureScenario:
    return FixtureScenario.load(CORRECTED / "scenario-A.compact.json")


def _revision(**kw: object) -> ConfigRevision:
    base: dict[str, object] = {
        "id": "CFG-X", "repository": "infra/mesh", "path": "destinationrules/x.yaml",
        "object_kind": "DestinationRule", "object_name": "ledger-service",
        "field": "trafficPolicy.connectionPool.tcp.maxConnections", "previous_value": "200",
        "current_value": "20", "commit_sha": "abc1234", "author": "dev@kolapata.example",
        "committed_at": INCIDENT - timedelta(hours=3), "message": "m", "is_emergency": False,
        "synced_at": INCIDENT - timedelta(hours=3) + timedelta(minutes=1),
    }
    base.update(kw)
    return ConfigRevision(**base)  # type: ignore[arg-type]


def _pool_group(callee: str = "ledger-service") -> CalleeGroup:
    return CalleeGroup(
        callee=callee, status="failing", span_ids=["SPN-P"], trace_ids=["tr-p"],
        status_histogram={"503": 1}, response_flags_histogram={"UO": 1},
        metric_ids=["MET-P"], metric_names=["envoy_cluster_upstream_rq_pending_overflow"],
    )


def _series(name: str, callee: str) -> MetricSeries:
    return MetricSeries(
        id=f"MET-{name}", name=name,
        labels={"cluster": f"outbound|8080||{callee}.payments.svc.cluster.local"},
        window_start=INCIDENT - timedelta(minutes=5), window_end=INCIDENT, value=1.0,
    )


def test_scenario_a_classifies_pool_overflow_with_distinguishing_metric(scenario_a: FixtureScenario) -> None:
    bundle = correlate(scenario_a.window, traces=FixtureTraces(scenario_a), logs=FixtureLogs(scenario_a),
                       metrics=scenario_a.metrics, observations=scenario_a.observations)
    group = bundle.failing_groups["ledger-service"]
    spans = [s for spans_ in bundle.trace_spans.values() for s in spans_]
    logs = [line for lines in bundle.joined_logs.values() for line in lines]
    mode = classify_failure_mode(group, scenario_a.metrics, spans, logs=logs)
    assert mode.mode == "pool_overflow"
    assert mode.distinguishing_metric == "upstream_rq_pending_overflow"
    assert "upstream_cx_overflow is the leading indicator" in mode.note


def test_scenario_a_attributes_ledger_pool_cut_with_evidence_and_ruled_out(scenario_a: FixtureScenario) -> None:
    bundle = correlate(scenario_a.window, traces=FixtureTraces(scenario_a), logs=FixtureLogs(scenario_a),
                       metrics=scenario_a.metrics, observations=scenario_a.observations)
    group = bundle.failing_groups["ledger-service"]
    spans = [s for spans_ in bundle.trace_spans.values() for s in spans_]
    logs = [line for lines in bundle.joined_logs.values() for line in lines]
    mode = classify_failure_mode(group, scenario_a.metrics, spans, logs=logs)
    attribution_group = AttributionGroup("ledger-service", mode, incident_at=scenario_a.window.end)
    candidates = rank_candidates([attribution_group], scenario_a.changes)
    assert candidates[0].revision.id == "CFG-014"
    assert candidates[0].rank == 1 and candidates[0].mechanism_match and candidates[0].effective

    result = propose_attribution(bundle, candidates, StubReasoning(), mode=mode)
    assert result.status == "attributed"
    assert result.object_ref == "DestinationRule/ledger-service"
    assert result.field == "trafficPolicy.connectionPool.tcp.maxConnections"
    assert (result.previous_value, result.current_value) == ("200", "20")
    assert result.change_event == "a41f9c2"
    assert {ref.kind for ref in result.evidence} >= {"metric", "log", "span"}
    assert any("CFG-009" in reason for reason in result.ruled_out)
    assert result.narrative.startswith("pool overflow")


def test_p_style_empty_bundle_declines_without_guessing(scenario_a: FixtureScenario) -> None:
    class NoSpans:
        def by_trace(self, trace_id: str) -> list[TraceSpan]:
            return []

        def failing_client_spans(self, window: Window) -> list[TraceSpan]:
            return []

        def orphans(self, window: Window) -> list[TraceSpan]:
            return []

    class NoLogs:
        def query(self, service: str, window: Window, flags: Sequence[str] | None = None) -> list[LogLine]:
            return []

    bundle = correlate(scenario_a.window, traces=NoSpans(), logs=NoLogs(), metrics=[],
                       observations=scenario_a.observations, changes=scenario_a.changes)
    candidates = rank_candidates([], scenario_a.changes)
    result = propose_attribution(bundle, candidates, StubReasoning())
    assert result.status == "declined"
    assert result.object_ref is None and result.change_event is None
    assert len(result.decline_reasons) >= 2
    assert "span evidence missing" in result.decline_reasons
    assert "metric evidence missing" in result.decline_reasons


def test_innocent_recent_commit_loses_to_mechanism_matching_older_cut() -> None:
    """J-style: a 3 h pool cut binds at peak; a commit 5 min ago touches an unrelated field."""
    pool_cut = _revision(id="CFG-J1", commit_sha="j1pool0")
    innocent = _revision(
        id="CFG-J2", commit_sha="j2news0", field="trafficPolicy.loadBalancer.simple",
        previous_value="ROUND_ROBIN", current_value="LEAST_CONN",
        committed_at=INCIDENT - timedelta(minutes=5), synced_at=INCIDENT - timedelta(minutes=4),
    )
    mode = FailureMode("pool_overflow", "upstream_rq_pending_overflow", "UO at source")
    candidates = rank_candidates([AttributionGroup("ledger-service", mode, INCIDENT)], [innocent, pool_cut])
    assert candidates[0].revision.id == "CFG-J1"
    assert any("j2news0" in reason and "5 min ago" in reason and "mechanism mismatch" in reason
               for reason in candidates[0].ruled_out_reasons)


def test_object_mismatch_is_named_when_a_rival_touches_another_service() -> None:
    rival = _revision(id="CFG-RIVAL", object_name="fx-rates-service", commit_sha="rival00")
    own = _revision(id="CFG-OWN", commit_sha="own0000", committed_at=INCIDENT - timedelta(minutes=2),
                    synced_at=INCIDENT - timedelta(minutes=2))
    mode = FailureMode("pool_overflow", "upstream_rq_pending_overflow", "UO")
    candidates = rank_candidates([AttributionGroup("ledger-service", mode, INCIDENT)], [rival, own])
    assert candidates[0].revision.id == "CFG-OWN"
    assert any("rival00" in r and "object mismatch" in r for r in candidates[0].ruled_out_reasons)


def test_superseded_revision_is_not_in_force() -> None:
    older = _revision(id="CFG-OLD", commit_sha="old0000", current_value="200", previous_value="100",
                      committed_at=INCIDENT - timedelta(days=4), synced_at=INCIDENT - timedelta(days=4))
    newer = _revision(id="CFG-NEW", commit_sha="new0000", current_value="20", previous_value="200",
                      committed_at=INCIDENT - timedelta(minutes=6), synced_at=INCIDENT - timedelta(minutes=5))
    mode = FailureMode("pool_overflow", "upstream_rq_pending_overflow", "UO")
    candidates = rank_candidates([AttributionGroup("ledger-service", mode, INCIDENT)], [older, newer])
    assert candidates[0].revision.id == "CFG-NEW"
    old = next(c for c in candidates if c.revision.id == "CFG-OLD")
    assert old.mechanism_match and not old.effective


def test_fx_rates_cache_never_attributes_to_fx_rates_service() -> None:
    service_cut = _revision(id="CFG-FX", object_name="fx-rates-service", commit_sha="fx00000")
    mode = FailureMode("pool_overflow", "upstream_rq_pending_overflow", "UO")
    candidates = rank_candidates([AttributionGroup("fx-rates-cache", mode, INCIDENT)], [service_cut])
    assert not candidates[0].mechanism_match
    assert candidates[0].revision.object_name != candidates[0].callee
    bundle = correlate(
        Window(INCIDENT - timedelta(minutes=5), INCIDENT), traces=_StaticTraces([]), logs=_NoLogs(),
        metrics=[_series("envoy_cluster_upstream_rq_pending_overflow", "fx-rates-cache")],
    )
    result = propose_attribution(bundle, candidates, StubReasoning())
    assert result.status == "declined"
    assert result.object_ref is None


def test_genuine_upstream_error_declines_scenario_b_canary() -> None:
    scenario = FixtureScenario.load(CORRECTED / "scenario-B.compact.json")
    bundle = correlate(scenario.window, traces=FixtureTraces(scenario), logs=FixtureLogs(scenario),
                       metrics=scenario.metrics, changes=scenario.changes)
    group = bundle.failing_groups["ledger-service"]
    spans = [s for spans_ in bundle.trace_spans.values() for s in spans_]
    mode = classify_failure_mode(group, scenario.metrics, spans)
    assert mode.mode == "genuine_upstream_error"
    candidates = rank_candidates([AttributionGroup("ledger-service", mode, scenario.window.end)], scenario.changes)
    result = propose_attribution(bundle, candidates, StubReasoning(), mode=mode)
    assert result.status == "declined"
    assert result.object_ref is None
    assert result.change_event is None


def test_failure_mode_rules_on_flags() -> None:
    def group(flags: dict[str, int]) -> CalleeGroup:
        return CalleeGroup(callee="ledger-service", status="failing", span_ids=["S"], trace_ids=["t"],
                           status_histogram={}, response_flags_histogram=flags)

    def client(status: int) -> TraceSpan:
        return TraceSpan("C", "t", "c", "p", "payments-api", "CLIENT", "ERROR",
                         {"http.response.status_code": status})

    def server(status: int) -> TraceSpan:
        return TraceSpan("S2", "t", "s", "c", "ledger-service", "SERVER", "ERROR",
                         {"http.response.status_code": status})

    assert classify_failure_mode(group({"UH": 1}), [], []).mode == "host_ejection"
    assert classify_failure_mode(group({"UT": 1}), [], []).mode == "deadline_exceeded"
    assert classify_failure_mode(group({"RL": 1}), [], []).mode == "rate_limited"
    assert classify_failure_mode(group({"-": 2}), [], [client(503), server(503)]).mode == "genuine_upstream_error"
    assert classify_failure_mode(group({"-": 2}), [], [client(503)]).mode == "insufficient"


def test_narrative_citing_unknown_evidence_is_rejected(scenario_a: FixtureScenario) -> None:
    bundle = correlate(scenario_a.window, traces=FixtureTraces(scenario_a), logs=FixtureLogs(scenario_a),
                       metrics=scenario_a.metrics, observations=scenario_a.observations)
    mode = FailureMode("pool_overflow", "upstream_rq_pending_overflow", "UO")
    candidates = rank_candidates([AttributionGroup("ledger-service", mode, scenario_a.window.end)], scenario_a.changes)
    with pytest.raises(ValueError, match="SPN-Z7"):
        propose_attribution(bundle, candidates, StubReasoning(cite=["SPN-Z7"]), mode=mode)


def test_narrative_with_non_list_evidence_ids_is_rejected(scenario_a: FixtureScenario) -> None:
    class StringCitingReasoning(StubReasoning):
        def narrate(self, incident_context):  # type: ignore[no-untyped-def]
            return {"narrative": "x", "evidence_ids": "SPN-A3"}

    bundle = correlate(scenario_a.window, traces=FixtureTraces(scenario_a), logs=FixtureLogs(scenario_a),
                       metrics=scenario_a.metrics, observations=scenario_a.observations)
    mode = FailureMode("pool_overflow", "upstream_rq_pending_overflow", "UO")
    candidates = rank_candidates([AttributionGroup("ledger-service", mode, scenario_a.window.end)], scenario_a.changes)
    with pytest.raises(ValueError, match="must be a list"):
        propose_attribution(bundle, candidates, StringCitingReasoning(), mode=mode)


def test_attributed_requires_log_evidence(scenario_a: FixtureScenario) -> None:
    bundle = correlate(scenario_a.window, traces=FixtureTraces(scenario_a), logs=_NoLogs(),
                       metrics=scenario_a.metrics)
    mode = FailureMode("pool_overflow", "upstream_rq_pending_overflow", "UO")
    candidates = rank_candidates([AttributionGroup("ledger-service", mode, scenario_a.window.end)], scenario_a.changes)
    result = propose_attribution(bundle, candidates, StubReasoning(), mode=mode)
    assert result.status == "declined"
    assert "log evidence missing" in result.decline_reasons


def test_authorship_fields_stay_distinct() -> None:
    rev = _revision(author="release-bot[bot]", merged_by="farhana.akter", signed=False)
    info = authorship(rev)
    assert info == {"author": "release-bot[bot]", "merged_by": "farhana.akter", "is_bot": True, "signed": False}
    assert info["author"] != info["merged_by"]


class _StaticTraces:
    def __init__(self, spans: list[TraceSpan]) -> None:
        self._spans = spans

    def by_trace(self, trace_id: str) -> list[TraceSpan]:
        return [s for s in self._spans if s.trace_id == trace_id]

    def failing_client_spans(self, window: Window) -> list[TraceSpan]:
        return [s for s in self._spans if s.span_kind == "CLIENT" and s.status_code == "ERROR"]

    def orphans(self, window: Window) -> list[TraceSpan]:
        return []


class _NoLogs:
    def query(self, service: str, window: Window, flags: Sequence[str] | None = None) -> list[LogLine]:
        return []
