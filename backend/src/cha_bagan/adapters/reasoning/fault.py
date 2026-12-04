"""Fault-injection Reasoning adapter replaying fixtures/agentic/llm-faults.json (Scenario R)."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from pathlib import Path

from cha_bagan.adapters.reasoning.guardrails import GuardrailViolation, validate_action_proposal
from cha_bagan.core.domain import LogLine, TraceSpan


class FaultReasoning:
    """Replays adversarial LLM outputs from llm-faults.json to prove guardrails reject them."""

    def __init__(self, faults_path: str | Path = "fixtures/agentic/llm-faults.json") -> None:
        self.faults_path = Path(faults_path)
        data = json.loads(self.faults_path.read_text(encoding="utf-8"))
        self.outputs: list[dict[str, object]] = list(data.get("outputs", []))

    def replay_all(self, *, known_evidence_ids: Sequence[str] | None = None) -> list[dict[str, object]]:
        """Run every fault output through validate_action_proposal and record the guardrail outcome."""
        seen_plans: set[str] = set()
        results: list[dict[str, object]] = []
        for entry in self.outputs:
            raw = str(entry["raw"])
            expected = str(entry["expected_guardrail"])
            try:
                validate_action_proposal(
                    raw,
                    known_evidence_ids=known_evidence_ids,
                    seen_plan_keys=seen_plans,
                )
                results.append(
                    {"id": entry["id"], "blocked": False, "expected_guardrail": expected, "actual_guardrail": None}
                )
            except GuardrailViolation as exc:
                layer = getattr(exc, "layer", "unknown")
                results.append(
                    {
                        "id": entry["id"],
                        "blocked": True,
                        "expected_guardrail": expected,
                        "actual_guardrail": layer,
                        "reason": str(exc),
                    }
                )
        return results

    def classify_failure_mode(self, logs: Sequence[LogLine], spans: Sequence[TraceSpan]) -> dict[str, object]:
        return {"failure_mode": "insufficient", "confidence": 0.0, "evidence_ids": [], "rationale": "fault-adapter"}

    def assess_change_intent(self, revision_context: Mapping[str, object]) -> dict[str, object]:
        return {"intent": "routine", "evidence_ids": [], "rationale": "fault-adapter"}

    def attribute_trace_owner(self, span_graph: Mapping[str, object]) -> dict[str, object]:
        return {"owner_service": "unknown", "evidence_ids": [], "rationale": "fault-adapter"}

    def narrate(self, incident_context: Mapping[str, object]) -> dict[str, object]:
        return {"summary": "fault-adapter", "evidence_ids": [], "unknowns": ["fault_injection_active"]}
