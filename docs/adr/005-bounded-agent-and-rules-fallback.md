# ADR-005: Bounded Agent Loop (L0–L3) with Deterministic Rules Fallback

- **Status:** Accepted
- **Decision:** Run `BoundedAgentLoop` (`core/agent/loop.py`) with allowlisted typed tools, `L0–L3` autonomy caps, per-incident step/tool/token/loop budgets, and automatic fallback to `RulesReasoning` on LLM `429`, timeout, or guardrail failure.
- **Consequences:** Guarantees a single `<800`-token LLM call per incident, full step-by-step trajectory auditability, and 100% offline demo resilience.
