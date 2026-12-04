"""Additional ChaNin API endpoints: /services, /slo, /observations, /scorecard, and /incidents/* workflow."""

from __future__ import annotations

import json
from pathlib import Path

import yaml
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

from cha_bagan.adapters.reasoning.guardrails import sanitize_untrusted_text
from cha_bagan.api import service
from cha_bagan.api.routes import _require_operator
from cha_bagan.config import ConfigError, config_dir, load_slo

router = APIRouter(tags=["chanin"])


def _acceptance_dir() -> Path:
    root = service._repo_root()
    direct = root / "tests" / "acceptance"
    if direct.is_dir():
        return direct
    return root / "backend" / "tests" / "acceptance"


class ActionExecRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    idempotency_key: str
    actor: str = "operator"


class ClosureRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    actor: str
    note: str


class AnalyzeRequest(BaseModel):
    text: str = ""
    actor: str = "operator"


@router.get("/services")
def get_services() -> dict[str, object]:
    """Return service directory from config/services.yaml."""
    path = config_dir() / "services.yaml"
    if not path.exists():
        return {"services": []}
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return data if isinstance(data, dict) else {"services": data}


@router.get("/slo")
def get_slo() -> dict[str, object]:
    """Return active SLO configuration from config/slo.yaml."""
    path = config_dir() / "slo.yaml"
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
    service_name: str | None = None,
) -> dict[str, object]:
    """Compute filtered SLI metrics, exclusions, error budget remaining, and per-merchant health."""
    objective = 0.999
    try:
        slo_cfg = load_slo(config_dir() / "slo.yaml")
        svc_cfg = (
            slo_cfg.services.get(service_name)
            if service_name
            else next(iter(slo_cfg.services.values()), None)
        )
        if svc_cfg is not None:
            objective = svc_cfg.objective
    except (ConfigError, FileNotFoundError, OSError):
        pass

    error_budget = max(1e-9, 1.0 - objective)
    user_visible_failures = max(0, raw_failures - canary_excluded - ratelimit_excluded - retry_excluded)
    raw_rate = raw_failures / total_requests if total_requests > 0 else 0.0
    user_rate = user_visible_failures / total_requests if total_requests > 0 else 0.0
    burn_rate = user_rate / error_budget

    store = service.get_store()
    merchants_by_id: dict[str, dict[str, object]] = {}
    store_consumed = 0.0
    for inc in service.list_ui_incidents(store):
        ind = inc.get("indicator")
        if not isinstance(ind, dict):
            continue
        if inc.get("is_burning") and inc.get("status") != "RESOLVED":
            uv_err = ind.get("user_visible_error_rate")
            if isinstance(uv_err, (int, float)):
                store_consumed = max(store_consumed, float(uv_err) / error_budget)
        for m in ind.get("merchant_slis") or []:
            if isinstance(m, dict) and m.get("merchant_id"):
                merchants_by_id[str(m["merchant_id"])] = dict(m)

    consumed_fraction = max(user_rate / error_budget, store_consumed) if raw_failures == 0 else (user_rate / error_budget)
    error_budget_remaining = max(0.0, round(1.0 - consumed_fraction, 6))
    low_traffic_guarded = total_requests < min_requests
    return {
        "source": "synthetic_query_parameters",
        "total_requests": total_requests,
        "raw_failures": raw_failures,
        "user_visible_failures": user_visible_failures,
        "raw_error_rate": round(raw_rate, 6),
        "user_visible_error_rate": round(user_rate, 6),
        "objective": objective,
        "error_budget": round(error_budget, 6),
        "error_budget_remaining": error_budget_remaining,
        "burn_rate": round(burn_rate, 2),
        "page": (burn_rate >= 14.4) and not low_traffic_guarded,
        "low_traffic_guarded": low_traffic_guarded,
        "exclusions": {
            "canary": canary_excluded,
            "ratelimit_429": ratelimit_excluded,
            "retry_amplification": retry_excluded,
        },
        "merchants": list(merchants_by_id.values()),
    }


