"""SQLite (WAL mode) persistence for AuditLog, Incidents, AI Cache, Kill Switch, and JobQueue."""

from __future__ import annotations

import json
import os
import sqlite3
import uuid
from collections.abc import Mapping
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Self

import httpx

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
    version INTEGER NOT NULL DEFAULT 1,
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
    return datetime.now(UTC).isoformat()


def _is_stale(created_at: str, now: datetime, lease_seconds: float) -> bool:
    try:
        started = datetime.fromisoformat(created_at)
    except (TypeError, ValueError):
        return True  # unparseable timestamp: treat the claim as abandoned
    if started.tzinfo is None:
        started = started.replace(tzinfo=UTC)
    return (now - started).total_seconds() > lease_seconds


class ConcurrencyConflictError(Exception):
    """Raised when optimistic locking detects a stale incident version."""


class _TursoRow(dict):
    """Dict-like row matching sqlite3.Row key access."""


class _TursoCursor:
    def __init__(self, rows: list[_TursoRow], rowcount: int = 0) -> None:
        self._rows = rows
        self.rowcount = rowcount

    def fetchall(self) -> list[_TursoRow]:
        return self._rows

    def fetchone(self) -> _TursoRow | None:
        return self._rows[0] if self._rows else None


def _encode_arg(val: Any) -> dict[str, Any]:
    if val is None:
        return {"type": "null"}
    if isinstance(val, bool):
        return {"type": "integer", "value": "1" if val else "0"}
    if isinstance(val, int):
        return {"type": "integer", "value": str(val)}
    if isinstance(val, float):
        return {"type": "float", "value": val}
    return {"type": "text", "value": str(val)}


def _decode_cell(cell: Mapping[str, Any]) -> Any:
    ctype = cell.get("type")
    if ctype == "null":
        return None
    val = cell.get("value")
    if ctype == "integer" and val is not None:
        return int(val)
    if ctype == "float" and val is not None:
        return float(val)
    return val


class _TursoConnection:
    """Minimal sqlite3.Connection-compatible adapter over Turso's /v2/pipeline HTTP API."""

    def __init__(self, url: str, token: str) -> None:
        base = url.replace("libsql://", "https://").rstrip("/")
        self._endpoint = f"{base}/v2/pipeline"
        self._headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *args: object) -> None:
        return None

    def close(self) -> None:
        return None

    def commit(self) -> None:
        return None

    def rollback(self) -> None:
        return None

    def _post(self, requests: list[dict[str, Any]]) -> list[dict[str, Any]]:
        resp = httpx.post(
            self._endpoint,
            headers=self._headers,
            json={"requests": [*requests, {"type": "close"}]},
            timeout=10.0,
        )
        resp.raise_for_status()
        results = resp.json().get("results", [])
        for r in results:
            if r.get("type") == "error":
                err = r.get("error")
                msg = err.get("message", "Turso query error") if isinstance(err, dict) else str(err or "Turso query error")
                raise RuntimeError(msg)
        return results

    def execute(self, sql: str, params: tuple[Any, ...] = ()) -> _TursoCursor:
        stmt: dict[str, Any] = {"sql": sql}
        if params:
            stmt["args"] = [_encode_arg(p) for p in params]
        results = self._post([{"type": "execute", "stmt": stmt}])
        if not results:
            raise RuntimeError("Turso returned empty results")
        res = (results[0].get("response") or {}).get("result") or {}
        cols = [c.get("name", "") for c in res.get("cols") or []]
        rows = [
            _TursoRow({col: _decode_cell(cell) for col, cell in zip(cols, row)})
            for row in res.get("rows") or []
        ]
        rowcount = int(res.get("affected_row_count") or len(rows))
        return _TursoCursor(rows, rowcount=rowcount)

    def executescript(self, script: str) -> None:
        reqs = []
        for raw_stmt in script.split(";"):
            stmt = raw_stmt.strip()
            if not stmt or stmt.upper().startswith("PRAGMA"):
                continue
            reqs.append({"type": "execute", "stmt": {"sql": stmt}})
        if reqs:
            self._post(reqs)


