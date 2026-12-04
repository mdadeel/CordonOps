"""Exclusions engine: Specification (one rule per exclusion) applied by a Strategy-style splitter.

Each excluded request is counted once, by the first matching rule in the canonical order
(canary-route, mesh-local-rate-limit, retried-attempt), so the order is stable regardless of input.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Protocol

from cha_bagan.core.contracts import EXCLUSION_IDS
from cha_bagan.core.domain import IndicatorReport, RequestObservation, Window

MAX_EXAMPLES = 3


class ExclusionSetting(Protocol):
    """Anything carrying an exclusion id and an enabled flag (config models satisfy this)."""

    id: str
    enabled: bool


class ExclusionRule:
    """Specification: decides whether one request is removed from the user-visible population."""

    id: str = ""
    reason: str = ""

    def matches(self, obs: RequestObservation) -> bool:
        """True when this rule removes the request."""
        raise NotImplementedError

    def describe(self, obs: RequestObservation) -> str:
        """Why this request was removed, naming the request."""
        return f"{self.reason} ({obs.id})"


class CanaryRouteRule(ExclusionRule):
    """Canary-routed traffic is a rollout test, not user harm to the stable population."""

    id = "canary-route"
    reason = "rollout = canary"

    def matches(self, obs: RequestObservation) -> bool:
        return obs.is_canary


class MeshRateLimitRule(ExclusionRule):
    """Requests shed by the mesh's local rate limiter (429, RL)."""

    id = "mesh-local-rate-limit"
    reason = "mesh local rate limit (429, RL)"

    def matches(self, obs: RequestObservation) -> bool:
        return obs.mesh_rejected


class RetriedAttemptRule(ExclusionRule):
    """Retried attempts of a request already counted once."""

    id = "retried-attempt"
    reason = "retried attempt (attempt > 1)"

    def matches(self, obs: RequestObservation) -> bool:
        return obs.attempt_number > 1


_CANONICAL: tuple[type[ExclusionRule], ...] = (
    CanaryRouteRule,
    MeshRateLimitRule,
    RetriedAttemptRule,
)


def build_rules(settings: Iterable[ExclusionSetting]) -> list[ExclusionRule]:
    """Rules for every enabled exclusion, in canonical order."""
    entries = list(settings)
    for entry in entries:
        if entry.id not in EXCLUSION_IDS:
            raise ValueError(f"unknown exclusion id {entry.id!r}")
    enabled = {entry.id for entry in entries if entry.enabled}
    return [cls() for cls in _CANONICAL if cls.id in enabled]


@dataclass(frozen=True)
class ExclusionOutcome:
    """Result of splitting the population: what is kept and what each rule removed."""

    kept: list[RequestObservation]
    excluded_counts: dict[str, int]
    excluded_examples: dict[str, list[str]]
    descriptions: list[str] = field(default_factory=list)


def _ordered(rules: Sequence[ExclusionRule]) -> list[ExclusionRule]:
    ids = [rule.id for rule in rules]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate exclusion rules")
    return sorted(rules, key=lambda rule: EXCLUSION_IDS.index(rule.id))


def split_request_population(
    observations: Iterable[RequestObservation], rules: Sequence[ExclusionRule]
) -> ExclusionOutcome:
    """Remove matching requests (first match wins) and count and explain each removal."""
    ordered = _ordered(rules)
    counts = {rule.id: 0 for rule in ordered}
    examples: dict[str, list[str]] = {rule.id: [] for rule in ordered}
    kept: list[RequestObservation] = []
    for obs in observations:
        for rule in ordered:
            if rule.matches(obs):
                counts[rule.id] += 1
                if len(examples[rule.id]) < MAX_EXAMPLES:
                    examples[rule.id].append(obs.id)
                break
        else:
            kept.append(obs)
    descriptions = [f"removed {counts[rule.id]} requests: {rule.reason}" for rule in ordered]
    return ExclusionOutcome(kept, counts, examples, descriptions)


def _error_rate(observations: Sequence[RequestObservation]) -> float:
    if not observations:
        return 0.0
    return sum(1 for obs in observations if obs.outcome == "error") / len(observations)


def compute_indicator(
    observations: Sequence[RequestObservation],
    rules: Sequence[ExclusionRule],
    objective: float,
    *,
    window: Window | None = None,
) -> IndicatorReport:
    """Edge indicator for one service: user-visible rate, raw rate, recompute-without-each.

    Burn rate is the user-visible rate over the error budget (1 - objective). The page decision
    belongs to the burn ladder, so tier and page stay unset here.
    """
    if not 0.0 < objective < 1.0:
        raise ValueError(f"objective must be in (0, 1), got {objective}")
    if not observations:
        raise ValueError("compute_indicator needs at least one observation")
    services = {obs.service for obs in observations}
    if len(services) != 1:
        raise ValueError(f"observations span several services: {sorted(services)}")

    outcome = split_request_population(observations, rules)
    user_visible_rate = _error_rate(outcome.kept)
    without_each = {
        rule.id: _error_rate(
            split_request_population(observations, [other for other in rules if other is not rule]).kept
        )
        for rule in rules
    }
    timestamps: list[datetime] = [obs.timestamp for obs in observations]
    if window is None:
        window = Window(min(timestamps), max(timestamps))
    return IndicatorReport(
        service=observations[0].service,
        window_start=window.start,
        window_end=window.end,
        raw_error_rate=_error_rate(observations),
        user_visible_error_rate=user_visible_rate,
        user_visible_requests=len(outcome.kept),
        user_visible_errors=sum(1 for obs in outcome.kept if obs.outcome == "error"),
        excluded=dict(outcome.excluded_counts),
        without_each_exclusion=without_each,
        burn_rate=user_visible_rate / (1.0 - objective),
        long_window_burn=None,
        short_window_burn=None,
        tier=None,
        page=False,
    )
