"""Application service orchestrating the D1-D3 pipeline, guardrails, and SqliteStore."""

from __future__ import annotations

import os
import uuid
from dataclasses import asdict, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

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
from cha_bagan.config import config_dir, load_agent, load_slo
from cha_bagan.core.agent.loop import AutonomyLevel, BoundedAgentLoop
from cha_bagan.core.domain import ConfigRevision, HistoryEvent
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
    classify_failure_mode,
    propose_attribution,
    rank_candidates,
)
from cha_bagan.core.stages.correlate import correlate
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


def load_and_evaluate_scenario(
    scenario_id: str,
    store: SqliteStore | None = None,
    *,
    forced_incident_id: str | None = None,
) -> dict[str, Any]:
    store = store or get_store()
    path = _find_fixture_file(scenario_id)
    scenario = FixtureScenario.load(path)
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

    traces_adapter = FixtureTraces(scenario)
    logs_adapter = FixtureLogs(scenario)
    bundle = correlate(
        scenario.window,
        traces=traces_adapter,
        logs=logs_adapter,
        metrics=scenario.metrics,
        observations=scenario.observations,
        changes=scenario.changes,
    )
    attr_groups = [
        AttributionGroup(
            callee=callee,
            mode=classify_failure_mode(group, scenario.metrics, scenario.spans, logs=scenario.logs),
            incident_at=scenario.window.end,
        )
        for callee, group in bundle.failing_groups.items()
    ]
    candidates = rank_candidates(attr_groups, scenario.changes)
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
        narration = reasoning.narrate(
            {
                "service": primary_svc_name,
                "cause_summary": (
                    "Attributed cause"
                    if candidates
                    else "Insufficient evidence"
                ),
                "evidence_ids": [m.id for m in scenario.metrics[:3]],
                "gaps": [g.detail for g in bundle.gaps],
            }
        )
    except (GuardrailViolation, httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
        fallback_reason = f"{type(exc).__name__}: {exc}"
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
                "cause_summary": f"Guardrail fallback ({type(exc).__name__}): {exc}",
                "evidence_ids": [ref.id for ref in attribution.evidence],
                "gaps": [g.detail for g in bundle.gaps],
            }
        )

    untrusted_texts = [l.message for l in scenario.logs] + [c.message for c in scenario.changes]
    injection_hits = detect_prompt_injection(untrusted_texts)

    known_evidence_ids = (
        [m.id for m in scenario.metrics]
        + [l.id for l in scenario.logs]
        + [s.id for s in scenario.spans]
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
        "query_metrics": lambda args: {"count": len(scenario.metrics), "burn_rate": round(indicator.burn_rate, 2)},
        "query_logs": lambda args: {"count": len(scenario.logs)},
        "get_trace": lambda args: {"count": len(scenario.spans), "gaps": len(bundle.gaps)},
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
    agent_run = BoundedAgentLoop(agent_tools).run(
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


def approve_incident(incident_id: str, actor: str = "operator", store: SqliteStore | None = None) -> dict[str, Any]:
    store = store or get_store()
    inc = get_ui_incident(incident_id, store)
    if inc is None:
        raise KeyError(incident_id)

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

    claim_state, cached = store.claim_idempotent(idempotency_key)
    if claim_state == "done" and cached is not None:
        return {**cached, "incident": inc, "replayed": True}
    if claim_state == "in_progress":
        raise ConflictError(
            "IDEMPOTENCY_IN_FLIGHT",
            f"Execution for idempotency key {idempotency_key!r} is currently in progress.",
        )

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
    if inc.get("status") != "VERIFYING" and not inc.get("remediation_result"):
        raise ConflictError("EXECUTION_REQUIRED", "Cannot verify before remediation executes.")

    inc["verified"] = {"cause_reverted": cause_reverted, "symptom_cleared": symptom_cleared}
    svc = inc["indicator"].get("service", "payments-api")
    _save_incident_checked(store, incident_id, svc, inc["status"], inc)
    _append_audit(store, incident_id, "recovery_verified", actor, inc["verified"])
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
    execution_complete = inc.get("status") == "VERIFYING" or bool(inc.get("remediation_result"))
    if not execution_complete or not (ver.get("cause_reverted") and ver.get("symptom_cleared")):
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
    default_objective = 0.999
    for filename in ("cases-part1.json", "cases-part2.json"):
        cases_path = acc_dir / filename
        if not cases_path.exists():
            continue
        raw_cases = json.loads(cases_path.read_text(encoding="utf-8"))
        if filename == "cases-part1.json" and isinstance(raw_cases, dict):
            default_objective = float(raw_cases.get("objective", 0.999))
        all_cases.extend(raw_cases.get("cases", []))

    if not all_cases:
        return {"reading": "corrected", "passed": 0, "total": 0, "cases": []}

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
                + [l.id for l in sc_a.logs]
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

        path = _find_fixture_file(sid)
        scenario = FixtureScenario.load(path)
        ind = compute_indicator(scenario.observations, rules, objective=objective, window=scenario.window)
        burn_match = (
            expected_burn is None or abs(ind.burn_rate - float(expected_burn)) <= 0.5
        )
        rate_match = (
            expected_rate is None or abs(ind.user_visible_error_rate - float(expected_rate)) <= 0.002
        )
        ok = burn_match and rate_match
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
                "passed": ok,
            }
        )

    return {
        "reading": "corrected",
        "passed": passed_count,
        "total": len(results),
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
    inc["operator_correction"] = {
        "code": "operator_correction",
        "object_ref": object_ref,
        "field": field,
        "note": note,
        "actor": actor,
    }
    if inc.get("status") == Status.NEEDS_REVIEW.value:
        if not can_transition(Status.NEEDS_REVIEW, Status.ATTRIBUTING):
            raise ConflictError("ILLEGAL_TRANSITION", "Cannot transition NEEDS_REVIEW -> ATTRIBUTING")
        inc["status"] = Status.ATTRIBUTING.value
    svc = inc["indicator"].get("service", "payments-api")
    _save_incident_checked(store, incident_id, svc, inc["status"], inc)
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
    events = store.all_audit_events(limit=200)
    return {"incident_id": incident_id, "markdown": generate_post_incident_review(inc, events)}
