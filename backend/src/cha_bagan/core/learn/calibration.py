"""Calibration metrics, post-incident review (PIR) generator, and correction reuse (R14)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any


def compute_calibration(incidents: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Compute attribution completeness, abstention rate, and evidence-path presence.

    The fixture set has no hidden ground truth, so correctness/precision cannot be measured here.
    """
    total = len(incidents)
    if total == 0:
        return {
            "total_incidents": 0,
            "attribution_completeness": 1.0,
            "attribution_precision": 1.0,  # Deprecated compatibility alias; not ground-truth precision.
            "abstention_rate": 0.0,
            "evidence_path_validity": 1.0,
        }

    attributed = 0
    complete_attributed = 0
    abstained = 0
    valid_evidence = 0

    for inc in incidents:
        attr = inc.get("attribution") or {}
        status = attr.get("status")
        if status == "declined":
            abstained += 1
        elif status == "attributed":
            attributed += 1
            if attr.get("object_ref") and attr.get("field"):
                complete_attributed += 1
        ev = attr.get("evidence") or []
        if ev or status == "declined":
            valid_evidence += 1

    completeness = round(complete_attributed / attributed, 4) if attributed else 1.0
    return {
        "total_incidents": total,
        "attribution_completeness": completeness,
        "attribution_precision": completeness,  # Deprecated compatibility alias; not ground-truth precision.
        "abstention_rate": round(abstained / total, 4),
        "evidence_path_validity": round(valid_evidence / total, 4),
    }


def generate_post_incident_review(
    incident: Mapping[str, Any],
    audit_events: Sequence[Mapping[str, Any]],
) -> str:
    """Draft a Markdown post-incident review from incident state and audit history."""
    ind = incident.get("indicator") or {}
    attr = incident.get("attribution") or {}
    lines = [
        f"# Post-Incident Review: {incident.get('id')}",
        f"- **Scenario:** {incident.get('scenario_id')} | **Status:** {incident.get('status')} | **Severity:** {incident.get('severity')}",
        f"- **User-Visible Error Rate:** {ind.get('user_visible_error_rate', 0):.4%} (Burn: {ind.get('burn_rate', 0):.2f}x)",
        f"- **Attributed Cause:** {attr.get('object_ref') or 'None (declined)'} · `{attr.get('field') or '-'}`",
        f"- **Evidence IDs:** {', '.join(str(e.get('id', '')) for e in (attr.get('evidence') or [])) or 'None'}",
        "",
        "## Decision Timeline",
    ]
    for ev in audit_events:
        if ev.get("entity_id") == incident.get("id"):
            lines.append(f"- `{ev.get('timestamp')}` **{ev.get('event_type')}** by `{ev.get('actor')}` ({ev.get('note', '')})")
    return "\n".join(lines)
