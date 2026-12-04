"""FastAPI entrypoint for Cha-Bagan Ops AI."""

from __future__ import annotations

import json
import os
import uuid
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from cha_bagan.adapters.clock import SystemClock
from cha_bagan.adapters.notify.inapp import InAppNotification
from cha_bagan.adapters.remediation.simulated import SimulatedClusterRemediation
from cha_bagan.api import service
from cha_bagan.api.chanin_extras import router as chanin_router
from cha_bagan.api.routes import router as api_router
from cha_bagan.core.domain import HistoryEvent
from cha_bagan.core.lifecycle.state import Status, can_transition
from cha_bagan.core.stages.verify import verify_remediation
from cha_bagan.worker.loop import build_reasoning_adapter, process_one_job

app = FastAPI(
    title="Cha-Bagan Ops AI",
    version="0.1.0",
    description="Bounded incident-response agent with hexagonal architecture",
)

_CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_DB_PATH = service._db_path()
_FIXTURES_DIR = Path(__file__).resolve().parents[3] / "fixtures" / "corrected"

store = service.get_store()
clock = SystemClock()
remediation = SimulatedClusterRemediation()
notifier = InAppNotification()


class KillSwitchRequest(BaseModel):
    enabled: bool
    reason: str = ""
    updated_by: str = "operator"


class ApproveRequest(BaseModel):
    actor: str = "operator"
    idempotency_key: str | None = None
    safety_override_guard: str | None = None
    hold_seconds: float = 0.0


class CloseRequest(BaseModel):
    actor: str
    note: str


def get_adapter_config() -> dict[str, str]:
    """Read active port-to-adapter bindings from environment."""
    return {
        "metrics": os.getenv("METRICS_ADAPTER", "fixture"),
        "logs": os.getenv("LOGS_ADAPTER", "fixture"),
        "traces": os.getenv("TRACES_ADAPTER", "fixture"),
        "change_event": os.getenv("CHANGE_EVENT_ADAPTER", "fixture"),
        "reasoning": os.getenv("REASONING_ADAPTER", "rules"),
        "remediation": os.getenv("REMEDIATION_ADAPTER", "simulated-cluster"),
        "notification": os.getenv("NOTIFICATION_ADAPTER", "inapp"),
    }


@app.get("/health")
def health() -> dict[str, str]:
    """Liveness probe verifying SQLite/Turso DB connectivity for LB and container orchestration."""
    try:
        db = store.ping()
        if not db.get("ok"):
            raise HTTPException(status_code=503, detail="Database health check failed")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Database unreachable: {exc}") from exc
    return {"status": "ok"}


@app.get("/ready")
def ready() -> dict[str, object]:
    """Readiness probe reporting DB connectivity and active adapter wiring."""
    try:
        db = store.ping()
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Database not ready: {exc}") from exc
    return {"status": "ready", "db": db, "adapters": get_adapter_config()}


@app.get("/kill-switch")
def get_kill_switch() -> dict[str, object]:
    return store.get_kill_switch()


@app.post("/kill-switch")
def set_kill_switch(body: KillSwitchRequest) -> dict[str, object]:
    return store.set_kill_switch(body.enabled, reason=body.reason, updated_by=body.updated_by)


@app.post("/scenarios/{scenario_id}/load", status_code=201)
def load_scenario(scenario_id: str) -> dict[str, object]:
    sid = scenario_id.upper()
    compact_path = _FIXTURES_DIR / f"scenario-{sid}.compact.json"
    if not compact_path.exists():
        raise HTTPException(status_code=404, detail=f"Scenario {sid!r} not found")

    raw = json.loads(compact_path.read_text(encoding="utf-8"))
    service = str(raw.get("service", "payments-api"))
    incident_id = f"INC-{sid}-{uuid.uuid4().hex[:6]}"
    now = clock.now()

    store.save_incident(
        incident_id,
        sid,
        service,
        Status.DETECTED.value,
        {"scenario": sid, "service": service, "blocked_by_guard": raw.get("blocked_by_guard")},
    )
    store.append(
        HistoryEvent(
            id=f"ev-{uuid.uuid4().hex[:8]}",
            entity_id=incident_id,
            event_type="incident_detected",
            actor="system",
            timestamp=now,
            note=f"Loaded scenario {sid}",
            before=None,
            after={"status": Status.DETECTED.value},
        )
    )
    job_id = store.enqueue("investigate", {"incident_id": incident_id, "service": service})
    return {"incident_id": incident_id, "scenario_id": sid, "job_id": job_id, "status": Status.DETECTED.value}


@app.get("/incidents")
def list_incidents() -> list[dict[str, object]]:
    return store.list_incidents()


@app.get("/incidents/{incident_id}")
def get_incident(incident_id: str) -> dict[str, object]:
    inc = store.get_incident(incident_id)
    if inc is None:
        raise HTTPException(status_code=404, detail="Incident not found")
    history = [
        {
            "id": h.id,
            "event_type": h.event_type,
            "actor": h.actor,
            "timestamp": h.timestamp.isoformat(),
            "note": h.note,
            "before": h.before,
            "after": h.after,
        }
        for h in store.history(incident_id)
    ]
    return {**inc, "history": history}


@app.post("/incidents/{incident_id}/investigate")
def investigate_incident(incident_id: str) -> dict[str, object]:
    inc = store.get_incident(incident_id)
    if inc is None:
        raise HTTPException(status_code=404, detail="Incident not found")
    process_one_job(store)
    reasoning = build_reasoning_adapter(store)
    narrative = reasoning.narrate({"incident_id": incident_id, "service": inc["service"]})
    payload = dict(inc["payload"])  # type: ignore[arg-type]
    payload["narrative"] = narrative
    store.save_incident(incident_id, str(inc["scenario_id"]), str(inc["service"]), Status.ATTRIBUTING.value, payload)
    return {"incident_id": incident_id, "status": Status.ATTRIBUTING.value, "narrative": narrative}


