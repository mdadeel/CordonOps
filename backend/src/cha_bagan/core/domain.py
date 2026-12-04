"""Domain records (frozen dataclasses). Stdlib only; timestamps are timezone-aware UTC."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Literal

from cha_bagan.core.contracts import HISTORY_EVENT_TYPES
from cha_bagan.core.evidence import EvidenceRef

if TYPE_CHECKING:  # ports imports this module; only the annotation needs Clock
    from cha_bagan.core.ports import Clock

Outcome = Literal["success", "error"]
SpanKind = Literal["SERVER", "CLIENT", "INTERNAL"]
RevisionSource = Literal["git", "gitops", "k8s_audit", "feature_flag"]
AttributionStatus = Literal["attributed", "declined"]
REVISION_SOURCES: tuple[str, ...] = ("git", "gitops", "k8s_audit", "feature_flag")
SPAN_KINDS: tuple[str, ...] = ("SERVER", "CLIENT", "INTERNAL")


def to_utc(value: datetime) -> datetime:
    """Normalise a timezone-aware datetime to UTC; naive datetimes are rejected."""
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"naive datetime {value!r}: timestamps must carry a timezone")
    return value.astimezone(UTC)


def now_utc(clock: Clock) -> datetime:
    """Current time from an injected clock, normalised to UTC."""
    return to_utc(clock.now())


def _require_utc(name: str, value: datetime) -> None:
    if value.utcoffset() != timedelta(0):
        raise ValueError(f"{name} must be UTC, got offset {value.utcoffset()}")


@dataclass(frozen=True)
class Window:
    """A half-open UTC time window [start, end)."""

    start: datetime
    end: datetime

    def __post_init__(self) -> None:
        _require_utc("window.start", self.start)
        _require_utc("window.end", self.end)
        if self.end <= self.start:
            raise ValueError("window.end must be after window.start")

    def contains(self, moment: datetime) -> bool:
        """True when moment lies in [start, end)."""
        return self.start <= moment < self.end


@dataclass(frozen=True)
class RequestObservation:
    """One user-facing request observed at the edge (one fixture row)."""

    id: str
    timestamp: datetime
    route: str
    service: str
    outcome: Outcome
    attempt_number: int
    is_canary: bool
    mesh_rejected: bool
    latency_ms: int

    def __post_init__(self) -> None:
        _require_utc("timestamp", self.timestamp)
        if self.outcome not in ("success", "error"):
            raise ValueError(f"outcome must be success|error, got {self.outcome!r}")
        if self.attempt_number < 1:
            raise ValueError("attempt_number is 1-based")


@dataclass(frozen=True)
class MetricSeries:
    """A named metric value over a window (second independent path to the same numbers)."""

    id: str
    name: str
    labels: Mapping[str, str]
    window_start: datetime
    window_end: datetime
    value: float


@dataclass(frozen=True)
class LogLine:
    """One proxy or application log line, optionally joined by trace_id."""

    id: str
    timestamp: datetime
    service: str
    level: str
    message: str
    trace_id: str | None
    response_flags: str | None = None
    upstream_cluster: str | None = None
    request_id: str | None = None
    reporter: str | None = None


@dataclass(frozen=True)
class TraceSpan:
    """One span of a distributed trace."""

    id: str
    trace_id: str
    span_id: str
    parent_span_id: str | None
    service: str
    span_kind: SpanKind
    status_code: str
    attributes: Mapping[str, object] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.span_kind not in SPAN_KINDS:
            raise ValueError(f"span_kind must be one of {SPAN_KINDS}, got {self.span_kind!r}")


@dataclass(frozen=True)
class ConfigRevision:
    """A change to a configuration object, from one of four sources."""

    id: str
    repository: str
    path: str
    object_kind: str
    object_name: str
    field: str
    previous_value: str
    current_value: str
    commit_sha: str
    author: str
    committed_at: datetime
    message: str
    is_emergency: bool
    merged_by: str | None = None
    signed: bool | None = None
    source: RevisionSource = "git"
    merged_at: datetime | None = None
    synced_at: datetime | None = None

    def __post_init__(self) -> None:
        if self.source not in REVISION_SOURCES:
            raise ValueError(f"source must be one of {REVISION_SOURCES}, got {self.source!r}")


@dataclass(frozen=True)
class Slo:
    """Objective and budgeting for one service."""

    service: str
    objective: float
    window_days: int
    exclusions: tuple[str, ...]
    budgeting_method: Literal["occurrences", "timeslices"]


@dataclass(frozen=True)
class IndicatorReport:
    """Edge SLI for one service over one window, with burn rates and the page decision."""

    service: str
    window_start: datetime
    window_end: datetime
    raw_error_rate: float
    user_visible_error_rate: float
    user_visible_requests: int
    user_visible_errors: int
    excluded: Mapping[str, int]
    without_each_exclusion: Mapping[str, float]
    burn_rate: float
    long_window_burn: float | None
    short_window_burn: float | None
    tier: int | None
    page: bool


@dataclass(frozen=True)
class Attribution:
    """A claimed cause (object, field, values, change event) or a declined one."""

    object_ref: str | None
    field: str | None
    previous_value: str | None
    current_value: str | None
    change_event: str | None
    evidence: Sequence[EvidenceRef]
    ruled_out: Sequence[str]
    status: AttributionStatus
    decline_reasons: Sequence[str] = ()
    narrative: str = ""


@dataclass(frozen=True)
class HistoryEvent:
    """One append-only decision record (event sourcing)."""

    id: str
    entity_id: str
    event_type: str
    actor: str
    timestamp: datetime
    note: str
    before: Mapping[str, object] | None = None
    after: Mapping[str, object] | None = None

    def __post_init__(self) -> None:
        if self.event_type not in HISTORY_EVENT_TYPES:
            raise ValueError(f"unknown history event type {self.event_type!r}")
        _require_utc("timestamp", self.timestamp)


def from_fixture_row(
    columns: Sequence[str],
    row: Sequence[object],
    index: int,
    window_start: datetime,
) -> RequestObservation:
    """Build a RequestObservation from one compact fixture row.

    timestamp is seconds after window_start; id is REQ-{index:05d} with a one-based index.
    """
    if len(columns) != len(row):
        raise ValueError(f"row has {len(row)} values for {len(columns)} columns")
    values = dict(zip(columns, row, strict=True))
    try:
        offset = int(values["timestamp"])  # type: ignore[call-overload]
    except KeyError as exc:
        raise ValueError(f"fixture columns lack {exc.args[0]!r}") from exc
    return RequestObservation(
        id=f"REQ-{index:05d}",
        timestamp=to_utc(window_start) + timedelta(seconds=offset),
        route=str(values["route"]),
        service=str(values["service"]),
        outcome=str(values["outcome"]),  # type: ignore[arg-type]
        attempt_number=int(values["attempt_number"]),  # type: ignore[call-overload]
        is_canary=bool(values["is_canary"]),
        mesh_rejected=bool(values["mesh_rejected"]),
        latency_ms=int(values["latency_ms"]),  # type: ignore[call-overload]
    )
