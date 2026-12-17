"""FastAPI HTTP routes for CordonOps."""

from __future__ import annotations

import os
from typing import Any, Literal

from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from cha_bagan.adapters.diagnostics import list_diagnostic_tools, run_readonly_diagnostics
from cha_bagan.api import service
from cha_bagan.core.alerts import AlertDeduplicator, AlertPayload, CorrelatedAlertGroup

router = APIRouter()


class ExecuteRequest(BaseModel):
    idempotency_key: str
    actor: str = "operator"


class ApproveRequest(BaseModel):
    actor: str = "operator"


class VerifyRequest(BaseModel):
    cause_reverted: bool
    symptom_cleared: bool
    actor: str = "verifier"


class KillSwitchRequest(BaseModel):
    active: bool
    actor: str = "operator"


class ReasoningModeRequest(BaseModel):
    mode: Literal["rules", "llm", "fault"]
    actor: str = "operator"


class ActorRequest(BaseModel):
    actor: str = "operator"


class AutonomyRequest(BaseModel):
    level: Literal["L0", "L1", "L2", "L3"]
    actor: str = "operator"


class OverrideRequest(BaseModel):
    object_ref: str | None = None
    field: str | None = None
    note: str = ""
    actor: str = "operator"


def _conflict_response(exc: service.ConflictError) -> JSONResponse:
    return JSONResponse(
        status_code=409,
        content={"code": exc.code, "message": exc.message, "details": exc.details},
    )


def _require_operator(actor: str) -> None:
    if actor.strip().lower() in ("viewer", "readonly", "read-only"):
        raise HTTPException(
            status_code=403,
            detail={"code": "FORBIDDEN", "message": "Viewer role cannot perform mutating actions."},
        )


@router.get("/scenarios")
def list_scenarios() -> dict[str, Any]:
    store = service.get_store()
    return {
        "scenarios": service._available_scenarios(),
        "active_scenario": store.get_state("active_scenario"),
    }


@router.post("/scenarios/{scenario_id}/load")
def load_scenario(
    scenario_id: str,
    body: ActorRequest | None = None,
    actor: str | None = None,
    x_actor: str | None = Header(default=None, alias="X-Actor"),
) -> dict[str, Any]:
    _require_operator(x_actor or actor or (body.actor if body else "operator"))
    try:
        incident = service.load_and_evaluate_scenario(scenario_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"incident": incident}


@router.post("/demo/reset")
def reset_demo(
    body: ActorRequest | None = None,
    actor: str | None = None,
    x_actor: str | None = Header(default=None, alias="X-Actor"),
) -> dict[str, str]:
    _require_operator(x_actor or actor or (body.actor if body else "operator"))
    if os.getenv("APP_ENV", "development").strip().lower() in ("production", "prod"):
        raise HTTPException(
            status_code=403,
            detail={"code": "FORBIDDEN", "message": "Demo reset is disabled in production."},
        )
    service.get_store().reset_demo_state()
    return {"status": "reset"}


@router.get("/incidents")
def list_incidents() -> dict[str, Any]:
    store = service.get_store()
    return {
        "incidents": service.list_ui_incidents(store),
        "kill_switch": bool(store.get_kill_switch().get("enabled", False)),
        "reasoning_mode": service.get_reasoning_mode(store),
    }


@router.get("/incidents/{incident_id}")
def get_incident(incident_id: str) -> dict[str, Any]:
    inc = service.get_ui_incident(incident_id)
    if inc is None:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id!r} not found")
    return {"incident": inc}


@router.post("/incidents/{incident_id}/approve", response_model=None)
def approve_incident(incident_id: str, body: ApproveRequest | None = None) -> dict[str, Any] | JSONResponse:
    actor = body.actor if body else "operator"
    _require_operator(actor)
    try:
        inc = service.approve_incident(incident_id, actor=actor)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id!r} not found") from exc
    except service.ConflictError as exc:
        return _conflict_response(exc)
    return {"incident": inc}


@router.post("/incidents/{incident_id}/execute", response_model=None)
def execute_incident(incident_id: str, body: ExecuteRequest) -> dict[str, Any] | JSONResponse:
    _require_operator(body.actor)
    try:
        return service.execute_incident(
            incident_id,
            idempotency_key=body.idempotency_key,
            actor=body.actor,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id!r} not found") from exc
    except service.ConflictError as exc:
        return _conflict_response(exc)


@router.post("/incidents/{incident_id}/verify", response_model=None)
def verify_incident(incident_id: str, body: VerifyRequest) -> dict[str, Any] | JSONResponse:
    _require_operator(body.actor)
    try:
        inc = service.verify_incident(
            incident_id,
            cause_reverted=body.cause_reverted,
            symptom_cleared=body.symptom_cleared,
            actor=body.actor,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id!r} not found") from exc
    except service.ConflictError as exc:
        return _conflict_response(exc)
    return {"incident": inc}


@router.post("/incidents/{incident_id}/close", response_model=None)
def close_incident(incident_id: str, body: ApproveRequest | None = None) -> dict[str, Any] | JSONResponse:
    actor = body.actor if body else "operator"
    _require_operator(actor)
    try:
        inc = service.close_incident(incident_id, actor=actor)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id!r} not found") from exc
    except service.ConflictError as exc:
        return _conflict_response(exc)
    return {"incident": inc}


@router.get("/kill-switch")
def get_kill_switch() -> dict[str, bool]:
    return {"active": bool(service.get_store().get_kill_switch().get("enabled", False))}


@router.post("/kill-switch")
def set_kill_switch(body: KillSwitchRequest) -> dict[str, Any]:
    _require_operator(body.actor)
    store = service.get_store()
    store.set_kill_switch(body.active, reason="ui-toggle", updated_by=body.actor)
    return {"active": body.active, "actor": body.actor}


