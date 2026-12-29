"""Ollama LLM Reasoning adapter with config/agent.yaml + env support and Pydantic/evidence-ID guardrails."""

from __future__ import annotations

import hashlib
import json
import os
from collections.abc import Mapping, Sequence
from typing import TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from cha_bagan.adapters.persistence.sqlite import SqliteStore
from cha_bagan.adapters.reasoning.guardrails import (
    ChangeIntentOutput,
    FailureModeOutput,
    GuardrailViolation,
    NarrativeOutput,
    TraceOwnerOutput,
    check_evidence_ids,
    parse_json_output,
)
from cha_bagan.config import ConfigError, config_dir, load_agent
from cha_bagan.core.domain import LogLine, TraceSpan
from cha_bagan.core.guardrails.validator import sanitise_untrusted_text

TModel = TypeVar("TModel", bound=BaseModel)
MAX_PROMPT_CHARS = 2400  # ~600-750 tokens, keeping total call <800 tokens


def _bound_prompt(prompt: str) -> str:
    return prompt[:MAX_PROMPT_CHARS]


class OllamaReasoning:
    """Reasoning adapter backed by Ollama with config/agent.yaml + env settings and code-enforced guardrails."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        model: str | None = None,
        timeout: float | None = None,
        cache: SqliteStore | None = None,
    ) -> None:
        llm_cfg: Mapping[str, object] = {}
        try:
            agent_cfg = load_agent(config_dir() / "agent.yaml")
            llm_cfg = agent_cfg.reasoning.llm
        except (ConfigError, FileNotFoundError, OSError):
            llm_cfg = {}

        resolved_url = base_url or os.getenv("OLLAMA_BASE_URL") or str(llm_cfg.get("endpoint") or "http://127.0.0.1:11434")
        resolved_model = model or os.getenv("OLLAMA_MODEL") or str(llm_cfg.get("model") or "qwen2.5:3b")
        if timeout is not None:
            resolved_timeout = timeout
        else:
            raw_timeout = llm_cfg.get("timeout_seconds")
            resolved_timeout = float(raw_timeout) if isinstance(raw_timeout, (int, float)) else 30.0

        self.base_url = resolved_url.rstrip("/")
        self.model = resolved_model
        self.timeout = resolved_timeout
        self.cache = cache

    def _call_ollama(
        self,
        prompt: str,
        schema: type[TModel],
        known_evidence_ids: Sequence[str] | None = None,
    ) -> dict[str, object]:
        prompt = _bound_prompt(prompt)
        cache_key = hashlib.sha256(f"{self.model}:{prompt}".encode()).hexdigest()
        if self.cache is not None:
            cached = self.cache.get_ai_cache(cache_key)
            if cached is not None:
                return cached

        resp = httpx.post(
            f"{self.base_url}/api/generate",
            json={
                "model": self.model,
                "prompt": prompt,
                "format": "json",
                "stream": False,
                "options": {"num_predict": 256},
            },
            timeout=self.timeout,
        )
        resp.raise_for_status()
        payload = resp.json()
        if not isinstance(payload, dict) or not isinstance(payload.get("response", ""), str):
            raise TypeError("Malformed Ollama response payload")
        raw_text = payload.get("response", "")
        parsed = parse_json_output(raw_text)
        try:
            validated = schema.model_validate(parsed)
        except ValidationError as exc:
            raise GuardrailViolation("output", f"schema validation failed: {exc}") from exc

        data = validated.model_dump()
        if "evidence_ids" in data and known_evidence_ids is not None:
            check_evidence_ids(data["evidence_ids"], known_evidence_ids)

        if self.cache is not None:
            self.cache.set_ai_cache(cache_key, self.model, data)
        return data

    def classify_failure_mode(
        self, logs: Sequence[LogLine], spans: Sequence[TraceSpan]
    ) -> dict[str, object]:
        known = [log_line.id for log_line in logs] + [s.id for s in spans]
        prompt = (
            "Classify failure mode (UO, UH, UT, RL, genuine-5xx, insufficient) as JSON "
            "{failure_mode, confidence, evidence_ids, rationale}.\n"
            f"Logs: {[{'id': log_line.id, 'msg': sanitise_untrusted_text(log_line.message)} for log_line in logs[:10]]}\n"
            f"Spans: {[{'id': s.id, 'svc': s.service, 'err': s.error} for s in spans[:10]]}"
        )
        return self._call_ollama(prompt, FailureModeOutput, known)

    def assess_change_intent(self, revision_context: Mapping[str, object]) -> dict[str, object]:
        eid = str(revision_context.get("id", ""))
        known = [eid] if eid else None
        prompt = (
            "Classify change intent (mistake, declared_emergency, routine) as JSON "
            "{intent, evidence_ids, rationale}.\n"
            f"Revision: {sanitise_untrusted_text(json.dumps(dict(revision_context), default=str))}"
        )
        return self._call_ollama(prompt, ChangeIntentOutput, known)

    def attribute_trace_owner(self, span_graph: Mapping[str, object]) -> dict[str, object]:
        raw_ids = span_graph.get("evidence_ids") or []
        known = [str(x) for x in raw_ids] or None  # type: ignore[union-attr]
        prompt = (
            "Identify owner_service from span graph as JSON {owner_service, evidence_ids, rationale}.\n"
            f"SpanGraph: {json.dumps(dict(span_graph), default=str)}"
        )
        return self._call_ollama(prompt, TraceOwnerOutput, known)

    def narrate(self, incident_context: Mapping[str, object]) -> dict[str, object]:
        raw_ids = incident_context.get("evidence_ids") or []
        known = [str(x) for x in raw_ids] or None  # type: ignore[union-attr]
        prompt = (
            "Write operator narrative as JSON {summary, evidence_ids, unknowns}.\n"
            f"Context: {sanitise_untrusted_text(json.dumps(dict(incident_context), default=str))}"
        )
        return self._call_ollama(prompt, NarrativeOutput, known)


class FreeTierLLMReasoning(OllamaReasoning):
    """Cloud free-tier Reasoning adapter (Groq or Gemini) with SQLite cache and <800-token cap."""

    def __init__(
        self,
        *,
        provider: str | None = None,
        api_key: str | None = None,
        model: str | None = None,
        timeout: float = 15.0,
        cache: SqliteStore | None = None,
    ) -> None:
        groq_key = os.getenv("GROQ_API_KEY", "")
        gemini_key = os.getenv("GEMINI_API_KEY", "")
        resolved_provider = (provider or ("groq" if groq_key else "gemini")).lower()
        resolved_key = api_key or (groq_key if resolved_provider == "groq" else gemini_key)
        resolved_model = model or (
            "llama-3.1-8b-instant" if resolved_provider == "groq" else "gemini-2.0-flash"
        )
        super().__init__(model=resolved_model, timeout=timeout, cache=cache)
        self.provider = resolved_provider
        self.api_key = resolved_key

    def _call_ollama(
        self,
        prompt: str,
        schema: type[TModel],
        known_evidence_ids: Sequence[str] | None = None,
    ) -> dict[str, object]:
        prompt = _bound_prompt(prompt)
        cache_key = hashlib.sha256(f"{self.provider}:{self.model}:{prompt}".encode()).hexdigest()
        if self.cache is not None:
            cached = self.cache.get_ai_cache(cache_key)
            if cached is not None:
                return cached

        if self.provider == "groq":
            resp = httpx.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {self.api_key}"},
                json={
                    "model": self.model,
                    "messages": [{"role": "user", "content": prompt}],
                    "response_format": {"type": "json_object"},
                    "max_tokens": 256,
                    "temperature": 0.1,
                },
                timeout=self.timeout,
            )
            resp.raise_for_status()
            payload = resp.json()
            try:
                raw_text = payload["choices"][0]["message"]["content"]
            except (KeyError, IndexError, TypeError) as exc:
                raise ValueError(f"Malformed Groq response payload: {exc}") from exc
            if not isinstance(raw_text, str):
                raise ValueError("Malformed Groq response payload: content must be a string")
        else:
            resp = httpx.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent",
                # Send the key as a header, never as a query parameter: httpx error messages
                # include the full request URL, which would otherwise leak the key.
                headers={"x-goog-api-key": self.api_key},
                json={
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {
                        "responseMimeType": "application/json",
                        "maxOutputTokens": 256,
                        "temperature": 0.1,
                    },
                },
                timeout=self.timeout,
            )
            resp.raise_for_status()
            payload = resp.json()
            try:
                raw_text = payload["candidates"][0]["content"]["parts"][0]["text"]
            except (KeyError, IndexError, TypeError) as exc:
                raise ValueError(f"Malformed Gemini response payload: {exc}") from exc
            if not isinstance(raw_text, str):
                raise ValueError("Malformed Gemini response payload: text must be a string")

        parsed = parse_json_output(raw_text)
        try:
            validated = schema.model_validate(parsed)
        except ValidationError as exc:
            raise GuardrailViolation("output", f"schema validation failed: {exc}") from exc

        data = validated.model_dump()
        if "evidence_ids" in data and known_evidence_ids is not None:
            check_evidence_ids(data["evidence_ids"], known_evidence_ids)

        if self.cache is not None:
            self.cache.set_ai_cache(cache_key, self.model, data)
        return data
