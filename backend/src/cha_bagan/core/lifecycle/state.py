"""Incident status state machine (statement Section 9). Illegal transitions cannot be recorded."""

from __future__ import annotations

from enum import Enum

from cha_bagan.core.contracts import HISTORY_EVENT_TYPES, STATUSES


class Status(str, Enum):
    """Lifecycle status of one incident."""

    DETECTED = "DETECTED"
    ATTRIBUTING = "ATTRIBUTING"
    ATTRIBUTED = "ATTRIBUTED"
    NEEDS_REVIEW = "NEEDS_REVIEW"
    PLANNING = "PLANNING"
    AWAITING_APPROVAL = "AWAITING_APPROVAL"
    EXECUTING = "EXECUTING"
    VERIFYING = "VERIFYING"
    RESOLVED = "RESOLVED"
    ESCALATED = "ESCALATED"


if tuple(s.value for s in Status) != STATUSES:  # pragma: no cover - guards the frozen contract
    raise RuntimeError("Status enum drifted from contracts.STATUSES")

S = Status
TRANSITIONS: dict[Status, frozenset[Status]] = {
    S.DETECTED: frozenset({S.ATTRIBUTING}),
    S.ATTRIBUTING: frozenset({S.ATTRIBUTED, S.NEEDS_REVIEW}),
    S.ATTRIBUTED: frozenset({S.PLANNING}),
    S.NEEDS_REVIEW: frozenset({S.ATTRIBUTING}),
    S.PLANNING: frozenset({S.AWAITING_APPROVAL, S.EXECUTING, S.ESCALATED}),
    S.AWAITING_APPROVAL: frozenset({S.EXECUTING, S.NEEDS_REVIEW}),
    S.EXECUTING: frozenset({S.VERIFYING, S.ESCALATED}),
    S.VERIFYING: frozenset({S.RESOLVED, S.PLANNING, S.ESCALATED}),
    S.RESOLVED: frozenset(),  # terminal
    S.ESCALATED: frozenset({S.PLANNING}),
}

# History event written when an incident enters a status. Keyed by target, so the mapping
# is unambiguous. DETECTED is never a target: it is written when the incident is opened.
TARGET_EVENT: dict[Status, str] = {
    S.ATTRIBUTING: "indicator_computed",
    S.ATTRIBUTED: "cause_attributed",
    S.NEEDS_REVIEW: "cause_declined",
    S.PLANNING: "plan_proposed",
    S.AWAITING_APPROVAL: "approval_requested",
    S.EXECUTING: "action_executed",
    S.VERIFYING: "action_executed",
    S.RESOLVED: "incident_resolved",
    S.ESCALATED: "incident_escalated",
}

if not set(TARGET_EVENT.values()) <= set(HISTORY_EVENT_TYPES):  # pragma: no cover
    raise RuntimeError("TARGET_EVENT uses an event type outside the frozen contract")


class IllegalTransition(Exception):
    """A status change the lifecycle does not allow."""

    def __init__(self, from_: Status, to: Status) -> None:
        self.from_ = from_
        self.to = to
        super().__init__(f"illegal transition {from_.value} -> {to.value}")


class IllegalClosure(Exception):
    """Closing an incident without a recorded verification or without closure details."""


def can_transition(from_: Status, to: Status) -> bool:
    """True when the statement's lifecycle allows from_ -> to."""
    return to in TRANSITIONS[from_]
