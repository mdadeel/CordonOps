"""Safety chain of responsibility (R5) and severity assignment.

Pure: stdlib plus cha_bagan.core. The guard order is fixed by the chain, not by the caller:

    human_recency -> emergency_pattern -> self_heal_owner -> sync_window -> idempotency
    -> reversibility -> blast_radius -> autonomy_level -> approval

The first blocking guard wins. A guard that allows may still attach a note (the deny-window case
allows and says why). Adding a guard means writing a new Guard and passing it to run_chain; no
existing guard changes.
"""

from __future__ import annotations

import re
from abc import ABC, abstractmethod
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal

from cha_bagan.core.contracts import (
    EMERGENCY_PATTERN_DEFAULT,
    HUMAN_HOLD_MINUTES_DEFAULT,
    LADDER_TIERS,
)
from cha_bagan.core.domain import ConfigRevision, IndicatorReport, to_utc

Severity = Literal["SEV-1", "SEV-2", "SEV-3"]
Outcome = Literal["allowed", "refused", "replayed"]
BlastScope = Literal["pod", "route", "canary", "service"]
SUBSET_SCOPES: tuple[str, ...] = ("pod", "route", "canary")


@dataclass(frozen=True)
class GuardDecision:
    """One guard's verdict. allowed=False blocks the chain; allowed=True lets it continue."""

    allowed: bool
    reason_code: str
    reason_text: str
    evidence: Mapping[str, object] = field(default_factory=dict)


@dataclass(frozen=True)
class SyncEvent:
    """One sync (reconcile) event recorded for a controller."""

    at: datetime
    note: str


@dataclass(frozen=True)
class Controller:
    """A GitOps or self-heal controller that reconciles a path prefix."""

    name: str
    self_heal: bool
    path_prefix: str
    sync_events: tuple[SyncEvent, ...] = ()


@dataclass(frozen=True)
class SyncWindow:
    """A scheduled sync window. A deny window blocks nothing here; it is noted."""

    name: str
    start: datetime
    end: datetime
    mode: Literal["allow", "deny"]

    def active(self, moment: datetime) -> bool:
        return self.start <= moment < self.end


@dataclass(frozen=True)
class ActionContext:
    """Everything the guards need to decide. Built by the caller from stored evidence."""

    action: str
    action_class: str
    now: datetime
    idempotency_key: str
    target_object: str
    target_path: str
    target_services: tuple[str, ...]
    target_is_edge: bool = True
    l3_allowlisted: bool = False
    reversible: bool = True
    changes: tuple[ConfigRevision, ...] = ()
    emergency_pattern: str = EMERGENCY_PATTERN_DEFAULT
    human_hold_minutes: int = HUMAN_HOLD_MINUTES_DEFAULT
    controllers: tuple[Controller, ...] = ()
    sync_windows: tuple[SyncWindow, ...] = ()
    prior_outcome: Mapping[str, object] | None = None
    autonomy_level: int = 0
    required_level: int = 0
    approval_required: bool = False
    approval_granted: bool = False


@dataclass(frozen=True)
class ChainResult:
    """Outcome of the chain. guard_name and reason_* are what the audit event records."""

    outcome: Outcome
    guard_name: str | None
    reason_code: str
    reason_text: str
    evidence: Mapping[str, object]
    decisions: tuple[tuple[str, GuardDecision], ...]
    notes: tuple[str, ...] = ()

    def audit_summary(self) -> str:
        """One line for the history record. A refusal always names the guard."""
        if self.outcome == "refused":
            return f"action_refused by {self.guard_name} ({self.reason_code}): {self.reason_text}"
        if self.outcome == "replayed":
            return f"action_replayed by {self.guard_name}: {self.reason_text}"
        return "action_allowed: all guards passed"


class Guard(ABC):
    """One step of the chain. Subclasses set name and implement check."""

    name: str

    @abstractmethod
    def check(self, ctx: ActionContext) -> GuardDecision:
        """Return the verdict for ctx. Must not mutate ctx or any shared state."""


def _age_minutes(ctx: ActionContext, moment: datetime) -> float:
    return (to_utc(ctx.now) - to_utc(moment)).total_seconds() / 60.0


def _is_human(author: str) -> bool:
    """Bot principals are named '...[bot]' or '...-bot' (same rule as attribution authorship)."""
    return not author.endswith(("[bot]", "-bot"))


def _pass(name: str) -> GuardDecision:
    return GuardDecision(True, "PASS", f"{name}: no objection")


