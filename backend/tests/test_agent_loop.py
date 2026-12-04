"""Tests for R15 BoundedAgentLoop: L0-L3 autonomy, typed tools, budgets, and trajectories."""

from __future__ import annotations

from cha_bagan.core.agent.loop import AgentBudget, BoundedAgentLoop


def _mock_tools():
    calls: list[str] = []

    def make(name: str):
        def _fn(args: dict) -> dict:
            calls.append(name)
            return {"ok": True, "tool": name, "tokens": 50}

        return _fn

    return calls, {
        "query_metrics": make("query_metrics"),
        "query_logs": make("query_logs"),
        "get_trace": make("get_trace"),
        "list_changes": make("list_changes"),
        "propose_attribution": make("propose_attribution"),
        "propose_plan": make("propose_plan"),
        "open_revert_pr": make("open_revert_pr"),
    }


def test_l2_holds_write_while_l3_executes() -> None:
    calls, tools = _mock_tools()
    loop = BoundedAgentLoop(tools)
    plan = [
        ("Observe", "query_metrics", {"service": "payments-api"}, "Check edge SLI"),
        ("Plan", "propose_plan", {"target": "DestinationRule/ledger-service"}, "Propose pool revert"),
        ("Act", "open_revert_pr", {"target": "DestinationRule/ledger-service"}, "Open revert PR"),
    ]

    res_l2 = loop.run(plan, autonomy_level="L2", approval_granted=False)
    assert res_l2.trajectory[-1]["guardrail_decision"] == "HELD:requires_L3_at_L2"
    assert "open_revert_pr" not in calls

    res_l3 = loop.run(plan, autonomy_level="L3")
    assert res_l3.trajectory[-1]["guardrail_decision"] == "ALLOWED"
    assert "open_revert_pr" in calls


def test_kill_switch_forces_l0_and_loop_budget_stops() -> None:
    _calls, tools = _mock_tools()
    loop = BoundedAgentLoop(tools, budget=AgentBudget(max_identical_calls=2))

    res_ks = loop.run(
        [("Plan", "propose_plan", {"x": 1}, "Suggest")],
        autonomy_level="L3",
        kill_switch=True,
    )
    assert res_ks.autonomy_level == "L0"
    assert res_ks.trajectory[0]["guardrail_decision"] == "HELD:kill_switch_L0"

    res_loop = loop.run(
        [
            ("Observe", "query_metrics", {"a": 1}, "1"),
            ("Observe", "query_metrics", {"a": 1}, "2"),
            ("Observe", "query_metrics", {"a": 1}, "3"),
        ],
        autonomy_level="L2",
    )
    assert res_loop.escalated is True
    assert res_loop.stopped_reason == "LOOP_BUDGET_EXCEEDED"
