"""Ports contract: every port has a dummy implementation that satisfies its protocol."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime

import pytest

from cha_bagan.core import ports
from cha_bagan.core.domain import (
    ConfigRevision,
    HistoryEvent,
    LogLine,
    MetricSeries,
    TraceSpan,
    Window,
)


class DummyMetrics:
    def query(self, name: str, labels: Mapping[str, str], window: Window) -> list[MetricSeries]:
        return []


class DummyLogs:
    def query(
        self, service: str, window: Window, flags: Sequence[str] | None = None
    ) -> list[LogLine]:
        return []


class DummyTraces:
    def by_trace(self, trace_id: str) -> list[TraceSpan]:
        return []

    def failing_client_spans(self, window: Window) -> list[TraceSpan]:
        return []

    def orphans(self, window: Window) -> list[TraceSpan]:
        return []


class DummyChanges:
    def list_changes(self, path_prefix: str, since: datetime, until: datetime) -> list[ConfigRevision]:
        return []

    def sources_searched(self) -> list[str]:
        return ["git"]


class DummyRemediation:
    def apply(self, action: Mapping[str, object], idempotency_key: str) -> dict[str, object]:
        return {}

    def dry_run(self, action: Mapping[str, object]) -> dict[str, object]:
        return {}


class DummyReasoning:
    def classify_failure_mode(self, logs: Sequence[LogLine], spans: Sequence[TraceSpan]) -> dict[str, object]:
        return {}

    def assess_change_intent(self, revision_context: Mapping[str, object]) -> dict[str, object]:
        return {}

    def attribute_trace_owner(self, span_graph: Mapping[str, object]) -> dict[str, object]:
        return {}

    def narrate(self, incident_context: Mapping[str, object]) -> dict[str, object]:
        return {}


class DummyNotify:
    def notify(self, channel: str, payload: Mapping[str, object]) -> None:
        return None


class DummyAudit:
    def append(self, event: HistoryEvent) -> None:
        return None

    def history(self, entity_id: str) -> list[HistoryEvent]:
        return []


class DummyClock:
    def now(self) -> datetime:
        return datetime.now(UTC)

    def sleep(self, seconds: float) -> None:
        return None


class DummyQueue:
    def enqueue(self, kind: str, payload: Mapping[str, object]) -> str:
        return "job-1"

    def claim(self) -> dict[str, object] | None:
        return None

    def complete(self, job_id: str, result: Mapping[str, object]) -> None:
        return None


DUMMIES: dict[type, type] = {
    ports.MetricsQuery: DummyMetrics,
    ports.LogQuery: DummyLogs,
    ports.TraceQuery: DummyTraces,
    ports.ChangeEvent: DummyChanges,
    ports.Remediation: DummyRemediation,
    ports.Reasoning: DummyReasoning,
    ports.Notification: DummyNotify,
    ports.AuditStore: DummyAudit,
    ports.Clock: DummyClock,
    ports.JobQueue: DummyQueue,
}


def test_every_port_has_a_dummy() -> None:
    assert set(DUMMIES) == set(ports.PORT_PROTOCOLS)


@pytest.mark.parametrize("port", ports.PORT_PROTOCOLS, ids=lambda p: p.__name__)
def test_dummy_satisfies_port(port: type) -> None:
    dummy = DUMMIES[port]
    assert issubclass(dummy, port)
    assert isinstance(dummy(), port)


@pytest.mark.parametrize("port", ports.PORT_PROTOCOLS, ids=lambda p: p.__name__)
def test_incomplete_class_is_not_a_port(port: type) -> None:
    class Empty:
        pass

    assert not issubclass(Empty, port)


def test_every_port_documents_its_stage_and_adapters() -> None:
    for port in ports.PORT_PROTOCOLS:
        doc = port.__doc__ or ""
        assert "Used by:" in doc or "Adapters:" in doc, port.__name__
        assert "Adapters:" in doc, port.__name__


def test_real_adapters_satisfy_port_protocols(tmp_path) -> None:
    from cha_bagan.adapters.clock import SystemClock
    from cha_bagan.adapters.notify.inapp import InAppNotification
    from cha_bagan.adapters.persistence.sqlite import SqliteStore
    from cha_bagan.adapters.reasoning.rules import RulesReasoning
    from cha_bagan.adapters.remediation.simulated import SimulatedClusterRemediation
    from cha_bagan.adapters.telemetry.live import LokiLogs, PrometheusMetrics, TempoTraces

    store = SqliteStore(tmp_path / "ports.db")
    assert isinstance(PrometheusMetrics(), ports.MetricsQuery)
    assert isinstance(LokiLogs(), ports.LogQuery)
    assert isinstance(TempoTraces(), ports.TraceQuery)
    assert isinstance(SimulatedClusterRemediation(), ports.Remediation)
    assert isinstance(RulesReasoning(), ports.Reasoning)
    assert isinstance(InAppNotification(), ports.Notification)
    assert isinstance(store, ports.AuditStore)
    assert isinstance(store, ports.JobQueue)
    assert isinstance(SystemClock(), ports.Clock)
