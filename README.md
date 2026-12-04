# Cha-Bagan Ops AI

Bounded incident-response agent driving the end-to-end reliability workflow:

```text
Collect -> Observe -> Correlate -> Attribute -> Decide -> Remediate -> Verify -> Learn
```

Instead of a passive dashboard or an unconstrained chatbot, Cha-Bagan Ops AI runs a **bounded agent loop** under **code-enforced guardrails**, **GitOps conflict safety**, and **human-in-the-loop control**.

---

## Architecture Summary

Cha-Bagan Ops AI uses a **Hexagonal (Ports & Adapters)** architecture enforced by automated architecture tests (`backend/tests/architecture/test_import_boundary.py`):

- **Hexagonal Core (`backend/src/cha_bagan/core/`)**: Pure domain models, ports, pipes-and-filters stages, SLO error-budget & burn-rate math, safety Chain of Responsibility (`human_recency -> emergency -> self_heal -> sync_window -> idempotency -> blast_radius -> autonomy -> approval`), bounded agent loop (`BoundedAgentLoop`), and code-enforced guardrails. Imports only Python stdlib, `pydantic`, and `pyyaml`.
- **Adapters (`backend/src/cha_bagan/adapters/`)**: Swappable via environment configuration (`METRICS_ADAPTER`, `LOGS_ADAPTER`, `TRACES_ADAPTER`, `CHANGE_EVENT_ADAPTER`, `REASONING_ADAPTER`, `REMEDIATION_ADAPTER`, `NOTIFICATION_ADAPTER`) — supporting deterministic fixtures, live Prometheus/Loki/Tempo queries, local Ollama or free-tier Groq/Gemini LLMs, fault-injection replay, simulated cluster actions, and a compensable Git PR Saga.
- **API & Worker (`backend/src/cha_bagan/api/`, `backend/src/cha_bagan/worker/loop.py`)**: FastAPI REST API (supports two instances behind `deploy/nginx.conf`) + outbox background worker sharing a SQLite WAL (`cha_bagan.db`) or Turso libSQL state store.
- **Operator Console (`frontend/`)**: React 19 + Vite + TypeScript + Tailwind CSS UI with live incident triage, SLO burn-rate inspection, safety-gate diagnostics, autonomy & kill-switch controls, and role switching.

### Architecture & Design Docs

- [C4 Architecture Diagrams (System Context & Container)](docs/C4_ARCHITECTURE.md)
- [Judge Demo Runbook](docs/RUNBOOK.md)
- Architecture Decision Records:
  - [ADR-001: Hexagonal Architecture (Ports & Adapters)](docs/adr/001-hexagonal-architecture.md)
  - [ADR-002: SQLite WAL as Shared State Store for Multi-Instance API & Worker](docs/adr/002-sqlite-wal-shared-state.md)
  - [ADR-003: GitOps-Safe Remediation via Safety Chain & Compensable Saga](docs/adr/003-gitops-conflict-safety-chain.md)
  - [ADR-004: Code-Enforced Guardrails Outside the Model](docs/adr/004-code-enforced-guardrails.md)
  - [ADR-005: Bounded Agent Loop (L0–L3) with Deterministic Rules Fallback](docs/adr/005-bounded-agent-and-rules-fallback.md)

---

## Configuration Guide

### 1. SLO & Safety Config (`config/slo.yaml`)

All SLO objectives, exclusions, burn-rate ladder tiers, and safety thresholds live in `config/slo.yaml` (never hardcoded):

- **`services`**: Per-service `objective` (e.g. `0.999`), `window_days` (`30`), `budgeting_method` (`occurrences` or `timeslices`), and `min_requests`.
- **`exclusions`**: Traffic exclusions (`canary-route`, `mesh-local-rate-limit`, `retried-attempt`) with per-rule removal counts and recompute-without-each support.
- **`burn_rate_ladder`**: 4-tier multi-window burn-rate alerting (`1h/5m @ 14.4x`, `6h/30m @ 6x`, `1d/2h @ 3x`, `3d/6h @ 1x`).
- **`safety`**: `human_change_hold_minutes` (`30`), `emergency_pattern` (`^EMERGENCY-`), and `self_heal_controllers` (e.g. Argo CD on `infra/mesh`).

### 2. Agent & Guardrail Config (`config/agent.yaml`)

