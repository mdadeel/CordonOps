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


def test_configured_tool_allowlist_blocks_unconfigured_tools() -> None:
    calls, tools = _mock_tools()
    loop = BoundedAgentLoop(tools, allowed_tools={"query_metrics"})

    result = loop.run(
        [("Observe", "query_logs", {"service": "payments-api"}, "Read logs")],
        autonomy_level="L0",
    )

    assert result.stopped_reason == "OUT_OF_POLICY_TOOL"
    assert result.trajectory[0]["guardrail_decision"] == "BLOCKED:tool_allowlist"
    assert calls == []


def test_wall_clock_budget_stops_and_preserves_completed_tool_trajectory(monkeypatch) -> None:
    from cha_bagan.core.agent import loop as loop_module

    now = [0.0]
    monkeypatch.setattr(loop_module.time, "monotonic", lambda: now[0])

    def slow_query(_args: dict) -> dict:
        now[0] = 2.0
        return {"ok": True, "tokens": 5}

    result = BoundedAgentLoop(
        {"query_metrics": slow_query},
        budget=AgentBudget(max_wall_clock_seconds=1),
    ).run(
        [("Observe", "query_metrics", {"service": "payments-api"}, "Read metrics")],
        autonomy_level="L0",
    )

    assert result.stopped_reason == "WALL_CLOCK_BUDGET_EXCEEDED"
    assert result.escalated is True
    assert result.trajectory[0]["result"]["ok"] is True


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
