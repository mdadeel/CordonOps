"""Event-sourced incident history: state is derived from appended HistoryEvents, never overwritten."""

from __future__ import annotations

from collections.abc import Iterable, Mapping

from cha_bagan.core.domain import HistoryEvent, to_utc
from cha_bagan.core.lifecycle.state import (
    TARGET_EVENT,
    IllegalClosure,
    IllegalTransition,
    Status,
    can_transition,
)
from cha_bagan.core.ports import AuditStore, Clock

S = Status
REOPEN_PREFIX = "reopened: "


def _require_text(name: str, value: str | None) -> str:
    if value is None or not str(value).strip():
        raise IllegalClosure(f"{name} must be non-empty")
    return str(value).strip()


class IncidentStateMachine:
    """One incident's lifecycle. Every allowed change appends one HistoryEvent to the store."""

    def __init__(self, entity_id: str, store: AuditStore, clock: Clock, status: Status) -> None:
        self.entity_id = entity_id
        self._store = store
        self._clock = clock
        self.status = status

    @classmethod
    def open(
        cls, entity_id: str, store: AuditStore, clock: Clock, *, actor: str, note: str
    ) -> IncidentStateMachine:
        """Open a new incident in DETECTED and record incident_detected."""
        if store.history(entity_id):
            raise ValueError(f"incident {entity_id} already has history")
        machine = cls(entity_id, store, clock, S.DETECTED)
        machine._append("incident_detected", actor, note, None, {"status": S.DETECTED.value})
        return machine

    @classmethod
    def load(cls, entity_id: str, store: AuditStore, clock: Clock) -> IncidentStateMachine:
        """Rebuild the current status from the stored history."""
        events = store.history(entity_id)
        if not events:
            raise KeyError(f"no history for incident {entity_id}")
        return cls(entity_id, store, clock, replay(events)[-1])

    def transition(
        self, to: Status, *, actor: str, note: str, after: Mapping[str, object] | None = None
    ) -> HistoryEvent:
        """Move to an allowed status and record the mapped event. Closure uses close()."""
        if not can_transition(self.status, to):
            raise IllegalTransition(self.status, to)
        if to is S.RESOLVED:
            raise IllegalClosure("RESOLVED is reached only through close(); it needs a verification")
        before = {"status": self.status.value}
        payload = {**(after or {}), "status": to.value}
        event = self._append(TARGET_EVENT[to], actor, note, before, payload)
        self.status = to
        return event

    def verify_recovery(self, *, actor: str, note: str) -> HistoryEvent:
        """Record that the indicator recovered. Only valid while VERIFYING; status unchanged."""
        if self.status is not S.VERIFYING:
            raise IllegalTransition(self.status, S.VERIFYING)
        return self._append("recovery_verified", actor, note, None, {"verified": True})

    def close(
        self,
        *,
        actor: str,
        recovery_note: str,
        budget_consumed: str | float,
    ) -> HistoryEvent:
        """Close from VERIFYING. Needs a recorded recovery_verified and non-empty closure details."""
        recovery = _require_text("recovery_note", recovery_note)
        if budget_consumed is None or (isinstance(budget_consumed, str) and not budget_consumed.strip()):
            raise IllegalClosure("budget_consumed must be non-empty")
        if self.status is not S.VERIFYING:
            raise IllegalTransition(self.status, S.RESOLVED)
        verified = any(ev.event_type == "recovery_verified" for ev in self._store.history(self.entity_id))
        if not verified:
            raise IllegalClosure("cannot close: no recovery_verified in history")
        before = {"status": self.status.value}
        after = {
            "status": S.RESOLVED.value,
            "recovery_note": recovery,
            "budget_consumed": budget_consumed,
        }
        event = self._append(TARGET_EVENT[S.RESOLVED], actor, recovery, before, after)
        self.status = S.RESOLVED
        return event

    def reopen(self, *, actor: str, reason: str) -> HistoryEvent:
        """Reopen a RESOLVED incident into ATTRIBUTING.

        The 13 event types are frozen, so no reopened type exists. The reopen is recorded as an
        incident_detected event whose note starts with "reopened: "; the original closure stays in
        history, because history is append-only.
        """
        if self.status is not S.RESOLVED:
            raise IllegalTransition(self.status, S.ATTRIBUTING)
        text = _require_text("reason", reason)
        event = self._append(
            "incident_detected",
            actor,
            f"{REOPEN_PREFIX}{text}",
            {"status": S.RESOLVED.value},
            {"status": S.ATTRIBUTING.value},
        )
        self.status = S.ATTRIBUTING
        return event

    def _append(
        self,
        event_type: str,
        actor: str,
        note: str,
        before: Mapping[str, object] | None,
        after: Mapping[str, object] | None,
    ) -> HistoryEvent:
        actor_text = _require_text("actor", actor)
        seq = len(self._store.history(self.entity_id)) + 1
        event = HistoryEvent(
            id=f"{self.entity_id}-H{seq:03d}",
            entity_id=self.entity_id,
            event_type=event_type,
            actor=actor_text,
            timestamp=to_utc(self._clock.now()),
            note=note,
            before=dict(before) if before is not None else None,
            after=dict(after) if after is not None else None,
        )
        self._store.append(event)
        return event


def replay(events: Iterable[HistoryEvent]) -> list[Status]:
    """Transducer: rebuild the status sequence from history, checking every step is legal."""
    statuses: list[Status] = []
    for event in events:
        raw = (event.after or {}).get("status")
        if not statuses:
            if event.event_type != "incident_detected" or raw != S.DETECTED.value:
                raise ValueError("history must start with incident_detected in DETECTED")
            statuses.append(S.DETECTED)
        elif raw is not None:
            target = Status(raw)
            current = statuses[-1]
            is_reopen = current is S.RESOLVED and event.event_type == "incident_detected"
            if not (is_reopen or can_transition(current, target)):
                raise IllegalTransition(current, target)
            statuses.append(target)
    return statuses


