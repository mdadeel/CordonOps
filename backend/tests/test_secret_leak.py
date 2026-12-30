"""Regression tests for SEC-2: provider API keys must never reach incident payloads."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
import respx

from cha_bagan.adapters.reasoning.guardrails import GuardrailViolation
from cha_bagan.adapters.reasoning.llm import FreeTierLLMReasoning
from cha_bagan.api import service

SENTINEL_KEY = "sentinel-gemini-key-0123456789"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent"


@respx.mock
def test_gemini_key_is_sent_as_header_not_query_param() -> None:
    route = respx.post(GEMINI_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"text": json.dumps({"summary": "ok", "evidence_ids": [], "unknowns": []})}
                            ]
                        }
                    }
                ]
            },
        )
    )
    adapter = FreeTierLLMReasoning(provider="gemini", api_key=SENTINEL_KEY)
    adapter.narrate({"incident_id": "INC-1", "evidence_ids": []})

    assert route.called
    request = route.calls.last.request
    assert request.headers["x-goog-api-key"] == SENTINEL_KEY
    assert "key" not in request.url.params
    assert SENTINEL_KEY not in str(request.url)


@respx.mock
def test_gemini_error_does_not_leak_key_into_incident(tmp_path: Path, monkeypatch) -> None:
    from fastapi.testclient import TestClient

    from cha_bagan.main import app

    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", SENTINEL_KEY)
    respx.post(GEMINI_URL).mock(
        return_value=httpx.Response(403, json={"error": {"message": "API key not valid"}})
    )
    service.reset_store_for_tests(tmp_path / "gemini_leak.db")
    client = TestClient(app)
    assert client.post("/api/reasoning-adapter", json={"mode": "llm"}).status_code == 200

    res = client.post("/api/scenarios/A/load")
    assert res.status_code == 200
    incident = res.json()["incident"]
    assert incident["fallback_reason"] == "HTTPStatusError (HTTP 403)"

    listed = client.get("/api/incidents")
    detail = client.get(f"/api/incidents/{incident['id']}")
    for body in (res.text, listed.text, detail.text):
        assert SENTINEL_KEY not in body
        assert "generativelanguage.googleapis.com" not in body


def test_safe_error_summary_drops_raw_exception_text() -> None:
    assert service.safe_error_summary(ValueError(f"boom {SENTINEL_KEY}")) == "ValueError"
    guard = GuardrailViolation("output", f"schema validation failed: {SENTINEL_KEY}")
    assert service.safe_error_summary(guard) == "GuardrailViolation (output)"
    connect = httpx.ConnectError(f"cannot reach https://example.invalid/?key={SENTINEL_KEY}")
    assert service.safe_error_summary(connect) == "ConnectError"


@pytest.mark.parametrize("status", [400, 429, 500])
def test_safe_error_summary_keeps_http_status(status: int) -> None:
    request = httpx.Request("POST", f"https://example.invalid/?key={SENTINEL_KEY}")
    response = httpx.Response(status, request=request)
    exc = httpx.HTTPStatusError(f"error for url {request.url}", request=request, response=response)
    summary = service.safe_error_summary(exc)
    assert summary == f"HTTPStatusError (HTTP {status})"
    assert SENTINEL_KEY not in summary
