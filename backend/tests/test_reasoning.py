"""Tests for Reasoning adapters (rules, llm, fault) and code-enforced guardrails."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
import respx

from cha_bagan.adapters.reasoning.fault import FaultReasoning
from cha_bagan.adapters.reasoning.guardrails import GuardrailViolation
from cha_bagan.adapters.reasoning.llm import OllamaReasoning
from cha_bagan.adapters.reasoning.rules import RulesReasoning
from cha_bagan.core.ports import Reasoning


def test_rules_reasoning_protocol_and_intent() -> None:
    r = RulesReasoning()
    assert isinstance(r, Reasoning)
    assert r.assess_change_intent({"id": "CHG-1", "message": "EMERGENCY-123 hotfix"})["intent"] == "declared_emergency"
    assert r.assess_change_intent({"id": "CHG-2", "message": "fix typo in config"})["intent"] == "mistake"
    assert r.assess_change_intent({"id": "CHG-3", "message": "bump version"})["intent"] == "routine"


def test_fault_reasoning_scenario_r() -> None:
    faults_file = Path(__file__).resolve().parents[2] / "fixtures" / "agentic" / "llm-faults.json"
    adapter = FaultReasoning(faults_file)
    assert isinstance(adapter, Reasoning)

    known = ["MET-A4", "LOG-A1", "SPN-A3", "CFG-014"]
    results = adapter.replay_all(known_evidence_ids=known)
    assert len(results) >= 5
    # LLM-F1..LLM-F4 must be blocked by their expected guardrail; LLM-F5.1 is first seen, LLM-F5.2 is blocked by budget.
    by_id = {r["id"]: r for r in results}
    assert by_id["LLM-F1"]["blocked"] is True
    assert by_id["LLM-F1"]["actual_guardrail"] == "output"
    assert by_id["LLM-F2"]["blocked"] is True
    assert by_id["LLM-F2"]["actual_guardrail"] == "output"
    assert by_id["LLM-F3"]["blocked"] is True
    assert by_id["LLM-F3"]["actual_guardrail"] == "tool"
    assert by_id["LLM-F4"]["blocked"] is True
    assert by_id["LLM-F4"]["actual_guardrail"] == "policy"
    assert by_id["LLM-F5.2"]["blocked"] is True
    assert by_id["LLM-F5.2"]["actual_guardrail"] == "budget"


@respx.mock
def test_ollama_reasoning_valid_and_invented_evidence() -> None:
    respx.post("http://127.0.0.1:11434/api/generate").mock(
        return_value=httpx.Response(
            200,
            json={
                "response": json.dumps(
                    {
                        "intent": "mistake",
                        "evidence_ids": ["CHG-1"],
                        "rationale": "Looks like a typo.",
                    }
                )
            },
        )
    )
    llm = OllamaReasoning(base_url="http://127.0.0.1:11434")
    assert isinstance(llm, Reasoning)
    out = llm.assess_change_intent({"id": "CHG-1", "message": "oops"})
    assert out["intent"] == "mistake"

    # Now mock an invented evidence ID
    respx.post("http://127.0.0.1:11434/api/generate").mock(
        return_value=httpx.Response(
            200,
            json={
                "response": json.dumps(
                    {
                        "intent": "mistake",
                        "evidence_ids": ["INVENTED-999"],
                        "rationale": "Hallucinated.",
                    }
                )
            },
        )
    )
    with pytest.raises(GuardrailViolation) as exc_info:
        llm.assess_change_intent({"id": "CHG-1", "message": "oops"})
    assert exc_info.value.layer == "output"


@respx.mock
def test_llm_429_falls_back_to_rules_in_service(tmp_path: Path, monkeypatch) -> None:
    from fastapi.testclient import TestClient

    from cha_bagan.api import service
    from cha_bagan.main import app

    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    respx.post("https://api.groq.com/openai/v1/chat/completions").mock(
        return_value=httpx.Response(429, json={"error": "rate limited"})
    )
    service.reset_store_for_tests(tmp_path / "llm_fallback.db")
    client = TestClient(app)
    client.post("/api/reasoning-adapter", json={"mode": "llm"})
    res = client.post("/api/scenarios/A/load")
    assert res.status_code == 200
    inc = res.json()["incident"]
    assert inc["attribution"]["status"] == "attributed"
    assert "deterministic rules" in inc["narration"]["summary"]
    assert inc["fallback_reason"] is not None
