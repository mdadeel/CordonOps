"""Fixture adapters: implement the query ports by replaying a compact scenario file.

The fixture format is fixed (see fixtures/ docs). Span rows carry no timestamps, so the trace
adapter returns every span in the scenario regardless of the window it is asked for.
"""

from __future__ import annotations

import itertools
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

from cha_bagan.core.domain import (
    ConfigRevision,
    LogLine,
    MetricSeries,
    RequestObservation,
    TraceSpan,
    Window,
    from_fixture_row,
    to_utc,
)


def _ts(text: str) -> datetime:
    return to_utc(datetime.fromisoformat(text))


@dataclass
class FixtureScenario:
    """A loaded compact scenario, with typed records built from its rows."""

    letter: str
    raw: dict[str, Any]
    window: Window
    observations: list[RequestObservation] = field(default_factory=list)
    metrics: list[MetricSeries] = field(default_factory=list)
    logs: list[LogLine] = field(default_factory=list)
    spans: list[TraceSpan] = field(default_factory=list)
    changes: list[ConfigRevision] = field(default_factory=list)

    @classmethod
    def load(cls, path: Path | str) -> FixtureScenario:
        """Read a compact fixture file and build every record it contains."""
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
        window = Window(_ts(raw["window"]["start"]), _ts(raw["window"]["end"]))
        if "request_observations" not in raw:
            return cls._load_advanced(raw, window)
        table = raw["request_observations"]
        observations = [
            from_fixture_row(table["columns"], row, n, window.start)
            for n, row in enumerate(table["rows"], start=1)
        ]
        metrics = [
            MetricSeries(
                id=m["id"],
                name=m["name"],
                labels=dict(m["labels"]),
                window_start=_ts(m["window_start"]),
                window_end=_ts(m["window_end"]),
                value=float(m["value"]),
            )
            for m in raw["metric_series"]
        ]
        logs = [
            LogLine(
                id=entry["id"],
                timestamp=_ts(entry["timestamp"]),
                service=entry["service"],
                level=entry["level"],
                message=entry["message"],
                trace_id=entry.get("trace_id"),
                response_flags=entry.get("response_flags"),
                upstream_cluster=entry.get("upstream_cluster"),
                request_id=entry.get("request_id"),
                reporter=entry.get("reporter"),
            )
            for entry in raw["log_lines"]
        ]
        spans = [
            TraceSpan(
                id=s["id"],
                trace_id=s["trace_id"],
                span_id=s["span_id"],
                parent_span_id=s.get("parent_span_id"),
                service=s["service"],
                span_kind=s["span_kind"],
                status_code=s["status_code"],
                attributes=dict(s.get("attributes", {})),
            )
            for s in raw["trace_spans"]
        ]
        changes = [_revision(r) for r in raw["config_revisions"]]
        letter = str(raw.get("scenario", "?"))
        return cls(letter, raw, window, observations, metrics, logs, spans, changes)

    @classmethod
    def _load_advanced(cls, raw: dict[str, Any], window: Window) -> FixtureScenario:
        """Load Part II advanced scenarios (I–Q) with cumulative counters, OTLP logs/traces, and change_events."""
        from datetime import UTC

        def _otlp_attrs(attrs: list[dict[str, Any]]) -> dict[str, str]:
            out: dict[str, str] = {}
            for item in attrs:
                val = item.get("value") or {}
                out[str(item.get("key", ""))] = str(
                    val.get("stringValue", val.get("intValue", val.get("boolValue", "")))
                )
            return out

        metrics: list[MetricSeries] = []
        observations: list[RequestObservation] = []
        obs_idx = 0

        edge_totals: list[tuple[dict[str, str], float]] = []
        for idx, c in enumerate(raw.get("counters", []), start=1):
            vals = c.get("values") or []
            labels = {str(k): str(v) for k, v in (c.get("labels") or {}).items()}
            is_gauge = c.get("type") == "gauge"
            if is_gauge:
                non_null = [v for v in vals if v is not None]
                total = float(non_null[-1]) if non_null else 0.0
                delta_5m = total
            else:
                total = 0.0
                prev: float | None = None
                for v in vals:
                    if v is None:
                        continue
                    cur = float(v)
                    if prev is not None:
                        total += cur - prev if cur >= prev else cur
                    prev = cur
                recent = [float(v) for v in vals[-6:] if v is not None]
                delta_5m = 0.0
                for a, b in itertools.pairwise(recent):
                    delta_5m += b - a if b >= a else b
            metrics.append(
                MetricSeries(
                    id=f"M-{idx:03d}",
                    name=str(c["name"]),
                    labels=labels,
                    window_start=window.start,
                    window_end=window.end,
                    value=delta_5m if c["name"] == "istio_requests_total" else total,
                )
            )
            if c["name"] == "istio_requests_total" and delta_5m > 0:
                is_edge_dest = (
                    labels.get("reporter") == "destination"
                    and labels.get("destination_service") == "payments-api"
                    and not labels.get("pod")
                    and not labels.get("route")
                )
                is_edge_src_err = (
                    labels.get("reporter") == "source"
                    and labels.get("source_workload") == "payments-api"
                    and str(labels.get("response_code", "")).startswith("5")
                )
                if is_edge_dest or is_edge_src_err:
                    edge_totals.append((labels, delta_5m))

        # Materialize proportional RequestObservation rows for the trailing 5-minute incident slice
        from datetime import timedelta

        obs_ts = window.end - timedelta(minutes=5)
        sum_edge = sum(t for _, t in edge_totals) or 1.0
        target_rows = min(int(sum_edge), 4000)
        for labels, total in edge_totals:
            code = int(labels.get("response_code", "200") or 200)
            outcome = "error" if code >= 500 else "success"
            route = labels.get("route", "/v1/payments/charge")
            n_rows = max(1, round((total / sum_edge) * target_rows))
            for _ in range(n_rows):
                obs_idx += 1
                observations.append(
                    RequestObservation(
                        id=f"REQ-{obs_idx:05d}",
                        timestamp=obs_ts,
                        route=route,
                        service="payments-api",
                        outcome=outcome,
                        attempt_number=1,
                        is_canary=False,
                        mesh_rejected=labels.get("response_flags") == "RL",
                        latency_ms=40 if outcome == "success" else 500,
                    )
                )

        logs: list[LogLine] = []
        log_idx = 0
        for rl in (raw.get("otlp", {}).get("logs", {}).get("resourceLogs") or []):
            r_attrs = _otlp_attrs((rl.get("resource") or {}).get("attributes") or [])
            svc = r_attrs.get("service.name", "payments-api")
            for sl in rl.get("scopeLogs") or []:
                for rec in sl.get("logRecords") or []:
                    log_idx += 1
                    attrs = _otlp_attrs(rec.get("attributes") or [])
                    ns = int(rec.get("timeUnixNano") or 0)
                    ts = datetime.fromtimestamp(ns / 1e9, tz=UTC) if ns else window.end
                    body = (rec.get("body") or {}).get("stringValue", "")
                    logs.append(
                        LogLine(
                            id=f"LOG-{log_idx:03d}",
                            timestamp=ts,
                            service=svc,
                            level=str(rec.get("severityText", "INFO")),
                            message=str(body),
                            trace_id=rec.get("traceId") or None,
                            response_flags=attrs.get("response_flags"),
                            upstream_cluster=attrs.get("upstream_cluster"),
                            request_id=attrs.get("request_id"),
                            reporter=attrs.get("reporter"),
                        )
                    )

        spans: list[TraceSpan] = []
        span_idx = 0
        kind_map = {1: "INTERNAL", 2: "SERVER", 3: "CLIENT", 4: "PRODUCER", 5: "CONSUMER"}
        for rs in (raw.get("otlp", {}).get("traces", {}).get("resourceSpans") or []):
            r_attrs = _otlp_attrs((rs.get("resource") or {}).get("attributes") or [])
            svc = r_attrs.get("service.name", "payments-api")
            for ss in rs.get("scopeSpans") or []:
                for sp in ss.get("spans") or []:
                    span_idx += 1
                    attrs = _otlp_attrs(sp.get("attributes") or [])
                    code = int((sp.get("status") or {}).get("code", 0))
                    spans.append(
                        TraceSpan(
                            id=f"SPAN-{span_idx:03d}",
                            trace_id=str(sp.get("traceId", "")),
                            span_id=str(sp.get("spanId", "")),
                            parent_span_id=sp.get("parentSpanId") or None,
                            service=svc,
                            span_kind=kind_map.get(int(sp.get("kind", 2)), "SERVER"),
                            status_code="ERROR" if code == 2 else "OK",
                            attributes=attrs,
                        )
                    )

        changes: list[ConfigRevision] = []
        for idx, ev in enumerate(raw.get("change_events", []), start=1):
            msg = str(ev.get("message") or ev.get("note") or ev.get("event") or ev.get("source") or "change")
            sha = str(ev.get("sha") or ev.get("revision") or f"chg-{idx:03d}")
            path_str = str(ev.get("path") or ev.get("resource") or ev.get("app") or "infra/mesh")
            if ev.get("app"):
                obj_name = str(ev["app"])
            elif path_str.endswith((".yaml", ".yml")):
                obj_name = Path(path_str).stem
            elif "/" in path_str:
                obj_name = path_str.split("/")[-1]
            else:
                obj_name = path_str
            obj_kind = (
                "DestinationRule"
                if "destinationrules/" in path_str
                else str(ev.get("source", "git"))
            )
            changes.append(
                ConfigRevision(
                    id=f"CHG-{idx:03d}",
                    repository=str(ev.get("repo") or ev.get("app") or "infra/mesh"),
                    path=path_str,
                    object_kind=obj_kind,
                    object_name=obj_name,
                    field=str(ev.get("field") or ev.get("flag") or ev.get("event") or "config"),
                    previous_value=str(ev.get("previous", "")),
                    current_value=str(ev.get("current", "")),
                    commit_sha=sha,
                    author=str(ev.get("author") or ev.get("actor") or ev.get("user") or ev.get("initiated_by") or "unknown"),
                    committed_at=_ts(ev["at"]),
                    message=msg,
                    is_emergency="EMERGENCY-" in msg,
                    merged_by=ev.get("merged_by"),
                    signed=ev.get("signed"),
                    source=str(ev.get("source", "git")),
                )
            )

        letter = str(raw.get("scenario", "?"))
        return cls(letter, raw, window, observations, metrics, logs, spans, changes)


