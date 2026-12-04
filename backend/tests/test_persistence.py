"""Tests for SQLite WAL persistence, AuditStore, JobQueue, AI cache, and Kill Switch."""

from __future__ import annotations

from datetime import UTC, datetime

from cha_bagan.adapters.persistence.sqlite import SqliteStore
from cha_bagan.core.domain import HistoryEvent
from cha_bagan.core.ports import AuditStore, JobQueue


def test_sqlite_wal_and_protocols(tmp_path) -> None:
    db = tmp_path / "test.db"
    store = SqliteStore(db)
    assert isinstance(store, AuditStore)
    assert isinstance(store, JobQueue)

    with store._connect() as conn:
        mode = conn.execute("PRAGMA journal_mode;").fetchone()[0]
    assert mode.lower() == "wal"


def test_audit_store_append_and_history(tmp_path) -> None:
    store = SqliteStore(tmp_path / "audit.db")
    t0 = datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
    store.append(HistoryEvent("ev-1", "inc-1", "incident_detected", "system", t0, "init", None, {"status": "DETECTED"}))
    store.append(HistoryEvent("ev-2", "inc-1", "incident_detected", "agent", t0, "ok", {"status": "DETECTED"}, {"status": "INVESTIGATING"}))

    hist = store.history("inc-1")
    assert len(hist) == 2
    assert hist[0].event_type == "incident_detected"
    assert hist[1].after == {"status": "INVESTIGATING"}


def test_kill_switch_and_ai_cache(tmp_path) -> None:
    store = SqliteStore(tmp_path / "ks.db")
    assert store.get_kill_switch()["enabled"] is False

    updated = store.set_kill_switch(True, reason="maintenance", updated_by="prattoy")
    assert updated["enabled"] is True
    assert updated["reason"] == "maintenance"
    assert updated["updated_by"] == "prattoy"

    assert store.get_ai_cache("k1") is None
    store.set_ai_cache("k1", "qwen2.5:3b", {"mode": "UO"})
    assert store.get_ai_cache("k1") == {"mode": "UO"}


def test_job_queue_atomic_claim(tmp_path) -> None:
    store = SqliteStore(tmp_path / "jobs.db")
    j1 = store.enqueue("investigate", {"incident_id": "inc-1"})
    claimed = store.claim()
    assert claimed is not None
    assert claimed["id"] == j1
    assert claimed["kind"] == "investigate"
    assert store.claim() is None

    store.complete(j1, {"ok": True})


def test_idempotency_is_shared_across_store_instances(tmp_path) -> None:
    db_path = tmp_path / "shared.db"
    instance_a = SqliteStore(db_path)
    instance_b = SqliteStore(db_path)

    assert instance_a.claim_idempotent("shared-action") == ("claimed", None)
    assert instance_b.claim_idempotent("shared-action") == ("in_progress", None)

    instance_a.complete_idempotent("shared-action", {"applied": True, "effect_count": 1})
    state, outcome = instance_b.claim_idempotent("shared-action")
    assert state == "done"
    assert outcome == {"applied": True, "effect_count": 1}


def test_turso_http_pipeline_backend() -> None:
    import httpx
    import respx

    from cha_bagan.adapters.persistence.sqlite import SqliteStore

    with respx.mock:
        route = respx.post("https://example-turso.turso.io/v2/pipeline").mock(
            return_value=httpx.Response(
                200,
                json={"results": [{"type": "ok", "response": {"result": {"cols": [{"name": "1"}], "rows": [[{"type": "integer", "value": "1"}]]}}}]},
            )
        )
        tstore = SqliteStore(
            "cha_bagan.db",
            turso_url="libsql://example-turso.turso.io",
            turso_token="tok",
        )
        assert tstore.backend == "turso"
        assert tstore.ping() == {"ok": True, "backend": "turso"}
        assert route.called