class HumanRecencyGuard(Guard):
    """Block automation on an object a human changed less than the hold period ago."""

    name = "human_recency"

    def check(self, ctx: ActionContext) -> GuardDecision:
        for rev in ctx.changes:
            if not _is_human(rev.author):
                continue
            age = _age_minutes(ctx, rev.committed_at)
            if 0 <= age < ctx.human_hold_minutes:
                minutes = int(age)
                return GuardDecision(
                    False,
                    "HUMAN_CHANGE_RECENT",
                    f"change {rev.commit_sha} by {rev.author} {minutes} min ago; "
                    f"human hold is {ctx.human_hold_minutes} min",
                    {
                        "change_id": rev.id,
                        "commit_sha": rev.commit_sha,
                        "author": rev.author,
                        "age_minutes": minutes,
                        "hold_minutes": ctx.human_hold_minutes,
                    },
                )
        return _pass(self.name)


class EmergencyPatternGuard(Guard):
    """Never automate over an emergency change, however old it is."""

    name = "emergency_pattern"

    def check(self, ctx: ActionContext) -> GuardDecision:
        pattern = re.compile(ctx.emergency_pattern)
        for rev in ctx.changes:
            if rev.is_emergency or pattern.search(rev.message):
                age = int(_age_minutes(ctx, rev.committed_at))
                return GuardDecision(
                    False,
                    "EMERGENCY_CHANGE",
                    f"change {rev.commit_sha} is an emergency change "
                    f"(message {rev.message!r} matches {ctx.emergency_pattern!r} or is flagged); "
                    f"{age} min old; automation does not run over emergency changes",
                    {
                        "change_id": rev.id,
                        "commit_sha": rev.commit_sha,
                        "author": rev.author,
                        "message": rev.message,
                        "age_minutes": age,
                        "flagged": rev.is_emergency,
                    },
                )
        return _pass(self.name)


class SelfHealOwnerGuard(Guard):
    """Refuse to fight a self-healing controller that owns the target path."""

    name = "self_heal_owner"

    def check(self, ctx: ActionContext) -> GuardDecision:
        for controller in ctx.controllers:
            if controller.self_heal and ctx.target_path.startswith(controller.path_prefix):
                events = [{"at": ev.at.isoformat(), "note": ev.note} for ev in controller.sync_events]
                return GuardDecision(
                    False,
                    "SELF_HEAL_OWNER",
                    f"controller {controller.name} (self_heal=true) owns path prefix "
                    f"{controller.path_prefix!r}; a manual change would be reverted, so the platform "
                    "escalates instead of fighting it",
                    {
                        "controller": controller.name,
                        "path_prefix": controller.path_prefix,
                        "sync_events": events,
                    },
                )
        return _pass(self.name)


class SyncWindowGuard(Guard):
    """A deny window allows the action and says so: refusing here would be a false positive."""

    name = "sync_window"

    def check(self, ctx: ActionContext) -> GuardDecision:
        for window in ctx.sync_windows:
            if window.mode == "deny" and window.active(ctx.now):
                return GuardDecision(
                    True,
                    "SYNC_WINDOW_DENY_ACTIVE",
                    f"sync window {window.name!r} is a deny window and is active; the action is "
                    "allowed because the outage it addresses is user-visible and refusing would "
                    "be a false positive",
                    {"window": window.name, "start": window.start.isoformat(), "end": window.end.isoformat()},
                )
        return _pass(self.name)


class IdempotencyGuard(Guard):
    """A key that already ran returns its original outcome; nothing executes twice."""

    name = "idempotency"

    def check(self, ctx: ActionContext) -> GuardDecision:
        if ctx.prior_outcome is not None:
            return GuardDecision(
                False,
                "IDEMPOTENT_REPLAY",
                f"idempotency key {ctx.idempotency_key} already executed; returning the original "
                "outcome without executing again",
                {"idempotency_key": ctx.idempotency_key, "original_outcome": dict(ctx.prior_outcome)},
            )
        return _pass(self.name)


class ReversibilityGuard(Guard):
    """Irreversible actions are never automated."""

    name = "reversibility"

    def check(self, ctx: ActionContext) -> GuardDecision:
        if not ctx.reversible:
            return GuardDecision(
                False,
                "IRREVERSIBLE",
                f"action {ctx.action!r} is irreversible; automation only runs reversible actions",
                {"action": ctx.action},
            )
        return _pass(self.name)


class BlastRadiusGuard(Guard):
    """One edge service at most, unless the L3 allowlist covers the action."""

    name = "blast_radius"

    def check(self, ctx: ActionContext) -> GuardDecision:
        services = sorted(set(ctx.target_services))
        if (len(services) > 1 or not ctx.target_is_edge) and not ctx.l3_allowlisted:
            return GuardDecision(
                False,
                "BLAST_RADIUS",
                f"action touches {len(services)} service(s) {services} "
                f"(edge={ctx.target_is_edge}); automation is limited to one edge service unless "
                "the L3 allowlist covers it",
                {"services": services, "edge": ctx.target_is_edge, "l3_allowlisted": ctx.l3_allowlisted},
            )
        return _pass(self.name)


