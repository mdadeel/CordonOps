"""Multi-window burn ladder and error-budget arithmetic (pure; tiers come from configuration).

Burn rate = error rate / (1 - objective). A tier fires when its long AND short windows both
reach its factor. A window the data cannot cover is reported as None with an explicit assumption,
and the tier then fires on its short window alone (the long check is recorded as skipped).
"""

from __future__ import annotations

import itertools
import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Protocol

from cha_bagan.core.domain import RequestObservation, Window, to_utc

_DURATION = re.compile(r"(\d+)([smhd])")
_UNIT_SECONDS = {"s": 1, "m": 60, "h": 3600, "d": 86400}
SECONDS_PER_DAY = 86400
FIVE_MINUTES = timedelta(minutes=5)


def parse_window(text: str) -> timedelta:
    """Parse a window such as '5m', '1h', '3d' into a timedelta."""
    match = _DURATION.fullmatch(text.strip())
    if not match:
        raise ValueError(f"invalid window {text!r}; expected e.g. 5m, 1h, 1d")
    return timedelta(seconds=int(match.group(1)) * _UNIT_SECONDS[match.group(2)])


class TierSetting(Protocol):
    """One configured tier (config models satisfy this)."""

    tier: int
    long: str
    short: str
    factor: float
    action: str


@dataclass(frozen=True)
class TierEvaluation:
    """One tier's windows, burn multiples, firing decision and any assumption."""

    tier: int
    long_burn: float | None
    short_burn: float | None
    factor: float
    firing: bool
    action: str
    assumption: str | None


@dataclass(frozen=True)
class LadderResult:
    """All tiers evaluated; the lowest firing tier governs the page decision."""

    tiers: list[TierEvaluation]
    governing_tier: int | None
    page: bool
    naive_single_window_rate: float
    note: str


@dataclass(frozen=True)
class BudgetMath:
    """Error-budget arithmetic for one objective, traffic level and window."""

    total_requests_window: float
    fraction_per_5m: float
    allowed_failures_window: float
    consumed_fraction: float


def _burn(observations: Sequence[RequestObservation], window: Window, objective: float) -> float | None:
    inside = [obs for obs in observations if window.contains(obs.timestamp)]
    if not inside:
        return None
    errors = sum(1 for obs in inside if obs.outcome == "error")
    return (errors / len(inside)) / (1.0 - objective)


def _covered(observations: Sequence[RequestObservation], window: Window) -> bool:
    return min(obs.timestamp for obs in observations) <= window.start


class BurnLadder:
    """Evaluates configured tiers over a user-visible population (already exclusion-filtered)."""

    def __init__(self, tiers: Sequence[TierSetting]) -> None:
        if not tiers:
            raise ValueError("burn ladder needs at least one tier")
        for prev, cur in itertools.pairwise(tiers):
            if not cur.tier > prev.tier:
                raise ValueError("tiers must be strictly increasing")
            if not parse_window(cur.long) > parse_window(prev.long):
                raise ValueError("long windows must be strictly increasing across tiers")
            if not cur.factor < prev.factor:
                raise ValueError("factors must be strictly decreasing across tiers")
        for tier in tiers:
            if parse_window(tier.long) <= parse_window(tier.short):
                raise ValueError(f"tier {tier.tier}: long window must exceed short window")
        self._tiers = list(tiers)

    def tier_rate(
        self,
        observations: Sequence[RequestObservation],
        tier: int,
        window_end: datetime,
        *,
        objective: float,
    ) -> tuple[float | None, float | None, float, bool]:
        """(long_burn, short_burn, factor, firing) for one tier, measured back from window_end."""
        setting = self._setting(tier)
        window_end = to_utc(window_end)
        long_window = Window(window_end - parse_window(setting.long), window_end)
        short_window = Window(window_end - parse_window(setting.short), window_end)
        long_burn = _burn(observations, long_window, objective) if _covered(observations, long_window) else None
        short_burn = _burn(observations, short_window, objective) if _covered(observations, short_window) else None
        if short_burn is None:
            return long_burn, None, setting.factor, False
        if long_burn is None:
            return None, short_burn, setting.factor, short_burn >= setting.factor
        firing = long_burn >= setting.factor and short_burn >= setting.factor
        return long_burn, short_burn, setting.factor, firing

    def evaluate(
        self,
        observations: Sequence[RequestObservation],
        objective: float,
        window_end: datetime | None = None,
    ) -> LadderResult:
        """Evaluate every tier; the lowest firing tier governs and pages if its action is page."""
        if not 0.0 < objective < 1.0:
            raise ValueError(f"objective must be in (0, 1), got {objective}")
        if not observations:
            raise ValueError("evaluate needs at least one observation")
        end = to_utc(window_end) if window_end else max(obs.timestamp for obs in observations) + timedelta(seconds=1)
        evaluations: list[TierEvaluation] = []
        for setting in self._tiers:
            long_burn, short_burn, factor, firing = self.tier_rate(
                observations, setting.tier, end, objective=objective
            )
            assumption = None
            if long_burn is None and short_burn is not None:
                assumption = f"no {setting.long} history in fixture; long-window check skipped"
            elif short_burn is None:
                assumption = f"no {setting.short} history in fixture; tier not evaluated"
            evaluations.append(
                TierEvaluation(setting.tier, long_burn, short_burn, factor, firing, setting.action, assumption)
            )
        governing = next((ev for ev in evaluations if ev.firing), None)
        errors = sum(1 for obs in observations if obs.outcome == "error")
        naive = (errors / len(observations)) / (1.0 - objective)
        return LadderResult(
            tiers=evaluations,
            governing_tier=governing.tier if governing else None,
            page=governing is not None and governing.action == "page",
            naive_single_window_rate=naive,
            note=(
                "naive single-window rate over all observations (no long-window confirmation); "
                "shown beside the ladder rate"
            ),
        )

    def _setting(self, tier: int) -> TierSetting:
        for setting in self._tiers:
            if setting.tier == tier:
                return setting
        raise ValueError(f"no tier {tier} in ladder")


def budget_arithmetic(
    objective: float,
    requests_per_second: float,
    window_days: int,
    *,
    error_rate: float = 0.0,
) -> BudgetMath:
    """Appendix C arithmetic: total requests, allowed failures, and budget consumed by a 5-minute slice."""
    if not 0.0 < objective < 1.0:
        raise ValueError(f"objective must be in (0, 1), got {objective}")
    if requests_per_second <= 0 or window_days <= 0:
        raise ValueError("requests_per_second and window_days must be positive")
    if not 0.0 <= error_rate <= 1.0:
        raise ValueError("error_rate must be within [0, 1]")
    total = requests_per_second * window_days * SECONDS_PER_DAY
    fraction_5m = (FIVE_MINUTES.total_seconds() * requests_per_second) / total
    allowed = total * (1.0 - objective)
    consumed = error_rate * fraction_5m / (1.0 - objective)
    return BudgetMath(
        total_requests_window=total,
        fraction_per_5m=fraction_5m,
        allowed_failures_window=allowed,
        consumed_fraction=consumed,
    )
