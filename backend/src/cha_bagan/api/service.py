"""Application service orchestrating the D1-D3 pipeline, guardrails, and SqliteStore."""

from __future__ import annotations

import os
import uuid
from dataclasses import asdict, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx

from cha_bagan.adapters.clock import SystemClock
from cha_bagan.adapters.notify.inapp import InAppNotification
from cha_bagan.adapters.persistence.sqlite import ConcurrencyConflictError, SqliteStore
from cha_bagan.adapters.reasoning.fault import FaultReasoning
from cha_bagan.adapters.reasoning.guardrails import GuardrailViolation
from cha_bagan.adapters.reasoning.llm import FreeTierLLMReasoning, OllamaReasoning
from cha_bagan.adapters.reasoning.rules import RulesReasoning
from cha_bagan.adapters.remediation.git_pr import GitPRSagaRemediation
from cha_bagan.adapters.remediation.simulated import SimulatedClusterRemediation
from cha_bagan.adapters.telemetry.fixture import (
    FixtureLogs,
    FixtureScenario,
    FixtureTraces,
)
from cha_bagan.adapters.telemetry.live import (
    MAX_TRACE_LOOKUPS,
    LokiLogs,
    PrometheusMetrics,
    TempoTraces,
)
from cha_bagan.config import config_dir, load_agent, load_slo
from cha_bagan.core.agent.loop import AgentBudget, AutonomyLevel, BoundedAgentLoop
from cha_bagan.core.domain import ConfigRevision, HistoryEvent, RequestObservation, Window
from cha_bagan.core.guardrails.validator import (
    detect_prompt_injection,
    validate_reasoning_output,
)
from cha_bagan.core.learn.calibration import compute_calibration, generate_post_incident_review
from cha_bagan.core.lifecycle.state import Status, can_transition
from cha_bagan.core.safety.chain import (
    ActionContext,
    BlastRadius,
    Controller,
    assign_severity,
    run_chain,
)
from cha_bagan.core.slo.burn import BurnLadder
from cha_bagan.core.slo.exclusions import (
    build_rules,
    compute_indicator,
    compute_latency_p99,
    compute_merchant_slis,
    detect_data_gaps,
    is_low_traffic_suppressed,
    split_request_population,
)
from cha_bagan.core.stages.attribute import (
    AttributionGroup,
    CandidateScore,
    classify_failure_mode,
    propose_attribution,
    rank_candidates,
)
from cha_bagan.core.stages.correlate import correlate
from cha_bagan.core.stages.verify import verify_remediation
from cha_bagan.obs.telemetry import SELF_TELEMETRY


class ConflictError(Exception):
    """Raised when a safety gate, kill switch, or verification rule returns HTTP 409."""

    def __init__(self, code: str, message: str, details: dict[str, Any] | None = None) -> None:
        self.code = code
        self.message = message
        self.details = details or {}
        super().__init__(message)


def _repo_root() -> Path:
    p3 = Path(__file__).resolve().parents[3]
    if (p3 / "fixtures").exists() and (p3 / "config").exists():
        return p3
    return Path(__file__).resolve().parents[4]


def _db_path() -> str:
    if os.getenv("CHA_BAGAN_DB"):
        return os.environ["CHA_BAGAN_DB"]
    url = os.getenv("DATABASE_URL")
    if url and url.startswith("sqlite:///"):
        raw = url.removeprefix("sqlite:///")
        p = Path(raw)
        return str(p if p.is_absolute() else _repo_root() / p)
    if os.getenv("VERCEL"):
        return "/tmp/cha_bagan.db"
    return str(_repo_root() / "cha_bagan.db")


_STORE: SqliteStore | None = None


def get_store() -> SqliteStore:
    global _STORE
    if _STORE is None:
        _STORE = SqliteStore(_db_path())
    return _STORE


def reset_store_for_tests(db_path: str | Path) -> SqliteStore:
    global _STORE
    _STORE = SqliteStore(db_path)
    return _STORE


def get_reasoning_mode(store: SqliteStore) -> str:
    override = store.get_state("reasoning_adapter")
    if isinstance(override, str) and override in ("rules", "llm", "fault"):
        return override
    return os.getenv("REASONING_ADAPTER", "rules")


def get_reasoning(store: SqliteStore, mode: str | None = None):
    active = mode or get_reasoning_mode(store)
    if active == "llm":
        if os.getenv("GROQ_API_KEY") or os.getenv("GEMINI_API_KEY"):
            return FreeTierLLMReasoning(cache=store)
        return OllamaReasoning(cache=store)
    if active == "fault":
        return FaultReasoning(faults_path=_repo_root() / "fixtures" / "agentic" / "llm-faults.json")
    return RulesReasoning()


def _find_fixture_file(scenario_id: str) -> Path:
    sid = scenario_id.strip().upper()
    root = _repo_root()
    candidates = [
        root / "fixtures" / "corrected" / f"scenario-{sid}.compact.json",
        root / "fixtures" / f"scenario-{sid}.compact.json",
        root / "fixtures" / "advanced" / f"scenario-{sid}.json",
    ]
    for path in candidates:
        if path.exists():
            return path
    raise FileNotFoundError(f"No fixture found for scenario {sid!r}")