class SqliteStore:
    """Thread-safe SQLite WAL / Turso HTTP store implementing AuditStore, JobQueue, AI cache, and Kill Switch."""

    def __init__(
        self,
        db_path: str | Path = "cha_bagan.db",
        *,
        turso_url: str | None = None,
        turso_token: str | None = None,
    ) -> None:
        self.db_path = str(db_path)
        self._turso_url = turso_url if turso_url is not None else os.getenv("TURSO_DATABASE_URL", "")
        self._turso_token = turso_token if turso_token is not None else os.getenv("TURSO_AUTH_TOKEN", "")
        self._use_turso = bool(self._turso_url and self._turso_token and self.db_path == str(db_path))
        # Only use Turso when no explicit local pytest tmp_path was passed, or when explicitly passed turso_url
        if turso_url is None and self.db_path not in ("cha_bagan.db", "/tmp/cha_bagan.db") and not str(self.db_path).endswith("cha_bagan.db"):
            self._use_turso = False
        self._init_db()

    @property
    def backend(self) -> str:
        return "turso" if self._use_turso else "sqlite"

    def ping(self) -> dict[str, Any]:
        with closing(self._connect()) as conn, conn:
            conn.execute("SELECT 1")
        return {"ok": True, "backend": self.backend}

    def _connect(self) -> sqlite3.Connection | _TursoConnection:
        if self._use_turso:
            return _TursoConnection(self._turso_url, self._turso_token)
        conn = sqlite3.connect(self.db_path, check_same_thread=False, timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA busy_timeout=5000;")
        return conn

    def _init_db(self) -> None:
        with closing(self._connect()) as conn, conn:
            conn.executescript(_SCHEMA)
            cols = {
                r["name"]
                for r in conn.execute("PRAGMA table_info(incidents)").fetchall()
                if "name" in tuple(r.keys())
            }
            if "version" not in cols:
                try:
                    conn.execute("ALTER TABLE incidents ADD COLUMN version INTEGER NOT NULL DEFAULT 1")
                except Exception as exc:
                    if "duplicate column" not in str(exc).lower():
                        raise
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
        self,
        incident_id: str,
        scenario_id: str,
        service: str,
        status: str,
        payload: Mapping[str, object],
        *,
        expected_version: int | None = None,
    ) -> int:
        now = _now_iso()
        serialized = json.dumps(dict(payload), default=str)
        with closing(self._connect()) as conn, conn:
            if expected_version is not None:
                cur = conn.execute(
                    "UPDATE incidents SET status=?, payload_json=?, updated_at=?, version=version+1 "
                    "WHERE incident_id=? AND version=?",
                    (status, serialized, now, incident_id, expected_version),
                )
                if cur.rowcount == 0:
                    raise ConcurrencyConflictError(
                        f"Incident {incident_id} was modified concurrently (expected version {expected_version})."
                    )
                return expected_version + 1
            conn.execute(
                "INSERT INTO incidents (incident_id, scenario_id, service, status, payload_json, version, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, 1, ?, ?) "
                "ON CONFLICT(incident_id) DO UPDATE SET "
                "status=excluded.status, payload_json=excluded.payload_json, "
                "version=incidents.version+1, updated_at=excluded.updated_at",
                (incident_id, scenario_id, service, status, serialized, now, now),
            )
            row = conn.execute(
                "SELECT version FROM incidents WHERE incident_id = ?", (incident_id,)
            ).fetchone()
            return int(row["version"]) if row else 1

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
            "version": int(row["version"]) if "version" in list(row.keys()) and row["version"] is not None else 1,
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
                "version": int(r["version"]) if "version" in list(r.keys()) and r["version"] is not None else 1,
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

    def claim(self, *, incident_id: str | None = None) -> dict[str, object] | None:
        pending = "WHERE status = 'pending'"
        target = ()
        if incident_id is not None:
            pending += " AND kind = 'investigate' AND json_extract(payload_json, '$.incident_id') = ?"
            target = (incident_id,)
        if self._use_turso:
            with closing(self._connect()) as conn:
                row = conn.execute(
                    "UPDATE jobs SET status = 'running', updated_at = ? "
                    f"WHERE id = (SELECT id FROM jobs {pending} ORDER BY created_at ASC LIMIT 1) "
                    "AND status = 'pending' "
                    "RETURNING id, kind, payload_json",
                    (_now_iso(), *target),
                ).fetchone()
            if row is None:
                return None
            return {
                "id": row["id"],
                "kind": row["kind"],
                "payload": json.loads(row["payload_json"]),
            }
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute(
                f"SELECT id, kind, payload_json FROM jobs {pending} ORDER BY created_at ASC LIMIT 1",
                target,
            ).fetchone()
            if row is None:
                conn.commit()
                return None
            cur = conn.execute(
                "UPDATE jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'pending'",
                (_now_iso(), row["id"]),
            )
            conn.commit()
            if cur.rowcount == 0:
                return None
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

    def all_audit_events(self, limit: int = 100, *, incident_id: str | None = None) -> list[dict[str, object]]:
        scope = "WHERE entity_id = ? " if incident_id is not None else ""
        params = (incident_id, limit) if incident_id is not None else (limit,)
        with closing(self._connect()) as conn, conn:
            rows = conn.execute(
                "SELECT id, entity_id, event_type, actor, timestamp, after_json, note "
                f"FROM audit_log {scope}ORDER BY seq DESC LIMIT ?",
                params,
            ).fetchall()
        return [
            {
                "id": r["id"],
                "entity_id": r["entity_id"],
                "event_type": r["event_type"],
                "actor": r["actor"],
                "timestamp": r["timestamp"],
                "note": r["note"],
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

    def claim_idempotent(
        self, key: str, *, lease_seconds: float | None = None
    ) -> tuple[str, dict[str, object] | None]:
        """Atomically claim an idempotency key across processes; returns ('claimed'|'in_progress'|'done', payload).

        With ``lease_seconds`` set, an in-progress claim older than the lease is considered abandoned (for example
        the process crashed after claiming) and is taken over. Without it, in-progress claims never expire, which
        is the required behaviour for permanent slots such as agent action budgets.
        """
        now = datetime.now(UTC)
        sentinel = json.dumps({"__status": "in_progress"})
        with closing(self._connect()) as conn, conn:
            cur = conn.execute(
                "INSERT INTO idempotency_keys (key, response_json, created_at) VALUES (?, ?, ?) "
                "ON CONFLICT(key) DO NOTHING",
                (key, sentinel, now.isoformat()),
            )
            if cur.rowcount == 1:
                return "claimed", None
            row = conn.execute(
                "SELECT response_json, created_at FROM idempotency_keys WHERE key = ?", (key,)
            ).fetchone()
            if row is None:
                return "in_progress", None
            data = json.loads(row["response_json"])
            if data.get("__status") == "in_progress":
                if lease_seconds is not None and _is_stale(row["created_at"], now, lease_seconds):
                    # Take over only if nobody has re-claimed the key since we read it.
                    takeover = conn.execute(
                        "UPDATE idempotency_keys SET created_at = ? WHERE key = ? AND created_at = ? "
                        "AND response_json = ?",
                        (now.isoformat(), key, row["created_at"], row["response_json"]),
                    )
                    if takeover.rowcount == 1:
                        return "claimed", None
                return "in_progress", None
            return "done", data

    def complete_idempotent(self, key: str, response: Mapping[str, object]) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute(
                "UPDATE idempotency_keys SET response_json = ? WHERE key = ?",
                (json.dumps(dict(response), default=str), key),
            )

    def release_idempotent(self, key: str) -> None:
        with closing(self._connect()) as conn, conn:
            row = conn.execute("SELECT response_json FROM idempotency_keys WHERE key = ?", (key,)).fetchone()
            if row and json.loads(row["response_json"]).get("__status") == "in_progress":
                conn.execute("DELETE FROM idempotency_keys WHERE key = ?", (key,))

    def reset_demo_state(self) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute("DELETE FROM incidents")
            conn.execute("DELETE FROM idempotency_keys")
            conn.execute("DELETE FROM jobs")
            # audit_log is intentionally kept: a demo reset must not erase the audit trail.
            conn.execute("DELETE FROM platform_state")
            conn.execute(
                "INSERT OR REPLACE INTO kill_switch (id, enabled, reason, updated_by, updated_at) "
                "VALUES (1, 0, '', 'system', ?)",
                (_now_iso(),),
            )