Controls agent autonomy, tool allowlists, budgets, and reasoning adapter defaults:

- **`reasoning.adapter`**: `rules` (deterministic baseline), `llm` (Ollama / Groq / Gemini), or `fault` (replays `fixtures/agentic/llm-faults.json`).
- **`autonomy`**: Default level (`L1`), per-action caps (`retry_with_backoff`, `refresh`, `circuit_break_single_route` at `L3`; `roll_back`, `quarantine` at `L2`; `open_revert_pr` at `L1`), and global `kill_switch`.
- **`tools`**: Explicit allowlists for `read`, `propose`, and `write` tools (any unlisted tool is refused).
- **`budgets`**: `max_agent_steps` (`12`), `max_tool_calls` (`30`), `max_tokens` (`60000`), `max_wall_clock_seconds` (`300`), `max_identical_plans` (`2`), and `max_actions_per_hour` (`3` platform-wide).
- **`approvals`**: `timeout_minutes` (`10`) and `on_timeout: escalate` (never auto-approve).

### 3. Service Topology (`config/services.yaml`)

Defines the Kolapata Pay service mesh (`gateway-edge -> payments-api -> [ledger-service, kyc-service, fx-rates-service]`, plus non-edge services and GitOps controllers).

### 4. Environment Variables (`.env`)

Copy `.env.example` to `.env` and adjust as needed:

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_ENV` | `development` | Runtime environment label |
| `API_HOST` / `API_PORT` | `0.0.0.0` / `8001` | FastAPI bind host and port |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed CORS origins |
| `CHA_BAGAN_CONFIG_DIR` | `./config` | Override directory for `slo.yaml`, `agent.yaml`, `services.yaml` |
| `CHA_BAGAN_DB` / `DATABASE_URL` | `cha_bagan.db` / `sqlite:///./cha_bagan.db` | Local SQLite WAL database path |
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | _(unset)_ | Optional Turso libSQL remote database credentials |
| `METRICS_ADAPTER` / `LOGS_ADAPTER` / `TRACES_ADAPTER` / `CHANGE_EVENT_ADAPTER` | `fixture` | Telemetry and change-event source adapters |
| `REASONING_ADAPTER` | `rules` | `rules` \| `llm` \| `fault` |
| `REMEDIATION_ADAPTER` | `simulated-cluster` | `simulated-cluster` \| `git_pr` |
| `NOTIFICATION_ADAPTER` | `inapp` | Notification delivery adapter |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | `http://localhost:11434` / `qwen2.5:7b-instruct` | Local Ollama endpoint and model (when `REASONING_ADAPTER=llm`) |
| `GROQ_API_KEY` / `GEMINI_API_KEY` | _(unset)_ | Optional free-tier cloud LLM keys (used when `REASONING_ADAPTER=llm`) |
| `PROMETHEUS_URL` / `LOKI_URL` / `TEMPO_URL` / `OTEL_EXPORTER_OTLP_ENDPOINT` | `localhost:9090/3100/3200/4317` | Live observability stack endpoints |

---

## Startup Commands

### Backend Setup & Tests

```bash
# POSIX (Linux / macOS)
make setup
make test
make lint
make arch-test
```

```powershell
# Windows (PowerShell)
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e ".[dev]"
pytest -q
ruff check .
pytest -q tests/architecture
```

### API Server

```bash
cd backend
# Single instance (default port 8001, loading root .env for Turso/LLM keys)
uvicorn cha_bagan.main:app --env-file ../.env --host 0.0.0.0 --port 8001 --reload
```

### Background Worker (`worker/loop.py`)

Processes queued outbox jobs against the shared SQLite WAL database:

```bash
cd backend
python -m cha_bagan.worker.loop
```

### Nginx Load Balancer (`deploy/nginx.conf`)

For multi-instance high-availability testing, run two API instances on ports `8001` and `8002` and front them with Nginx on port `8000`:

```bash
cd backend
uvicorn cha_bagan.main:app --host 127.0.0.1 --port 8001 &
uvicorn cha_bagan.main:app --host 127.0.0.1 --port 8002 &
nginx -c "$(pwd)/../deploy/nginx.conf"
```

With both API instances and the worker using the same `CHA_BAGAN_DB`, verify shared idempotency across instances:

