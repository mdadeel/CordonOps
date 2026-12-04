"""SQLite (WAL mode) persistence for AuditLog, Incidents, AI Cache, Kill Switch, and JobQueue."""

from __future__ import annotations

import json
import sqlite3
import uuid
from collections.abc import Mapping
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from cha_bagan.core.domain import HistoryEvent, to_utc

_SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=5000;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS audit_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    actor TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    before_json TEXT,
    after_json TEXT,
    note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_id, seq);

CREATE TABLE IF NOT EXISTS incidents (
    incident_id TEXT PRIMARY KEY,
    scenario_id TEXT NOT NULL,
    service TEXT NOT NULL,
    status TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_cache (
    cache_key TEXT PRIMARY KEY,
    model TEXT NOT NULL,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kill_switch (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT 'system',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    result_json TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, created_at);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    key TEXT PRIMARY KEY,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_state (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class SqliteStore:
    """Thread-safe SQLite WAL store implementing AuditStore, JobQueue, AI cache, and Kill Switch."""

    def __init__(self, db_path: str | Path = "cha_bagan.db") -> None:
        self.db_path = str(db_path)
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, check_same_thread=False, timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA busy_timeout=5000;")
        return conn

    def _init_db(self) -> None:
        with closing(self._connect()) as conn, conn:
            conn.executescript(_SCHEMA)
            conn.execute(
                "INSERT OR IGNORE INTO kill_switch (id, enabled, reason, updated_by, updated_at) "
                "VALUES (1, 0, '', 'system', ?)",
                (_now_iso(),),
            )

    # --- AuditStore protocol ---

    def append(self, event: HistoryEvent) -> None:
        """Append one immutable HistoryEvent."""
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT INTO audit_log (id, entity_id, event_type, actor, timestamp, before_json, after_json, note) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    event.id,
                    event.entity_id,
                    event.event_type,
                    event.actor,
                    to_utc(event.timestamp).isoformat(),
                    json.dumps(dict(event.before)) if event.before is not None else None,
                    json.dumps(dict(event.after)) if event.after is not None else None,
                    event.note,
                ),
            )

    def history(self, entity_id: str) -> list[HistoryEvent]:
        """Return all HistoryEvents for entity_id, oldest first."""
        with closing(self._connect()) as conn, conn:
            rows = conn.execute(
                "SELECT id, entity_id, event_type, actor, timestamp, before_json, after_json, note "
                "FROM audit_log WHERE entity_id = ? ORDER BY seq ASC",
                (entity_id,),
            ).fetchall()
        return [
            HistoryEvent(
                id=r["id"],
                entity_id=r["entity_id"],
                event_type=r["event_type"],
                actor=r["actor"],
                timestamp=datetime.fromisoformat(r["timestamp"]),
                note=r["note"],
                before=json.loads(r["before_json"]) if r["before_json"] is not None else None,
                after=json.loads(r["after_json"]) if r["after_json"] is not None else None,
            )
            for r in rows
        ]

    # --- Incidents ---

    def save_incident(
        self, incident_id: str, scenario_id: str, service: str, status: str, payload: Mapping[str, object]
    ) -> None:
        now = _now_iso()
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT INTO incidents (incident_id, scenario_id, service, status, payload_json, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(incident_id) DO UPDATE SET "
                "status=excluded.status, payload_json=excluded.payload_json, updated_at=excluded.updated_at",
                (incident_id, scenario_id, service, status, json.dumps(dict(payload), default=str), now, now),
            )

    def get_incident(self, incident_id: str) -> dict[str, object] | None:
        with closing(self._connect()) as conn, conn:
            row = conn.execute(
                "SELECT * FROM incidents WHERE incident_id = ?", (incident_id,)
            ).fetchone()
        if row is None:
            return None
        return {
            "incident_id": row["incident_id"],
            "scenario_id": row["scenario_id"],
            "service": row["service"],
            "status": row["status"],
            "payload": json.loads(row["payload_json"]),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_incidents(self) -> list[dict[str, object]]:
        with closing(self._connect()) as conn, conn:
            rows = conn.execute("SELECT * FROM incidents ORDER BY created_at DESC").fetchall()
        return [
            {
                "incident_id": r["incident_id"],
                "scenario_id": r["scenario_id"],
                "service": r["service"],
                "status": r["status"],
                "payload": json.loads(r["payload_json"]),
                "created_at": r["created_at"],
                "updated_at": r["updated_at"],
            }
            for r in rows
        ]

    # --- AI Cache ---

    def get_ai_cache(self, cache_key: str) -> dict[str, object] | None:
        with closing(self._connect()) as conn, conn:
            row = conn.execute(
                "SELECT response_json FROM ai_cache WHERE cache_key = ?", (cache_key,)
            ).fetchone()
        return json.loads(row["response_json"]) if row is not None else None

    def set_ai_cache(self, cache_key: str, model: str, response: Mapping[str, object]) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT OR REPLACE INTO ai_cache (cache_key, model, response_json, created_at) "
                "VALUES (?, ?, ?, ?)",
                (cache_key, model, json.dumps(dict(response)), _now_iso()),
            )

    # --- Kill Switch ---

    def get_kill_switch(self) -> dict[str, object]:
        with closing(self._connect()) as conn, conn:
            row = conn.execute("SELECT enabled, reason, updated_by, updated_at FROM kill_switch WHERE id = 1").fetchone()
        return {
            "enabled": bool(row["enabled"]),
            "reason": row["reason"],
            "updated_by": row["updated_by"],
            "updated_at": row["updated_at"],
        }

    def set_kill_switch(self, enabled: bool, *, reason: str = "", updated_by: str = "operator") -> dict[str, object]:
        now = _now_iso()
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "UPDATE kill_switch SET enabled = ?, reason = ?, updated_by = ?, updated_at = ? WHERE id = 1",
                (1 if enabled else 0, reason, updated_by, now),
            )
        return self.get_kill_switch()

    # --- JobQueue protocol ---

    def enqueue(self, kind: str, payload: Mapping[str, object]) -> str:
        job_id = str(uuid.uuid4())
        now = _now_iso()
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT INTO jobs (id, kind, payload_json, status, created_at, updated_at) "
                "VALUES (?, ?, ?, 'pending', ?, ?)",
                (job_id, kind, json.dumps(dict(payload)), now, now),
            )
        return job_id

    def claim(self) -> dict[str, object] | None:
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                "SELECT id, kind, payload_json FROM jobs WHERE status = 'pending' ORDER BY created_at ASC LIMIT 1"
            ).fetchone()
            if row is None:
                conn.commit()
                return None
            conn.execute(
                "UPDATE jobs SET status = 'running', updated_at = ? WHERE id = ?",
                (_now_iso(), row["id"]),
            )
            conn.commit()
            return {
                "id": row["id"],
                "kind": row["kind"],
                "payload": json.loads(row["payload_json"]),
            }
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def complete(self, job_id: str, result: Mapping[str, object]) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "UPDATE jobs SET status = 'done', result_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(dict(result)) if result is not None else None, _now_iso(), job_id),
            )

    def fail_job(self, job_id: str, error: str) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "UPDATE jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?",
                (error, _now_iso(), job_id),
            )

    def all_audit_events(self, limit: int = 100) -> list[dict[str, object]]:
        with closing(self._connect()) as conn, conn:
            rows = conn.execute(
                "SELECT id, entity_id, event_type, actor, timestamp, after_json, note "
                "FROM audit_log ORDER BY seq DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [
            {
                "id": r["id"],
                "entity_id": r["entity_id"],
                "event_type": r["event_type"],
                "actor": r["actor"],
                "timestamp": r["timestamp"],
                "payload": json.loads(r["after_json"]) if r["after_json"] else {"note": r["note"]},
            }
            for r in rows
        ]

    def get_state(self, key: str, default: object = None) -> object:
        with closing(self._connect()) as conn, conn:
            row = conn.execute("SELECT value_json FROM platform_state WHERE key = ?", (key,)).fetchone()
        return json.loads(row["value_json"]) if row else default

    def set_state(self, key: str, value: object) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT INTO platform_state (key, value_json, updated_at) VALUES (?, ?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                (key, json.dumps(value, default=str), _now_iso()),
            )

    def get_idempotent(self, key: str) -> dict[str, object] | None:
        with closing(self._connect()) as conn, conn:
            row = conn.execute("SELECT response_json FROM idempotency_keys WHERE key = ?", (key,)).fetchone()
        return json.loads(row["response_json"]) if row else None

    def set_idempotent(self, key: str, response: Mapping[str, object]) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "INSERT OR IGNORE INTO idempotency_keys (key, response_json, created_at) VALUES (?, ?, ?)",
                (key, json.dumps(dict(response), default=str), _now_iso()),
            )

    def reset_demo_state(self) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute("DELETE FROM incidents")
            conn.execute("DELETE FROM idempotency_keys")
            conn.execute("DELETE FROM jobs")
            conn.execute("DELETE FROM audit_log")
            conn.execute("DELETE FROM platform_state")
            conn.execute(
                "INSERT OR REPLACE INTO kill_switch (id, enabled, reason, updated_by, updated_at) "
                "VALUES (1, 0, '', 'system', ?)",
                (_now_iso(),),
            )
