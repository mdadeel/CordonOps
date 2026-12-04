"""Two-stage post-remediation verification (Scenario M): cause_removed + symptom_cleared."""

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
    cause_removed: bool
    symptom_cleared: bool
    reason: str


def verify_remediation(
    *,
    clock: Clock,
    check_health: Callable[[], bool],
    hold_seconds: float = 30.0,
    check_cause_removed: Callable[[], bool] | None = None,
) -> VerificationResult:
    """Run Stage 1 (immediate) and Stage 2 (after hold_seconds) health verification."""
    if check_cause_removed is None:
        return VerificationResult(
            passed=False,
            stage="cause",
            immediate_ok=False,
            hold_ok=False,
            cause_removed=False,
            symptom_cleared=False,
            reason="Cause removal check is unavailable.",
        )
    cause_removed = check_cause_removed()
    if not cause_removed:
        return VerificationResult(
            passed=False,
            stage="cause",
            immediate_ok=False,
            hold_ok=False,
            cause_removed=False,
            symptom_cleared=False,
            reason="Cause remains; recovery cannot be verified.",
        )

    immediate_ok = check_health()
    if not immediate_ok:
        reason = (
            "Cause removed, symptom persists"
            if cause_removed
            else "Immediate post-remediation health check failed."
        )
        return VerificationResult(
            passed=False,
            stage="immediate",
            immediate_ok=False,
            hold_ok=False,
            cause_removed=cause_removed,
            symptom_cleared=False,
            reason=reason,
        )

    clock.sleep(hold_seconds)
    hold_ok = check_health()
    if not hold_ok:
        reason = (
            "Cause removed, symptom persists"
            if cause_removed
            else "Regression detected during hold-period verification."
        )
        return VerificationResult(
            passed=False,
            stage="hold",
            immediate_ok=True,
            hold_ok=False,
            cause_removed=cause_removed,
            symptom_cleared=False,
            reason=reason,
        )

    return VerificationResult(
        passed=True,
        stage="hold",
        immediate_ok=True,
        hold_ok=True,
        cause_removed=cause_removed,
        symptom_cleared=True,
        reason="Both immediate and hold-period checks passed.",
    )
