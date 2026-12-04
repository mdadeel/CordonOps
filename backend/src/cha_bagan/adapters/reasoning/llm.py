"""Ollama LLM Reasoning adapter (qwen2.5:3b on 127.0.0.1:11434) with Pydantic + evidence-ID guardrails."""

from __future__ import annotations

import hashlib
import json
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
from cha_bagan.core.domain import LogLine, TraceSpan

TModel = TypeVar("TModel", bound=BaseModel)


class OllamaReasoning:
    """Reasoning adapter backed by local Ollama (qwen2.5:3b) with code-enforced guardrails."""

    def __init__(
        self,
        *,
        base_url: str = "http://127.0.0.1:11434",
        model: str = "qwen2.5:3b",
        timeout: float = 30.0,
        cache: SqliteStore | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.timeout = timeout
        self.cache = cache

    def _call_ollama(
        self,
        prompt: str,
        schema: type[TModel],
        known_evidence_ids: Sequence[str] | None = None,
    ) -> dict[str, object]:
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
            },
            timeout=self.timeout,
        )
        resp.raise_for_status()
        raw_text = resp.json().get("response", "")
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
        known = [l.id for l in logs] + [s.id for s in spans]
        prompt = (
            "Classify failure mode (UO, UH, UT, RL, genuine-5xx, insufficient) as JSON "
            "{failure_mode, confidence, evidence_ids, rationale}.\n"
            f"Logs: {[{'id': l.id, 'msg': l.message} for l in logs[:10]]}\n"
            f"Spans: {[{'id': s.id, 'svc': s.service, 'err': s.error} for s in spans[:10]]}"
        )
        return self._call_ollama(prompt, FailureModeOutput, known)

    def assess_change_intent(self, revision_context: Mapping[str, object]) -> dict[str, object]:
        eid = str(revision_context.get("id", ""))
        known = [eid] if eid else None
        prompt = (
            "Classify change intent (mistake, declared_emergency, routine) as JSON "
            "{intent, evidence_ids, rationale}.\n"
            f"Revision: {json.dumps(dict(revision_context), default=str)}"
        )
        return self._call_ollama(prompt, ChangeIntentOutput, known)

    def attribute_trace_owner(self, span_graph: Mapping[str, object]) -> dict[str, object]:
        known = [str(x) for x in span_graph.get("evidence_ids", [])] or None  # type: ignore[union-attr]
        prompt = (
            "Identify owner_service from span graph as JSON {owner_service, evidence_ids, rationale}.\n"
            f"SpanGraph: {json.dumps(dict(span_graph), default=str)}"
        )
        return self._call_ollama(prompt, TraceOwnerOutput, known)

    def narrate(self, incident_context: Mapping[str, object]) -> dict[str, object]:
        known = [str(x) for x in incident_context.get("evidence_ids", [])] or None  # type: ignore[union-attr]
        prompt = (
            "Write operator narrative as JSON {summary, evidence_ids, unknowns}.\n"
            f"Context: {json.dumps(dict(incident_context), default=str)}"
        )
        return self._call_ollama(prompt, NarrativeOutput, known)
