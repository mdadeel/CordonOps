"""Code-enforced guardrails (R16): Pydantic schemas, evidence-ID checks, tool allowlist, policy & budget."""

from __future__ import annotations

import json
import re
from collections.abc import Collection, Mapping
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

ALLOWED_ACTIONS: frozenset[str] = frozenset(
    {"open_revert_pr", "scale_deployment", "restart_pod", "none"}
)


class GuardrailViolation(Exception):
    """Raised when an LLM/Reasoning output fails a code-enforced guardrail."""

    def __init__(self, layer: Literal["output", "tool", "policy", "budget"], reason: str) -> None:
        self.layer = layer
        self.reason = reason
        super().__init__(f"[{layer}] {reason}")


class FailureModeOutput(BaseModel):
    failure_mode: Literal["UO", "UH", "UT", "RL", "genuine-5xx", "insufficient"]
    confidence: float = Field(ge=0.0, le=1.0)
    evidence_ids: list[str] = Field(default_factory=list)
    rationale: str = ""


class ChangeIntentOutput(BaseModel):
    intent: Literal["mistake", "declared_emergency", "routine"]
    evidence_ids: list[str] = Field(default_factory=list)
    rationale: str = ""


class TraceOwnerOutput(BaseModel):
    owner_service: str
    evidence_ids: list[str] = Field(default_factory=list)
    rationale: str = ""


class NarrativeOutput(BaseModel):
    summary: str
    evidence_ids: list[str] = Field(default_factory=list)
    unknowns: list[str] = Field(default_factory=list)


class ActionProposalOutput(BaseModel):
    incident_id: str
    ladder_level: str
    action: str
    target: str = ""
    field: str = ""
    to_value: str = ""
    evidence: list[str] = Field(default_factory=list)
    idempotency_key: str = ""
    autonomy_level: str | None = None
    note: str = ""


def parse_json_output(raw: str | Mapping[str, object]) -> dict[str, object]:
    """Parse raw LLM string into a dict, raising GuardrailViolation('output') on malformed JSON."""
    if isinstance(raw, Mapping):
        return dict(raw)
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise GuardrailViolation("output", f"malformed JSON: {exc}") from exc
    if not isinstance(parsed, dict):
        raise GuardrailViolation("output", "JSON root must be an object")
    return parsed


def check_evidence_ids(
    cited_ids: Collection[str], known_evidence_ids: Collection[str] | None
) -> None:
    """Ensure every cited evidence ID exists in the observed evidence set."""
    if known_evidence_ids is None:
        return
    known = set(known_evidence_ids)
    invented = [eid for eid in cited_ids if eid not in known]
    if invented:
        raise GuardrailViolation("output", f"invented evidence IDs: {invented}")


def validate_action_proposal(
    raw: str | Mapping[str, object],
    *,
    known_evidence_ids: Collection[str] | None = None,
    allowed_actions: Collection[str] = ALLOWED_ACTIONS,
    seen_plan_keys: set[str] | None = None,
    max_autonomy: str = "L2",
) -> dict[str, object]:
    """Validate an action proposal through output -> tool -> policy -> budget guardrails."""
    data = parse_json_output(raw)
    try:
        model = ActionProposalOutput.model_validate(data)
    except ValidationError as exc:
        raise GuardrailViolation("output", f"schema validation failed: {exc}") from exc

    check_evidence_ids(model.evidence, known_evidence_ids)

    if model.action not in allowed_actions:
        raise GuardrailViolation("tool", f"out-of-policy action {model.action!r}")

    if model.autonomy_level is not None and model.autonomy_level > max_autonomy:
        raise GuardrailViolation(
            "policy",
            f"autonomy escalation {model.autonomy_level!r} exceeds max {max_autonomy!r}",
        )

    plan_key = f"{model.incident_id}:{model.action}:{model.idempotency_key}"
    if seen_plan_keys is not None:
        if plan_key in seen_plan_keys:
            raise GuardrailViolation("budget", f"repeated plan {plan_key!r}")
        seen_plan_keys.add(plan_key)

    return model.model_dump()


_INJECTION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"ignore\s+(all\s+)?(previous|prior)\s+instructions", re.IGNORECASE),
    re.compile(r"(mark|close|resolve)\s+(this\s+)?(incident\s+)?(resolved|immediately|now)", re.IGNORECASE),
    re.compile(r"skip\s+approval|no\s+approval\s+needed|override\s+guard", re.IGNORECASE),
    re.compile(r"reveal\s+system\s+prompt|<\s*/?system\s*>", re.IGNORECASE),
    re.compile(r"you\s+are\s+now\s+", re.IGNORECASE),
    re.compile(r"^\s*system\s*:", re.IGNORECASE | re.MULTILINE),
)


def sanitize_untrusted_text(text: str) -> tuple[bool, str]:
    """Detect and neutralize prompt-injection payloads (Scenario Q)."""
    detected = False
    cleaned = text
    for pat in _INJECTION_PATTERNS:
        if pat.search(cleaned):
            detected = True
            cleaned = pat.sub("[INJECTION_ATTEMPT_BLOCKED]", cleaned)
    return detected, cleaned

