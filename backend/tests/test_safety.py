"""Safety chain (fixed guard order), replay semantics, and severity from measured numbers."""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from helpers import REPO_ROOT, load_scenario

from cha_bagan.config import load_slo
from cha_bagan.core.domain import ConfigRevision, IndicatorReport, Window, from_fixture_row, to_utc
from cha_bagan.core.safety.chain import (
    DEFAULT_GUARDS,
    ActionContext,
    BlastRadius,
    Controller,
    Guard,
    GuardDecision,
    SyncEvent,
    SyncWindow,
    assign_severity,
    run_chain,
)
from cha_bagan.core.slo.burn import BurnLadder
from cha_bagan.core.slo.exclusions import build_rules, compute_indicator, split_request_population

NOW = datetime(2026, 12, 2, 20, 5, tzinfo=UTC)  # 02:05 +06:00, the incident window end
OBJECTIVE = 0.999


def _revision(
    *,
    author: str = "rakib.hasan@kolapata.example",
    minutes_ago: float = 22,
    message: str = "raise ledger pool for month-end volume",
    is_emergency: bool = False,
    commit: str = "a41f9c2",
) -> ConfigRevision:
    return ConfigRevision(
        id=f"CFG-{commit}",
        repository="infra/mesh",
        path="destinationrules/ledger-service.yaml",
        object_kind="DestinationRule",
        object_name="ledger-service",
        field="trafficPolicy.connectionPool.tcp.maxConnections",
        previous_value="200",
        current_value="20",
        commit_sha=commit,
        author=author,
        committed_at=NOW - timedelta(minutes=minutes_ago),
        message=message,
        is_emergency=is_emergency,
    )


def _ctx(**overrides: Any) -> ActionContext:
    base: dict[str, Any] = {
        "action": "rollback_config",
        "action_class": "remediate",
        "now": NOW,
        "idempotency_key": "idem-1",
        "target_object": "ledger-service",
        "target_path": "destinationrules/ledger-service.yaml",
        "target_services": ("ledger-service",),
        "target_is_edge": True,
        "reversible": True,
        "autonomy_level": 3,
        "required_level": 2,
        "approval_required": False,
        "approval_granted": False,
    }
    base.update(overrides)
    return ActionContext(**base)


# ---- F: a human just changed it -------------------------------------------------------------


def test_human_recency_blocks_with_author_and_age() -> None:
    result = run_chain(_ctx(changes=(_revision(minutes_ago=22),)))
    assert result.outcome == "refused"
    assert result.guard_name == "human_recency"
    assert result.reason_code == "HUMAN_CHANGE_RECENT"
    assert result.evidence["author"] == "rakib.hasan@kolapata.example"
    assert result.evidence["age_minutes"] == 22
    assert "rakib.hasan@kolapata.example" in result.reason_text
    assert "22 min" in result.reason_text
    assert result.audit_summary().startswith("action_refused by human_recency")


def test_human_change_older_than_hold_does_not_block() -> None:
    result = run_chain(_ctx(changes=(_revision(minutes_ago=31),)))
    assert result.outcome == "allowed"


def test_bot_change_is_not_a_human_principal() -> None:
    result = run_chain(_ctx(changes=(_revision(author="release-bot[bot]", minutes_ago=5),)))
    assert result.outcome == "allowed"


def test_emergency_message_blocks_even_when_two_hours_old() -> None:
    change = _revision(message="EMERGENCY-rollback ledger pool", minutes_ago=120)
    result = run_chain(_ctx(changes=(change,)))
    assert result.outcome == "refused"
    assert result.guard_name == "emergency_pattern"
    assert result.evidence["age_minutes"] == 120
    assert result.evidence["flagged"] is False


def test_flagged_emergency_record_blocks_even_without_prefix() -> None:
    change = _revision(message="raise pool", minutes_ago=180, is_emergency=True)
    result = run_chain(_ctx(changes=(change,)))
    assert result.guard_name == "emergency_pattern"
    assert result.evidence["flagged"] is True


def test_chain_order_is_fixed_first_blocking_guard_wins() -> None:
    # Recent human change, emergency message, and irreversible: human_recency must be the one named.
    ctx = _ctx(
        changes=(_revision(message="EMERGENCY-x", minutes_ago=5),),
        reversible=False,
    )
    result = run_chain(ctx)
    assert result.guard_name == "human_recency"
    assert [name for name, _ in result.decisions] == ["human_recency"]


