"""Background worker process claiming jobs from the SQLite JobQueue."""

from __future__ import annotations

import os
import time

from cha_bagan.adapters.persistence.sqlite import SqliteStore
from cha_bagan.adapters.reasoning.fault import FaultReasoning
from cha_bagan.adapters.reasoning.llm import FreeTierLLMReasoning, OllamaReasoning
from cha_bagan.adapters.reasoning.rules import RulesReasoning
from cha_bagan.core.lifecycle.state import Status
from cha_bagan.core.ports import Reasoning


def build_reasoning_adapter(store: SqliteStore | None = None) -> Reasoning:
    state_kind = store.get_state("reasoning_adapter") if store is not None else None
    kind = str(state_kind or os.getenv("REASONING_ADAPTER", "rules")).lower()
    if kind == "llm":
        if os.getenv("GROQ_API_KEY") or os.getenv("GEMINI_API_KEY"):
            return FreeTierLLMReasoning(cache=store)
        return OllamaReasoning(cache=store)
    if kind == "fault":
        return FaultReasoning()
    return RulesReasoning()


def process_one_job(store: SqliteStore, *, incident_id: str | None = None) -> bool:
    """Claim and process a single job from the queue. Returns True if a job was processed."""
    job = store.claim(incident_id=incident_id)
    if job is None:
        return False

    job_id = str(job["id"])
    kind = str(job["kind"])
    payload = job["payload"]
    try:
        if kind == "investigate":
            inc_id = str(payload["incident_id"])  # type: ignore[index]
            reasoning = build_reasoning_adapter(store)
            narrative = reasoning.narrate({"incident_id": inc_id, "service": payload.get("service", "unknown")})  # type: ignore[union-attr]
            inc = store.get_incident(inc_id)
            if inc is not None and inc["status"] == Status.DETECTED.value:
                inc_payload = dict(inc["payload"])  # type: ignore[arg-type]
                inc_payload["narrative"] = narrative
                store.save_incident(inc_id, str(inc["scenario_id"]), str(inc["service"]), Status.ATTRIBUTING.value, inc_payload)
            store.complete(job_id, {"incident_id": inc_id, "narrative": narrative})
        else:
            store.complete(job_id, {"skipped": True, "kind": kind})
    except Exception as exc:  # noqa: BLE001 - worker boundary records any job failure without crashing loop
        store.fail_job(job_id, str(exc))
    return True


def main() -> None:
    db_path = os.getenv("CHA_BAGAN_DB", "cha_bagan.db")
    store = SqliteStore(db_path)
    while True:
        if not process_one_job(store):
            time.sleep(0.5)


if __name__ == "__main__":
    main()
