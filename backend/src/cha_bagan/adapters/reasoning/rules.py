"""Deterministic rules-based Reasoning adapter."""

from __future__ import annotations

from collections.abc import Mapping, Sequence

from cha_bagan.core.domain import LogLine, TraceSpan


class RulesReasoning:
    """Deterministic implementation of the Reasoning port."""

    def classify_failure_mode(
        self, logs: Sequence[LogLine], spans: Sequence[TraceSpan]
    ) -> dict[str, object]:
        if not logs and not spans:
            return {
                "failure_mode": "insufficient",
                "confidence": 0.0,
                "evidence_ids": [],
                "rationale": "No logs or spans provided.",
            }
        evidence_ids = [log_line.id for log_line in logs[:3]] + [s.id for s in spans[:3]]
        for log in logs:
            msg = log.message.upper()
            for code in ("UO", "UH", "UT", "RL"):
                if code in msg:
                    return {
                        "failure_mode": code,
                        "confidence": 0.9,
                        "evidence_ids": evidence_ids,
                        "rationale": f"Matched proxy flag {code} in log {log.id}.",
                    }
        return {
            "failure_mode": "genuine-5xx",
            "confidence": 0.75,
            "evidence_ids": evidence_ids,
            "rationale": "Defaulted to genuine-5xx from available telemetry.",
        }

    def assess_change_intent(self, revision_context: Mapping[str, object]) -> dict[str, object]:
        msg = str(revision_context.get("message", ""))
        eid = str(revision_context.get("id", "CHG-0"))
        if "EMERGENCY-" in msg.upper():
            intent = "declared_emergency"
        elif any(k in msg.lower() for k in ("typo", "fix", "revert", "oops", "hotfix")):
            intent = "mistake"
        else:
            intent = "routine"
        return {
            "intent": intent,
            "evidence_ids": [eid],
            "rationale": f"Classified commit message as {intent}.",
        }

    def attribute_trace_owner(self, span_graph: Mapping[str, object]) -> dict[str, object]:
        owner = str(span_graph.get("root_cause_service") or span_graph.get("callee") or "unknown")
        eids = [str(x) for x in span_graph.get("evidence_ids", [])]  # type: ignore[union-attr]
        return {
            "owner_service": owner,
            "evidence_ids": eids,
            "rationale": f"Attributed failing trace to {owner}.",
        }

    def narrate(self, incident_context: Mapping[str, object]) -> dict[str, object]:
        inc_id = str(incident_context.get("incident_id") or incident_context.get("id") or "incident")
        service = str(
            incident_context.get("service")
            or incident_context.get("object")
            or incident_context.get("target")
            or incident_context.get("blast")
            or incident_context.get("title")
            or "service mesh"
        )
        eids = [str(x) for x in incident_context.get("evidence_ids", [])]  # type: ignore[union-attr]
        return {
            "summary": f"Incident {inc_id} on {service} investigated via deterministic rules.",
            "evidence_ids": eids,
            "unknowns": [],
        }
