"""Unit and integration tests for Phase 1.1, Phase 2, and Part II acceptance fixes."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from cha_bagan.adapters.persistence.sqlite import ConcurrencyConflictError, SqliteStore
from cha_bagan.adapters.reasoning.guardrails import (
    AUTONOMY_ORDER,
    GuardrailViolation,
    validate_action_proposal,
)
from cha_bagan.adapters.reasoning.llm import FreeTierLLMReasoning, OllamaReasoning
from cha_bagan.api import service
from cha_bagan.main import app


def test_turso_init_db_runs_version_migration_and_handles_errors(monkeypatch) -> None:
    executed_sql: list[str] = []

    def fake_post(self, requests: list[dict[str, Any]]) -> list[dict[str, Any]]:
        results: list[dict[str, Any]] = []
        for req in requests:
            sql = req.get("stmt", {}).get("sql", "")
            executed_sql.append(sql)
            if sql.startswith("PRAGMA table_info(incidents)"):
                results.append(
                    {
                        "type": "ok",
                        "response": {
                            "result": {
                                "cols": [{"name": "name"}],
                                "rows": [[{"type": "text", "value": "incident_id"}]],
                            }
                        },
                    }
                )
            else:
                results.append({"type": "ok", "response": {"result": {"cols": [], "rows": [], "affected_row_count": 0}}})
        return results

    monkeypatch.setattr(
        "cha_bagan.adapters.persistence.sqlite._TursoConnection._post",
        fake_post,
    )
    store = SqliteStore(turso_url="libsql://demo.turso.io", turso_token="tok")
    assert store.backend == "turso"
    assert any("PRAGMA table_info(incidents)" in s for s in executed_sql)
    assert any("ALTER TABLE incidents ADD COLUMN version" in s for s in executed_sql)


def test_turso_connection_raises_runtime_error_on_error_payload(monkeypatch) -> None:
    class _FakeResp:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, Any]:
            return {"results": [{"type": "error", "error": {"message": "no such table"}}]}

    monkeypatch.setattr(httpx, "post", lambda *a, **kw: _FakeResp())
    with pytest.raises(RuntimeError, match="no such table"):
        SqliteStore(turso_url="libsql://demo.turso.io", turso_token="tok")


def test_autonomy_order_rejects_escalation_and_unknown_levels() -> None:
    assert AUTONOMY_ORDER == {"L0": 0, "L1": 1, "L2": 2, "L3": 3}
    valid_raw = {
        "incident_id": "INC-1",
        "ladder_level": "roll_back",
        "action": "open_revert_pr",
        "autonomy_level": "L2",
        "idempotency_key": "k1",
    }
    assert validate_action_proposal(valid_raw, max_autonomy="L2")["autonomy_level"] == "L2"

    with pytest.raises(GuardrailViolation, match="exceeds max"):
        validate_action_proposal({**valid_raw, "autonomy_level": "L3"}, max_autonomy="L2")

    with pytest.raises(GuardrailViolation, match="unknown autonomy level"):
        validate_action_proposal({**valid_raw, "autonomy_level": "L10"}, max_autonomy="L2")

    with pytest.raises(GuardrailViolation, match="unknown max_autonomy"):
        validate_action_proposal(valid_raw, max_autonomy="L99")


def test_ollama_reasoning_reads_env_and_agent_yaml(monkeypatch) -> None:
    default_adapter = OllamaReasoning()
    assert default_adapter.model == "qwen2.5:7b-instruct"
    assert default_adapter.base_url == "http://localhost:11434"

    monkeypatch.setenv("OLLAMA_BASE_URL", "http://ollama.internal:11434/")
    monkeypatch.setenv("OLLAMA_MODEL", "llama3.2:3b")
    env_adapter = OllamaReasoning()
    assert env_adapter.base_url == "http://ollama.internal:11434"
    assert env_adapter.model == "llama3.2:3b"


def test_free_tier_llm_guards_malformed_provider_json_and_service_falls_back(
    tmp_path: Path, monkeypatch
) -> None:
    class _BadResp:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, Any]:
            return {"unexpected": []}

    monkeypatch.setattr(httpx, "post", lambda *a, **kw: _BadResp())
    groq = FreeTierLLMReasoning(provider="groq", api_key="k")
    with pytest.raises(ValueError, match="Malformed Groq response"):
        groq.narrate({"incident_id": "INC-1", "evidence_ids": []})

    gemini = FreeTierLLMReasoning(provider="gemini", api_key="k")
    with pytest.raises(ValueError, match="Malformed Gemini response"):
        gemini.narrate({"incident_id": "INC-1", "evidence_ids": []})

    store = service.reset_store_for_tests(tmp_path / "llm_fallback.db")
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    store.set_state("reasoning_adapter", "llm")
    inc = service.load_and_evaluate_scenario("A", store=store)
    assert inc["fallback_reason"] is not None
    assert "ValueError" in inc["fallback_reason"]


def test_service_optimistic_locking_override_transition_and_git_pr_failure(
    tmp_path: Path, monkeypatch
) -> None:
    store = service.reset_store_for_tests(tmp_path / "svc.db")
    inc = service.load_and_evaluate_scenario("P", store=store)
    assert inc["status"] == "NEEDS_REVIEW"

    overridden = service.override_incident_decision(
        inc["id"],
        object_ref="DestinationRule/ledger-service",
        field="maxConnections",
        note="Manual attribution",
        actor="sre",
        store=store,
    )
    assert overridden["status"] == "ATTRIBUTING"
    assert overridden["version"] == 2

    # Stale version check
    with pytest.raises(ConcurrencyConflictError):
        store.save_incident(
            inc["id"],
            inc["scenario_id"],
            "payments-api",
            "ATTRIBUTING",
            overridden,
            expected_version=1,
        )

    # git_pr saga failure should escalate and NOT mark idempotency done
    inc_a = service.load_and_evaluate_scenario("A", store=store)
    service.approve_incident(inc_a["id"], actor="sre", store=store)
    monkeypatch.setenv("REMEDIATION_ADAPTER", "git_pr")
    monkeypatch.setattr(
        "cha_bagan.adapters.remediation.git_pr.GitPRSagaRemediation.execute_saga",
        lambda self, **kw: {"ok": False, "error": "PR merge conflict", "compensated": ["close_pr:1"]},
    )
    with pytest.raises(service.ConflictError) as exc_info:
        service.execute_incident(inc_a["id"], idempotency_key="saga-fail-1", actor="sre", store=store)
    assert exc_info.value.code == "REMEDIATION_FAILED"
    assert store.get_idempotent("saga-fail-1") is None
    updated = service.get_ui_incident(inc_a["id"], store=store)
    assert updated is not None
    assert updated["status"] == "ESCALATED"


def test_chanin_extras_config_dir_and_operator_rbac(tmp_path: Path, monkeypatch) -> None:
    service.reset_store_for_tests(tmp_path / "rbac.db")
    cfg_dir = tmp_path / "custom_cfg"
    cfg_dir.mkdir()
    (cfg_dir / "services.yaml").write_text(
        "services:\n  - id: custom-svc\n    owner: sre\nedge_path: [custom-svc]\n",
        encoding="utf-8",
    )
    (cfg_dir / "slo.yaml").write_text(
        "services:\n  custom-svc:\n    objective: 0.99\n    window_days: 30\n"
        "exclusions:\n  - id: canary-route\n    enabled: true\n    match: { is_canary: true }\n"
        "burn_rate_ladder:\n  - { tier: 1, long: 1h, short: 5m, factor: 14.4, action: page }\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("CHA_BAGAN_CONFIG_DIR", str(cfg_dir))

    client = TestClient(app)
    assert client.get("/api/services").json()["services"][0]["id"] == "custom-svc"
    obs = client.get("/api/observations?total_requests=1000&raw_failures=5").json()
    assert obs["objective"] == 0.99
    assert obs["error_budget"] == 0.01
    assert obs["error_budget_remaining"] == 0.5
    assert obs["merchants"] == []

    # Viewer RBAC on all mutating routes
    assert client.post("/api/scenarios/A/load", json={"actor": "viewer"}).status_code == 403
    assert client.post("/api/demo/reset", json={"actor": "viewer"}).status_code == 403
    assert client.post("/api/reasoning-adapter", json={"mode": "llm", "actor": "viewer"}).status_code == 403
    assert client.post("/api/incidents/INC-1/analyze", json={"text": "hi", "actor": "viewer"}).status_code == 403
    assert client.post(
        "/api/incidents/INC-1/actions",
        json={"idempotency_key": "k", "actor": "viewer"},
    ).status_code == 403
    assert client.post(
        "/api/incidents/INC-1/closure",
        json={"actor": "viewer", "note": "n"},
    ).status_code == 403


def test_acceptance_and_scorecard_cover_all_18_scenarios(tmp_path: Path) -> None:
    service.reset_store_for_tests(tmp_path / "acc.db")
    client = TestClient(app)

    acc = client.get("/api/acceptance").json()
    assert acc["total"] == 18
    by_id = {case["id"]: case for case in acc["cases"]}
    assert by_id["A"]["check_scope"] == "sli" and by_id["A"]["passed"]
    assert by_id["R"]["check_scope"] == "guardrails" and by_id["R"]["passed"]
    for scenario in "FGH":
        assert by_id[scenario]["check_scope"] == "not_evaluated"
        assert by_id[scenario]["passed"] is False
    assert 0 < acc["passed"] <= acc["evaluated"] < acc["total"]

    sc = client.get("/api/scorecard").json()
    assert sc["total"] == 18
    ids = [c["id"] for c in sc["cases"]]
    assert ids == list("ABCDEFGHIJKLMNOPQR")
