"""Tests for simulated-cluster remediation and two-stage verification (Scenario M)."""

from __future__ import annotations

from datetime import UTC, datetime

from cha_bagan.adapters.remediation.simulated import SimulatedClusterRemediation
from cha_bagan.core.ports import Remediation
from cha_bagan.core.stages.verify import verify_remediation


class _FakeClock:
    def __init__(self) -> None:
        self.slept: list[float] = []

    def now(self) -> datetime:
        return datetime(2026, 1, 1, tzinfo=UTC)

    def sleep(self, seconds: float) -> None:
        self.slept.append(seconds)


def test_simulated_remediation_idempotency() -> None:
    rem = SimulatedClusterRemediation()
    assert isinstance(rem, Remediation)

    action = {
        "action": "open_revert_pr",
        "target": "DestinationRule/ledger-service",
        "field": "maxConnections",
        "to_value": 200,
    }
    preview = rem.dry_run(action)
    assert preview["dry_run"] is True

    first = rem.apply(action, "key-1")
    assert first["applied"] is True
    assert first["deduplicated"] is False

    second = rem.apply(action, "key-1")
    assert second["deduplicated"] is True


def test_two_stage_verification_passes_and_catches_regression() -> None:
    clock = _FakeClock()
    res_ok = verify_remediation(
        clock=clock,
        check_health=lambda: True,
        check_cause_removed=lambda: True,
        hold_seconds=15.0,
    )
    assert res_ok.passed is True
    assert clock.slept == [15.0]

    calls = iter([True, False])
    res_reg = verify_remediation(
        clock=clock,
        check_health=lambda: next(calls),
        check_cause_removed=lambda: True,
        hold_seconds=15.0,
    )
    assert res_reg.passed is False
    assert res_reg.stage == "hold"
    assert res_reg.immediate_ok is True
    assert res_reg.hold_ok is False


def test_two_stage_verification_fails_closed_without_cause_observer() -> None:
    clock = _FakeClock()
    result = verify_remediation(clock=clock, check_health=lambda: True)

    assert result.passed is False
    assert result.stage == "cause"
    assert result.cause_removed is False
    assert clock.slept == []


def test_two_stage_verification_never_passes_while_cause_remains() -> None:
    clock = _FakeClock()
    health_checks = 0

    def check_health() -> bool:
        nonlocal health_checks
        health_checks += 1
        return True

    result = verify_remediation(
        clock=clock,
        check_health=check_health,
        check_cause_removed=lambda: False,
    )

    assert result.passed is False
    assert result.cause_removed is False
    assert result.symptom_cleared is False
    assert result.stage == "cause"
    assert health_checks == 0
    assert clock.slept == []
