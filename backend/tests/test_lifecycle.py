"""Lifecycle state machine and event-sourced history (Section 9)."""

from __future__ import annotations

from collections import deque
from datetime import UTC, datetime, timedelta

import pytest

from cha_bagan.core.contracts import HISTORY_EVENT_TYPES
from cha_bagan.core.domain import HistoryEvent
from cha_bagan.core.lifecycle.history import IncidentStateMachine, replay
from cha_bagan.core.lifecycle.state import (
    TARGET_EVENT,
    TRANSITIONS,
    IllegalClosure,
    IllegalTransition,
    Status,
)

S = Status


class MemoryStore:
    """In-memory AuditStore for tests."""

    def __init__(self) -> None:
        self.events: list[HistoryEvent] = []

    def append(self, event: HistoryEvent) -> None:
        self.events.append(event)

    def history(self, entity_id: str) -> list[HistoryEvent]:
        return [ev for ev in self.events if ev.entity_id == entity_id]


class FakeClock:
    def __init__(self) -> None:
        self._now = datetime(2026, 12, 3, 20, 0, tzinfo=UTC)

    def now(self) -> datetime:
        self._now += timedelta(minutes=1)
        return self._now

    def sleep(self, seconds: float) -> None:
        self._now += timedelta(seconds=seconds)


def _open() -> tuple[IncidentStateMachine, MemoryStore]:
    store = MemoryStore()
    machine = IncidentStateMachine.open("INC-T", store, FakeClock(), actor="sensor", note="burn detected")
    return machine, store


def _path_to(target: Status) -> list[Status]:
    """Shortest legal path from DETECTED to target, never passing through RESOLVED."""
    queue: deque[list[Status]] = deque([[S.DETECTED]])
    seen = {S.DETECTED}
    while queue:
        path = queue.popleft()
        if path[-1] is target:
            return path[1:]
        for nxt in TRANSITIONS[path[-1]]:
            if nxt not in seen and nxt is not S.RESOLVED:
                seen.add(nxt)
                queue.append([*path, nxt])
    raise AssertionError(f"no path to {target}")


def _machine_in(status: Status) -> tuple[IncidentStateMachine, MemoryStore]:
    machine, store = _open()
    if status is S.DETECTED:
        return machine, store
    if status is S.RESOLVED:
        for step in _path_to(S.VERIFYING):
            machine.transition(step, actor="rules", note=f"to {step.value}")
        machine.verify_recovery(actor="rules", note="recovered")
        machine.close(actor="on-call", recovery_note="done", budget_consumed="1%")
        return machine, store
    for step in _path_to(status):
        machine.transition(step, actor="rules", note=f"to {step.value}")
    return machine, store


def test_happy_path_reaches_resolved_with_verification() -> None:
    machine, store = _open()
    for step in [S.ATTRIBUTING, S.ATTRIBUTED, S.PLANNING, S.EXECUTING, S.VERIFYING]:
        machine.transition(step, actor="rules", note="step")
    machine.verify_recovery(actor="rules", note="indicator back under threshold")
    closed = machine.close(actor="on-call", recovery_note="pool restored", budget_consumed="1.64%")
    assert machine.status is S.RESOLVED
    assert closed.event_type == "incident_resolved"
    assert closed.after == {
        "status": "RESOLVED",
        "recovery_note": "pool restored",
        "budget_consumed": "1.64%",
    }
    assert IncidentStateMachine.load("INC-T", store, FakeClock()).status is S.RESOLVED


def test_closure_without_verification_raises() -> None:
    machine, store = _machine_in(S.VERIFYING)
    before = len(store.events)
    with pytest.raises(IllegalClosure, match="no recovery_verified"):
        machine.close(actor="on-call", recovery_note="x", budget_consumed="1%")
    assert len(store.events) == before
    assert machine.status is S.VERIFYING


def test_closure_needs_non_empty_details() -> None:
    machine, _ = _machine_in(S.VERIFYING)
    machine.verify_recovery(actor="rules", note="ok")
    with pytest.raises(IllegalClosure, match="recovery_note"):
        machine.close(actor="on-call", recovery_note="  ", budget_consumed="1%")
    with pytest.raises(IllegalClosure, match="budget_consumed"):
        machine.close(actor="on-call", recovery_note="ok", budget_consumed="")


