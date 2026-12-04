# ADR-002: SQLite WAL as Shared State Store for Multi-Instance API & Worker

- **Status:** Accepted
- **Decision:** Use SQLite in WAL mode (`cha_bagan.db`) for incidents, idempotency keys, AI cache, kill-switch state, outbox jobs, and immutable audit logs.
- **Consequences:** Two FastAPI instances behind `deploy/nginx.conf` (`R17`) and `worker/loop.py` share state with ACID guarantees and zero external broker/DB setup.
