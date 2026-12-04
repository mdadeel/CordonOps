"""Bounded agent loop (R15): Observe -> Plan -> Act -> Reflect with typed tools and L0-L3 autonomy."""

from __future__ import annotations

import hashlib
import json
import time
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from typing import Any, Literal

AutonomyLevel = Literal["L0", "L1", "L2", "L3"]
AUTONOMY_ORDER: dict[str, int] = {"L0": 0, "L1": 1, "L2": 2, "L3": 3}

READ_TOOLS: frozenset[str] = frozenset({"query_metrics", "query_logs", "get_trace", "list_changes"})
SUGGEST_TOOLS: frozenset[str] = frozenset({"propose_attribution", "propose_plan"})
WRITE_TOOLS: frozenset[str] = frozenset({"open_revert_pr", "revert_config", "scale_pool"})
ALLOWED_TOOLS: frozenset[str] = READ_TOOLS | SUGGEST_TOOLS | WRITE_TOOLS


@dataclass(frozen=True)
class TrajectoryStep:
    """One recorded step of the bounded agent loop."""

    step: int
    phase: Literal["Observe", "Plan", "Act", "Reflect"]
    tool: str
    arguments: dict[str, Any]
    input_digest: str
    reasoning_summary: str
    result: dict[str, Any]
    guardrail_decision: str
    duration_ms: int
    tokens: int = 0


@dataclass(frozen=True)
class AgentBudget:
    """Hard code-enforced per-incident execution limits."""

    max_steps: int = 12
    max_tool_calls: int = 10
    max_tokens: int = 2400
    max_identical_calls: int = 2
    max_wall_clock_seconds: int = 300


@dataclass
class AgentRunResult:
    """Output of one bounded agent run."""

    autonomy_level: AutonomyLevel
    stopped_reason: str
    escalated: bool
    trajectory: list[dict[str, Any]] = field(default_factory=list)
    total_tokens: int = 0


def _digest(data: Any) -> str:
    raw = json.dumps(data, sort_keys=True, default=str).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:12]


def _required_autonomy(tool: str, *, is_idempotent_reversible: bool = True) -> AutonomyLevel:
    if tool in READ_TOOLS:
        return "L0"
    if tool in SUGGEST_TOOLS:
        return "L1"
    if tool in WRITE_TOOLS:
        return "L3" if is_idempotent_reversible else "L2"
    return "L2"


