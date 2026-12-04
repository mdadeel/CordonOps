"""Burn ladder on corrected fixtures, config-driven factors, and Appendix C budget arithmetic."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

import pytest
from helpers import REPO_ROOT, load_scenario

from cha_bagan.config import load_slo
from cha_bagan.core.domain import RequestObservation, from_fixture_row
from cha_bagan.core.slo.burn import BurnLadder, budget_arithmetic, parse_window
from cha_bagan.core.slo.exclusions import build_rules, split_request_population


@dataclass(frozen=True)
class _Tier:
    tier: int
    long: str
    short: str
    factor: float
    action: str = "page"


def _ladder() -> BurnLadder:
    slo = load_slo(REPO_ROOT / "config" / "slo.yaml")
    return BurnLadder(slo.burn_rate_ladder)


def observations(letter: str) -> list[RequestObservation]:
    data = load_scenario(letter)
    start = datetime.fromisoformat(data["window"]["start"])
    table = data["request_observations"]
    return [
        from_fixture_row(table["columns"], row, n, start)
        for n, row in enumerate(table["rows"], start=1)
    ]


def test_parse_window_units() -> None:
    assert parse_window("5m").total_seconds() == 300
    assert parse_window("1h").total_seconds() == 3600
    assert parse_window("3d").total_seconds() == 3 * 86400
    with pytest.raises(ValueError):
        parse_window("5 minutes")


def test_scenario_a_short_window_burns_long_window_skipped() -> None:
    result = _ladder().evaluate(observations("A"), objective=0.999)
    tier1 = result.tiers[0]
    assert tier1.long_burn is None
    assert "no 1h history in fixture; long-window check skipped" == tier1.assumption
    assert tier1.short_burn == pytest.approx(142.0)
    assert tier1.firing is True
    assert result.naive_single_window_rate == pytest.approx(142.0)
    assert result.governing_tier == 1 and result.page is True


def test_scenario_b_no_page_and_naive_burn_under_one() -> None:
    """The ladder sees the user-visible population: canary traffic is excluded first."""
    slo = load_slo(REPO_ROOT / "config" / "slo.yaml")
    kept = split_request_population(observations("B"), build_rules(slo.exclusions)).kept
    result = _ladder().evaluate(kept, objective=0.999)
    assert result.page is False
    assert result.governing_tier is None
    assert result.naive_single_window_rate == pytest.approx(0.7, abs=1e-2)


def test_factor_from_config_controls_firing(tmp_path: Path) -> None:
    cfg = tmp_path / "slo.yaml"
    text = (REPO_ROOT / "config" / "slo.yaml").read_text(encoding="utf-8")
    cfg.write_text(text.replace("factor: 14.4", "factor: 200", 1), encoding="utf-8")
    ladder = BurnLadder(load_slo(cfg).burn_rate_ladder)
    result = ladder.evaluate(observations("A"), objective=0.999)
    assert result.tiers[0].factor == 200
    assert result.tiers[0].firing is False
    assert result.page is False


def test_ladder_validates_ordering() -> None:
    with pytest.raises(ValueError, match="factors must be strictly decreasing"):
        BurnLadder([_Tier(1, "1h", "5m", 3.0), _Tier(2, "6h", "30m", 6.0)])
    with pytest.raises(ValueError, match="long window must exceed short"):
        BurnLadder([_Tier(1, "5m", "1h", 14.4)])


def test_tier_rate_returns_four_values() -> None:
    obs = observations("A")
    end = datetime.fromisoformat("2026-12-03T02:05:00+06:00")
    long_burn, short_burn, factor, firing = _ladder().tier_rate(obs, 1, end, objective=0.999)
    assert long_burn is None and short_burn == pytest.approx(142.0)
    assert factor == 14.4 and firing is True


def test_budget_arithmetic_matches_appendix_c() -> None:
    math = budget_arithmetic(0.999, requests_per_second=100, window_days=30)
    assert math.total_requests_window == 259_200_000
    assert math.allowed_failures_window == pytest.approx(259_200, rel=1e-9)
    assert math.fraction_per_5m == pytest.approx(1 / 8640)


def test_budget_consumed_by_142_percent_five_minute_slice() -> None:
    math = budget_arithmetic(0.999, requests_per_second=100, window_days=30, error_rate=0.142)
    assert math.consumed_fraction * 100 == pytest.approx(1.64, abs=0.01)
    assert math.consumed_fraction * math.allowed_failures_window == pytest.approx(4260, rel=1e-3)


def test_budget_rejects_bad_inputs() -> None:
    with pytest.raises(ValueError):
        budget_arithmetic(1.0, 100, 30)
    with pytest.raises(ValueError):
        budget_arithmetic(0.999, 100, 30, error_rate=1.5)