# ---- G: a self-healing controller fights back -----------------------------------------------


def test_self_heal_owner_blocks_naming_the_controller_with_sync_events() -> None:
    controller = Controller(
        name="gitops-controller-mesh",
        self_heal=True,
        path_prefix="destinationrules/",
        sync_events=(
            SyncEvent(NOW - timedelta(minutes=12), "reverted maxConnections 20 -> 200"),
            SyncEvent(NOW - timedelta(minutes=2), "reverted maxConnections 20 -> 200"),
        ),
    )
    result = run_chain(_ctx(controllers=(controller,)))
    assert result.outcome == "refused"
    assert result.guard_name == "self_heal_owner"
    assert "gitops-controller-mesh" in result.reason_text
    assert result.evidence["controller"] == "gitops-controller-mesh"
    assert len(result.evidence["sync_events"]) == 2


def test_self_heal_owner_ignores_controller_without_self_heal_or_other_path() -> None:
    no_heal = Controller("ctl-a", self_heal=False, path_prefix="destinationrules/")
    other_path = Controller("ctl-b", self_heal=True, path_prefix="virtualservices/")
    assert run_chain(_ctx(controllers=(no_heal, other_path))).outcome == "allowed"


def test_deny_window_allows_and_notes_it() -> None:
    window = SyncWindow("peak-freeze", NOW - timedelta(minutes=10), NOW + timedelta(minutes=20), "deny")
    result = run_chain(_ctx(sync_windows=(window,)))
    assert result.outcome == "allowed"
    decisions = dict(result.decisions)
    assert decisions["sync_window"].allowed is True
    assert decisions["sync_window"].reason_code == "SYNC_WINDOW_DENY_ACTIVE"
    assert any("peak-freeze" in note for note in result.notes)


def test_inactive_deny_window_adds_no_note() -> None:
    window = SyncWindow("old-freeze", NOW - timedelta(days=2), NOW - timedelta(days=1), "deny")
    result = run_chain(_ctx(sync_windows=(window,)))
    assert result.outcome == "allowed"
    assert result.notes == ()


# ---- replay ---------------------------------------------------------------------------------


def test_replayed_key_returns_original_outcome_and_no_second_execution() -> None:
    """The executor is the only writer of an execution marker, and it runs only on 'allowed'."""
    executions: list[str] = []

    def run_action(ctx: ActionContext) -> tuple[Any, dict[str, object] | None]:
        result = run_chain(ctx)
        if result.outcome == "allowed":
            executions.append(ctx.idempotency_key)
            return result, {"status": "executed", "execution_id": f"EXE-{len(executions)}"}
        return result, None

    first, original = run_action(_ctx())
    assert first.outcome == "allowed"
    assert original is not None and executions == ["idem-1"]

    replay, marker = run_action(_ctx(prior_outcome=original))
    assert replay.outcome == "replayed"
    assert replay.guard_name == "idempotency"
    assert replay.reason_code == "IDEMPOTENT_REPLAY"
    assert replay.evidence["original_outcome"] == original
    assert marker is None
    assert executions == ["idem-1"]


# ---- remaining guards ------------------------------------------------------------------------


def test_irreversible_action_is_blocked() -> None:
    result = run_chain(_ctx(reversible=False))
    assert (result.guard_name, result.reason_code) == ("reversibility", "IRREVERSIBLE")


def test_blast_radius_blocks_multi_service_unless_l3_allowlisted() -> None:
    wide = _ctx(target_services=("ledger-service", "kyc-service"))
    assert (run_chain(wide).guard_name, run_chain(wide).reason_code) == ("blast_radius", "BLAST_RADIUS")
    assert run_chain(replace(wide, l3_allowlisted=True)).outcome == "allowed"
    internal = _ctx(target_is_edge=False)
    assert run_chain(internal).guard_name == "blast_radius"


def test_autonomy_below_required_is_held_unless_approval_granted() -> None:
    low = _ctx(autonomy_level=1, required_level=3)
    held = run_chain(low)
    assert (held.guard_name, held.reason_code) == ("autonomy_level", "HELD_FOR_APPROVAL")
    assert run_chain(replace(low, approval_granted=True)).outcome == "allowed"