class BoundedAgentLoop:
    """Executes typed tools within autonomy (L0-L3) and budget guardrails."""

    def __init__(
        self,
        tools: Mapping[str, Callable[[dict[str, Any]], dict[str, Any]]],
        *,
        budget: AgentBudget | None = None,
        allowed_tools: Iterable[str] | None = None,
    ) -> None:
        self._tools = dict(tools)
        self._budget = budget or AgentBudget()
        self._allowed_tools = ALLOWED_TOOLS if allowed_tools is None else ALLOWED_TOOLS.intersection(allowed_tools)

    def run(
        self,
        plan_calls: Sequence[tuple[Literal["Observe", "Plan", "Act", "Reflect"], str, dict[str, Any], str]],
        *,
        autonomy_level: AutonomyLevel = "L2",
        kill_switch: bool = False,
        approval_granted: bool = False,
    ) -> AgentRunResult:
        """Run planned tool steps under L0-L3, kill-switch, allowlist, and budget caps."""
        effective_level: AutonomyLevel = "L0" if kill_switch else autonomy_level
        trajectory: list[TrajectoryStep] = []
        seen_calls: dict[str, int] = {}
        total_tokens = 0
        tool_calls = 0
        started = time.monotonic()

        for idx, (phase, tool, args, rationale) in enumerate(plan_calls, start=1):
            if time.monotonic() - started >= self._budget.max_wall_clock_seconds:
                return AgentRunResult(
                    autonomy_level=effective_level,
                    stopped_reason="WALL_CLOCK_BUDGET_EXCEEDED",
                    escalated=True,
                    trajectory=[asdict(s) for s in trajectory],
                    total_tokens=total_tokens,
                )
            if idx > self._budget.max_steps or tool_calls >= self._budget.max_tool_calls:
                return AgentRunResult(
                    autonomy_level=effective_level,
                    stopped_reason="STEP_OR_TOOL_BUDGET_EXCEEDED",
                    escalated=True,
                    trajectory=[asdict(s) for s in trajectory],
                    total_tokens=total_tokens,
                )

            sig = f"{tool}:{_digest(args)}"
            seen_calls[sig] = seen_calls.get(sig, 0) + 1
            if seen_calls[sig] > self._budget.max_identical_calls:
                return AgentRunResult(
                    autonomy_level=effective_level,
                    stopped_reason="LOOP_BUDGET_EXCEEDED",
                    escalated=True,
                    trajectory=[asdict(s) for s in trajectory],
                    total_tokens=total_tokens,
                )

            if tool not in self._allowed_tools or tool not in self._tools:
                trajectory.append(
                    TrajectoryStep(
                        step=idx,
                        phase=phase,
                        tool=tool,
                        arguments=dict(args),
                        input_digest=_digest(args),
                        reasoning_summary=rationale,
                        result={"blocked": True, "reason": "TOOL_NOT_ALLOWLISTED"},
                        guardrail_decision="BLOCKED:tool_allowlist",
                        duration_ms=0,
                    )
                )
                return AgentRunResult(
                    autonomy_level=effective_level,
                    stopped_reason="OUT_OF_POLICY_TOOL",
                    escalated=True,
                    trajectory=[asdict(s) for s in trajectory],
                    total_tokens=total_tokens,
                )

            req_level = _required_autonomy(
                tool, is_idempotent_reversible=bool(args.get("idempotent_reversible", True))
            )
            if AUTONOMY_ORDER[effective_level] < AUTONOMY_ORDER[req_level] and not (
                effective_level == "L2" and approval_granted and tool in WRITE_TOOLS
            ):
                decision = (
                    "HELD:kill_switch_L0"
                    if kill_switch
                    else f"HELD:requires_{req_level}_at_{effective_level}"
                )
                trajectory.append(
                    TrajectoryStep(
                        step=idx,
                        phase=phase,
                        tool=tool,
                        arguments=dict(args),
                        input_digest=_digest(args),
                        reasoning_summary=rationale,
                        result={"held": True, "required_autonomy": req_level},
                        guardrail_decision=decision,
                        duration_ms=0,
                    )
                )
                continue

            t0 = time.monotonic()
            out = self._tools[tool](dict(args))
            dt = int((time.monotonic() - t0) * 1000)
            step_tokens = int(out.get("tokens", 0))
            total_tokens += step_tokens
            tool_calls += 1

            trajectory.append(
                TrajectoryStep(
                    step=idx,
                    phase=phase,
                    tool=tool,
                    arguments=dict(args),
                    input_digest=_digest(args),
                    reasoning_summary=rationale,
                    result=out,
                    guardrail_decision="ALLOWED",
                    duration_ms=dt,
                    tokens=step_tokens,
                )
            )
            if total_tokens > self._budget.max_tokens:
                return AgentRunResult(
                    autonomy_level=effective_level,
                    stopped_reason="TOKEN_BUDGET_EXCEEDED",
                    escalated=True,
                    trajectory=[asdict(s) for s in trajectory],
                    total_tokens=total_tokens,
                )
            if time.monotonic() - started >= self._budget.max_wall_clock_seconds:
                return AgentRunResult(
                    autonomy_level=effective_level,
                    stopped_reason="WALL_CLOCK_BUDGET_EXCEEDED",
                    escalated=True,
                    trajectory=[asdict(s) for s in trajectory],
                    total_tokens=total_tokens,
                )

        return AgentRunResult(
            autonomy_level=effective_level,
            stopped_reason="COMPLETED",
            escalated=False,
            trajectory=[asdict(s) for s in trajectory],
            total_tokens=total_tokens,
        )
