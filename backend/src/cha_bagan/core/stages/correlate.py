"""Correlator (R9): groups failing CLIENT spans by callee, joins logs and metrics, records gaps.

Pure: telemetry is reached only through the injected TraceQuery and LogQuery ports. No service
name is hard-coded; callee identity comes from span attributes or the upstream cluster name.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field, replace
from datetime import timedelta
from typing import Literal

from cha_bagan.core.domain import (
    ConfigRevision,
    LogLine,
    MetricSeries,
    RequestObservation,
    TraceSpan,
    Window,
)
from cha_bagan.core.ports import LogQuery, TraceQuery

GapKind = Literal["missing_log", "missing_trace", "missing_metric", "gap_window"]
# Span attribute names that mean the same thing; the boundary maps the alias to the canonical name.
ATTRIBUTE_ALIASES: dict[str, str] = {"http.status_code": "http.response.status_code"}
STATUS_ATTR = "http.response.status_code"
FAILING_STATUS = "ERROR"
UNRESOLVED_CALLEE = "unresolved"
BUCKET_SECONDS = 60


@dataclass(frozen=True)
class Gap:
    """Evidence that could not be joined or observed, and why it matters."""

    kind: GapKind
    detail: str


@dataclass(frozen=True)
class ObservedSpan:
    """A span kept as evidence; orphan=True means its parent link is missing."""

    span: TraceSpan
    orphan: bool


@dataclass(frozen=True)
class CalleeGroup:
    """Client spans that target one callee, with their histograms and matched metrics."""

    callee: str
    status: Literal["failing", "ok"]
    span_ids: list[str]
    trace_ids: list[str]
    status_histogram: dict[str, int]
    response_flags_histogram: dict[str, int]
    metric_ids: list[str] = field(default_factory=list)
    metric_names: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class CorrelationBundle:
    """Everything the attribution stage may cite, plus what could not be joined."""

    window: Window
    failing_groups: dict[str, CalleeGroup]
    healthy_groups: dict[str, CalleeGroup]
    joined_logs: dict[str, list[LogLine]]
    trace_spans: dict[str, list[TraceSpan]]
    joined_metrics: list[str]
    orphans: list[ObservedSpan]
    gaps: list[Gap]
    metric_index: dict[str, MetricSeries] = field(default_factory=dict)

    def evidence_ids(self) -> set[str]:
        """Every span, log and metric id in the bundle (the ids an attribution may cite)."""
        ids: set[str] = set()
        for spans in self.trace_spans.values():
            ids.update(span.id for span in spans)
        for lines in self.joined_logs.values():
            ids.update(line.id for line in lines)
        for group in [*self.failing_groups.values(), *self.healthy_groups.values()]:
            ids.update(group.metric_ids)
        ids.update(observed.span.id for observed in self.orphans)
        return ids


def normalise_span(span: TraceSpan) -> TraceSpan:
    """Apply the attribute alias map at the boundary; the canonical key wins when both exist."""
    attributes = dict(span.attributes)
    for alias, canonical in ATTRIBUTE_ALIASES.items():
        if alias in attributes and canonical not in attributes:
            attributes[canonical] = attributes[alias]
        attributes.pop(alias, None)
    return replace(span, attributes=attributes)


def cluster_host(cluster: str) -> str | None:
    """Host part of an Envoy cluster name: outbound|<port>||<host>.<ns>.svc... -> <host>."""
    tail = cluster.split("|")[-1]
    host = tail.split(".")[0]
    return host or None


def callee_identity(span: TraceSpan) -> str | None:
    """Callee named by server.address, else by the upstream cluster; None when neither exists."""
    address = span.attributes.get("server.address")
    if isinstance(address, str) and address:
        return address
    cluster = span.attributes.get("upstream_cluster")
    if isinstance(cluster, str) and cluster.startswith("outbound|"):
        return cluster_host(cluster)
    return None


def _series_names(series: MetricSeries, callee: str) -> bool:
    """Exact identity match: a label value equals the callee, or is its outbound cluster name."""
    for value in series.labels.values():
        if value == callee:
            return True
        if value.startswith("outbound|") and cluster_host(value) == callee:
            return True
    return False


def _histogram(values: Iterable[str]) -> dict[str, int]:
    return dict(Counter(values))


def _group(
    callee: str,
    status: Literal["failing", "ok"],
    spans: Sequence[TraceSpan],
    metrics: Sequence[MetricSeries],
) -> CalleeGroup:
    matched = [m for m in metrics if _series_names(m, callee)]
    return CalleeGroup(
        callee=callee,
        status=status,
        span_ids=[s.id for s in spans],
        trace_ids=sorted({s.trace_id for s in spans}),
        status_histogram=_histogram(str(s.attributes.get(STATUS_ATTR, "unknown")) for s in spans),
        response_flags_histogram=_histogram(
            str(s.attributes.get("response_flags", "unknown")) for s in spans
        ),
        metric_ids=[m.id for m in matched],
        metric_names=sorted({m.name for m in matched}),
    )


def _client_spans_by_callee(spans: Iterable[TraceSpan]) -> dict[str, list[TraceSpan]]:
    grouped: dict[str, list[TraceSpan]] = {}
    for span in spans:
        if span.span_kind != "CLIENT":
            continue
        grouped.setdefault(callee_identity(span) or UNRESOLVED_CALLEE, []).append(span)
    return grouped


def _unbucketed_gaps(
    observations: Sequence[RequestObservation], window: Window
) -> list[Gap]:
    if not observations:
        return []
    stamps = sorted(obs.timestamp for obs in observations)
    gaps: list[Gap] = []
    step = timedelta(seconds=BUCKET_SECONDS)
    cursor = window.start
    index = 0
    while cursor < window.end:
        upper = min(cursor + step, window.end)
        has_data = False
        while index < len(stamps) and stamps[index] < upper:
            if stamps[index] >= cursor:
                has_data = True
            index += 1
        if not has_data:
            gaps.append(Gap("gap_window", f"no request observations in [{cursor:%H:%M:%S}, {upper:%H:%M:%S})"))
        cursor = upper
    return gaps


def correlate(
    window: Window,
    *,
    traces: TraceQuery,
    logs: LogQuery,
    metrics: Sequence[MetricSeries],
    observations: Sequence[RequestObservation] = (),
    changes: Sequence[ConfigRevision] = (),
    extra_log_services: Sequence[str] = (),
) -> CorrelationBundle:
    """Join failing client spans with logs, traces and metrics; record every failed join as a gap."""
    gaps: list[Gap] = []
    failing = [normalise_span(s) for s in traces.failing_client_spans(window)]
    orphan_spans = [normalise_span(s) for s in traces.orphans(window)]

    services = sorted(
        {s.service for s in failing} | {callee_identity(s) or "" for s in failing} | set(extra_log_services)
    )
    services = [name for name in services if name]
    seen_ids: set[str] = set()
    all_logs: list[LogLine] = []
    for service in services:
        for line in logs.query(service, window):
            if line.id not in seen_ids:
                seen_ids.add(line.id)
                all_logs.append(line)

    failing_trace_ids = {s.trace_id for s in failing}
    span_trace_by_request: dict[str, str] = {}
    for span in failing:
        request_id = span.attributes.get("x-request-id")
        if isinstance(request_id, str):
            span_trace_by_request[request_id] = span.trace_id

    def trace_of(line: LogLine) -> str | None:
        if line.trace_id:
            return line.trace_id
        return span_trace_by_request.get(line.request_id or "")

    line_trace = {line.id: trace_of(line) for line in all_logs}
    trace_spans: dict[str, list[TraceSpan]] = {}
    joined_logs: dict[str, list[LogLine]] = {}

    for trace_id in sorted(failing_trace_ids):
        fetched = [normalise_span(s) for s in traces.by_trace(trace_id)]
        known = {s.id for s in fetched}
        trace_spans[trace_id] = fetched + [s for s in failing if s.trace_id == trace_id and s.id not in known]
        joined = [line for line in all_logs if line_trace[line.id] == trace_id]
        joined_logs[trace_id] = joined
        if not joined:
            gaps.append(Gap("missing_log", f"failing trace {trace_id} has no log line to join"))

    healthy_trace_ids = sorted({tid for tid in line_trace.values() if tid} - failing_trace_ids)
    healthy_spans: list[TraceSpan] = []
    for trace_id in healthy_trace_ids:
        fetched = [normalise_span(s) for s in traces.by_trace(trace_id)]
        trace_spans[trace_id] = fetched
        joined_logs[trace_id] = [line for line in all_logs if line_trace[line.id] == trace_id]
        healthy_spans.extend(fetched)

    observed_errors = sum(1 for obs in observations if obs.outcome == "error")
    flagged_logs = [line for line in all_logs if line.response_flags not in (None, "-")]
    if not failing and (observed_errors or flagged_logs):
        unverifiable = ", ".join(sorted(c.id for c in changes)) or "none supplied"
        gaps.append(
            Gap(
                "missing_trace",
                f"{observed_errors or len(flagged_logs)} errors observed but no failing client span "
                f"is available; changes in window unverifiable: {unverifiable}",
            )
        )
    for trace_id in healthy_trace_ids:
        if not trace_spans[trace_id]:
            gaps.append(Gap("missing_trace", f"trace {trace_id} has log lines but no spans"))

    metrics_list = list(metrics)
    failing_groups = {
        callee: _group(callee, "failing", spans, metrics_list)
        for callee, spans in _client_spans_by_callee(failing).items()
    }
    healthy_groups = {
        callee: _group(callee, "ok", spans, metrics_list)
        for callee, spans in _client_spans_by_callee(healthy_spans).items()
    }
    for group in failing_groups.values():
        if not group.metric_ids:
            gaps.append(Gap("missing_metric", f"no metric series matches callee {group.callee!r}"))

    gaps.extend(_unbucketed_gaps(observations, window))
    joined_metric_names = sorted(
        {name for g in [*failing_groups.values(), *healthy_groups.values()] for name in g.metric_names}
    )
    orphans = [ObservedSpan(span=s, orphan=True) for s in orphan_spans if s.span_kind == "CLIENT"]
    return CorrelationBundle(
        window=window,
        failing_groups=failing_groups,
        healthy_groups=healthy_groups,
        joined_logs=joined_logs,
        trace_spans=trace_spans,
        joined_metrics=joined_metric_names,
        orphans=orphans,
        gaps=gaps,
        metric_index={m.id: m for g in [*failing_groups.values(), *healthy_groups.values()]
                      for m in metrics_list if m.id in g.metric_ids},
    )
