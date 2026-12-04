# ADR-001: Hexagonal Architecture (Ports & Adapters)

- **Status:** Accepted
- **Decision:** Keep all domain logic (`core/`) isolated behind Python `Protocol` ports (`MetricsQuery`, `LogQuery`, `TraceQuery`, `ChangeEvent`, `Remediation`, `Reasoning`, `Notification`, `AuditStore`, `Clock`), with zero imports from `adapters/`, `fastapi`, `sqlalchemy`, or `httpx`.
- **Consequences:** Enforced in CI by `backend/tests/architecture/test_import_boundary.py`. Adapters (`rules|llm|fault`, `fixture|live`, `simulated|git_pr`) swap by configuration without touching domain math.
