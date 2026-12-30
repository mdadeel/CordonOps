"""Attribution (R10): failure-mode classification, mechanism-first candidate ranking, decline path.

Pure. Recency never outranks mechanism: a revision is a candidate only if it touches the failing
callee's mechanism (pool, ejection, timeout, retries, rate limit) on the exact object name.
Timestamp proximity only breaks ties after mechanism and effectiveness are settled.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal

from cha_bagan.core.domain import (
    Attribution,
    ConfigRevision,
    LogLine,
    MetricSeries,
    TraceSpan,
    to_utc,
)
from cha_bagan.core.evidence import EvidenceRef
from cha_bagan.core.ports import Reasoning
from cha_bagan.core.stages.correlate import CalleeGroup, CorrelationBundle, cluster_host

FailureModeName = Literal[
    "pool_overflow",
    "host_ejection",
    "deadline_exceeded",
    "rate_limited",
    "genuine_upstream_error",
    "insufficient",
]
MECHANISM_BY_MODE: dict[str, str] = {
    "pool_overflow": "pool",
    "host_ejection": "ejection",
    "deadline_exceeded": "timeout",
    "rate_limited": "rate_limit",
}
MECHANISM_LABEL: dict[str, str] = {
    "pool": "connection pool",
    "ejection": "outlier ejection",
    "timeout": "timeout policy",
    "rate_limit": "rate limit",
    "retries": "retry policy",
}
# Field preference inside one mechanism when several fields of one object qualify. The
# distinguishing metric decides it: fail-fast queueing is the pending limit, and an active-request
# overflow points at http2MaxRequests (the maxConnections change in that commit is a red herring).
POOL_FIELD_ORDER: dict[str, tuple[str, ...]] = {
    "default": ("tcp.maxConnections", "http1MaxPendingRequests", "http2MaxRequests"),
    "active": ("http2MaxRequests", "tcp.maxConnections", "http1MaxPendingRequests"),
}
POOL_METRIC = "upstream_rq_pending_overflow"
ACTIVE_METRIC = "upstream_rq_active_overflow"
CX_METRIC = "upstream_cx_overflow"
EJECTION_METRIC = "outlier_detection_ejections_active"
TIMEOUT_METRIC = "upstream_rq_timeout"
RATE_METRIC = "local_rate_limited"
TIE_PRIORITY_MISSING = 99


@dataclass(frozen=True)
class FailureMode:
    """Failure mode of one callee group, the metric that distinguishes it, and a note."""

    mode: FailureModeName
    distinguishing_metric: str | None
    note: str


@dataclass(frozen=True)
class AttributionGroup:
    """A failing callee group, with its classified mode and the time the incident was seen."""

    callee: str
    mode: FailureMode
    incident_at: datetime


@dataclass(frozen=True)
class CandidateScore:
    """One revision scored against the failing groups."""

    revision: ConfigRevision
    callee: str
    mechanism: str | None
    mechanism_match: bool
    effective: bool
    field_priority: int
    age_seconds: float
    rank: int = 0
    ruled_out_reasons: list[str] = field(default_factory=list)


def _short_metric(name: str) -> str:
    """Canonical metric name without the Envoy stats prefix."""
    return name.split("envoy_cluster_")[-1]


def _metric_names(callee: str, metrics: Sequence[MetricSeries]) -> set[str]:
    names: set[str] = set()
    for series in metrics:
        if any(value == callee or (value.startswith("outbound|") and cluster_host(value) == callee)
               for value in series.labels.values()):
            names.add(_short_metric(series.name))
    return names


def _flags(group: CalleeGroup, logs: Sequence[LogLine]) -> dict[str, set[str]]:
    """Response flags by reporter: 'source' for CLIENT-side evidence, 'destination' for SERVER-side."""
    by_reporter: dict[str, set[str]] = {"source": set(), "destination": set()}
    for flag in group.response_flags_histogram:
        if flag not in ("unknown", "-"):
            by_reporter["source"].add(flag)
    for line in logs:
        if line.trace_id in group.trace_ids and line.response_flags not in (None, "-"):
            by_reporter.setdefault(line.reporter or "source", set()).add(line.response_flags or "")
    return by_reporter


def _status_code(span: TraceSpan) -> int | None:
    value = span.attributes.get("http.response.status_code")
    try:
        return int(str(value))
    except (TypeError, ValueError):
        return None


def classify_failure_mode(
    group: CalleeGroup,
    metrics: Sequence[MetricSeries],
    spans: Sequence[TraceSpan],
    *,
    logs: Sequence[LogLine] = (),
) -> FailureMode:
    """Map a failing callee group's flags and metrics to a failure mode.

    UO at the source reporter = pool overflow; UH = ejection; UT = deadline; RL or 429 with
    x-envoy-ratelimited = rate limited. 5xx at both reporters with no flag = genuine upstream error.
    """
    names = _metric_names(group.callee, metrics)
    flags = _flags(group, logs)
    source_flags = flags.get("source", set())
    notes: list[str] = []

    if "UO" in source_flags:
        if POOL_METRIC in names:
            metric = POOL_METRIC
            notes.append("upstream_rq_pending_overflow counts the 503s")
        elif ACTIVE_METRIC in names:
            metric = ACTIVE_METRIC
            notes.append("upstream_rq_active_overflow counts the 503s (http2 limit)")
        else:
            metric = None
            notes.append("UO observed but no pending or active overflow metric present")
        if CX_METRIC in names:
            notes.append("upstream_cx_overflow is the leading indicator")
        return FailureMode("pool_overflow", metric, "; ".join(notes))

    if "UH" in source_flags:
        metric = EJECTION_METRIC if EJECTION_METRIC in names else None
        return FailureMode("host_ejection", metric, "UH: host ejected by outlier detection")

    if "UT" in source_flags:
        metric = TIMEOUT_METRIC if TIMEOUT_METRIC in names else None
        return FailureMode("deadline_exceeded", metric, "UT: deadline exceeded")

    rate_limited = "RL" in source_flags or any(
        _status_code(s) == 429 and s.attributes.get("x-envoy-ratelimited") for s in spans
    )
    if rate_limited:
        metric = RATE_METRIC if RATE_METRIC in names else None
        return FailureMode("rate_limited", metric, "RL: shed by the local rate limiter (429)")

    by_trace = {s.trace_id: s for s in spans if s.span_kind == "CLIENT"}
    for span in spans:
        if span.span_kind != "SERVER":
            continue
        client = by_trace.get(span.trace_id)
        if client and (_status_code(client) or 0) >= 500 and (_status_code(span) or 0) >= 500:
            return FailureMode(
                "genuine_upstream_error",
                None,
                "5xx at both reporters with no response flag: the upstream itself is failing",
            )

    return FailureMode("insufficient", None, "no distinguishing evidence for a failure mode")


def _age_text(seconds: float) -> str:
    minutes = int(seconds // 60)
    if minutes < 120:
        return f"{minutes} min"
    return f"{minutes // 60} h"


def _mechanism_of(field_path: str) -> str | None:
    lowered = field_path.lower()
    if "outlierdetection" in lowered:
        return "ejection"
    if "connectionpool" in lowered or "maxconnections" in lowered or "maxpendingrequests" in lowered \
            or "maxrequests" in lowered:
        return "pool"
    if "timeout" in lowered:
        return "timeout"
    if "retr" in lowered:
        return "retries"
    if "ratelimit" in lowered or "rate_limit" in lowered or "tokens_per_fill" in lowered:
        return "rate_limit"
    return None


def _effective_time(revision: ConfigRevision) -> datetime:
    return to_utc(revision.synced_at or revision.merged_at or revision.committed_at)


def _field_priority(field_path: str, metric: str | None) -> int:
    order = POOL_FIELD_ORDER["active" if metric == ACTIVE_METRIC else "default"]
    for index, suffix in enumerate(order):
        if field_path.endswith(suffix):
            return index
    return TIE_PRIORITY_MISSING


def _mode_metric(groups: Sequence[AttributionGroup], callee: str) -> str | None:
    for group in groups:
        if group.callee == callee:
            return group.mode.distinguishing_metric
    return None


def rank_candidates(
    attribution_groups: Sequence[AttributionGroup],
    revisions: Sequence[ConfigRevision],
) -> list[CandidateScore]:
    """Score every revision against each failing group: mechanism, then effectiveness, then time."""
    scored: list[CandidateScore] = []
    for group in attribution_groups:
        mechanism = MECHANISM_BY_MODE.get(group.mode.mode)
        incident = to_utc(group.incident_at)
        for revision in revisions:
            rev_mech = _mechanism_of(revision.field)
            object_match = revision.object_name == group.callee
            mechanism_match = bool(
                object_match and mechanism is not None and rev_mech == mechanism
            )
            latest = [
                other for other in revisions
                if other.object_name == revision.object_name and other.field == revision.field
                and _effective_time(other) <= incident
            ]
            newest = max(latest, key=_effective_time, default=None)
            effective = (
                newest is not None and newest.id == revision.id
                and _effective_time(revision) <= incident
            )
            age = (incident - to_utc(revision.committed_at)).total_seconds()
            scored.append(
                CandidateScore(
                    revision=revision,
                    callee=group.callee,
                    mechanism=rev_mech,
                    mechanism_match=mechanism_match,
                    effective=effective,
                    field_priority=_field_priority(revision.field, _mode_metric(attribution_groups, group.callee)),
                    age_seconds=age,
                )
            )
    scored.sort(key=lambda c: (not c.mechanism_match, not c.effective, c.field_priority, abs(c.age_seconds)))
    ranked = [
        CandidateScore(
            revision=c.revision, callee=c.callee, mechanism=c.mechanism, mechanism_match=c.mechanism_match,
            effective=c.effective, field_priority=c.field_priority, age_seconds=c.age_seconds, rank=i + 1,
        )
        for i, c in enumerate(scored)
    ]
    return [_with_reasons(c, ranked) for c in ranked]


def _describe(candidate: CandidateScore) -> str:
    rev = candidate.revision
    return f"commit {rev.commit_sha} ({rev.id}, {_age_text(candidate.age_seconds)} ago)"


def _with_reasons(candidate: CandidateScore, ranked: Sequence[CandidateScore]) -> CandidateScore:
    reasons: list[str] = []
    for other in ranked:
        if other is candidate or other.revision.id == candidate.revision.id:
            continue
        label = MECHANISM_LABEL.get(other.mechanism or "", "failing mechanism")
        if other.revision.object_name != other.callee:
            reasons.append(
                f"{_describe(other)} touches {other.revision.object_name}, not {other.callee} "
                "— object mismatch"
            )
        elif not other.mechanism_match:
            reasons.append(
                f"{_describe(other)} does not touch {other.callee} {label} — mechanism mismatch"
            )
        elif not other.effective:
            reasons.append(
                f"{_describe(other)} is superseded by a later change to {other.revision.field} "
                "before the incident — not in force"
            )
        else:
            reasons.append(f"{_describe(other)} matches the mechanism but ranks lower")
    return CandidateScore(
        revision=candidate.revision, callee=candidate.callee, mechanism=candidate.mechanism,
        mechanism_match=candidate.mechanism_match, effective=candidate.effective,
        field_priority=candidate.field_priority, age_seconds=candidate.age_seconds, rank=candidate.rank,
        ruled_out_reasons=reasons,
    )


def authorship(revision: ConfigRevision) -> dict[str, object]:
    """Authorship fields kept distinct: author, merger, bot identity and signing."""
    bot = revision.author.endswith("[bot]") or revision.author.endswith("-bot")
    return {
        "author": revision.author,
        "merged_by": revision.merged_by,
        "is_bot": bot,
        "signed": revision.signed,
    }


_GAP_REASON: dict[str, str] = {
    "missing_log": "log evidence missing",
    "missing_trace": "span evidence missing",
    "missing_metric": "metric evidence missing",
    "gap_window": "telemetry gap in window",
}


def _evidence(bundle: CorrelationBundle, candidate: CandidateScore | None) -> list[EvidenceRef]:
    refs: list[EvidenceRef] = []
    captured = bundle.window.end
    for group in bundle.failing_groups.values():
        for mid in group.metric_ids:
            series = bundle.metric_index[mid]
            refs.append(EvidenceRef("metric", mid, f"{series.name}{dict(series.labels)}",
                                    {"value": series.value}, captured))
        for sid in group.span_ids:
            span = next(s for ts in bundle.trace_spans.values() for s in ts if s.id == sid)
            refs.append(EvidenceRef("span", sid, f"trace {span.trace_id} span {span.span_id}",
                                    {"status": span.status_code}, captured))
    for trace_id, lines in bundle.joined_logs.items():
        for line in lines:
            refs.append(EvidenceRef("log", line.id, f"logs trace_id={trace_id}",
                                    {"response_flags": line.response_flags, "reporter": line.reporter},
                                    captured))
    if candidate is not None and candidate.mechanism_match:
        rev = candidate.revision
        refs.append(EvidenceRef("revision", rev.id, f"config_revisions commit={rev.commit_sha}",
                                {"field": rev.field, "current": rev.current_value}, captured))
    return refs


def propose_attribution(
    bundle: CorrelationBundle,
    candidates: Sequence[CandidateScore],
    reasoning: Reasoning,
    *,
    mode: FailureMode | None = None,
) -> Attribution:
    """Attribute a cause, or decline with the reasons. Evidence cited by narrate must exist."""
    top = next((c for c in candidates if c.mechanism_match and c.effective), None)
    evidence = _evidence(bundle, top)
    has_metric = any(g.metric_ids for g in bundle.failing_groups.values())
    failing_traces = {tid for group in bundle.failing_groups.values() for tid in group.trace_ids}
    has_log = any(bundle.joined_logs.get(tid) for tid in failing_traces)
    has_span = any(g.span_ids for g in bundle.failing_groups.values())
    ruled_out = list(top.ruled_out_reasons) if top else [
        reason for c in candidates for reason in c.ruled_out_reasons
    ][:10]

    if top is None or not (has_metric and has_log and has_span):
        reasons = []
        if not has_metric:
            reasons.append("metric evidence missing")
        if not has_log:
            reasons.append("log evidence missing")
        if not has_span:
            reasons.append("span evidence missing")
        if top is None:
            reasons.append("no change candidate touches the failing callee's mechanism")
        reasons.extend(_GAP_REASON.get(g.kind, g.kind) for g in bundle.gaps if _GAP_REASON.get(g.kind))
        ordered = list(dict.fromkeys(reasons))
        if mode is not None and mode.mode == "insufficient":
            ordered.insert(0, mode.note)
        return Attribution(
            object_ref=None, field=None, previous_value=None, current_value=None, change_event=None,
            evidence=evidence, ruled_out=ruled_out, status="declined", decline_reasons=ordered,
            narrative="",
        )

    rev = top.revision
    context = {
        "callee": top.callee,
        "failure_mode": mode.mode if mode else None,
        "evidence_ids": sorted({ref.id for ref in evidence}),
        "change_event": rev.commit_sha,
        "gaps": [g.kind for g in bundle.gaps],
    }
    payload = reasoning.narrate(context)
    cited = payload.get("evidence_ids", [])
    if not isinstance(cited, (list, tuple, set, frozenset)):
        raise ValueError("narrative evidence_ids must be a list")
    known = bundle.evidence_ids() | {rev.id}
    unknown = sorted(str(eid) for eid in set(cited) - known)
    if unknown:
        raise ValueError(f"narrative cites evidence not in the bundle: {unknown}")
    text = str(payload.get("summary") or payload.get("narrative") or "")
    return Attribution(
        object_ref=f"{rev.object_kind}/{rev.object_name}",
        field=rev.field,
        previous_value=rev.previous_value,
        current_value=rev.current_value,
        change_event=rev.commit_sha,
        evidence=evidence,
        ruled_out=ruled_out,
        status="attributed",
        decline_reasons=(),
        narrative=text,
    )


