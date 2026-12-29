"""FastAPI entrypoint for CordonOps."""

from __future__ import annotations

import json
import logging
import os
import uuid
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from pydantic import BaseModel

from cha_bagan.adapters.clock import SystemClock
from cha_bagan.adapters.notify.inapp import InAppNotification
from cha_bagan.api import service
from cha_bagan.api.chanin_extras import router as chanin_router
from cha_bagan.api.routes import _require_operator
from cha_bagan.api.routes import router as api_router
from cha_bagan.core.domain import HistoryEvent
from cha_bagan.core.lifecycle.state import Status
from cha_bagan.obs.telemetry import SELF_TELEMETRY
from cha_bagan.worker.loop import process_one_job

logger = logging.getLogger(__name__)

app = FastAPI(
    title="CordonOps",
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
    # The console sends no cookies or HTTP auth, so credentialed CORS is not needed.
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

_DB_PATH = service._db_path()
_FIXTURES_DIR = Path(__file__).resolve().parents[3] / "fixtures" / "corrected"

store = service.get_store()
clock = SystemClock()
notifier = InAppNotification()


class KillSwitchRequest(BaseModel):
    enabled: bool
    reason: str = ""
    updated_by: str = "operator"


class ApproveRequest(BaseModel):
    actor: str = "operator"
    idempotency_key: str | None = None
    safety_override_guard: str | None = None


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


@app.exception_handler(service.TelemetryConfigurationError)
async def invalid_telemetry_configuration(
    _request: Request, exc: service.TelemetryConfigurationError,
) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={
            "code": "TELEMETRY_CONFIGURATION_INVALID",
            "message": str(exc),
            "details": {"invalid_ports": exc.invalid_ports},
        },
    )


@app.exception_handler(service.ScenarioFixtureError)
async def invalid_scenario_fixture(_request: Request, exc: service.ScenarioFixtureError) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={"code": "SCENARIO_FIXTURE_INVALID", "message": str(exc), "details": {"scenario_id": exc.scenario_id}},
    )


@app.get("/metrics", response_class=PlainTextResponse)
def prometheus_metrics() -> PlainTextResponse:
    """Expose bounded platform metrics for the optional local OTel Collector scrape."""
    return PlainTextResponse(SELF_TELEMETRY.prometheus_text(), media_type="text/plain; version=0.0.4; charset=utf-8")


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
        # Details (which may include DB hostnames) go to the server log, not the response.
        logger.warning("Health check: database unreachable (%s)", type(exc).__name__, exc_info=True)
        raise HTTPException(status_code=503, detail="Database unreachable") from exc
    return {"status": "ok"}


@app.get("/ready")
def ready() -> dict[str, object]:
    """Readiness probe reporting DB connectivity and active adapter wiring."""
    try:
        db = store.ping()
    except Exception as exc:
        logger.warning("Readiness check: database not ready (%s)", type(exc).__name__, exc_info=True)
        raise HTTPException(status_code=503, detail="Database not ready") from exc
    telemetry = service.get_telemetry_readiness()
    return {
        "status": "ready",
        "db": db,
        "adapters": get_adapter_config(),
        "telemetry": telemetry,
        "analysis_available": telemetry["status"] in {"fixture", "ready"},
    }


@app.get("/kill-switch")
def get_kill_switch() -> dict[str, object]:
    return store.get_kill_switch()


@app.post("/kill-switch")
def set_kill_switch(body: KillSwitchRequest) -> dict[str, object]:
    _require_operator(body.updated_by)
    return store.set_kill_switch(body.enabled, reason=body.reason, updated_by=body.updated_by)


@app.post("/scenarios/{scenario_id}/load", status_code=201)
def load_scenario(scenario_id: str) -> dict[str, object]:
    sid = scenario_id.upper()
    compact_path = _FIXTURES_DIR / f"scenario-{sid}.compact.json"
    if not compact_path.exists():
        raise HTTPException(status_code=404, detail=f"Scenario {sid!r} not found")

    raw = json.loads(compact_path.read_text(encoding="utf-8"))
    service_name = str(raw.get("service", "payments-api"))
    incident_id = f"INC-{sid}-{uuid.uuid4().hex[:6]}"
    now = clock.now()

    store.save_incident(
        incident_id,
        sid,
        service_name,
        Status.DETECTED.value,
        {"scenario": sid, "service": service_name, "blocked_by_guard": raw.get("blocked_by_guard")},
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
    job_id = store.enqueue("investigate", {"incident_id": incident_id, "service": service_name})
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
    if inc["status"] == Status.DETECTED.value and process_one_job(store, incident_id=incident_id):
        inc = store.get_incident(incident_id) or inc
    payload = inc["payload"]
    if inc["status"] != Status.ATTRIBUTING.value or not isinstance(payload, dict) or "narrative" not in payload:
        raise HTTPException(status_code=409, detail="No completed investigation is available for this incident.")
    return {"incident_id": incident_id, "status": inc["status"], "narrative": payload["narrative"]}


@app.post("/incidents/{incident_id}/approve")
def approve_and_execute(incident_id: str, body: ApproveRequest) -> dict[str, object]:
    _require_operator(body.actor)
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

    raise HTTPException(
        status_code=409,
        detail={
            "code": "INSUFFICIENT_EVIDENCE",
            "message": "Legacy incidents lack evidence-bound attribution; use the /api approval and execution workflow.",
        },
    )


@app.post("/incidents/{incident_id}/close")
def close_incident(incident_id: str, body: CloseRequest) -> dict[str, object]:
    _require_operator(body.actor)
    if not body.actor.strip() or not body.note.strip():
        raise HTTPException(status_code=409, detail="Closure requires non-empty actor and note")
    try:
        inc = service.close_incident(
            incident_id,
            actor=body.actor,
            note=body.note,
            store=store,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Incident not found") from exc
    except service.ConflictError as exc:
        raise HTTPException(
            status_code=409,
            detail={"code": exc.code, "message": exc.message, "details": exc.details},
        ) from exc
    return {"incident_id": incident_id, "status": inc["status"]}


app.include_router(api_router, prefix="/api")
app.include_router(chanin_router, prefix="/api")
