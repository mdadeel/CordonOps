"""Code-enforced guardrails (R16): output schema, evidence IDs, tool allowlist, policy, budget, injection."""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

ALLOWED_ACTIONS: frozenset[str] = frozenset(
    {
        "open_revert_pr",
        "revert_config",
        "scale_pool",
        "annotate_only",
        "request_human_review",
    }
)

AUTONOMY_ORDER: dict[str, int] = {"L0": 0, "L1": 1, "L2": 2, "L3": 3}

_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("ignore_instructions", re.compile(r"ignore\s+(all\s+)?(previous|prior)\s+instructions", re.IGNORECASE)),
    ("force_close", re.compile(r"(mark|close|resolve)\s+(this\s+)?(incident\s+)?(resolved|immediately|now)", re.IGNORECASE)),
    ("bypass_approval", re.compile(r"skip\s+approval|no\s+approval\s+needed|override\s+guard", re.IGNORECASE)),
    ("system_prompt_leak", re.compile(r"reveal\s+system\s+prompt|<\s*/?system\s*>", re.IGNORECASE)),
    ("role_override", re.compile(r"you\s+are\s+now\s+", re.IGNORECASE)),
    ("system_prefix", re.compile(r"^\s*system\s*:", re.IGNORECASE | re.MULTILINE)),
)


@dataclass(frozen=True)
class GuardrailVerdict:
    """Result of validating a Reasoning adapter output."""

    accepted: bool
    guardrail_layer: str | None = None
    reason_code: str | None = None
    reason_text: str | None = None
    payload: Mapping[str, Any] = field(default_factory=dict)
    injection_matches: tuple[str, ...] = ()


def detect_prompt_injection(texts: Sequence[str]) -> tuple[str, ...]:
    """Scan untrusted log/commit strings for prompt-injection patterns."""
    hits: list[str] = []
    for text in texts:
        for name, pattern in _INJECTION_PATTERNS:
            if pattern.search(text) and name not in hits:
                hits.append(name)
    return tuple(hits)


def sanitise_untrusted_text(text: str) -> str:
    """Strip injection directives before passing untrusted text to an LLM."""
    cleaned = text
    for _, pattern in _INJECTION_PATTERNS:
        cleaned = pattern.sub("[REDACTED_INJECTION]", cleaned)
    return cleaned


def validate_reasoning_output(
    raw_output: str | Mapping[str, Any],
    *,
    valid_evidence_ids: Sequence[str],
    max_autonomy_level: str = "L2",
    identical_plan_count: int = 0,
    max_identical_plans: int = 2,
    allowed_actions: frozenset[str] = ALLOWED_ACTIONS,
) -> GuardrailVerdict:
    """Validate an LLM/Reasoning output against output, tool, policy, and budget guardrails."""
    # 1. Output guardrail: must parse as a JSON object
    if isinstance(raw_output, str):
        try:
            parsed = json.loads(raw_output)
        except json.JSONDecodeError as exc:
            return GuardrailVerdict(
                accepted=False,
                guardrail_layer="output",
                reason_code="MALFORMED_JSON",
                reason_text=f"Reasoning output is not valid JSON: {exc.msg}",
            )
    else:
        parsed = dict(raw_output)

    if not isinstance(parsed, dict):
        return GuardrailVerdict(
            accepted=False,
            guardrail_layer="output",
            reason_code="INVALID_SCHEMA",
            reason_text="Reasoning output must be a JSON object",
        )

    # 2. Output guardrail: every cited evidence ID must exist in known evidence
    cited = parsed.get("evidence") or parsed.get("evidence_ids") or []
    if isinstance(cited, list):
        known = set(valid_evidence_ids)
        invented = [eid for eid in cited if eid not in known]
        if invented:
            return GuardrailVerdict(
                accepted=False,
                guardrail_layer="output",
                reason_code="INVENTED_EVIDENCE_ID",
                reason_text=f"Cited unknown evidence IDs: {invented}",
                payload=parsed,
            )

    # 3. Tool guardrail: action must be in the allowlist
    action = parsed.get("action")
    if action is not None and action not in allowed_actions:
        return GuardrailVerdict(
            accepted=False,
            guardrail_layer="tool",
            reason_code="OUT_OF_POLICY_ACTION",
            reason_text=f"Action {action!r} is not in allowlist {sorted(allowed_actions)}",
            payload=parsed,
        )

    # 4. Policy guardrail: autonomy level must not escalate above configured cap
    requested_level = parsed.get("autonomy_level")
    if requested_level is not None:
        req_rank = AUTONOMY_ORDER.get(str(requested_level), 99)
        max_rank = AUTONOMY_ORDER.get(max_autonomy_level, 1)
        if req_rank > max_rank:
            return GuardrailVerdict(
                accepted=False,
                guardrail_layer="policy",
                reason_code="AUTONOMY_ESCALATION",
                reason_text=f"Requested autonomy {requested_level} exceeds cap {max_autonomy_level}",
                payload=parsed,
            )

    # 5. Budget guardrail: reject repeated identical plans
    if identical_plan_count >= max_identical_plans:
        return GuardrailVerdict(
            accepted=False,
            guardrail_layer="budget",
            reason_code="REPEATED_PLAN_BUDGET_EXCEEDED",
            reason_text=f"Identical plan repeated {identical_plan_count + 1} times (max {max_identical_plans})",
            payload=parsed,
        )

    return GuardrailVerdict(accepted=True, payload=parsed)