```powershell
cd backend
.\.venv\Scripts\python.exe ..\tools\smoke_multi_instance.py
```

This smoke script checks `/ready`, loads A through instance 1, approves through instance 2, executes/replays the same key through different instances, verifies and closes. It does not kill an API process; the failure/retry step still needs a manual demo-machine check.

### Optional Local Telemetry Stack (R7/R9)

This app-owned stack reuses the challenge's pinned Collector/Prometheus/Loki/Tempo versions. Fixture adapters remain the default. The current live mode uses live metrics/logs/traces for correlation while the R8 request SLI remains fixture-derived; the incident response reports the selected sources.

1. Prepare the advanced fixture counters for Prometheus before starting the stack:

```powershell
New-Item -ItemType Directory -Force deploy/prometheus-data
python tools/counters_to_openmetrics.py I > scenario-I.om
docker run --rm --user root -v "${PWD}:/w" --entrypoint promtool prom/prometheus:v2.54.1 `
  tsdb create-blocks-from openmetrics /w/scenario-I.om /w/deploy/prometheus-data
```

2. Start the API on port `8001` with live query adapters enabled, then start the stack from another terminal:

```powershell
cd backend
$env:METRICS_ADAPTER = "live"
$env:LOGS_ADAPTER = "live"
$env:TRACES_ADAPTER = "live"
uvicorn cha_bagan.main:app --host 0.0.0.0 --port 8001
```

```powershell
docker compose -f deploy/telemetry-compose.yml up -d
python tools/replay_otlp.py I       # keep fixture timestamps; do not use --shift-to-now
```

3. Replay the scenario through the UI or `POST /api/scenarios/I/load`; inspect `telemetry_sources` and query backend health. The Collector scrapes the app's `/metrics`, receives OTLP logs/traces and exports to Prometheus/Loki/Tempo.

**R7 fault rehearsal (Docker required):**

```powershell
# Split one trace across independent tail samplers.
docker compose -f deploy/telemetry-compose.yml -f deploy/telemetry-faults-compose.yml up -d
python tools/replay_otlp.py I --split

