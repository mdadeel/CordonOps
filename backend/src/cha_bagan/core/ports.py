"""Ports: the interfaces the core depends on. Protocols only, zero I/O, zero adapters.

Each port docstring names the stage(s) that use it and the adapters that implement it.
Adapter names: fixture (replays fixtures/), live (Prometheus/Loki/Tempo/git/...),
fault (replays canned faults), rules (deterministic), llm (Ollama), simulated (cluster stand-in).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Protocol, runtime_checkable

from cha_bagan.core.domain import (
    ConfigRevision,
    HistoryEvent,
    LogLine,
    MetricSeries,
    TraceSpan,
    Window,
)


@runtime_checkable
class MetricsQuery(Protocol):
    """Metric series over a window. Used by: Collect/Observe (SLI) and Correlate (metric joins).

    Adapters: fixture (metric_series), live (prometheus), fault (gaps and missing stats).
    """

    def query(
        self, name: str, labels: Mapping[str, str], window: Window
    ) -> list[MetricSeries]:
        """Series named ``name`` whose labels include ``labels``, inside ``window``."""
        ...


@runtime_checkable
class LogQuery(Protocol):
    """Proxy and application log lines. Used by: Correlate (joins by trace_id, flags) and Attribute.

    Adapters: fixture (log_lines), live (loki), fault.
    """

    def query(
        self, service: str, window: Window, flags: Sequence[str] | None = None
    ) -> list[LogLine]:
        """Log lines for ``service`` inside ``window``; optionally only the given response flags."""
        ...


@runtime_checkable
class TraceQuery(Protocol):
    """Distributed trace spans. Used by: Correlate (failing CLIENT spans, orphans) and Attribute.

    Adapters: fixture (trace_spans), live (tempo), fault (sampled-out traces).
    """

    def by_trace(self, trace_id: str) -> list[TraceSpan]:
        """All spans of one trace."""
        ...

    def failing_client_spans(self, window: Window) -> list[TraceSpan]:
        """CLIENT spans with an error status inside ``window``."""
        ...

    def orphans(self, window: Window) -> list[TraceSpan]:
        """CLIENT spans with no parent (propagation broken) inside ``window``."""
        ...


@runtime_checkable
class ChangeEvent(Protocol):
    """Configuration changes from git, gitops, k8s_audit and feature_flag. Used by: Attribute.

    Adapters: fixture (config_revisions), live (git repo, gitops, audit log, flag files).
    """

    def list_changes(
        self, path_prefix: str, since: datetime, until: datetime
    ) -> list[ConfigRevision]:
        """Revisions whose path starts with ``path_prefix`` and whose commit time is in range."""
        ...

    def sources_searched(self) -> list[str]:
        """Names of every change source consulted, so 'not found' is auditable."""
        ...


@runtime_checkable
class Remediation(Protocol):
    """Applies or previews an action on the (simulated) cluster or Git. Used by: Remediate.

    Adapters: simulated (in-memory cluster), live (git PR), fault (revert conflict).
    """

    def apply(self, action: Mapping[str, object], idempotency_key: str) -> dict[str, object]:
        """Execute ``action``; the same key must never produce a second effect."""
        ...

    def dry_run(self, action: Mapping[str, object]) -> dict[str, object]:
        """Describe the effect of ``action`` without applying it."""
        ...


@runtime_checkable
class Reasoning(Protocol):
    """Model-or-rules judgements behind schema checks. Used by: Attribute, Decide, Agent.

    Adapters: rules (deterministic), llm (Ollama, cached), fault (replays llm-faults.json).
    Every method returns a plain dict that guardrails validate before the core uses it.
    """

    def classify_failure_mode(
        self, logs: Sequence[LogLine], spans: Sequence[TraceSpan]
    ) -> dict[str, object]:
        """Map proxy evidence to a failure mode (UO, UH, UT, RL, genuine-5xx, insufficient)."""
        ...

    def assess_change_intent(self, revision_context: Mapping[str, object]) -> dict[str, object]:
        """Judge whether a change is a mistake, a declared emergency, or routine."""
        ...

    def attribute_trace_owner(self, span_graph: Mapping[str, object]) -> dict[str, object]:
        """Name the callee that owns a failing trace, from the dependency graph."""
        ...

    def narrate(self, incident_context: Mapping[str, object]) -> dict[str, object]:
        """Operator-facing narrative that cites evidence ids and states what is unknown."""
        ...


@runtime_checkable
class Notification(Protocol):
    """Operator notifications. Used by: Decide (page/ticket) and the lifecycle.

    Adapters: inapp (UI inbox), webhook stub.
    """

    def notify(self, channel: str, payload: Mapping[str, object]) -> None:
        """Deliver ``payload`` to ``channel``."""
        ...


@runtime_checkable
class AuditStore(Protocol):
    """Append-only decision history (event sourcing). Used by: every stage and the lifecycle.

    Adapters: sqlite (persistence), in-memory (tests).
    """

    def append(self, event: HistoryEvent) -> None:
        """Persist one event; never update or delete."""
        ...

    def history(self, entity_id: str) -> list[HistoryEvent]:
        """All events for an entity, oldest first."""
        ...


@runtime_checkable
class Clock(Protocol):
    """Source of time. Used by: every stage that stamps records, and the verifier's hold period.

    Adapters: system (live), fake (tests and demo speed).
    """

    def now(self) -> datetime:
        """Current timezone-aware time."""
        ...

    def sleep(self, seconds: float) -> None:
        """Block for the given number of seconds."""
        ...


@runtime_checkable
class JobQueue(Protocol):
    """Work queue between the API and the worker process. Used by: API (enqueue) and worker (claim).

    Adapters: sqlite jobs table (persistence), in-memory (tests).
    """

    def enqueue(self, kind: str, payload: Mapping[str, object]) -> str:
        """Add a job; return its id."""
        ...

    def claim(self) -> dict[str, object] | None:
        """Atomically take the next job, or None when the queue is empty."""
        ...

    def complete(self, job_id: str, result: Mapping[str, object]) -> None:
        """Record the result of a claimed job."""
        ...


PORT_PROTOCOLS: tuple[type, ...] = (
    MetricsQuery,
    LogQuery,
    TraceQuery,
    ChangeEvent,
    Remediation,
    Reasoning,
    Notification,
    AuditStore,
    Clock,
    JobQueue,
)
