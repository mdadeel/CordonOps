"""Tests for small API hardening: generic probe errors, clamped audit-log limit, CORS."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import cha_bagan.main as main_module
from cha_bagan.api import service
from cha_bagan.api.routes import MAX_AUDIT_LOG_LIMIT
from cha_bagan.main import app

SECRET_HOST = "db-internal-host.example.invalid"


class _BrokenStore:
    def ping(self) -> dict[str, object]:
        raise OSError(f"could not connect to {SECRET_HOST}:5432")


@pytest.fixture()
def client(tmp_path: Path) -> TestClient:
    service.reset_store_for_tests(tmp_path / "hardening.db")
    return TestClient(app)


@pytest.mark.parametrize(("path", "detail"), [("/health", "Database unreachable"), ("/ready", "Database not ready")])
def test_probe_errors_do_not_echo_exception_text(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, path: str, detail: str
) -> None:
    monkeypatch.setattr(main_module, "store", _BrokenStore())
    res = client.get(path)
    assert res.status_code == 503
    assert res.json() == {"detail": detail}
    assert SECRET_HOST not in res.text


def test_audit_log_limit_is_clamped(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[int] = []
    store = service.get_store()
    original = store.all_audit_events

    def spy(limit: int = 100, *, incident_id: str | None = None) -> list[dict[str, object]]:
        seen.append(limit)
        return original(limit=limit, incident_id=incident_id)

    monkeypatch.setattr(store, "all_audit_events", spy)
    for requested in (-1, 0, 10, 10_000):
        assert client.get("/api/audit-logs", params={"limit": requested}).status_code == 200
    assert seen == [1, 1, 10, MAX_AUDIT_LOG_LIMIT]


def test_cors_does_not_allow_credentials(client: TestClient) -> None:
    res = client.options(
        "/api/incidents",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert res.headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert "access-control-allow-credentials" not in res.headers