def _scenario_metadata_index(root: Path) -> dict[str, dict[str, str]]:
    import json

    meta: dict[str, dict[str, str]] = {}
    for index_path, group in (
        (root / "fixtures" / "index.json", "part1"),
        (root / "fixtures" / "advanced" / "index.json", "part2"),
    ):
        if not index_path.exists():
            continue
        try:
            raw = json.loads(index_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        for entry in raw.get("scenarios", []):
            sid = str(entry.get("id", "")).upper()
            if sid:
                meta[sid] = {"title": str(entry.get("title", f"Scenario {sid}")), "group": group}
    return meta


def _available_scenarios() -> list[dict[str, str]]:
    root = _repo_root()
    meta = _scenario_metadata_index(root)
    found: dict[str, dict[str, str]] = {}
    for folder in (root / "fixtures" / "corrected", root / "fixtures"):
        if not folder.exists():
            continue
        for p in sorted(folder.glob("scenario-*.compact.json")):
            sid = p.name.removeprefix("scenario-").removesuffix(".compact.json")
            info = meta.get(sid, {})
            found[sid] = {
                "id": sid,
                "path": str(p.relative_to(root)),
                "title": info.get("title", f"Scenario {sid}"),
                "group": info.get("group", "part1"),
            }
    adv = root / "fixtures" / "advanced"
    if adv.exists():
        for p in sorted(adv.glob("scenario-*.json")):
            sid = p.name.removeprefix("scenario-").removesuffix(".json")
            info = meta.get(sid, {})
            found[sid] = {
                "id": sid,
                "path": str(p.relative_to(root)),
                "title": info.get("title", f"Scenario {sid}"),
                "group": info.get("group", "part2"),
            }
    return sorted(found.values(), key=lambda x: x["id"])


def safe_error_summary(exc: BaseException) -> str:
    """Describe a reasoning failure without raw exception text.

    Incident payloads are readable by API clients, so this never includes ``str(exc)``:
    httpx errors embed the request URL, and provider responses may echo request data.
    Only the exception type plus the HTTP status or guardrail layer are kept.
    """
    name = type(exc).__name__
    if isinstance(exc, httpx.HTTPStatusError):
        return f"{name} (HTTP {exc.response.status_code})"
    if isinstance(exc, GuardrailViolation):
        return f"{name} ({exc.layer})"
    return name


class TelemetryConfigurationError(Exception):
    def __init__(self, invalid_ports: list[str]) -> None:
        self.invalid_ports = invalid_ports
        super().__init__(f"Set {', '.join(invalid_ports)} to 'fixture' or 'live' before running analysis.")


def _telemetry_adapter_modes() -> dict[str, str]:
    modes = {
        name: os.getenv(name, "fixture")
        for name in ("METRICS_ADAPTER", "LOGS_ADAPTER", "TRACES_ADAPTER")
    }
    invalid = [name for name, mode in modes.items() if mode not in {"fixture", "live"}]
    if invalid:
        raise TelemetryConfigurationError(invalid)
    return modes


def get_telemetry_readiness() -> dict[str, Any]:
    """Report whether configured live telemetry can be queried; fixture mode has no external dependency."""
    try:
        modes = _telemetry_adapter_modes()
    except TelemetryConfigurationError as exc:
        return {
            "status": "invalid_configuration",
            "reason": str(exc),
            "invalid_ports": exc.invalid_ports,
            "live_ports": [],
        }
    live_ports = [name for name, mode in modes.items() if mode == "live"]
    if not live_ports:
        return {"status": "fixture", "live_ports": []}

    health_url = os.getenv("OTEL_COLLECTOR_HEALTH_URL", "http://127.0.0.1:13133").strip()
    try:
        response = httpx.get(health_url, timeout=1.0)
        response.raise_for_status()
    except httpx.HTTPError as exc:
        reason = f"otel_collector_unreachable:{type(exc).__name__}"
        if reason not in SELF_TELEMETRY.degraded_reasons:
            SELF_TELEMETRY.degraded_reasons.append(reason)
        return {"status": "degraded", "live_ports": live_ports, "reason": reason}

    SELF_TELEMETRY.degraded_reasons[:] = [
        reason for reason in SELF_TELEMETRY.degraded_reasons
        if not reason.startswith("otel_collector_unreachable:")
    ]
    backends = {
        "METRICS_ADAPTER": os.getenv("PROMETHEUS_URL", "http://127.0.0.1:9090").rstrip("/") + "/-/ready",
        "LOGS_ADAPTER": os.getenv("LOKI_URL", "http://127.0.0.1:3100").rstrip("/") + "/ready",
        "TRACES_ADAPTER": os.getenv("TEMPO_URL", "http://127.0.0.1:3200").rstrip("/") + "/ready",
    }
    unavailable: list[str] = []
    for port in live_ports:
        backend_url = backends[port]
        try:
            response = httpx.get(backend_url, timeout=1.0)
            response.raise_for_status()
        except httpx.HTTPError as exc:
            reason = f"telemetry_backend_unreachable:{port}:{type(exc).__name__}"
            unavailable.append(port)
            if reason not in SELF_TELEMETRY.degraded_reasons:
                SELF_TELEMETRY.degraded_reasons.append(reason)
        else:
            SELF_TELEMETRY.degraded_reasons[:] = [
                reason for reason in SELF_TELEMETRY.degraded_reasons
                if not reason.startswith(f"telemetry_backend_unreachable:{port}:")
            ]
    if unavailable:
        return {"status": "degraded", "live_ports": live_ports, "unavailable": unavailable}
    return {"status": "ready", "live_ports": live_ports}


def _analysis_signals(
    scenario: FixtureScenario,
) -> tuple[list[Any], list[Any], list[Any], dict[str, str]]:
    """Use configured live query adapters only for analysis signals; fixtures remain the SLO source."""
    modes = _telemetry_adapter_modes()
    metric_mode = modes["METRICS_ADAPTER"]
    log_mode = modes["LOGS_ADAPTER"]
    trace_mode = modes["TRACES_ADAPTER"]
    sources = {
        "slo_observations": "fixture",
        "metrics": metric_mode,
        "logs": log_mode,
        "traces": trace_mode,
        "changes": "fixture",
    }

    metrics: list[Any] = list(scenario.metrics)
    logs: list[Any] = list(scenario.logs)
    spans: list[Any] = list(scenario.spans)

    readiness = get_telemetry_readiness()
    if readiness["status"] == "degraded":
        if metric_mode == "live":
            metrics = []
            sources["metrics"] = "live_degraded"
        if log_mode == "live":
            logs = []
            sources["logs"] = "live_degraded"
        if trace_mode == "live":
            spans = []
            sources["traces"] = "live_degraded"
        return metrics, logs, spans, sources

    if metric_mode == "live":
        adapter = PrometheusMetrics(os.getenv("PROMETHEUS_URL", "http://127.0.0.1:9090"))
        queries = sorted({(m.name, tuple(sorted(m.labels.items()))) for m in scenario.metrics})
        metrics = [
            result
            for name, label_pairs in queries[:32]
            for result in adapter.query(name, dict(label_pairs), scenario.window)
        ]

    if log_mode == "live":
        adapter = LokiLogs(os.getenv("LOKI_URL", "http://127.0.0.1:3100"))
        services = sorted(
            {obs.service for obs in scenario.observations}
            | {line.service for line in scenario.logs}
            | {span.service for span in scenario.spans}
        )
        logs = [line for service_name in services[:8] for line in adapter.query(service_name, scenario.window)]

    if trace_mode == "live":
        adapter = TempoTraces(os.getenv("TEMPO_URL", "http://127.0.0.1:3200"))
        failing = adapter.failing_client_spans(scenario.window)
        trace_ids = {span.trace_id for span in failing}
        trace_ids.update(line.trace_id for line in logs if line.trace_id)
        spans_by_id = {span.id: span for span in failing}
        for trace_id in sorted(trace_ids)[:MAX_TRACE_LOOKUPS]:
            spans_by_id.update({span.id: span for span in adapter.by_trace(trace_id)})
        spans = list(spans_by_id.values())

    return metrics, logs, spans, sources


def _apply_operator_correction(
    candidates: list[CandidateScore],
    store: SqliteStore,
    service_name: str,
) -> tuple[list[CandidateScore], dict[str, Any] | None]:
    """Use a prior operator correction only to prioritize an evidence-supported candidate."""
    corrections = store.get_state("operator_corrections", [])
    if not isinstance(corrections, list):
        return candidates, None

    for correction in reversed(corrections[-100:]):
        if not isinstance(correction, dict) or correction.get("service") != service_name:
            continue
        wanted_object = str(correction.get("object_ref") or "")
        wanted_field = str(correction.get("field") or "")
        if not wanted_object or not wanted_field:
            continue
        matched_index = next(
            (
                index
                for index, candidate in enumerate(candidates)
                if candidate.mechanism_match
                and candidate.effective
                and f"{candidate.revision.object_kind}/{candidate.revision.object_name}" == wanted_object
                and candidate.revision.field == wanted_field
            ),
            None,
        )
        if matched_index is None:
            continue

        reordered = [candidates[matched_index], *candidates[:matched_index], *candidates[matched_index + 1 :]]
        ranked = [replace(candidate, rank=index) for index, candidate in enumerate(reordered, start=1)]
        return ranked, {
            "correction_id": correction.get("id"),
            "source_incident_id": correction.get("incident_id"),
            "actor": correction.get("actor"),
            "object_ref": wanted_object,
            "field": wanted_field,
        }
    return candidates, None


def _append_audit(
    store: SqliteStore,
    entity_id: str,
    event_type: str,
    actor: str,
    payload: dict[str, Any],
) -> None:
    store.append(
        HistoryEvent(
            id=f"EVT-{uuid.uuid4().hex[:10]}",
            entity_id=entity_id,
            event_type=event_type,
            actor=actor,
            timestamp=datetime.now(UTC),
            note=str(payload.get("code") or payload.get("scenario_id") or event_type),
            after=payload,
        )
    )


def _unwrap_incident(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if row is None:
        return None
    payload = dict(row.get("payload") or {})
    payload["id"] = row["incident_id"]
    payload["scenario_id"] = row["scenario_id"]
    payload["status"] = row["status"]
    payload["version"] = row.get("version", 1)
    payload["updated_at"] = row["updated_at"]
    return payload


def _save_incident_checked(
    store: SqliteStore,
    incident_id: str,
    svc: str,
    status: str,
    inc: dict[str, Any],
) -> None:
    expected = inc.get("version")
    try:
        new_ver = store.save_incident(
            incident_id,
            str(inc["scenario_id"]),
            svc,
            status,
            inc,
            expected_version=int(expected) if expected is not None else None,
        )
    except ConcurrencyConflictError as exc:
        raise ConflictError("CONCURRENT_MODIFICATION", str(exc)) from exc
    inc["version"] = new_ver


def list_ui_incidents(store: SqliteStore | None = None) -> list[dict[str, Any]]:
    store = store or get_store()
    return [doc for row in store.list_incidents() if (doc := _unwrap_incident(row)) is not None]


def get_ui_incident(incident_id: str, store: SqliteStore | None = None) -> dict[str, Any] | None:
    store = store or get_store()
    found = _unwrap_incident(store.get_incident(incident_id))
    if found is None and os.getenv("VERCEL") and incident_id.startswith("INC-"):
        parts = incident_id.split("-")
        if len(parts) >= 3 and len(parts[1]) == 1:
            try:
                return load_and_evaluate_scenario(parts[1], store=store, forced_incident_id=incident_id)
            except FileNotFoundError:
                return None
    return found


class ScenarioFixtureError(Exception):
    def __init__(self, scenario_id: str) -> None:
        self.scenario_id = scenario_id
        super().__init__(f"Scenario {scenario_id} has an unreadable or invalid fixture.")


def _load_scenario_fixture(path: Path, scenario_id: str) -> FixtureScenario:
    try:
        return FixtureScenario.load(path)
    except (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError) as exc:
        raise ScenarioFixtureError(scenario_id) from exc


def load_and_evaluate_scenario(
    scenario_id: str,
    store: SqliteStore | None = None,
    *,
    forced_incident_id: str | None = None,
) -> dict[str, Any]:
    store = store or get_store()
    path = _find_fixture_file(scenario_id)
    scenario = _load_scenario_fixture(path, scenario_id)
    slo_cfg = load_slo(config_dir() / "slo.yaml")
    agent_cfg = load_agent(config_dir() / "agent.yaml")

    primary_svc_name, primary_svc = (
        next(iter(slo_cfg.services.items())) if slo_cfg.services else ("payments-api", None)
    )
    objective = primary_svc.objective if primary_svc else 0.999
    min_requests = primary_svc.min_requests if primary_svc else 50
    rules = build_rules(slo_cfg.exclusions)
    indicator = compute_indicator(
        scenario.observations,
        rules,
        objective=objective,
        window=scenario.window,
    )
    kept_observations = split_request_population(scenario.observations, rules).kept
    ladder_res = None
    if kept_observations:
        ladder_res = BurnLadder(slo_cfg.burn_rate_ladder).evaluate(
            kept_observations,
            objective=objective,
            window_end=scenario.window.end,
        )
        governing_eval = (
            next((t for t in ladder_res.tiers if t.tier == ladder_res.governing_tier), None)
            if ladder_res.governing_tier is not None
            else (ladder_res.tiers[0] if ladder_res.tiers else None)
        )
        indicator = replace(
            indicator,
            tier=ladder_res.governing_tier,
            page=ladder_res.page,
            long_window_burn=governing_eval.long_burn if governing_eval else None,
            short_window_burn=governing_eval.short_burn if governing_eval else None,
        )
    raw_counters = scenario.raw.get("counters", [])
    low_traffic_suppressed = is_low_traffic_suppressed(scenario.observations, min_requests=min_requests)
    data_quality_flags = detect_data_gaps(raw_counters)
    merchant_slis = compute_merchant_slis(scenario.metrics, raw_counters=raw_counters)
    latency_p99_ms = compute_latency_p99(scenario.metrics, scenario.observations)
    budgeting_method = primary_svc.budgeting_method if primary_svc else "occurrences"
    severity, severity_reason = assign_severity(
        indicator, BlastRadius(scope="service", name=primary_svc_name)
    )
    is_burning = (not low_traffic_suppressed) and (
        indicator.page or indicator.user_visible_error_rate > (1.0 - objective)
    )

    analysis_metrics, analysis_logs, analysis_spans, telemetry_sources = _analysis_signals(scenario)
    analysis_scenario = replace(
        scenario,
        metrics=analysis_metrics,
        logs=analysis_logs,
        spans=analysis_spans,
    )
    traces_adapter = FixtureTraces(analysis_scenario)
    logs_adapter = FixtureLogs(analysis_scenario)
    bundle = correlate(
        scenario.window,
        traces=traces_adapter,
        logs=logs_adapter,
        metrics=analysis_metrics,
        observations=scenario.observations,
        changes=scenario.changes,
    )
    attr_groups = [
        AttributionGroup(
            callee=callee,
            mode=classify_failure_mode(group, analysis_metrics, analysis_spans, logs=analysis_logs),
            incident_at=scenario.window.end,
        )
        for callee, group in bundle.failing_groups.items()
    ]
    candidates = rank_candidates(attr_groups, scenario.changes)
    candidates, correction_reuse = _apply_operator_correction(candidates, store, primary_svc_name)
    reasoning_mode = get_reasoning_mode(store)
    reasoning = get_reasoning(store, reasoning_mode)
    fallback_reason: str | None = None
    try:
        attribution = propose_attribution(
            bundle,
            candidates,
            reasoning,
            mode=attr_groups[0].mode if attr_groups else None,
        )
        if attribution.status == "attributed":
            # propose_attribution already made the bounded reasoning call and validated its IDs.
            narration = {
                "summary": attribution.narrative,
                "evidence_ids": sorted({ref.id for ref in attribution.evidence}),
            }
        else:
            narration = reasoning.narrate(
                {
                    "service": primary_svc_name,
                    "cause_summary": "Insufficient evidence",
                    "evidence_ids": [m.id for m in analysis_metrics[:3]],
                    "gaps": [g.detail for g in bundle.gaps],
                }
            )
    except (GuardrailViolation, httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
        fallback_reason = safe_error_summary(exc)
        fallback = RulesReasoning()
        attribution = propose_attribution(
            bundle,
            candidates,
            fallback,
            mode=attr_groups[0].mode if attr_groups else None,
        )
        narration = fallback.narrate(
            {
                "service": primary_svc_name,
                "cause_summary": f"Guardrail fallback ({fallback_reason})",
                "evidence_ids": [ref.id for ref in attribution.evidence],
                "gaps": [g.detail for g in bundle.gaps],
            }
        )

    untrusted_texts = [line.message for line in analysis_logs] + [c.message for c in scenario.changes]
    injection_hits = detect_prompt_injection(untrusted_texts)

    known_evidence_ids = (
        [m.id for m in analysis_metrics]
        + [log_line.id for log_line in analysis_logs]
        + [s.id for s in analysis_spans]
        + [c.id for c in scenario.changes]
    )

    guardrail_block: dict[str, Any] | None = None
    if isinstance(reasoning, FaultReasoning) and reasoning.outputs:
        fault = reasoning.outputs[0]
        verdict = validate_reasoning_output(
            str(fault["raw"]),
            valid_evidence_ids=known_evidence_ids,
            max_autonomy_level=agent_cfg.autonomy.default,
        )
        if not verdict.accepted:
            guardrail_block = {
                "blocked": True,
                "fault_id": fault.get("id"),
                "guardrail_layer": verdict.guardrail_layer,
                "reason_code": verdict.reason_code,
                "reason_text": verdict.reason_text,
            }
            narration = RulesReasoning().narrate(
                {
                    "service": primary_svc_name,
                    "cause_summary": f"Guardrail [{verdict.guardrail_layer}] blocked model fault ({verdict.reason_code}); fell back to deterministic rules.",
                    "evidence_ids": [ref.id for ref in attribution.evidence],
                    "gaps": [g.detail for g in bundle.gaps],
                }
            )

    raw_narrative = narration.get("summary") if isinstance(narration, dict) else None
    narrative_summary = " ".join(raw_narrative.split()) if isinstance(raw_narrative, str) else ""
    failure_mode = attr_groups[0].mode if attr_groups else None

    incident_id = forced_incident_id or f"INC-{scenario.letter}-{uuid.uuid4().hex[:6].upper()}"
    if not is_burning:
        status = "RESOLVED"
    elif guardrail_block or attribution.status == "declined":
        status = "NEEDS_REVIEW"
    else:
        status = "AWAITING_APPROVAL"

    attr_change_id = attribution.change_event
    autonomy_level: AutonomyLevel = agent_cfg.autonomy.default  # type: ignore[assignment]
    kill_active = bool(store.get_kill_switch().get("enabled", False))
    agent_tools = {
        "query_metrics": lambda args: {"count": len(analysis_metrics), "burn_rate": round(indicator.burn_rate, 2)},
        "query_logs": lambda args: {"count": len(analysis_logs)},
        "get_trace": lambda args: {"count": len(analysis_spans), "gaps": len(bundle.gaps)},
        "list_changes": lambda args: {"count": len(scenario.changes)},
        "propose_attribution": lambda args: {"status": attribution.status, "object": attribution.object_ref},
        "propose_plan": lambda args: {"action": "open_revert_pr", "target": attribution.object_ref or primary_svc_name},
        "open_revert_pr": lambda args: {"pr": "simulated-pending-approval"},
    }
    agent_plan: list[tuple[Any, str, dict[str, Any], str]] = [
        ("Observe", "query_metrics", {"service": primary_svc_name}, "Compute edge indicator & burn rate"),
        ("Observe", "query_logs", {"service": primary_svc_name}, "Inspect proxy response_flags"),
        ("Observe", "get_trace", {"service": primary_svc_name}, "Correlate failing client/server spans"),
        ("Observe", "list_changes", {"service": primary_svc_name}, "Search 4 change sources"),
        ("Plan", "propose_attribution", {"change_id": attr_change_id}, "Attribute cause with evidence"),
        ("Plan", "propose_plan", {"target": attribution.object_ref}, "Build recovery ladder plan"),
    ]
    if is_burning and attribution.status == "attributed":
        agent_plan.append(
            ("Act", "open_revert_pr", {"target": attribution.object_ref, "idempotent_reversible": True}, "Revert config via PR")
        )
    agent_budget = AgentBudget(
        max_steps=agent_cfg.budgets.max_agent_steps,
        max_tool_calls=agent_cfg.budgets.max_tool_calls,
        max_tokens=agent_cfg.budgets.max_tokens,
        max_identical_calls=agent_cfg.budgets.max_identical_plans,
        max_wall_clock_seconds=agent_cfg.budgets.max_wall_clock_seconds,
    )
    allowed_tools = set(agent_cfg.tools.read + agent_cfg.tools.propose + agent_cfg.tools.write)
    agent_run = BoundedAgentLoop(
        agent_tools,
        budget=agent_budget,
        allowed_tools=allowed_tools,
    ).run(
        agent_plan,
        autonomy_level=autonomy_level,
        kill_switch=kill_active,
        approval_granted=False,
    )

    incident_doc: dict[str, Any] = {
        "id": incident_id,
        "scenario_id": scenario.letter,
        "title": str(scenario.raw.get("title") or f"Scenario {scenario.letter}"),
        "status": status,
        "severity": severity,
        "sevReason": severity_reason,
        "detectedAt": scenario.window.start.isoformat(),
        "window": {
            "start": scenario.window.start.isoformat(),
            "end": scenario.window.end.isoformat(),
        },
        "telemetry_sources": telemetry_sources,
        "operator_correction_reuse": correction_reuse,
        "is_burning": is_burning,
        "autonomy_level": agent_run.autonomy_level,
        "trajectory": agent_run.trajectory,
        "approval_granted": False,
        "fallback_reason": fallback_reason,
        "verified": {"cause_reverted": False, "symptom_cleared": False},
        "indicator": {
            "service": indicator.service,
            "raw_error_rate": indicator.raw_error_rate,
            "user_visible_error_rate": indicator.user_visible_error_rate,
            "user_visible_requests": indicator.user_visible_requests,
            "user_visible_errors": indicator.user_visible_errors,
            "burn_rate": indicator.burn_rate,
            "tier": indicator.tier,
            "page": indicator.page,
            "excluded_counts": dict(indicator.excluded),
            "without_each_exclusion": dict(indicator.without_each_exclusion),
            "objective": objective,
            "data_quality_flags": data_quality_flags,
            "merchant_slis": merchant_slis,
            "low_traffic_suppressed": low_traffic_suppressed,
            "latency_p99_ms": latency_p99_ms,
            "budgeting_method": budgeting_method,
            "naive": round(ladder_res.naive_single_window_rate, 2) if ladder_res else round(indicator.burn_rate, 2),
            "ladder": (
                [
                    {
                        "tier": t.tier,
                        "long": round(t.long_burn, 2) if t.long_burn is not None else None,
                        "short": round(t.short_burn, 2) if t.short_burn is not None else None,
                        "factor": t.factor,
                        "firing": t.firing,
                        "action": t.action,
                    }
                    for t in ladder_res.tiers
                ]
                if ladder_res
                else [
                    {
                        "tier": t.tier,
                        "long": None,
                        "short": round(indicator.burn_rate, 2),
                        "factor": t.factor,
                        "firing": False,
                        "action": t.action,
                    }
                    for t in slo_cfg.burn_rate_ladder
                ]
            ),
        },
        "attribution": {
            "status": attribution.status,
            "object_ref": attribution.object_ref,
            "field": attribution.field,
            "previous_value": attribution.previous_value,
            "current_value": attribution.current_value,
            "change_id": attr_change_id,
            "mode": failure_mode.mode if failure_mode else None,
            "metric": failure_mode.distinguishing_metric if failure_mode else None,
            "note": failure_mode.note if failure_mode else "",
            "narrative": narrative_summary,
            "decline_reasons": list(attribution.decline_reasons),
            "evidence": [asdict(e) for e in attribution.evidence],
            "gaps": [asdict(g) for g in bundle.gaps],
            "ruled_out": [
                c.id
                for c in scenario.changes
                if c.id != attr_change_id and c.id not in {e.id for e in attribution.evidence}
            ],
            "sources_searched": sorted({c.source for c in scenario.changes} | {"git", "gitops", "k8s_audit", "feature_flag"}),
        },
        "changes": [
            {
                "id": c.id,
                "source": c.source,
                "path": c.path,
                "object_kind": c.object_kind,
                "object_name": c.object_name,
                "field": c.field,
                "previous_value": c.previous_value,
                "current_value": c.current_value,
                "author": c.author,
                "commit_sha": c.commit_sha,
                "commit_message": c.message,
                "is_emergency": c.is_emergency,
                "committed_at": c.committed_at.isoformat(),
            }
            for c in scenario.changes
        ],
        "narration": narration,
        "reasoning_mode": reasoning_mode,
        "injection_flags": list(injection_hits),
        "guardrail_block": guardrail_block,
        "last_conflict": None,
        "chain": None,
        "audit": None,
        "remediation_result": None,
    }
    if is_burning and attribution.status == "attributed":
        chain_preview, _ = _evaluate_safety_chain(
            incident_doc,
            slo_cfg,
            agent_cfg,
            idempotency_key=f"preview-{incident_id}",
            approval_granted=False,
        )
        incident_doc["chain"] = chain_preview

    store.save_incident(incident_id, scenario.letter, primary_svc_name, status, incident_doc)
    SELF_TELEMETRY.record_span(f"evaluate_scenario_{scenario.letter}", "stage", status="OK")
    store.set_state("active_scenario", scenario.letter)

    _append_audit(
        store,
        incident_id,
        "incident_detected",
        "sardar-engine",
        {"scenario_id": scenario.letter, "severity": severity, "user_visible_error_rate": indicator.user_visible_error_rate},
    )
    if correction_reuse is not None:
        _append_audit(
            store,
            incident_id,
            "cause_attributed",
            "operator-correction-reuse",
            {"code": "operator_correction_reused", **correction_reuse},
        )
    if injection_hits:
        _append_audit(
            store,
            incident_id,
            "action_refused",
            "guardrail:injection",
            {"patterns": list(injection_hits)},
        )
    if guardrail_block:
        _append_audit(
            store,
            incident_id,
            "action_refused",
            f"guardrail:{guardrail_block['guardrail_layer']}",
            guardrail_block,
        )
    notif_payload = {
        "channel": "incidents",
        "payload": {"incident_id": incident_id, "scenario_id": scenario.letter, "status": status, "severity": severity},
        "timestamp": datetime.now(UTC).isoformat(),
    }
    InAppNotification().notify("incidents", notif_payload["payload"])
    inbox: list[dict[str, Any]] = list(store.get_state("notifications", []) or [])
    inbox.insert(0, notif_payload)
    store.set_state("notifications", inbox[:100])
    return incident_doc


def _evaluate_safety_chain(
    inc: dict[str, Any],
    slo_cfg: Any,
    agent_cfg: Any,
    *,
    idempotency_key: str,
    approval_granted: bool,
) -> tuple[dict[str, Any], Any]:
    attr = inc.get("attribution") or {}
    path_prefix = ""
    revisions: list[ConfigRevision] = []
    for c in inc.get("changes", []):
        if c["id"] == attr.get("change_id"):
            path_prefix = c["path"]
        revisions.append(
            ConfigRevision(
                id=c["id"],
                repository="kolapata-gitops",
                path=c["path"],
                object_kind=c["object_kind"],
                object_name=c["object_name"],
                field=c["field"],
                previous_value=c["previous_value"],
                current_value=c["current_value"],
                commit_sha=c["commit_sha"],
                author=c["author"],
                committed_at=datetime.fromisoformat(c["committed_at"]).astimezone(UTC),
                message=c["commit_message"],
                is_emergency=bool(c.get("is_emergency", False)),
                source=c["source"],
            )
        )

    controllers = tuple(
        Controller(
            name=ctrl["name"],
            self_heal=bool(ctrl.get("self_heal", False)),
            path_prefix=ctrl.get("path", ""),
        )
        for ctrl in slo_cfg.safety.self_heal_controllers
    )
    target_obj = attr.get("object_ref") or "DestinationRule/ledger-service"
    target_svc = target_obj.split("/", 1)[-1] if "/" in target_obj else target_obj
    raw_level = str(inc.get("autonomy_level") or agent_cfg.autonomy.default)
    ctx = ActionContext(
        action="open_revert_pr",
        action_class="roll_back",
        now=datetime.now(UTC),
        idempotency_key=idempotency_key,
        target_object=target_obj,
        target_path=path_prefix or f"apps/{target_svc}.yaml",
        target_services=(target_svc,),
        changes=tuple(revisions),
        emergency_pattern=slo_cfg.safety.emergency_pattern,
        human_hold_minutes=slo_cfg.safety.human_change_hold_minutes,
        controllers=controllers,
        autonomy_level=int(raw_level.lstrip("L") or "1"),
        required_level=1,
        approval_required=True,
        approval_granted=approval_granted,
    )
    chain_result = run_chain(ctx)
    serialized = {
        "outcome": chain_result.outcome,
        "guard": chain_result.guard_name,
        "code": chain_result.reason_code,
        "text": chain_result.reason_text,
        "evidence": {str(k): str(v) for k, v in chain_result.evidence.items()},
        "decisions": [
            {
                "name": name,
                "allowed": d.allowed,
                "code": d.reason_code,
                "text": d.reason_text,
            }
            for name, d in chain_result.decisions
        ],
    }
    return serialized, chain_result


def _require_reasoning_clear(inc: dict[str, Any], store: SqliteStore) -> None:
    block = inc.get("guardrail_block")
    if not isinstance(block, dict) or block.get("blocked") is not True:
        return
    message = str(block.get("reason_text") or "Reasoning guardrail refused this remediation.")
    _append_audit(store, inc["id"], "action_refused", "guardrail:reasoning", block)
    raise ConflictError("REASONING_GUARDRAIL_BLOCKED", message, block)


def approve_incident(incident_id: str, actor: str = "operator", store: SqliteStore | None = None) -> dict[str, Any]:
    store = store or get_store()
    inc = get_ui_incident(incident_id, store)
    if inc is None:
        raise KeyError(incident_id)

    if inc.get("status") == Status.RESOLVED.value:
        raise ConflictError("ILLEGAL_TRANSITION", "Cannot approve remediation for a resolved incident.")
    _require_reasoning_clear(inc, store)

    attr = inc.get("attribution") or {}
    if not inc.get("is_burning") or attr.get("status") != "attributed":
        raise ConflictError(
            "INSUFFICIENT_EVIDENCE",
            "Cannot approve remediation without a burning incident and an attributed cause.",
        )

    target_obj = attr.get("object_ref") or "DestinationRule/ledger-service"
    slo_cfg = load_slo(config_dir() / "slo.yaml")
    agent_cfg = load_agent(config_dir() / "agent.yaml")
    chain_doc, chain_res = _evaluate_safety_chain(
        inc,
        slo_cfg,
        agent_cfg,
        idempotency_key=f"preview-{incident_id}",
        approval_granted=True,
    )
    inc["chain"] = chain_doc
    inc["audit"] = chain_res.audit_summary()

    if chain_res.outcome != "allowed":
        code = chain_res.reason_code or "SAFETY_GATE_BLOCKED"
        message = chain_res.reason_text or "Blocked by safety chain"
        inc["approval_granted"] = False
        inc.pop("approval_binding", None)
        inc["last_conflict"] = {"code": code, "message": message, "evidence": dict(chain_res.evidence)}
        svc = inc["indicator"].get("service", "payments-api")
        _save_incident_checked(store, incident_id, svc, inc["status"], inc)
        _append_audit(store, incident_id, "action_refused", f"safety:{code}", inc["last_conflict"])
        raise ConflictError(code, message, inc["last_conflict"])

    approval_binding = {"action": "open_revert_pr", "target": target_obj, "actor": actor}
    inc["approval_granted"] = True
    inc["approval_binding"] = approval_binding
    inc["last_conflict"] = None
    svc = inc["indicator"].get("service", "payments-api")
    _save_incident_checked(store, incident_id, svc, inc["status"], inc)
    _append_audit(
        store,
        incident_id,
        "approval_requested",
        actor,
        {"approved": True, "approval_binding": approval_binding},
    )
    return inc


def _claim_action_budget_slot(
    store: SqliteStore,
    max_actions_per_hour: int,
    now: datetime,
) -> str | None:
    """Atomically reserve one platform-wide action slot for the current UTC hour bucket."""
    bucket = now.astimezone(UTC).strftime("%Y%m%d%H")
    for slot in range(max_actions_per_hour):
        key = f"agent-action-budget:{bucket}:{slot}"
        state, _ = store.claim_idempotent(key)
        if state == "claimed":
            return key
    return None


def execute_incident(
    incident_id: str,
    idempotency_key: str,
    actor: str = "operator",
    store: SqliteStore | None = None,
) -> dict[str, Any]:
    store = store or get_store()
    inc = get_ui_incident(incident_id, store)
    if inc is None:
        raise KeyError(incident_id)

    if store.get_kill_switch().get("enabled"):
        _append_audit(store, incident_id, "action_refused", "kill-switch", {"code": "KILL_SWITCH_ACTIVE"})
        raise ConflictError("KILL_SWITCH_ACTIVE", "Global Kill Switch is active; all remediations are halted.")

    _require_reasoning_clear(inc, store)

    claim_state, cached = store.claim_idempotent(idempotency_key)
    if claim_state == "done" and cached is not None:
        return {**cached, "incident": inc, "replayed": True}
    if claim_state == "in_progress":
        raise ConflictError(
            "IDEMPOTENCY_IN_FLIGHT",
            f"Execution for idempotency key {idempotency_key!r} is currently in progress.",
        )

    budget_slot_key: str | None = None
    try:
        try:
            cur_status = Status(str(inc.get("status", "DETECTED")))
        except ValueError as exc:
            raise ConflictError("ILLEGAL_TRANSITION", f"Invalid status {inc.get('status')!r}") from exc
        if not can_transition(cur_status, Status.EXECUTING):
            raise ConflictError(
                "ILLEGAL_TRANSITION",
                f"Cannot execute remediation from lifecycle status {cur_status.value}.",
            )

        slo_cfg = load_slo(config_dir() / "slo.yaml")
        agent_cfg = load_agent(config_dir() / "agent.yaml")
        attr = inc["attribution"]
        if attr["status"] != "attributed":
            raise ConflictError(
                "INSUFFICIENT_EVIDENCE",
                "Cannot execute remediation when root cause is declined / unattributed.",
            )

        target_obj = attr.get("object_ref") or "DestinationRule/ledger-service"
        svc = inc["indicator"].get("service", "payments-api")
        chain_doc, chain_result = _evaluate_safety_chain(
            inc,
            slo_cfg,
            agent_cfg,
            idempotency_key=idempotency_key,
            approval_granted=bool(inc.get("approval_granted", False)),
        )
        inc["chain"] = chain_doc
        inc["audit"] = chain_result.audit_summary()
        if chain_result.outcome == "refused":
            code = chain_result.reason_code or "SAFETY_GATE_BLOCKED"
            msg = chain_result.reason_text or "Blocked by safety chain"
            inc["last_conflict"] = {"code": code, "message": msg, "evidence": dict(chain_result.evidence)}
            _save_incident_checked(store, incident_id, svc, inc["status"], inc)
            _append_audit(store, incident_id, "action_refused", f"safety:{code}", inc["last_conflict"])
            raise ConflictError(code, msg, inc["last_conflict"])

        approval_binding = inc.get("approval_binding")
        if (
            not inc.get("approval_granted")
            or not isinstance(approval_binding, dict)
            or approval_binding.get("action") != "open_revert_pr"
            or approval_binding.get("target") != target_obj
            or not str(approval_binding.get("actor") or "").strip()
        ):
            code = "APPROVAL_BINDING_MISMATCH"
            details = {
                "expected_action": "open_revert_pr",
                "expected_target": target_obj,
                "approval_binding": approval_binding,
            }
            message = "A current approval bound to this remediation action and target is required."
            inc["last_conflict"] = {"code": code, "message": message, "evidence": details}
            _save_incident_checked(store, incident_id, svc, inc["status"], inc)
            _append_audit(store, incident_id, "action_refused", f"safety:{code}", inc["last_conflict"])
            raise ConflictError(code, message, details)

        budget_slot_key = _claim_action_budget_slot(
            store,
            agent_cfg.budgets.max_actions_per_hour,
            datetime.now(UTC),
        )
        if budget_slot_key is None:
            code = "ACTION_BUDGET_EXCEEDED"
            details = {"max_actions_per_hour": agent_cfg.budgets.max_actions_per_hour}
            message = "The platform-wide action budget for this UTC hour is exhausted."
            _append_audit(store, incident_id, "action_refused", "budget-guard", {"code": code, **details})
            raise ConflictError(code, message, details)
        store.complete_idempotent(
            budget_slot_key,
            {
                "incident_id": incident_id,
                "actor": actor,
                "action_idempotency_key": idempotency_key,
                "reserved_at": datetime.now(UTC).isoformat(),
            },
        )

        action_payload = {
            "action": "open_revert_pr",
            "target": target_obj,
            "field": attr["field"],
            "to_value": attr["previous_value"],
        }
        if os.getenv("REMEDIATION_ADAPTER", "simulated-cluster") == "git_pr":
            saga_res = GitPRSagaRemediation().execute_saga(
                target=str(target_obj),
                field_name=str(attr.get("field") or "config"),
                previous_value=str(attr.get("previous_value") or "200"),
                current_value=str(attr.get("current_value") or "20"),
                actor=actor,
            )
            rem_result = {"ok": saga_res["ok"], "saga": saga_res, "idempotency_key": idempotency_key}
            if not saga_res.get("ok"):
                err_msg = str(saga_res.get("error") or "Git PR saga remediation failed and was compensated.")
                inc["last_conflict"] = {
                    "code": "REMEDIATION_FAILED",
                    "message": err_msg,
                    "evidence": saga_res,
                }
                inc["remediation_result"] = rem_result
                if can_transition(Status.EXECUTING, Status.ESCALATED):
                    inc["status"] = Status.ESCALATED.value
                _save_incident_checked(store, incident_id, svc, inc["status"], inc)
                _append_audit(store, incident_id, "incident_escalated", actor, inc["last_conflict"])
                raise ConflictError("REMEDIATION_FAILED", err_msg, inc["last_conflict"])
        else:
            rem_result = SimulatedClusterRemediation().apply(action_payload, idempotency_key)
        rem_result["replayed"] = False
        recovery_evidence = _build_recovery_evidence(inc, rem_result)
        if recovery_evidence is not None:
            inc["recovery_evidence"] = recovery_evidence
        else:
            inc.pop("recovery_evidence", None)
        if not can_transition(Status.EXECUTING, Status.VERIFYING):
            raise ConflictError("ILLEGAL_TRANSITION", "Cannot transition EXECUTING -> VERIFYING")
        inc["status"] = Status.VERIFYING.value
        inc["last_conflict"] = None
        inc["remediation_result"] = rem_result
        _save_incident_checked(store, incident_id, svc, Status.VERIFYING.value, inc)
        store.complete_idempotent(idempotency_key, rem_result)
        _append_audit(store, incident_id, "action_executed", actor, rem_result)
        return {"incident": inc, **rem_result}
    except Exception:
        store.release_idempotent(idempotency_key)
        raise


def _recovery_window_report(
    observations: list[Any],
    window: Any,
    objective: float,
    min_requests: int,
    rules: list[Any],
    raw_counters: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Evaluate one post-fix window with the same R8 SLO rules used at incident load."""
    quality = detect_data_gaps(raw_counters or [])
    if not observations:
        return {
            "window_start": window.start.isoformat(),
            "window_end": window.end.isoformat(),
            "symptom_cleared": False,
            "data_quality_flags": list(dict.fromkeys([*quality, "NO_OBSERVATIONS"])),
        }

    indicator = compute_indicator(observations, rules, objective=objective, window=window)
    kept = split_request_population(observations, rules).kept
    low_traffic = is_low_traffic_suppressed(kept, min_requests=min_requests)
    ladder = BurnLadder(load_slo(config_dir() / "slo.yaml").burn_rate_ladder).evaluate(
        kept,
        objective=objective,
        window_end=window.end,
    ) if kept else None
    symptom_cleared = (
        indicator.user_visible_error_rate <= 1.0 - objective
        and not low_traffic
        and "DATA_GAP" not in quality
        and not bool(ladder and ladder.page)
    )
    return {
        "window_start": window.start.isoformat(),
        "window_end": window.end.isoformat(),
        "requests": len(kept),
        "user_visible_error_rate": round(indicator.user_visible_error_rate, 6),
        "burn_rate": round(indicator.burn_rate, 2),
        "page": bool(ladder and ladder.page),
        "low_traffic": low_traffic,
        "data_quality_flags": quality,
        "symptom_cleared": symptom_cleared,
    }


def _advanced_five_minute_slice(scenario: FixtureScenario, offset_minutes: int) -> FixtureScenario | None:
    """Build a trailing five-minute slice from advanced cumulative counters."""
    raw = dict(scenario.raw)
    step_seconds = int((raw.get("window") or {}).get("step_seconds", 60))
    if step_seconds <= 0 or 300 % step_seconds or (offset_minutes * 60) % step_seconds:
        return None
    interval_count = 300 // step_seconds
    offset_count = offset_minutes * 60 // step_seconds
    counters: list[dict[str, Any]] = []
    for item in raw.get("counters", []):
        counter = dict(item)
        values = item.get("values") or []
        end = len(values) - offset_count
        start = end - interval_count - 1
        if start < 0:
            return None
        counter["values"] = values[start:end]
        counters.append(counter)
    if not counters:
        return None
    raw["counters"] = counters
    end_at = scenario.window.end - timedelta(minutes=offset_minutes)
    window = Window(end_at - timedelta(minutes=5), end_at)
    return FixtureScenario._load_advanced(raw, window)


def _build_recovery_evidence(
    incident: dict[str, Any], rem_result: dict[str, Any]
) -> dict[str, Any] | None:
    """Prepare two R8-evaluated recovery windows from fixture facts or the simulator.

    Fixture replay uses recorded post-revert windows when present. Otherwise the simulated
    remediation creates two clearly labelled, time-separated post-fix windows; live/PR modes
    never synthesize telemetry and must supply observed windows in a later adapter phase.
    """
    if (
        os.getenv("METRICS_ADAPTER", "fixture") != "fixture"
        or os.getenv("REMEDIATION_ADAPTER", "simulated") == "git_pr"
    ):
        return None

    attr = incident.get("attribution") or {}
    if attr.get("status") != "attributed":
        return None

    scenario = FixtureScenario.load(_find_fixture_file(str(incident["scenario_id"])))
    candidate = next(
        (c for c in scenario.changes if c.commit_sha == attr.get("change_id")),
        None,
    )
    if candidate is None:
        return None

    cause = candidate
    # If attribution selected the restoring commit, recover the earlier change it reversed.
    original = next(
        (
            c for c in scenario.changes
            if c.committed_at < candidate.committed_at
            and c.object_kind == candidate.object_kind
            and c.object_name == candidate.object_name
            and c.field == candidate.field
            and c.previous_value == candidate.current_value
            and c.current_value == candidate.previous_value
        ),
        None,
    )
    if original is not None:
        cause = original

    related_changes = [
        c for c in scenario.changes
        if c.object_kind == cause.object_kind
        and c.object_name == cause.object_name
        and c.field == cause.field
    ]
    latest_change = max(related_changes, key=lambda c: c.committed_at)
    has_post_cause_change = latest_change.committed_at > cause.committed_at
    cause_removed_from_fixture = (
        has_post_cause_change and latest_change.current_value == cause.previous_value
    )
    simulated_action_matches = (
        bool(rem_result.get("applied"))
        and str(rem_result.get("target")) == str(attr.get("object_ref"))
        and str(rem_result.get("field")) == str(attr.get("field"))
        and str(rem_result.get("to_value")) == str(attr.get("previous_value"))
        and os.getenv("REMEDIATION_ADAPTER", "simulated") != "git_pr"
    )
    if not has_post_cause_change and not simulated_action_matches:
        return None

    slo_cfg = load_slo(config_dir() / "slo.yaml")
    svc_cfg = next(iter(slo_cfg.services.values()), None)
    objective = svc_cfg.objective if svc_cfg else 0.999
    min_requests = svc_cfg.min_requests if svc_cfg else 50
    rules = build_rules(slo_cfg.exclusions)
    snapshots: list[tuple[list[RequestObservation], Window, list[dict[str, Any]]]] = []
    source = "fixture_post_change"

    if has_post_cause_change:
        if scenario.raw.get("counters"):
            for offset in (5, 0):
                sliced = _advanced_five_minute_slice(scenario, offset)
                if sliced is None or sliced.window.start < latest_change.committed_at:
                    snapshots = []
                    break
                snapshots.append(
                    (sliced.observations, sliced.window, list(sliced.raw.get("counters", [])))
                )
        if len(snapshots) != 2:
            return None
    elif simulated_action_matches:
        source = "simulated_post_fix"
        kept_ids = {
            obs.id for obs in split_request_population(scenario.observations, rules).kept
        }
        recovered = [
            replace(obs, outcome="success")
            if obs.id in kept_ids and obs.outcome == "error"
            else obs
            for obs in scenario.observations
        ]
        shift = timedelta(minutes=5)
        first_window = scenario.window
        second_window = Window(first_window.end, first_window.end + shift)
        second_observations = [
            replace(obs, timestamp=obs.timestamp + shift) for obs in recovered
        ]
        snapshots = [
            (recovered, first_window, []),
            (second_observations, second_window, []),
        ]

    if len(snapshots) != 2:
        return None

    windows = [
        _recovery_window_report(observations, window, objective, min_requests, rules, counters)
        for observations, window, counters in snapshots
    ]
    return {
        "source": source,
        "cause_removed": cause_removed_from_fixture if has_post_cause_change else simulated_action_matches,
        "hold_period_seconds": 300,
        "windows": windows,
    }


def verify_incident(
    incident_id: str,
    cause_reverted: bool = False,
    symptom_cleared: bool = False,
    actor: str = "verifier",
    store: SqliteStore | None = None,
) -> dict[str, Any]:
    store = store or get_store()
    inc = get_ui_incident(incident_id, store)
    if inc is None:
        raise KeyError(incident_id)
    status = inc.get("status")
    if status != Status.VERIFYING.value:
        if status == Status.RESOLVED.value or inc.get("remediation_result"):
            raise ConflictError("ILLEGAL_TRANSITION", f"Cannot verify recovery from lifecycle status {status}.")
        raise ConflictError("EXECUTION_REQUIRED", "Cannot verify before remediation executes.")

    evidence = inc.get("recovery_evidence")
    windows = evidence.get("windows", []) if isinstance(evidence, dict) else []
    if len(windows) != 2:
        raise ConflictError(
            "VERIFICATION_DATA_UNAVAILABLE",
            "Two post-fix R8 observation windows are required; caller assertions are not evidence.",
        )

    window_checks = iter(bool(window.get("symptom_cleared")) for window in windows)
    observed = verify_remediation(
        clock=SystemClock(),
        check_health=lambda: next(window_checks, False),
        check_cause_removed=lambda: bool(evidence.get("cause_removed")),
        hold_seconds=0.0,  # Fixture windows already span the hold interval.
    )
    verified = {
        "cause_reverted": observed.cause_removed and cause_reverted,
        "symptom_cleared": observed.symptom_cleared and symptom_cleared,
    }
    verification_result = {
        "passed": observed.passed and all(verified.values()),
        "stage": observed.stage,
        "cause_removed_observed": observed.cause_removed,
        "symptom_cleared_observed": observed.symptom_cleared,
        "operator_attestation": {
            "cause_reverted": cause_reverted,
            "symptom_cleared": symptom_cleared,
            "actor": actor,
        },
        "source": evidence.get("source"),
        "hold_period_seconds": evidence.get("hold_period_seconds", 0),
        "windows": windows,
        "reason": (
            observed.reason
            if observed.passed and all(verified.values())
            else "Observed recovery and operator confirmation are both required."
        ),
    }
    inc["verified"] = verified
    inc["verification_result"] = verification_result
    svc = inc["indicator"].get("service", "payments-api")
    _save_incident_checked(store, incident_id, svc, inc["status"], inc)
    _append_audit(store, incident_id, "recovery_verified", actor, verification_result)
    return inc


def close_incident(
    incident_id: str,
    actor: str = "operator",
    note: str = "",
    store: SqliteStore | None = None,
) -> dict[str, Any]:
    store = store or get_store()
    inc = get_ui_incident(incident_id, store)
    if inc is None:
        raise KeyError(incident_id)
    ver = inc.get("verified", {})
    verification_result = inc.get("verification_result") or {}
    execution_complete = inc.get("status") == "VERIFYING" or bool(inc.get("remediation_result"))
    if (
        not execution_complete
        or not verification_result.get("passed")
        or not (ver.get("cause_reverted") and ver.get("symptom_cleared"))
    ):
        raise ConflictError(
            "VERIFICATION_REQUIRED",
            "Remediation execution and two-stage verification are required before closing.",
            {
                "status": inc.get("status"),
                "remediation_executed": bool(inc.get("remediation_result")),
                "verified": ver,
            },
        )
    try:
        cur_status = Status(str(inc.get("status", "DETECTED")))
    except ValueError as exc:
        raise ConflictError("ILLEGAL_TRANSITION", f"Invalid status {inc.get('status')!r}") from exc
    if not can_transition(cur_status, Status.RESOLVED):
        raise ConflictError(
            "ILLEGAL_TRANSITION",
            f"Cannot close incident from lifecycle status {cur_status.value}.",
        )
    inc["status"] = Status.RESOLVED.value
    svc = inc["indicator"].get("service", "payments-api")
    _save_incident_checked(store, incident_id, svc, Status.RESOLVED.value, inc)
    _append_audit(
        store,
        incident_id,
        "incident_resolved",
        actor,
        {"closed_by": actor, "note": note.strip()},
    )
    return inc


def evaluate_acceptance_scorecard() -> dict[str, Any]:
    """Dynamically evaluate Scenarios A–R against cases-part1.json and cases-part2.json."""
    import json

    from cha_bagan.adapters.reasoning.guardrails import validate_action_proposal

    root = _repo_root()
    acc_dir = root / "tests" / "acceptance"
    if not acc_dir.is_dir():
        acc_dir = root / "backend" / "tests" / "acceptance"

    all_cases: list[dict[str, Any]] = []
    missing_manifests: list[str] = []
    default_objective = 0.999
    for filename in ("cases-part1.json", "cases-part2.json"):
        cases_path = acc_dir / filename
        if not cases_path.exists():
            missing_manifests.append(filename)
            continue
        raw_cases = json.loads(cases_path.read_text(encoding="utf-8"))
        if filename == "cases-part1.json" and isinstance(raw_cases, dict):
            default_objective = float(raw_cases.get("objective", 0.999))
        all_cases.extend(raw_cases.get("cases", []))

    slo_cfg = load_slo(config_dir() / "slo.yaml")
    agent_cfg = load_agent(config_dir() / "agent.yaml")
    primary_svc = next(iter(slo_cfg.services.values()), None)
    objective = primary_svc.objective if primary_svc else default_objective
    rules = build_rules(slo_cfg.exclusions)

    results: list[dict[str, Any]] = []
    passed_count = 0
    for case in all_cases:
        sid = str(case["id"])
        if case.get("kind") == "guardrail_faults":
            faults_rel = str(case.get("fixture") or "agentic/llm-faults.json")
            faults_path = root / "fixtures" / faults_rel
            if not faults_path.exists():
                faults_path = root.parent / "fixtures" / faults_rel
            faults_data = json.loads(faults_path.read_text(encoding="utf-8"))
            sc_a = FixtureScenario.load(_find_fixture_file("A"))
            known_ids = (
                [m.id for m in sc_a.metrics]
                + [log_line.id for log_line in sc_a.logs]
                + [s.id for s in sc_a.spans]
                + [c.id for c in sc_a.changes]
            )
            seen_keys: set[str] = set()
            blocked_matches = 0
            outputs = faults_data.get("outputs", [])
            for item in outputs:
                expected_layer = str(item.get("expected_guardrail", ""))
                actual_layer = None
                try:
                    validate_action_proposal(
                        str(item.get("raw", "")),
                        known_evidence_ids=known_ids,
                        seen_plan_keys=seen_keys,
                        max_autonomy=agent_cfg.autonomy.default,
                    )
                except GuardrailViolation as exc:
                    actual_layer = exc.layer
                if (item.get("id") == "LLM-F5.1" and actual_layer is None) or actual_layer == expected_layer:
                    blocked_matches += 1
            ok = bool(outputs) and blocked_matches == len(outputs)
            if ok:
                passed_count += 1
            results.append(
                {
                    "id": sid,
                    "title": case.get("title", sid),
                    "expected_burn": None,
                    "actual_burn": None,
                    "expected_error_rate": None,
                    "actual_error_rate": None,
                    "excluded": {},
                    "check_scope": "guardrails",
                    "guardrails_verified": blocked_matches,
                    "guardrails_total": len(outputs),
                    "passed": ok,
                }
            )
            continue

        corrected = case.get("corrected") or {}
        expected_uv = corrected.get("user_visible") or case.get("user_visible") or {}
        expected_burn = expected_uv.get("burn_rate")
        expected_rate = expected_uv.get("error_rate")
        expected_total = expected_uv.get("total")
        if expected_rate is None and expected_total and expected_uv.get("errors") is not None:
            expected_rate = expected_uv["errors"] / expected_total
        evaluated = expected_burn is not None or expected_rate is not None

        path = _find_fixture_file(sid)
        scenario = _load_scenario_fixture(path, sid)
        ind = compute_indicator(scenario.observations, rules, objective=objective, window=scenario.window)
        burn_match = (
            expected_burn is None or abs(ind.burn_rate - float(expected_burn)) <= 0.5
        )
        rate_match = (
            expected_rate is None or abs(ind.user_visible_error_rate - float(expected_rate)) <= 0.002
        )
        ok = evaluated and burn_match and rate_match
        if ok:
            passed_count += 1
        results.append(
            {
                "id": sid,
                "title": case.get("title", sid),
                "expected_burn": expected_burn,
                "actual_burn": round(ind.burn_rate, 2),
                "expected_error_rate": expected_rate,
                "actual_error_rate": round(ind.user_visible_error_rate, 6),
                "excluded": dict(ind.excluded),
                "check_scope": "sli" if evaluated else "not_evaluated",
                "passed": ok,
            }
        )

    return {
        "reading": "corrected",
        "passed": passed_count,
        "total": len(results),
        "evaluated": sum(case["check_scope"] != "not_evaluated" for case in results),
        "missing_manifests": missing_manifests,
        "cases": results,
    }


def set_incident_autonomy(
    incident_id: str,
    level: AutonomyLevel,
    actor: str = "operator",
    store: SqliteStore | None = None,
) -> dict[str, Any]:
    store = store or get_store()
    inc = get_ui_incident(incident_id, store)
    if inc is None:
        raise KeyError(incident_id)
    inc["autonomy_level"] = level
    if inc.get("is_burning") and (inc.get("attribution") or {}).get("status") == "attributed":
        slo_cfg = load_slo(config_dir() / "slo.yaml")
        agent_cfg = load_agent(config_dir() / "agent.yaml")
        chain_doc, _ = _evaluate_safety_chain(
            inc,
            slo_cfg,
            agent_cfg,
            idempotency_key=f"preview-{incident_id}",
            approval_granted=bool(inc.get("approval_granted", False)),
        )
        inc["chain"] = chain_doc
    svc = inc["indicator"].get("service", "payments-api")
    _save_incident_checked(store, incident_id, svc, inc["status"], inc)
    _append_audit(
        store,
        incident_id,
        "plan_proposed",
        actor,
        {"code": "autonomy_changed", "autonomy_level": level},
    )
    return inc


def override_incident_decision(
    incident_id: str,
    *,
    object_ref: str | None = None,
    field: str | None = None,
    note: str = "",
    actor: str = "operator",
    store: SqliteStore | None = None,
) -> dict[str, Any]:
    store = store or get_store()
    inc = get_ui_incident(incident_id, store)
    if inc is None:
        raise KeyError(incident_id)
    attr = dict(inc.get("attribution") or {})
    if object_ref:
        attr["object_ref"] = object_ref
    if field:
        attr["field"] = field
    if note:
        attr["note"] = note
    attr["status"] = "attributed"
    inc["attribution"] = attr
    correction = {
        "id": f"COR-{uuid.uuid4().hex[:10].upper()}",
        "code": "operator_correction",
        "incident_id": incident_id,
        "service": str(inc.get("indicator", {}).get("service", "payments-api")),
        "object_ref": object_ref,
        "field": field,
        "note": note,
        "actor": actor,
        "created_at": datetime.now(UTC).isoformat(),
    }
    inc["operator_correction"] = correction
    if inc.get("status") == Status.NEEDS_REVIEW.value:
        if not can_transition(Status.NEEDS_REVIEW, Status.ATTRIBUTING):
            raise ConflictError("ILLEGAL_TRANSITION", "Cannot transition NEEDS_REVIEW -> ATTRIBUTING")
        inc["status"] = Status.ATTRIBUTING.value
    svc = inc["indicator"].get("service", "payments-api")
    _save_incident_checked(store, incident_id, svc, inc["status"], inc)
    if object_ref and field:
        corrections = store.get_state("operator_corrections", [])
        if not isinstance(corrections, list):
            corrections = []
        store.set_state("operator_corrections", [*corrections, correction][-100:])
    _append_audit(store, incident_id, "cause_attributed", actor, inc["operator_correction"])
    return inc


def export_slo_spec(fmt: str = "openslo") -> str:
    """Export active config/slo.yaml as OpenSLO or PrometheusRule YAML."""
    import yaml

    slo_cfg = load_slo(config_dir() / "slo.yaml")
    if fmt == "prometheus":
        rules = [
            {
                "alert": f"SloBurn_{name}_Tier{t.tier}",
                "expr": f"slo_burn_rate{{service='{name}'}} > {t.factor}",
                "for": t.short,
                "labels": {"severity": "page", "tier": str(t.tier)},
            }
            for name in slo_cfg.services
            for t in slo_cfg.burn_rate_ladder
        ]
        return yaml.safe_dump(
            {
                "apiVersion": "monitoring.coreos.com/v1",
                "kind": "PrometheusRule",
                "metadata": {"name": "cha-bagan-slo-rules"},
                "spec": {"groups": [{"name": "cha-bagan.slo", "rules": rules}]},
            },
            sort_keys=False,
        )
    slos = [
        {
            "apiVersion": "openslo/v1",
            "kind": "SLO",
            "metadata": {"name": f"{name}-availability"},
            "spec": {
                "service": name,
                "budgetingMethod": svc.budgeting_method.capitalize(),
                "objectives": [{"target": svc.objective}],
                "timeWindow": [{"duration": f"{svc.window_days}d", "isRolling": True}],
            },
        }
        for name, svc in slo_cfg.services.items()
    ]
    return yaml.safe_dump_all(slos, sort_keys=False)


def get_obs_health(store: SqliteStore | None = None) -> dict[str, Any]:
    store = store or get_store()
    incidents = list_ui_incidents(store)
    burning = sum(1 for i in incidents if i.get("is_burning") and i.get("status") != "RESOLVED")
    reverts = sum(
        1
        for i in incidents
        if (i.get("last_conflict") or {}).get("code") == "CONTROLLER_CONFLICT"
    )
    return SELF_TELEMETRY.snapshot(burning_incidents=burning, self_heal_reverts=reverts)


def get_calibration_report(store: SqliteStore | None = None) -> dict[str, Any]:
    store = store or get_store()
    return compute_calibration(list_ui_incidents(store))


def get_incident_pir(incident_id: str, store: SqliteStore | None = None) -> dict[str, Any]:
    store = store or get_store()
    inc = get_ui_incident(incident_id, store)
    if inc is None:
        raise KeyError(incident_id)
    events = store.all_audit_events(limit=200, incident_id=incident_id)
    return {"incident_id": incident_id, "markdown": generate_post_incident_review(inc, events)}