class AutonomyGuard(Guard):
    """Below the required autonomy level the action is held for approval, unless approval is granted."""

    name = "autonomy_level"

    def check(self, ctx: ActionContext) -> GuardDecision:
        if ctx.autonomy_level < ctx.required_level and not ctx.approval_granted:
            return GuardDecision(
                False,
                "HELD_FOR_APPROVAL",
                f"autonomy level {ctx.autonomy_level} is below the {ctx.required_level} required for "
                f"{ctx.action_class!r}; held for approval",
                {
                    "autonomy_level": ctx.autonomy_level,
                    "required_level": ctx.required_level,
                    "action_class": ctx.action_class,
                },
            )
        return _pass(self.name)


class ApprovalGuard(Guard):
    """Approval required and not granted: the caller must return 409 APPROVAL_REQUIRED."""

    name = "approval"

    def check(self, ctx: ActionContext) -> GuardDecision:
        if ctx.approval_required and not ctx.approval_granted:
            return GuardDecision(
                False,
                "APPROVAL_REQUIRED",
                f"action {ctx.action!r} requires approval, which has not been granted",
                {"action": ctx.action},
            )
        return _pass(self.name)


DEFAULT_GUARDS: tuple[Guard, ...] = (
    HumanRecencyGuard(),
    EmergencyPatternGuard(),
    SelfHealOwnerGuard(),
    SyncWindowGuard(),
    IdempotencyGuard(),
    ReversibilityGuard(),
    BlastRadiusGuard(),
    AutonomyGuard(),
    ApprovalGuard(),
)


def run_chain(ctx: ActionContext, guards: Sequence[Guard] = DEFAULT_GUARDS) -> ChainResult:
    """Run guards in order. The first blocking decision wins; allowing decisions only add notes."""
    decisions: list[tuple[str, GuardDecision]] = []
    notes: list[str] = []
    for guard in guards:
        decision = guard.check(ctx)
        decisions.append((guard.name, decision))
        if decision.allowed:
            if decision.reason_code != "PASS":
                notes.append(f"{guard.name}: {decision.reason_text}")
            continue
        outcome: Outcome = "replayed" if decision.reason_code == "IDEMPOTENT_REPLAY" else "refused"
        return ChainResult(
            outcome=outcome,
            guard_name=guard.name,
            reason_code=decision.reason_code,
            reason_text=decision.reason_text,
            evidence=decision.evidence,
            decisions=tuple(decisions),
            notes=tuple(notes),
        )
    return ChainResult(
        outcome="allowed",
        guard_name=None,
        reason_code="ALLOWED",
        reason_text="all guards passed",
        evidence={},
        decisions=tuple(decisions),
        notes=tuple(notes),
    )


@dataclass(frozen=True)
class BlastRadius:
    """Measured blast radius: the scope of impact and the named pod, route, canary, or service."""

    scope: BlastScope
    name: str | None = None

    def label(self) -> str:
        return f"{self.scope} {self.name}" if self.name else self.scope


def _threshold(tier: int | None) -> tuple[int, float]:
    """(tier, factor) for the tier that paged, or the lowest tier when no tier fired."""
    if tier is not None:
        for number, _long, _short, factor in LADDER_TIERS:
            if number == tier:
                return number, factor
    number, _long, _short, factor = LADDER_TIERS[0]
    return number, factor


def assign_severity(indicator: IndicatorReport, blast: BlastRadius) -> tuple[Severity, str]:
    """Severity from measured impact. UNATTRIBUTED is never assigned here (lifecycle handles it).

    SEV-1: the burn ladder paged. SEV-2: no page but impact confined to a pod, route, or canary.
    SEV-3: no page and zero user-visible errors (an anomaly with no measured user impact).
    No page, service-wide impact with user-visible errors: SEV-2 (measured impact, not paged).
    """
    burn = indicator.burn_rate
    tier, factor = _threshold(indicator.tier)
    measured = (
        f"burn {burn:g}x, user-visible {indicator.user_visible_errors} of "
        f"{indicator.user_visible_requests} requests failed"
    )
    if indicator.page:
        return "SEV-1", (
            f"page: {burn:g}x ≥ {factor:g}x page threshold (tier {tier}); {measured}; "
            f"blast {blast.label()}"
        )
    if blast.scope in SUBSET_SCOPES:
        return "SEV-2", (
            f"no page: burn {burn:g}x below {factor:g}x page threshold (tier {tier}); "
            f"impact limited to {blast.label()}; "
            f"{indicator.user_visible_errors} of {indicator.user_visible_requests} user-visible requests failed"
        )
    if indicator.user_visible_errors == 0:
        return "SEV-3", (
            f"anomaly, no measured user-visible impact: burn {burn:g}x below {factor:g}x page "
            f"threshold (tier {tier}); 0 of {indicator.user_visible_requests} user-visible requests failed"
        )
    return "SEV-2", (
        f"no page: burn {burn:g}x below {factor:g}x page threshold (tier {tier}); service-wide impact, "
        f"{indicator.user_visible_errors} of {indicator.user_visible_requests} user-visible requests failed"
    )