def _revision(r: Mapping[str, Any]) -> ConfigRevision:
    return ConfigRevision(
        id=r["id"],
        repository=r["repository"],
        path=r["path"],
        object_kind=r["object_kind"],
        object_name=r["object_name"],
        field=r["field"],
        previous_value=str(r["previous_value"]),
        current_value=str(r["current_value"]),
        commit_sha=r["commit_sha"],
        author=r["author"],
        committed_at=_ts(r["committed_at"]),
        message=r["message"],
        is_emergency=bool(r["is_emergency"]),
        merged_by=r.get("merged_by"),
        signed=r.get("signed"),
        source=r.get("source", "git"),
        merged_at=_ts(r["merged_at"]) if r.get("merged_at") else None,
        synced_at=_ts(r["synced_at"]) if r.get("synced_at") else None,
    )


class FixtureMetrics:
    """MetricsQuery over a scenario's metric_series."""

    def __init__(self, scenario: FixtureScenario) -> None:
        self._series = scenario.metrics

    def query(self, name: str, labels: Mapping[str, str], window: Window) -> list[MetricSeries]:
        """Series with this name whose labels contain every requested pair, overlapping the window."""
        return [
            s
            for s in self._series
            if s.name == name
            and all(s.labels.get(k) == v for k, v in labels.items())
            and s.window_start < window.end
            and s.window_end > window.start
        ]


