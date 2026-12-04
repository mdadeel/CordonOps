"""Simulated-cluster Remediation adapter with idempotency_key deduplication."""

from __future__ import annotations

from collections.abc import Mapping


class SimulatedClusterRemediation:
    """In-memory simulated cluster implementing the Remediation port."""

    def __init__(self) -> None:
        self._applied: dict[str, dict[str, object]] = {}
        self.cluster_state: dict[str, dict[str, object]] = {}

    def dry_run(self, action: Mapping[str, object]) -> dict[str, object]:
        target = str(action.get("target", "unknown"))
        act = str(action.get("action", "none"))
        field = str(action.get("field", ""))
        to_value = action.get("to_value")
        return {
            "dry_run": True,
            "action": act,
            "target": target,
            "field": field,
            "to_value": to_value,
            "summary": f"Would execute {act} on {target} ({field}={to_value})",
        }

    def apply(self, action: Mapping[str, object], idempotency_key: str) -> dict[str, object]:
        if idempotency_key in self._applied:
            cached = dict(self._applied[idempotency_key])
            cached["deduplicated"] = True
            return cached

        target = str(action.get("target", "unknown"))
        act = str(action.get("action", "none"))
        field = str(action.get("field", ""))
        to_value = action.get("to_value")

        svc_state = self.cluster_state.setdefault(target, {})
        if field:
            svc_state[field] = to_value
        svc_state["last_action"] = act

        result: dict[str, object] = {
            "applied": True,
            "deduplicated": False,
            "idempotency_key": idempotency_key,
            "action": act,
            "target": target,
            "field": field,
            "to_value": to_value,
        }
        self._applied[idempotency_key] = dict(result)
        return result
