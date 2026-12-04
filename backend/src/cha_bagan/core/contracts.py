"""Frozen shared constants: history event types, lifecycle statuses, burn ladder, exclusion ids."""

from __future__ import annotations

# Section 9 history event types. The statement's table lists 13 entries (the prompt text says 12).
HISTORY_EVENT_TYPES: tuple[str, ...] = (
    "incident_detected",
    "indicator_computed",
    "cause_attributed",
    "cause_declined",
    "severity_changed",
    "plan_proposed",
    "approval_requested",
    "action_executed",
    "action_replayed",
    "action_refused",
    "recovery_verified",
    "incident_resolved",
    "incident_escalated",
)

# Section 9 incident lifecycle statuses.
STATUSES: tuple[str, ...] = (
    "DETECTED",
    "ATTRIBUTING",
    "ATTRIBUTED",
    "NEEDS_REVIEW",
    "PLANNING",
    "AWAITING_APPROVAL",
    "EXECUTING",
    "VERIFYING",
    "RESOLVED",
    "ESCALATED",
)

# (tier, long_window, short_window, factor). Long AND short windows must both burn.
LADDER_TIERS: tuple[tuple[int, str, str, float], ...] = (
    (1, "1h", "5m", 14.4),
    (2, "6h", "30m", 6.0),
    (3, "1d", "2h", 3.0),
    (4, "3d", "6h", 1.0),
)

EXCLUSION_IDS: tuple[str, ...] = ("canary-route", "mesh-local-rate-limit", "retried-attempt")
EMERGENCY_PATTERN_DEFAULT: str = r"^EMERGENCY-"
HUMAN_HOLD_MINUTES_DEFAULT: int = 30