class FixtureLogs:
    """LogQuery over a scenario's log_lines."""

    def __init__(self, scenario: FixtureScenario) -> None:
        self._logs = scenario.logs

    def query(self, service: str, window: Window, flags: Sequence[str] | None = None) -> list[LogLine]:
        """Lines for one service inside the window, optionally restricted to response flags."""
        return [
            line
            for line in self._logs
            if line.service == service
            and window.contains(line.timestamp)
            and (flags is None or line.response_flags in flags)
        ]


class FixtureTraces:
    """TraceQuery over a scenario's trace_spans (no timestamps, so the window is not applied)."""

    def __init__(self, scenario: FixtureScenario) -> None:
        self._spans = scenario.spans

    def by_trace(self, trace_id: str) -> list[TraceSpan]:
        """All spans of one trace."""
        return [s for s in self._spans if s.trace_id == trace_id]

    def failing_client_spans(self, window: Window) -> list[TraceSpan]:
        """CLIENT spans whose status is ERROR."""
        return [s for s in self._spans if s.span_kind == "CLIENT" and s.status_code == "ERROR"]

    def orphans(self, window: Window) -> list[TraceSpan]:
        """CLIENT spans with no parent."""
        return [s for s in self._spans if s.span_kind == "CLIENT" and s.parent_span_id is None]


class FixtureChanges:
    """ChangeEvent over a scenario's config_revisions (all from git)."""

    def __init__(self, scenario: FixtureScenario) -> None:
        self._changes = scenario.changes

    def list_changes(self, path_prefix: str, since: datetime, until: datetime) -> list[ConfigRevision]:
        """Revisions whose path starts with the prefix and whose commit time is in [since, until)."""
        return [
            c
            for c in self._changes
            if c.path.startswith(path_prefix) and since <= c.committed_at < until
        ]

    def sources_searched(self) -> list[str]:
        """The fixture holds git revisions only."""
        return ["git"]