@app.post("/incidents/{incident_id}/approve")
def approve_and_execute(incident_id: str, body: ApproveRequest) -> dict[str, object]:
    ks = store.get_kill_switch()
    if ks["enabled"]:
        raise HTTPException(status_code=409, detail=f"Kill switch enabled: {ks['reason']}")

    inc = store.get_incident(incident_id)
    if inc is None:
        raise HTTPException(status_code=404, detail="Incident not found")
    if inc["status"] == Status.RESOLVED.value:
        raise HTTPException(status_code=409, detail="Incident is already RESOLVED")

    payload = dict(inc["payload"])  # type: ignore[arg-type]
    guard = payload.get("blocked_by_guard") or body.safety_override_guard
    if guard:
        raise HTTPException(status_code=409, detail=f"Safety gate refused execution: {guard}")

    # The unprefixed legacy endpoint can also receive incidents created by the newer /api flow.
    # Do not let its combined approve-and-execute action override a persisted safety refusal.
    approval_only_codes = {"APPROVAL_REQUIRED", "HELD_FOR_APPROVAL"}
    prior_chain = payload.get("chain")
    if isinstance(prior_chain, dict) and prior_chain.get("outcome") == "refused":
        prior_code = str(prior_chain.get("code") or "SAFETY_GATE_BLOCKED")
        if prior_code not in approval_only_codes:
            raise HTTPException(
                status_code=409,
                detail=f"Safety gate refused approval: {prior_code}: {prior_chain.get('text', '')}",
            )

    if isinstance(payload.get("attribution"), dict) and isinstance(payload.get("changes"), list):
        # Keep API incidents on the bound-approval path; the legacy combined endpoint must not
        # perform a separate unbound remediation or skip the newer two-stage verification.
        idem_key = body.idempotency_key or f"remediate-{incident_id}"
        try:
            service.approve_incident(incident_id, actor=body.actor, store=store)
            result = service.execute_incident(
                incident_id,
                idempotency_key=idem_key,
                actor=body.actor,
                store=store,
            )
        except service.ConflictError as exc:
            raise HTTPException(
                status_code=409,
                detail={"code": exc.code, "message": exc.message, "details": exc.details},
            ) from exc
        api_incident = result["incident"]
        return {
            "incident_id": incident_id,
            "status": api_incident["status"],
            "remediation": api_incident.get("remediation_result"),
            "verification": None,
        }

    idem_key = body.idempotency_key or f"remediate-{incident_id}"
    action = {
        "action": "open_revert_pr",
        "target": f"service/{inc['service']}",
        "field": "replicas",
        "to_value": 2,
    }
    rem_result = remediation.apply(action, idem_key)
    ver_result = verify_remediation(
        clock=clock,
        check_health=lambda: (
            bool(rem_result.get("applied"))
            and not bool(store.get_kill_switch().get("enabled"))
            and not bool(payload.get("symptom_persists"))
        ),
        check_cause_removed=lambda: (
            remediation.cluster_state.get(action["target"], {}).get(action["field"]) == action["to_value"]
        ),
        hold_seconds=body.hold_seconds,
    )

    new_status = Status.VERIFYING.value if ver_result.passed else Status.ESCALATED.value
    payload["remediation"] = rem_result
    payload["verification"] = {
        "passed": ver_result.passed,
        "stage": ver_result.stage,
        "cause_removed": ver_result.cause_removed,
        "symptom_cleared": ver_result.symptom_cleared,
        "reason": ver_result.reason,
    }
    store.save_incident(incident_id, str(inc["scenario_id"]), str(inc["service"]), new_status, payload)
    notifier.notify("inapp", {"incident_id": incident_id, "status": new_status})
    return {
        "incident_id": incident_id,
        "status": new_status,
        "remediation": rem_result,
        "verification": payload["verification"],
    }


@app.post("/incidents/{incident_id}/close")
def close_incident(incident_id: str, body: CloseRequest) -> dict[str, object]:
    inc = store.get_incident(incident_id)
    if inc is None:
        raise HTTPException(status_code=404, detail="Incident not found")
    if not body.actor.strip() or not body.note.strip():
        raise HTTPException(status_code=409, detail="Closure requires non-empty actor and note")
    if inc["status"] == Status.RESOLVED.value:
        raise HTTPException(status_code=409, detail="Incident is already RESOLVED")
    try:
        cur_status = Status(str(inc["status"]))
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=f"Invalid incident status {inc['status']!r}") from exc
    if not can_transition(cur_status, Status.RESOLVED):
        raise HTTPException(status_code=409, detail=f"Cannot close incident from status {cur_status.value}")
    payload = dict(inc["payload"])  # type: ignore[arg-type]
    ver = payload.get("verification") if isinstance(payload.get("verification"), dict) else {}
    if not (ver.get("passed") and ver.get("cause_removed") and ver.get("symptom_cleared")):
        raise HTTPException(status_code=409, detail="Two-stage verification must pass before closing")

    store.save_incident(incident_id, str(inc["scenario_id"]), str(inc["service"]), Status.RESOLVED.value, payload)
    return {"incident_id": incident_id, "status": Status.RESOLVED.value}


app.include_router(api_router, prefix="/api")
app.include_router(chanin_router, prefix="/api")