def test_every_illegal_pair_raises_and_records_nothing() -> None:
    for source in Status:
        for target in Status:
            if target is S.RESOLVED or target in TRANSITIONS[source]:
                continue
            machine, store = _machine_in(source)
            before = len(store.events)
            with pytest.raises(IllegalTransition) as info:
                machine.transition(target, actor="rules", note="bad")
            assert info.value.from_ is source and info.value.to is target
            assert len(store.events) == before, f"{source} -> {target} was recorded"
            assert machine.status is source


def test_resolved_only_through_close() -> None:
    machine, _ = _machine_in(S.VERIFYING)
    with pytest.raises(IllegalClosure, match="only through close"):
        machine.transition(S.RESOLVED, actor="rules", note="sneaky")


def test_resolved_is_terminal() -> None:
    machine, _ = _machine_in(S.VERIFYING)
    machine.verify_recovery(actor="rules", note="ok")
    machine.close(actor="on-call", recovery_note="done", budget_consumed=0.2)
    for target in Status:
        with pytest.raises(IllegalTransition):
            machine.transition(target, actor="rules", note="after close")


def test_escalated_back_to_planning_is_permitted() -> None:
    machine, _ = _machine_in(S.ESCALATED)
    machine.transition(S.PLANNING, actor="rules", note="retry with new plan")
    assert machine.status is S.PLANNING


def test_each_allowed_transition_maps_its_event_type() -> None:
    assert set(TARGET_EVENT) == set(Status) - {S.DETECTED, S.RESOLVED} | {S.RESOLVED}
    for event_type in TARGET_EVENT.values():
        assert event_type in HISTORY_EVENT_TYPES
    machine, store = _open()
    machine.transition(S.ATTRIBUTING, actor="rules", note="n")
    machine.transition(S.ATTRIBUTED, actor="rules", note="n")
    types = [ev.event_type for ev in store.events]
    assert types == ["incident_detected", "indicator_computed", "cause_attributed"]


def test_replay_reconstructs_status_sequence() -> None:
    machine, store = _open()
    for step in [S.ATTRIBUTING, S.NEEDS_REVIEW, S.ATTRIBUTING, S.ATTRIBUTED, S.PLANNING,
                 S.ESCALATED, S.PLANNING, S.EXECUTING, S.VERIFYING]:
        machine.transition(step, actor="rules", note="step")
    machine.verify_recovery(actor="rules", note="ok")
    machine.close(actor="on-call", recovery_note="done", budget_consumed="1%")
    expected = [S.DETECTED, S.ATTRIBUTING, S.NEEDS_REVIEW, S.ATTRIBUTING, S.ATTRIBUTED, S.PLANNING,
                S.ESCALATED, S.PLANNING, S.EXECUTING, S.VERIFYING, S.RESOLVED]
    assert replay(store.events) == expected
    assert IncidentStateMachine.load("INC-T", store, FakeClock()).status is S.RESOLVED


def test_replay_rejects_corrupt_log() -> None:
    _machine, store = _open()
    bad = HistoryEvent(
        id="X", entity_id="INC-T", event_type="cause_attributed", actor="x",
        timestamp=datetime(2026, 12, 3, 20, tzinfo=UTC), note="jump",
        after={"status": "ATTRIBUTED"},
    )
    with pytest.raises(IllegalTransition):
        replay([*store.events, bad])


def test_reopen_keeps_original_closure_in_history() -> None:
    machine, store = _machine_in(S.VERIFYING)
    machine.verify_recovery(actor="rules", note="ok")
    machine.close(actor="on-call", recovery_note="done", budget_consumed="1%")
    machine.reopen(actor="on-call", reason="error returned after rollout")
    assert machine.status is S.ATTRIBUTING
    assert any(ev.event_type == "incident_resolved" for ev in store.events)
    reopen_event = store.events[-1]
    assert reopen_event.event_type == "incident_detected"
    assert reopen_event.note == "reopened: error returned after rollout"
    assert replay(store.events)[-1] is S.ATTRIBUTING


def test_reopen_only_from_resolved() -> None:
    machine, _ = _machine_in(S.PLANNING)
    with pytest.raises(IllegalTransition):
        machine.reopen(actor="on-call", reason="nope")


def test_verify_recovery_only_while_verifying() -> None:
    machine, _ = _machine_in(S.EXECUTING)
    with pytest.raises(IllegalTransition):
        machine.verify_recovery(actor="rules", note="too early")


def test_open_twice_is_rejected() -> None:
    _, store = _open()
    with pytest.raises(ValueError, match="already has history"):
        IncidentStateMachine.open("INC-T", store, FakeClock(), actor="sensor", note="again")
