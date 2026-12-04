"""Two-stage post-remediation verification (Scenario M): immediate + hold-period check."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from cha_bagan.core.ports import Clock


@dataclass(frozen=True)
class VerificationResult:
    passed: bool
    stage: str
    immediate_ok: bool
    hold_ok: bool
    reason: str


def verify_remediation(
    *,
    clock: Clock,
    check_health: Callable[[], bool],
    hold_seconds: float = 30.0,
) -> VerificationResult:
    """Run Stage 1 (immediate) and Stage 2 (after hold_seconds) health verification."""
    immediate_ok = check_health()
    if not immediate_ok:
        return VerificationResult(
            passed=False,
            stage="immediate",
            immediate_ok=False,
            hold_ok=False,
            reason="Immediate post-remediation health check failed.",
        )

    clock.sleep(hold_seconds)
    hold_ok = check_health()
    if not hold_ok:
        return VerificationResult(
            passed=False,
            stage="hold",
            immediate_ok=True,
            hold_ok=False,
            reason="Regression detected during hold-period verification.",
        )

    return VerificationResult(
        passed=True,
        stage="hold",
        immediate_ok=True,
        hold_ok=True,
        reason="Both immediate and hold-period checks passed.",
    )