@router.get("/reasoning-adapter")
def get_reasoning_adapter() -> dict[str, str]:
    return {"mode": service.get_reasoning_mode(service.get_store())}


@router.post("/reasoning-adapter")
def set_reasoning_adapter(
    body: ReasoningModeRequest,
    x_actor: str | None = Header(default=None, alias="X-Actor"),
) -> dict[str, str]:
    _require_operator(x_actor or body.actor)
    service.get_store().set_state("reasoning_adapter", body.mode)
    return {"mode": body.mode}


@router.get("/audit-logs")
def get_audit_logs(limit: int = 100, incident_id: str | None = None) -> dict[str, Any]:
    return {"events": service.get_store().all_audit_events(limit=limit, incident_id=incident_id)}


@router.get("/notifications")
def get_notifications() -> dict[str, Any]:
    return {"notifications": service.get_store().get_state("notifications", [])}


@router.get("/acceptance")
def get_acceptance_scorecard() -> dict[str, Any]:
    return service.evaluate_acceptance_scorecard()


@router.get("/slo/export")
def export_slo(format: Literal["openslo", "prometheus"] = "openslo") -> dict[str, str]:
    return {"format": format, "yaml": service.export_slo_spec(format)}


@router.get("/obs/health")
def get_obs_health() -> dict[str, Any]:
    return service.get_obs_health()


@router.get("/health/db")
def get_db_health() -> dict[str, Any]:
    return service.get_store().ping()


@router.get("/calibration")
def get_calibration() -> dict[str, Any]:
    return service.get_calibration_report()


@router.get("/incidents/{incident_id}/pir")
def get_incident_pir(incident_id: str) -> dict[str, Any]:
    try:
        return service.get_incident_pir(incident_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id!r} not found") from exc


@router.post("/incidents/{incident_id}/autonomy", response_model=None)
def set_autonomy(incident_id: str, body: AutonomyRequest) -> dict[str, Any] | JSONResponse:
    _require_operator(body.actor)
    try:
        inc = service.set_incident_autonomy(incident_id, body.level, actor=body.actor)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id!r} not found") from exc
    except service.ConflictError as exc:
        return _conflict_response(exc)
    return {"incident": inc}


@router.post("/incidents/{incident_id}/override", response_model=None)
def override_incident(incident_id: str, body: OverrideRequest) -> dict[str, Any] | JSONResponse:
    _require_operator(body.actor)
    try:
        inc = service.override_incident_decision(
            incident_id,
            object_ref=body.object_ref,
            field=body.field,
            note=body.note,
            actor=body.actor,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Incident {incident_id!r} not found") from exc
    except service.ConflictError as exc:
        return _conflict_response(exc)
    return {"incident": inc}


class AlertIngestRequest(BaseModel):
    alerts: list[AlertPayload]
    window_seconds: int = 300
    actor: str = "operator"


def _alert_summary(groups: list[CorrelatedAlertGroup]) -> dict[str, Any]:
    total_raw = sum(g.count for g in groups)
    suppressed = sum(g.suppressed_count for g in groups)
    noise_pct = round((suppressed / total_raw) * 100, 1) if total_raw > 0 else 0.0
    return {
        "groups": [g.model_dump(mode="json") for g in groups],
        "total_raw": total_raw,
        "total_groups": len(groups),
        "suppressed_count": suppressed,
        "noise_reduction_pct": noise_pct,
    }


@router.get("/alerts/groups")
def list_alert_groups() -> dict[str, Any]:
    store = service.get_store()
    raw = store.get_state("alert_groups", []) or []
    groups = [CorrelatedAlertGroup.model_validate(item) for item in raw]
    return _alert_summary(groups)


@router.post("/alerts/ingest")
def ingest_alerts(
    body: AlertIngestRequest,
    x_actor: str | None = Header(default=None, alias="X-Actor"),
) -> dict[str, Any]:
    _require_operator(x_actor or body.actor)
    store = service.get_store()
    raw = store.get_state("alert_groups", []) or []
    existing = [CorrelatedAlertGroup.model_validate(item) for item in raw]
    dedup = AlertDeduplicator(window_seconds=max(1, body.window_seconds))
    updated, created, suppressed = dedup.ingest(body.alerts, existing_groups=existing)
    store.set_state("alert_groups", [g.model_dump(mode="json") for g in updated[:200]])
    return {
        "ingested": len(body.alerts),
        "created_groups": created,
        "suppressed_duplicates": suppressed,
        **_alert_summary(updated),
    }


@router.post("/alerts/groups/{group_id}/resolve")
def resolve_alert_group(group_id: str, body: ActorRequest | None = None) -> dict[str, Any]:
    _require_operator(body.actor if body else "operator")
    store = service.get_store()
    raw = store.get_state("alert_groups", []) or []
    groups = [CorrelatedAlertGroup.model_validate(item) for item in raw]
    found = None
    for g in groups:
        if g.group_id == group_id:
            g.status = "resolved"
            found = g
            break
    if found is None:
        raise HTTPException(status_code=404, detail=f"Alert group {group_id!r} not found")
    store.set_state("alert_groups", [g.model_dump(mode="json") for g in groups])
    return {"group": found.model_dump(mode="json"), **_alert_summary(groups)}


@router.get("/diagnostics/tools")
def get_diagnostic_tools() -> dict[str, Any]:
    tools = list_diagnostic_tools()
    return {"tools": [t.model_dump(mode="json") for t in tools]}


@router.get("/diagnostics/run")
def run_service_diagnostics(service_id: str = "payments-api") -> dict[str, Any]:
    report = run_readonly_diagnostics(service_id)
    return report.model_dump(mode="json")

