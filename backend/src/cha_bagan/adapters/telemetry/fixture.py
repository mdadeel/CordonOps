"""Fixture adapters: implement the query ports by replaying a compact scenario file.

The fixture format is fixed (see fixtures/ docs). Span rows carry no timestamps, so the trace
adapter returns every span in the scenario regardless of the window it is asked for.
"""

from __future__ import annotations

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
                id=l["id"],
                timestamp=_ts(l["timestamp"]),
                service=l["service"],
                level=l["level"],
                message=l["message"],
                trace_id=l.get("trace_id"),
                response_flags=l.get("response_flags"),
                upstream_cluster=l.get("upstream_cluster"),
                request_id=l.get("request_id"),
                reporter=l.get("reporter"),
            )
            for l in raw["log_lines"]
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
