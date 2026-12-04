"""Exclusions and indicator on the corrected fixtures (numbers from cases-part1.json)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime

import pytest
from helpers import load_scenario

from cha_bagan.core.contracts import EXCLUSION_IDS
from cha_bagan.core.domain import RequestObservation, from_fixture_row
from cha_bagan.core.slo.exclusions import (
    CanaryRouteRule,
    MeshRateLimitRule,
    RetriedAttemptRule,
    build_rules,
    compute_indicator,
    split_request_population,
)


@dataclass(frozen=True)
class _Setting:
    id: str
    enabled: bool = True


ALL_RULES = build_rules(_Setting(i) for i in EXCLUSION_IDS)


def observations(letter: str) -> list[RequestObservation]:
    data = load_scenario(letter)
    start = datetime.fromisoformat(data["window"]["start"])
    table = data["request_observations"]
    return [
        from_fixture_row(table["columns"], row, n, start)
        for n, row in enumerate(table["rows"], start=1)
    ]


def test_build_rules_honours_enabled_flags_and_order() -> None:
    rules = build_rules([_Setting("retried-attempt"), _Setting("canary-route", enabled=False),
                         _Setting("mesh-local-rate-limit")])
    assert [type(r) for r in rules] == [MeshRateLimitRule, RetriedAttemptRule]
    assert [type(r) for r in ALL_RULES] == [CanaryRouteRule, MeshRateLimitRule, RetriedAttemptRule]


def test_build_rules_rejects_unknown_id() -> None:
    with pytest.raises(ValueError, match="unknown exclusion id"):
        build_rules([_Setting("made-up")])


def test_scenario_a_no_exclusions_fire_and_burn_is_142() -> None:
    obs = observations("A")
    report = compute_indicator(obs, ALL_RULES, objective=0.999)
    outcome = split_request_population(obs, ALL_RULES)
    assert len(outcome.kept) == 30000
    assert outcome.excluded_counts == {"canary-route": 0, "mesh-local-rate-limit": 0, "retried-attempt": 0}
    assert report.user_visible_error_rate == pytest.approx(0.142)
    assert report.burn_rate == pytest.approx(142.0)
    assert report.tier is None and report.page is False
    assert set(report.without_each_exclusion) == set(EXCLUSION_IDS)


def test_scenario_b_corrected_canary_removed_and_burn_below_one() -> None:
    obs = observations("B")
    outcome = split_request_population(obs, ALL_RULES)
    assert outcome.excluded_counts["canary-route"] == 4242
    assert outcome.descriptions[0] == "removed 4242 requests: rollout = canary"
    assert len(outcome.kept) == 25758
    report = compute_indicator(obs, ALL_RULES, objective=0.999)
    assert report.user_visible_errors == 18
    assert report.user_visible_error_rate == pytest.approx(0.000699, abs=1e-6)
    assert report.burn_rate == pytest.approx(0.699, abs=1e-3)
    assert report.without_each_exclusion["canary-route"] > report.user_visible_error_rate


def test_scenario_c_mesh_shedding_removed_and_burn_is_5() -> None:
    obs = observations("C")
    outcome = split_request_population(obs, ALL_RULES)
    assert outcome.excluded_counts["mesh-local-rate-limit"] == 9000
    assert len(outcome.kept) == 21000
    report = compute_indicator(obs, ALL_RULES, objective=0.999)
    assert report.user_visible_error_rate == pytest.approx(0.005)
    assert report.burn_rate == pytest.approx(5.0)


def test_scenario_d_retries_removed_and_raw_rows_are_32400() -> None:
    obs = observations("D")
    assert len(obs) == 32400
    outcome = split_request_population(obs, ALL_RULES)
    assert outcome.excluded_counts["retried-attempt"] == 2400
    assert len(outcome.kept) == 30000
    report = compute_indicator(obs, ALL_RULES, objective=0.999)
    assert report.burn_rate == pytest.approx(40.0)


def test_scenario_e_single_pod_no_budget_burn() -> None:
    obs = observations("E")
    report = compute_indicator(obs, ALL_RULES, objective=0.999)
    assert report.user_visible_requests == 30000
    assert report.user_visible_error_rate == pytest.approx(0.0004)
    assert report.page is False and report.tier is None


@pytest.mark.parametrize("letter", list("ABCDE"))
def test_recompute_without_each_exclusion_has_three_keys(letter: str) -> None:
    report = compute_indicator(observations(letter), ALL_RULES, objective=0.999)
    assert set(report.without_each_exclusion) == {"canary-route", "mesh-local-rate-limit", "retried-attempt"}
    assert all(0.0 <= rate <= 1.0 for rate in report.without_each_exclusion.values())


def test_first_match_wins_and_order_is_canonical() -> None:
    """A canary retry that was also rate-limited is counted once, under canary-route."""
    obs = [
        RequestObservation(
            id="REQ-1",
            timestamp=datetime(2026, 12, 2, 20, 0, tzinfo=UTC),
            route="/x",
            service="payments-api",
            outcome="error",
            attempt_number=2,
            is_canary=True,
            mesh_rejected=True,
            latency_ms=1,
        )
    ]
    forward = split_request_population(obs, ALL_RULES)
    backward = split_request_population(obs, list(reversed(ALL_RULES)))
    expected = {"canary-route": 1, "mesh-local-rate-limit": 0, "retried-attempt": 0}
    assert forward.excluded_counts == backward.excluded_counts == expected
    assert forward.excluded_examples["canary-route"] == ["REQ-1"]


def test_examples_capped_at_three() -> None:
    obs = observations("B")
    outcome = split_request_population(obs, ALL_RULES)
    assert len(outcome.excluded_examples["canary-route"]) == 3