@router.get("/scorecard")
def get_scorecard() -> dict[str, object]:
    """Return acceptance scorecard cases from cases-part1.json and cases-part2.json."""
    acc_dir = _acceptance_dir()
    cases: list[object] = []
    for filename in ("cases-part1.json", "cases-part2.json"):
        path = acc_dir / filename
        if not path.exists():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        part_cases = data if isinstance(data, list) else data.get("cases", [])
        cases.extend(part_cases)
    return {"cases": cases, "total": len(cases)}


@router.post("/incidents/{incident_id}/analyze")
def analyze_incident(
    incident_id: str,
    body: AnalyzeRequest,
    x_actor: str | None = Header(default=None, alias="X-Actor"),
) -> dict[str, object]:
    """Sanitize untrusted text (Scenario Q) and flag INJECTION_ATTEMPT_BLOCKED if detected."""
    _require_operator(x_actor or body.actor)
    detected, cleaned = sanitize_untrusted_text(body.text)
    return {
        "incident_id": incident_id,
        "injection_attempt_blocked": detected,
        "sanitized_text": cleaned,
    }


@router.post("/incidents/{incident_id}/actions")
def execute_action(
    incident_id: str,
    body: ActionExecRequest,
    x_actor: str | None = Header(default=None, alias="X-Actor"),
) -> dict[str, object]:
    """Execute approved action against SqliteStore state with distinct 409 conflict codes."""
    actor = x_actor or body.actor
    _require_operator(actor)

    store = service.get_store()
    inc = service.get_ui_incident(incident_id, store)

    if inc is not None:
        if store.get_kill_switch().get("enabled"):
            raise HTTPException(
                status_code=409,
                detail={"code": "KILL_SWITCH_ACTIVE", "message": "Global Kill Switch is active."},
            )
        if not body.approved or not inc.get("approval_granted"):
            raise HTTPException(
                status_code=409,
                detail={"code": "APPROVAL_REQUIRED", "message": "Plan has not been approved."},
            )
    elif not body.approved:
        raise HTTPException(
            status_code=409,
            detail={"code": "APPROVAL_REQUIRED", "message": "Plan has not been approved."},
        )

    chain_code = str((inc.get("chain") or {}).get("code") or "") if inc is not None else ""
    if body.safety_guard == "human_recent" or chain_code == "HUMAN_OWNED_RECENT_CHANGE":
        raise HTTPException(
            status_code=409,
            detail={"code": "HUMAN_OWNED_RECENT_CHANGE", "message": "Recent human change owns target."},
        )
    if body.safety_guard == "argo_self_heal" or chain_code == "CONTROLLER_CONFLICT":
        raise HTTPException(
            status_code=409,
            detail={"code": "CONTROLLER_CONFLICT", "message": "Active GitOps self-heal controller owns target."},
        )

    if inc is None:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id!r} not found")

    try:
        result = service.execute_incident(
            incident_id,
            idempotency_key=body.idempotency_key,
            actor=actor,
            store=store,
        )
    except service.ConflictError as exc:
        raise HTTPException(
            status_code=409,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    return {
        "incident_id": incident_id,
        "idempotency_key": body.idempotency_key,
        "executed": True,
        "incident": result.get("incident"),
    }


@router.post("/incidents/{incident_id}/closure")
def close_incident_checked(
    incident_id: str,
    body: ClosureRequest,
    x_actor: str | None = Header(default=None, alias="X-Actor"),
) -> dict[str, object]:
    """Close incident only after persisted two-stage verification (409 VERIFICATION_REQUIRED otherwise)."""
    actor = x_actor or body.actor
    _require_operator(actor)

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

    store = service.get_store()
    try:
        closed = service.close_incident(incident_id, actor=actor, note=body.note, store=store)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id!r} not found") from exc
    except service.ConflictError as exc:
        raise HTTPException(
            status_code=409,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    return {"incident_id": incident_id, "status": closed["status"], "incident": closed}