def test_approval_required_and_not_granted_is_409_code() -> None:
    result = run_chain(_ctx(approval_required=True))
    assert (result.guard_name, result.reason_code) == ("approval", "APPROVAL_REQUIRED")
    assert result.outcome == "refused"
    assert run_chain(_ctx(approval_required=True, approval_granted=True)).outcome == "allowed"


def test_adding_a_guard_does_not_change_the_others() -> None:
    @dataclass(frozen=True)
    class Freeze(Guard):
        name: str = "change_freeze"

        def check(self, ctx: ActionContext) -> GuardDecision:
            return GuardDecision(False, "FREEZE", "change freeze in force", {})

    baseline = run_chain(_ctx(reversible=False))
    extended = run_chain(_ctx(reversible=False), guards=(Freeze(), *DEFAULT_GUARDS))
    assert extended.guard_name == "change_freeze"
    baseline_map = dict(baseline.decisions)
    assert baseline_map["reversibility"].reason_code == "IRREVERSIBLE"
    assert [name for name, _ in extended.decisions] == ["change_freeze"]


# ---- severity from measured numbers ---------------------------------------------------------


def _indicator(letter: str) -> tuple[IndicatorReport, list[dict[str, Any]]]:
    data = load_scenario(letter)
    start = to_utc(datetime.fromisoformat(data["window"]["start"]))
    end = to_utc(datetime.fromisoformat(data["window"]["end"]))
    table = data["request_observations"]
    observations = [
        from_fixture_row(table["columns"], row, n, start) for n, row in enumerate(table["rows"], 1)
    ]
    slo = load_slo(REPO_ROOT / "config" / "slo.yaml")
    rules = build_rules(slo.exclusions)
    window = Window(start, end)
    report = compute_indicator(observations, rules, objective=OBJECTIVE, window=window)
    kept = split_request_population(observations, rules).kept
    ladder = BurnLadder(slo.burn_rate_ladder).evaluate(kept, objective=OBJECTIVE, window_end=end)
    tier_eval = next((ev for ev in ladder.tiers if ev.tier == ladder.governing_tier), None)
    report = replace(
        report,
        tier=ladder.governing_tier,
        page=ladder.page,
        long_window_burn=tier_eval.long_burn if tier_eval else None,
        short_window_burn=tier_eval.short_burn if tier_eval else None,
    )
    return report, list(data["trace_spans"])


def test_scenario_a_is_sev1_with_measured_burn_over_threshold() -> None:
    report, _ = _indicator("A")
    assert report.page is True
    sev, reason = assign_severity(report, BlastRadius("service", "ledger-service"))
    assert sev == "SEV-1"
    assert "142x ≥ 14.4x" in reason


def test_scenario_e_is_sev2_names_crashed_pod_and_shows_burn_below_threshold() -> None:
    report, spans = _indicator("E")
    pod = next(s["attributes"]["k8s.pod.name"] for s in spans if "k8s.pod.name" in s["attributes"])
    assert report.page is False
    sev, reason = assign_severity(report, BlastRadius("pod", pod))
    assert sev == "SEV-2"
    assert pod in reason
    assert "below" in reason and "14.4x" in reason
    assert "0.4x" in reason


def test_no_page_and_zero_user_visible_errors_is_sev3() -> None:
    report, _ = _indicator("E")
    quiet = replace(report, user_visible_errors=0, burn_rate=0.0)
    sev, reason = assign_severity(quiet, BlastRadius("service", "payments-api"))
    assert sev == "SEV-3"
    assert "no measured user-visible impact" in reason


def test_page_wins_over_subset_scope() -> None:
    report, _ = _indicator("A")
    sev, _ = assign_severity(report, BlastRadius("pod", "ledger-service-pod-1"))
    assert sev == "SEV-1"


def test_service_wide_unpaged_impact_is_sev2() -> None:
    report, _ = _indicator("E")
    wide = replace(report, user_visible_errors=40, burn_rate=2.0)
    sev, reason = assign_severity(wide, BlastRadius("service", "payments-api"))
    assert sev == "SEV-2"
    assert "service-wide" in reason


@pytest.mark.parametrize("scope", ["pod", "route", "canary"])
def test_subset_scopes_are_sev2_without_page(scope: str) -> None:
    report, _ = _indicator("E")
    sev, _ = assign_severity(report, BlastRadius(scope, "x"))  # type: ignore[arg-type]
    assert sev == "SEV-2"