# Separately, stop/restart the Collector for 90 seconds; the API should stay up and label live analysis degraded.
.\tools\collector-outage.ps1 90
```

Scenario I also contains a broken-parent trace. Prometheus is intentionally not configured with exemplar storage in this local stack, so exemplars are dropped. Run one fault at a time, then reload the scenario and inspect `telemetry_sources`, gaps, and `/api/obs/health`.

**Boundary:** live collection is opt-in. The app uses live signals for correlation, while the R8 request SLI remains fixture-backed. A missing Collector is detected and causes live evidence to be omitted rather than replaced silently. Docker/Nginx failover and fault-recovery behavior still require a smoke test on the demo machine before claiming them as fully verified.

### Frontend (Operator Console)

```bash
cd frontend
npm install
npm run dev       # Vite dev server on http://localhost:5173
npm run build     # Type-check (tsc -b) + production bundle
npm run lint      # oxlint
```

---

## Demo Roles & Database Reset / Seed

### Demo Roles (`operator` vs `viewer`)

Mutating API endpoints (`approve`, `reject`, `close`, `kill-switch`, `autonomy`, `override`) accept an `actor` field (default `"operator"`), which can be toggled in the Operator Console UI role switcher:

- **`operator`**: Full incident lifecycle control (approve/reject remediation plans, close incidents with closure notes, toggle kill switch, adjust per-incident autonomy, submit attribution corrections).
- **`viewer`** (also `readonly` / `read-only`): Read-only inspection; any mutating request returns `403 FORBIDDEN`.

### Reset & Scenario Seeding

- **List available scenarios**: `GET /api/scenarios`
- **Load a scenario** (e.g., Scenarios A–H, Q, R): `POST /api/scenarios/{id}/load`
- **Reset demo database**: `POST /api/demo/reset` (clears runtime state and restores clean baseline demo data)

---

## AI Approach, Bounded Autonomy & Known Limitations

### Bounded Autonomy (`L0–L3`) & Kill Switch

- **L0 (Observe)**: Read-only telemetry & correlation; no proposals or writes.
- **L1 (Suggest)**: Proposes attribution and remediation plan for human review.
- **L2 (Act with Approval)**: Executes guarded actions only after explicit operator approval binding (`action`, `target`, `actor`).
- **L3 (Act within Guardrails)**: Auto-executes low-blast-radius actions (`retry_with_backoff`, `refresh`, `circuit_break_single_route`) within platform rate limits (`max_actions_per_hour`).
- **Kill Switch**: Toggling `kill_switch` (`config/agent.yaml` or `POST /api/kill-switch`) immediately drops every incident to `L0`.

### 5-Layer Code-Enforced Guardrails

All guardrails are enforced in deterministic Python (`core/guardrails/validator.py` and `adapters/reasoning/guardrails.py`), never inside LLM prompts:

1. **Input / Injection Layer**: Scans and redacts prompt-injection patterns in untrusted logs and commit messages (`detect_prompt_injection`, `sanitise_untrusted_text`), flagging hits as evidence while continuing safe attribution.
2. **Output Schema & Evidence-ID Layer**: Requires strict JSON matching Pydantic schemas and cross-checks every cited `evidence_id` against known evidence (`MALFORMED_JSON`, `INVALID_SCHEMA`, `INVENTED_EVIDENCE_ID`).
3. **Tool Allowlist Layer**: Rejects any proposed action outside `ALLOWED_ACTIONS` (`OUT_OF_POLICY_ACTION`).
4. **Policy / Autonomy Cap Layer**: Blocks any LLM output attempting to escalate autonomy above the configured cap (`AUTONOMY_ESCALATION`).
5. **Budget / Loop Layer**: Halts repeated identical plans (`REPEATED_PLAN_BUDGET_EXCEEDED`), step/tool/token/wall-clock overruns, and automatically falls back to `RulesReasoning` on LLM `429`, timeout, or guardrail failure.

### Known Limitations & Trade-Offs

- **Simulated Git PR Saga**: When `REMEDIATION_ADAPTER=git_pr`, `GitPRSagaRemediation` executes a compensable state-machine saga (`open_revert_pr -> await_approval_ci -> sync_confirmed`) with reverse compensations in-process rather than calling live GitHub/GitLab APIs.
- **In-Memory `SelfTelemetry` vs Full OTel Stack**: Default runs use `SelfTelemetry` in memory and fixture adapters (`METRICS_ADAPTER=fixture`, etc.) so the demo works offline; live Prometheus/Loki/Tempo adapters (`adapters/telemetry/live.py`) require running an external Docker OTel/Prom/Loki/Tempo `stack/` and pointing `.env` URLs to it.
- **SQLite WAL / Turso Single-Writer Trade-Off**: Local multi-instance mode (`deploy/nginx.conf`) shares `cha_bagan.db` in WAL mode, which is simple and ACID-compliant with zero external broker overhead, but remains single-writer bound compared to a dedicated client-server RDBMS.
- **Demo RBAC**: Role enforcement (`operator` vs `viewer`) relies on the request `actor` field and UI switcher for hackathon demonstration rather than OIDC/JWT identity verification.

---

## External Dependencies & Attribution

- **Backend**: [FastAPI](https://fastapi.tiangolo.com/), [Uvicorn](https://www.uvicorn.org/), [Pydantic](https://docs.pydantic.dev/), [SQLAlchemy](https://www.sqlalchemy.org/), [Alembic](https://alembic.sqlalchemy.org/), [PyYAML](https://pyyaml.org/), [httpx](https://www.python-httpx.org/), [pytest](https://docs.pytest.org/), [respx](https://lundberg.github.io/respx/), [Ruff](https://docs.astral.sh/ruff/).
- **Frontend**: [React](https://react.dev/), [Vite](https://vite.dev/), [TypeScript](https://www.typescriptlang.org/), [Tailwind CSS](https://tailwindcss.com/), [TanStack React Query](https://tanstack.com/query), [Lucide React](https://lucide.dev/), [oxlint](https://oxc.rs/).
- **Optional Runtime Integrations**: [Ollama](https://ollama.com/), [Groq](https://groq.com/), [Google Gemini](https://ai.google.dev/), [Turso](https://turso.tech/), [Nginx](https://nginx.org/), [Prometheus](https://prometheus.io/), [Grafana Loki](https://grafana.com/oss/loki/), [Grafana Tempo](https://grafana.com/oss/tempo/).
