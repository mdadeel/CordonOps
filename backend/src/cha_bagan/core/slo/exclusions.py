"""Exclusions engine: Specification (one rule per exclusion) applied by a Strategy-style splitter.

Each excluded request is counted once, by the first matching rule in the canonical order
(canary-route, mesh-local-rate-limit, retried-attempt), so the order is stable regardless of input.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Protocol

from cha_bagan.core.contracts import EXCLUSION_IDS
from cha_bagan.core.domain import IndicatorReport, MetricSeries, RequestObservation, Window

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


def compute_counter_deltas(values: Sequence[float | None]) -> tuple[float, int, int]:
    """Compute positive delta across cumulative counter samples, handling nulls and resets.

    Returns (total_delta, gap_count, reset_count).
    """
    total = 0.0
    gap_count = 0
    reset_count = 0
    prev: float | None = None
    for v in values:
        if v is None:
            gap_count += 1
            continue
        cur = float(v)
        if prev is not None:
            if cur >= prev:
                total += cur - prev
            else:
                reset_count += 1
                total += cur
        prev = cur
    return total, gap_count, reset_count


def detect_data_gaps(series_list: Sequence[Mapping[str, Any]]) -> list[str]:
    """Return data-quality flags ('DATA_GAP', 'COUNTER_RESET') from raw counter series."""
    has_gap = False
    has_reset = False
    for s in series_list:
        if s.get("type") == "gauge":
            vals = s.get("values") or []
            if any(v is None for v in vals):
                has_gap = True
            continue
        _, gaps, resets = compute_counter_deltas(s.get("values") or [])
        if gaps > 0:
            has_gap = True
        if resets > 0:
            has_reset = True
    flags: list[str] = []
    if has_gap:
        flags.append("DATA_GAP")
    if has_reset:
        flags.append("COUNTER_RESET")
    return flags


def compute_merchant_slis(
    metrics: Sequence[MetricSeries],
    *,
    raw_counters: Sequence[Mapping[str, Any]] | None = None,
    recent_points: int = 30,
    critical_error_rate: float = 0.05,
) -> list[dict[str, Any]]:
    """Slice per-merchant SLIs, using recent window deltas when cumulative counter arrays are present."""
    buckets: dict[str, dict[str, float]] = {}
    if raw_counters:
        for c in raw_counters:
            if c.get("name") != "payments_requests_total":
                continue
            labels = c.get("labels") or {}
            merchant_id = str(labels.get("merchant") or "")
            if not merchant_id:
                continue
            vals = (c.get("values") or [])[-recent_points:]
            delta, _, _ = compute_counter_deltas(vals)
            entry = buckets.setdefault(merchant_id, {"success": 0.0, "error": 0.0})
            if labels.get("outcome") == "error":
                entry["error"] += delta
            else:
                entry["success"] += delta

    if not buckets:
        for m in metrics:
            if m.name != "payments_requests_total":
                continue
            merchant_id = m.labels.get("merchant") or ""
            if not merchant_id:
                continue
            entry = buckets.setdefault(merchant_id, {"success": 0.0, "error": 0.0})
            outcome = m.labels.get("outcome", "success")
            if outcome == "error":
                entry["error"] += m.value
            else:
                entry["success"] += m.value

    results: list[dict[str, Any]] = []
    for merchant_id in sorted(buckets):
        b = buckets[merchant_id]
        total = b["success"] + b["error"]
        err_rate = (b["error"] / total) if total > 0 else 0.0
        results.append(
            {
                "merchant_id": merchant_id,
                "requests": int(total),
                "errors": int(b["error"]),
                "error_rate": round(err_rate, 6),
                "status": "CRITICAL" if err_rate >= critical_error_rate else "OK",
            }
        )
    return results


def is_low_traffic_suppressed(
    observations: Sequence[RequestObservation],
    *,
    min_requests: int = 50,
) -> bool:
    """Suppress paging when request volume is below the configured minimum threshold."""
    return len(observations) < min_requests


def compute_latency_p99(
    metrics: Sequence[MetricSeries],
    observations: Sequence[RequestObservation],
) -> float:
    """Estimate p99 latency in ms from histogram buckets or request observations."""
    buckets: list[tuple[float, float]] = []
    for m in metrics:
        if m.name == "istio_request_duration_milliseconds_bucket":
            le_raw = m.labels.get("le", "")
            bound = float("inf") if le_raw == "+Inf" else float(le_raw or 0)
            buckets.append((bound, m.value))
    if buckets:
        buckets.sort(key=lambda x: x[0])
        total = max((v for _, v in buckets), default=0.0)
        if total > 0:
            target = 0.99 * total
            for bound, count in buckets:
                if count >= target:
                    return 1000.0 if bound == float("inf") else bound
    if not observations:
        return 0.0
    latencies = sorted(obs.latency_ms for obs in observations)
    idx = min(len(latencies) - 1, int(0.99 * len(latencies)))
    return float(latencies[idx])


def compute_timeslices_burn(
    good_per_slice: Sequence[float],
    bad_per_slice: Sequence[float],
    *,
    objective: float = 0.999,
) -> float:
    """Compute timeslices-based burn rate (fraction of bad minutes / error budget)."""
    total_slices = min(len(good_per_slice), len(bad_per_slice))
    if total_slices == 0:
        return 0.0
    bad_slices = 0
    for g, b in zip(good_per_slice[:total_slices], bad_per_slice[:total_slices]):
        tot = g + b
        if tot > 0 and (b / tot) > (1.0 - objective):
            bad_slices += 1
    return round((bad_slices / total_slices) / (1.0 - objective), 2)
