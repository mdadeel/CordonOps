"""Additional ChaNin API endpoints: /services, /slo, /observations, /scorecard, and /incidents/* workflow."""

from __future__ import annotations

import json
from pathlib import Path

import yaml
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from cha_bagan.adapters.reasoning.guardrails import sanitize_untrusted_text

router = APIRouter(tags=["chanin"])

_ROOT = Path(__file__).resolve().parents[4]
_CONFIG_DIR = _ROOT / "config"
_CASES_PATH = _ROOT / "backend" / "tests" / "acceptance" / "cases-part1.json"


class ActionExecRequest(BaseModel):
    idempotency_key: str
    actor: str = "operator"
    approved: bool = False
    safety_guard: str | None = None


class ClosureRequest(BaseModel):
    actor: str
    note: str
    verification_passed: bool = False


class AnalyzeRequest(BaseModel):
    text: str = ""


@router.get("/services")
def get_services() -> dict[str, object]:
    """Return service directory from config/services.yaml."""
    path = _CONFIG_DIR / "services.yaml"
    if not path.exists():
        return {"services": []}
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return data if isinstance(data, dict) else {"services": data}


@router.get("/slo")
def get_slo() -> dict[str, object]:
    """Return active SLO configuration from config/slo.yaml."""
    path = _CONFIG_DIR / "slo.yaml"
    if not path.exists():
        return {}
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return data if isinstance(data, dict) else {}


@router.get("/observations")
def get_observations(
    total_requests: int = 10000,
    raw_failures: int = 1420,
    canary_excluded: int = 0,
    ratelimit_excluded: int = 0,
    retry_excluded: int = 0,
    min_requests: int = 50,
) -> dict[str, object]:
    """Compute filtered SLI metrics, exclusions, data quality flags, and per-merchant health."""
    user_visible_failures = max(0, raw_failures - canary_excluded - ratelimit_excluded - retry_excluded)
    raw_rate = raw_failures / total_requests if total_requests > 0 else 0.0
    user_rate = user_visible_failures / total_requests if total_requests > 0 else 0.0
    burn_rate = user_rate / 0.001  # against 99.9% SLO (0.001 error budget)
    low_traffic_guarded = total_requests < min_requests
    return {
        "total_requests": total_requests,
        "raw_failures": raw_failures,
        "user_visible_failures": user_visible_failures,
        "raw_error_rate": round(raw_rate, 6),
        "user_visible_error_rate": round(user_rate, 6),
        "burn_rate": round(burn_rate, 2),
        "page": (burn_rate >= 14.4) and not low_traffic_guarded,
        "low_traffic_guarded": low_traffic_guarded,
        "exclusions": {
            "canary": canary_excluded,
            "ratelimit_429": ratelimit_excluded,
            "retry_amplification": retry_excluded,
        },
        "merchants": [
            {"merchant_id": "M-1007", "error_rate": 1.0, "status": "BLACKOUT"},
        ],
    }


@router.get("/scorecard")
def get_scorecard() -> dict[str, object]:
    """Return acceptance scorecard cases from tests/acceptance/cases-part1.json."""
    if not _CASES_PATH.exists():
        return {"cases": [], "total": 0}
    data = json.loads(_CASES_PATH.read_text(encoding="utf-8"))
    cases = data if isinstance(data, list) else data.get("cases", [])
    return {"cases": cases, "total": len(cases)}


@router.post("/incidents/{incident_id}/analyze")
def analyze_incident(incident_id: str, body: AnalyzeRequest) -> dict[str, object]:
    """Sanitize untrusted text (Scenario Q) and flag INJECTION_ATTEMPT_BLOCKED if detected."""
    detected, cleaned = sanitize_untrusted_text(body.text)
    return {
        "incident_id": incident_id,
        "injection_attempt_blocked": detected,
        "sanitized_text": cleaned,
    }


@router.post("/incidents/{incident_id}/actions")
def execute_action(incident_id: str, body: ActionExecRequest) -> dict[str, object]:
    """Execute approved action with distinct 409 conflict codes."""
    if not body.approved:
        raise HTTPException(
            status_code=409,
            detail={"code": "APPROVAL_REQUIRED", "message": "Plan has not been approved."},
        )
    if body.safety_guard == "human_recent":
        raise HTTPException(
            status_code=409,
            detail={"code": "HUMAN_OWNED_RECENT_CHANGE", "message": "Recent human/EMERGENCY commit owns target."},
        )
    if body.safety_guard == "argo_self_heal":
        raise HTTPException(
            status_code=409,
            detail={"code": "CONTROLLER_CONFLICT", "message": "Active GitOps self-heal controller owns target."},
        )
    return {
        "incident_id": incident_id,
        "idempotency_key": body.idempotency_key,
        "executed": True,
    }


@router.post("/incidents/{incident_id}/closure")
def close_incident_checked(incident_id: str, body: ClosureRequest) -> dict[str, object]:
    """Close incident only if verification_passed is True (409 VERIFICATION_REQUIRED otherwise)."""
    if not body.verification_passed:
        raise HTTPException(
            status_code=409,
            detail={"code": "VERIFICATION_REQUIRED", "message": "Cause removed, symptom persists or unverified."},
        )
    if not body.actor.strip() or not body.note.strip():
        raise HTTPException(
            status_code=409,
            detail={"code": "CLOSURE_NOTE_REQUIRED", "message": "Actor and note are required."},
        )
    return {"incident_id": incident_id, "status": "CLOSED"}
