<div align="center">

# CordonOps

**A bounded, GitOps-safe incident-response agent with code-enforced guardrails, SLO burn-rate math, and human-in-the-loop control.**

[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Architecture](https://img.shields.io/badge/Architecture-Hexagonal%20(Ports%20%26%20Adapters)-6E40C9)](docs/adr/001-hexagonal-architecture.md)

[Overview](#overview) • [Architecture](#architecture) • [Quick Start](#quick-start) • [Configuration](#configuration) • [Safety & Guardrails](#safety--guardrails) • [Operations](#operations--advanced-modes) • [Docs](#architecture--design-docs)

</div>

---

## Overview

Instead of a passive observability dashboard or an unconstrained LLM chatbot, **CordonOps** drives the end-to-end reliability loop as a deterministic, bounded state machine:

```text
Collect ──▶ Observe ──▶ Correlate ──▶ Attribute ──▶ Decide ──▶ Remediate ──▶ Verify ──▶ Learn
```

### Core Capabilities

- **SLO Error-Budget & Burn-Rate Engine** — Multi-window burn-rate alerting (`1h/5m @ 14.4x`, `6h/30m @ 6x`, `1d/2h @ 3x`, `3d/6h @ 1x`) with configurable traffic exclusions and per-rule recomputation.
- **GitOps Conflict Safety Chain** — 8-stage Chain of Responsibility (`human_recency → emergency → self_heal → sync_window → idempotency → blast_radius → autonomy → approval`) paired with a compensable Git PR Saga.
- **5-Layer Code-Enforced Guardrails** — Prompt-injection sanitization, strict Pydantic/evidence-ID cross-checking, tool allowlists, autonomy cap enforcement, and hard execution budgets with automatic fallback to deterministic `RulesReasoning`.
- **Bounded Autonomy (`L0–L3`) & Kill Switch** — Granular per-incident autonomy levels and a global kill switch that immediately drops all active incidents to `L0` (read-only).
- **Operator Console** — React 19 + TypeScript + Tailwind CSS UI for live incident triage, SLO burn-rate inspection, safety-gate diagnostics, and role switching (`operator` / `viewer`).

---

## Architecture

CordonOps follows a **Hexagonal (Ports & Adapters)** architecture enforced automatically in CI by [`backend/tests/architecture/test_import_boundary.py`](backend/tests/architecture/test_import_boundary.py).

```mermaid
flowchart LR
    UI["Operator Console<br/>(React 19 + Vite)"] -->|"REST / JSON"| API["FastAPI API<br/>(1 or 2 instances + Nginx)"]
    API <-->|"SQLite WAL / Turso"| DB[("cha_bagan.db<br/>Outbox + State")]
    Worker["Outbox Worker<br/>(worker/loop.py)"] <-->|"Poll & Execute"| DB

    subgraph Core["Hexagonal Core (backend/src/cha_bagan/core/)"]
        direction TB
        Loop["BoundedAgentLoop (L0–L3)"]
        SLO["SLO Burn-Rate & Exclusions"]
        Safety["8-Stage Safety Chain"]
        Guard["Code-Enforced Guardrails"]
    end

    API --> Core
    Worker --> Core

    Core -->|"Ports"| Adapters["Swappable Adapters<br/>(Fixture | Live OTel/Prom/Loki/Tempo | Rules/LLM/Fault | Git PR Saga)"]
```

### Layers

| Layer | Location | Responsibility |
| --- | --- | --- |
| **Hexagonal Core** | [`backend/src/cha_bagan/core/`](backend/src/cha_bagan/core/) | Pure domain models, ports, pipes-and-filters stages, SLO math, 8-stage safety chain, `BoundedAgentLoop`, and guardrails. Depends only on Python stdlib, `pydantic`, and `pyyaml`. |
| **Adapters** | [`backend/src/cha_bagan/adapters/`](backend/src/cha_bagan/adapters/) | Swappable implementations via env vars (`METRICS_ADAPTER`, `LOGS_ADAPTER`, `TRACES_ADAPTER`, `CHANGE_EVENT_ADAPTER`, `REASONING_ADAPTER`, `REMEDIATION_ADAPTER`, `NOTIFICATION_ADAPTER`) supporting deterministic fixtures, live Prometheus/Loki/Tempo, local Ollama, Groq/Gemini, fault-injection replay, simulated cluster actions, and a compensable Git PR Saga. |
| **API & Worker** | [`backend/src/cha_bagan/api/`](backend/src/cha_bagan/api/) & [`worker/loop.py`](backend/src/cha_bagan/worker/loop.py) | FastAPI REST API (supports multi-instance deployment behind [`deploy/nginx.conf`](deploy/nginx.conf)) + outbox background worker sharing SQLite WAL (`cha_bagan.db`) or Turso libSQL. |
| **Operator Console** | [`frontend/`](frontend/) | React 19 + Vite + TypeScript + Tailwind CSS + TanStack React Query UI with live triage, burn-rate inspection, safety diagnostics, and role switching. |

### Architecture & Design Docs

- [C4 Architecture Diagrams (System Context & Container)](docs/C4_ARCHITECTURE.md)
- [Judge Demo Runbook](docs/RUNBOOK.md)
- **Architecture Decision Records (ADRs)**:
  - [ADR-001: Hexagonal Architecture (Ports & Adapters)](docs/adr/001-hexagonal-architecture.md)
  - [ADR-002: SQLite WAL as Shared State Store for Multi-Instance API & Worker](docs/adr/002-sqlite-wal-shared-state.md)
  - [ADR-003: GitOps-Safe Remediation via Safety Chain & Compensable Saga](docs/adr/003-gitops-conflict-safety-chain.md)
  - [ADR-004: Code-Enforced Guardrails Outside the Model](docs/adr/004-code-enforced-guardrails.md)
  - [ADR-005: Bounded Agent Loop (L0–L3) with Deterministic Rules Fallback](docs/adr/005-bounded-agent-and-rules-fallback.md)

---

## Quick Start

### Prerequisites

- **Python** `3.11+`
- **Node.js** `22.12+` (or `24+`) & `npm` — see `frontend/.nvmrc`
- **Optional:** `Docker` (for live Prometheus/Loki/Tempo telemetry stack), `Nginx` (for multi-instance HA testing), `Ollama` (for local LLM reasoning)

### 1. Environment & Dependencies

```bash
cp .env.example .env
make setup
```

<details>
<summary>Windows (PowerShell) setup</summary>

```powershell
Copy-Item .env.example .env
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e ".[dev]"
```

</details>

### 2. Run Backend API, Outbox Worker, and Frontend

Open three terminals from the repository root:

```bash
# Terminal 1 — FastAPI server (http://localhost:8001)
cd backend && .venv/bin/uvicorn cha_bagan.main:app --env-file ../.env --host 0.0.0.0 --port 8001 --reload
# (or simply: make api)

# Terminal 2 — Outbox background worker
make worker

# Terminal 3 — Operator Console (http://localhost:5173)
cd frontend && npm ci && npm run dev
```

<details>
<summary>Windows (PowerShell) run commands</summary>

```powershell
# Terminal 1 — FastAPI server
cd backend
.\.venv\Scripts\uvicorn.exe cha_bagan.main:app --env-file ..\.env --host 0.0.0.0 --port 8001 --reload

# Terminal 2 — Outbox background worker
cd backend
.\.venv\Scripts\python.exe -m cha_bagan.worker.loop

# Terminal 3 — Operator Console
cd frontend
npm install
npm run dev
```

</details>

### 3. Verify Installation

```bash
# Backend unit, integration, and architecture boundary tests, linter, type check
make test
make lint
make typecheck
make arch-test

# Frontend lint, type-check, tests, and production build
make frontend-check
```

---

## Development

### Checks (the same ones CI runs)

| Area | Command (from the directory shown) | Tool |
|---|---|---|
| Backend lint | `backend/`: `ruff check .` | Ruff, pinned in `pyproject.toml`, rules in `[tool.ruff.lint]` |
| Backend types | `backend/`: `mypy` | mypy, currently scoped to `src/cha_bagan/core` |
| Backend tests | `backend/`: `pytest -q` | pytest + respx (includes `tests/architecture`) |
| Frontend lint | `frontend/`: `npm run lint` | oxlint |
| Frontend types | `frontend/`: `npm run typecheck` | `tsc -b` (strict) |
| Frontend tests | `frontend/`: `npm test` | Vitest |
| Frontend build | `frontend/`: `npm run build` | Vite |

GitHub Actions runs these on every pull request and on pushes to `main`
(`.github/workflows/ci.yml`; backend on Python 3.11, 3.12 and 3.13).
`.github/workflows/security.yml` runs `pip-audit` and `npm audit` on PRs and weekly,
and Dependabot proposes weekly dependency and Actions updates.

### Secrets

Copy `.env.example` to `.env` and fill in only what you need; `.env` is git-ignored.
The app works fully offline with the default fixture adapters and `rules` reasoning, so
no API key is required for development or tests. Provider keys (`GROQ_API_KEY`,
`GEMINI_API_KEY`) are sent only in request headers and are never written to incident
payloads or error messages.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch, commit and review workflow.

---

## Repository Layout

```text
cha-bagan-ops/
├── backend/
│   ├── src/cha_bagan/
│   │   ├── core/          # Domain models, SLO math, safety chain, bounded agent, guardrails
│   │   ├── adapters/      # Telemetry (fixture/live), reasoning (rules/llm/fault), remediation, persistence
│   │   ├── api/           # FastAPI routes, schemas, dependency wiring
│   │   ├── worker/        # Outbox background worker (loop.py)
│   │   └── obs/           # Self-telemetry & metrics
│   └── tests/             # Unit, API, integration, and architecture boundary tests
├── frontend/              # React 19 + Vite + TypeScript + Tailwind Operator Console
├── config/                # Declarative SLO, agent/guardrail, and service topology YAML
├── deploy/                # Nginx load-balancer config & OTel/Prom/Loki/Tempo Docker Compose stacks
├── docs/                  # C4 diagrams, runbooks, and ADRs (001–005)
├── fixtures/              # Deterministic incident scenarios (A–I, Q, R) & LLM fault fixtures
├── tools/                 # Multi-instance smoke test, OTLP replay, and OpenMetrics helpers
├── Makefile               # POSIX developer entry points
└── vercel.json            # Full-stack deployment routing configuration
```

---

## Configuration

### Declarative Config Files (`config/`)

| File | Purpose | Key Settings |
| --- | --- | --- |
| [`config/slo.yaml`](config/slo.yaml) | SLO objectives, traffic exclusions, burn-rate ladder, and safety thresholds (never hardcoded). | Per-service `objective` (e.g. `0.999`), `window_days` (`30`), `budgeting_method` (`occurrences` \| `timeslices`), exclusions (`canary-route`, `mesh-local-rate-limit`, `retried-attempt`), 4-tier `burn_rate_ladder`, `human_change_hold_minutes` (`30`), `emergency_pattern` (`^EMERGENCY-`), and `self_heal_controllers` (e.g. Argo CD on `infra/mesh`). |
| [`config/agent.yaml`](config/agent.yaml) | Agent autonomy, tool allowlists, execution budgets, and reasoning defaults. | `reasoning.adapter` (`rules` \| `llm` \| `fault`), default autonomy (`L1`), per-action caps (`retry_with_backoff`, `refresh`, `circuit_break_single_route` at `L3`; `roll_back`, `quarantine` at `L2`; `open_revert_pr` at `L1`), global `kill_switch`, explicit `read`/`propose`/`write` tool allowlists, `max_agent_steps` (`12`), `max_tool_calls` (`30`), `max_tokens` (`60000`), `max_wall_clock_seconds` (`300`), `max_identical_plans` (`2`), `max_actions_per_hour` (`3`), and `approvals.on_timeout: escalate`. |
| [`config/services.yaml`](config/services.yaml) | Service mesh topology & GitOps controllers. | Defines the Kolapata Pay service mesh (`gateway-edge → payments-api → [ledger-service, kyc-service, fx-rates-service]`), non-edge services, and GitOps controller ownership. |

### Environment Variables (`.env`)

Copy [`.env.example`](.env.example) to `.env` and customize as needed:

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_ENV` | `development` | Runtime environment label |
| `API_HOST` / `API_PORT` | `0.0.0.0` / `8001` | FastAPI bind host and port |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed CORS origins |
| `CHA_BAGAN_CONFIG_DIR` | `./config` | Override directory for `slo.yaml`, `agent.yaml`, `services.yaml` |
| `CHA_BAGAN_DB` / `DATABASE_URL` | `cha_bagan.db` / `sqlite:///./cha_bagan.db` | Local SQLite WAL database path |
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | _(unset)_ | Optional Turso libSQL remote database credentials |
| `METRICS_ADAPTER` / `LOGS_ADAPTER` / `TRACES_ADAPTER` / `CHANGE_EVENT_ADAPTER` | `fixture` | Telemetry and change-event source adapters (`fixture` \| `live`) |
| `REASONING_ADAPTER` | `rules` | `rules` \| `llm` \| `fault` |
| `REMEDIATION_ADAPTER` | `simulated-cluster` | `simulated-cluster` \| `git_pr` |
| `NOTIFICATION_ADAPTER` | `inapp` | Notification delivery adapter |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | `http://localhost:11434` / `qwen2.5:7b-instruct` | Local Ollama endpoint and model (when `REASONING_ADAPTER=llm`) |
| `GROQ_API_KEY` / `GEMINI_API_KEY` | _(unset)_ | Optional free-tier cloud LLM keys (when `REASONING_ADAPTER=llm`) |
| `PROMETHEUS_URL` / `LOKI_URL` / `TEMPO_URL` | `http://localhost:9090` / `3100` / `3200` | Live observability query endpoints |
| `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_COLLECTOR_HEALTH_URL` | `http://localhost:4317` / `http://localhost:13133` | OpenTelemetry Collector OTLP ingest & healthcheck endpoints |

---

## Safety & Guardrails

### Bounded Autonomy (`L0–L3`) & Kill Switch

| Level | Mode | Behavior |
| --- | --- | --- |
| **`L0`** | **Observe** | Read-only telemetry and correlation; no proposals or write actions. |
| **`L1`** | **Suggest** | Proposes root-cause attribution and a remediation plan for human review. |
| **`L2`** | **Act with Approval** | Executes guarded actions only after explicit operator approval binding (`action`, `target`, `actor`). |
| **`L3`** | **Act within Guardrails** | Auto-executes low-blast-radius actions (`retry_with_backoff`, `refresh`, `circuit_break_single_route`) within platform rate limits (`max_actions_per_hour`). |

> **Global Kill Switch:** Toggling `kill_switch` in `config/agent.yaml` or via `POST /api/kill-switch` immediately drops every incident to `L0`.

### 5-Layer Code-Enforced Guardrails

All guardrails are enforced in deterministic Python ([`core/guardrails/validator.py`](backend/src/cha_bagan/core/guardrails/validator.py) and [`adapters/reasoning/guardrails.py`](backend/src/cha_bagan/adapters/reasoning/guardrails.py)), never delegated to LLM prompt instructions:

1. **Input / Injection Layer** — Scans and redacts prompt-injection patterns in untrusted logs and commit messages (`detect_prompt_injection`, `sanitise_untrusted_text`), recording hits as evidence while continuing safe attribution.
2. **Output Schema & Evidence-ID Layer** — Enforces strict JSON matching Pydantic schemas and cross-checks every cited `evidence_id` against known evidence (`MALFORMED_JSON`, `INVALID_SCHEMA`, `INVENTED_EVIDENCE_ID`).
3. **Tool Allowlist Layer** — Rejects any proposed action outside `ALLOWED_ACTIONS` (`OUT_OF_POLICY_ACTION`).
4. **Policy / Autonomy Cap Layer** — Blocks any LLM output attempting to escalate autonomy above the configured cap (`AUTONOMY_ESCALATION`).
5. **Budget / Loop Layer** — Halts repeated identical plans (`REPEATED_PLAN_BUDGET_EXCEEDED`), step/tool/token/wall-clock overruns, and automatically falls back to `RulesReasoning` on LLM `429`, timeout, or guardrail failure.

---

## Operations & Advanced Modes

### Demo Roles & Scenario Controls

Mutating endpoints (`approve`, `reject`, `close`, `kill-switch`, `autonomy`, `override`) accept an `actor` field (default `"operator"`), switchable directly in the Operator Console:

- **`operator`** — Full incident lifecycle control (approve/reject plans, close incidents with notes, toggle kill switch, adjust autonomy, submit attribution overrides).
- **`viewer`** (`readonly` / `read-only`) — Read-only inspection; any mutating request returns `403 FORBIDDEN`.

**Scenario & Reset Endpoints:**
- `GET /api/scenarios` — List available incident scenarios.
- `POST /api/scenarios/{id}/load` — Load a deterministic scenario (e.g., Scenarios `A–I`, `Q`, `R`).
- `POST /api/demo/reset` — Clear runtime state and restore clean baseline demo data.

### Multi-Instance HA & Nginx Load Balancing

Run two API instances on ports `8001` and `8002` sharing `CHA_BAGAN_DB` in SQLite WAL mode, fronted by Nginx on port `8000`:

```bash
cd backend
uvicorn cha_bagan.main:app --host 127.0.0.1 --port 8001 &
uvicorn cha_bagan.main:app --host 127.0.0.1 --port 8002 &
nginx -c "$(pwd)/../deploy/nginx.conf"

# Verify shared idempotency across instances
python ../tools/smoke_multi_instance.py
```

The smoke script verifies `/ready`, loads Scenario A via instance 1, approves via instance 2, replays the same idempotency key across instances, verifies, and closes.

<details>
<summary>Optional Local Telemetry Stack & Fault Rehearsal (Docker)</summary>

Live collection is opt-in and reuses pinned Collector/Prometheus/Loki/Tempo versions in [`deploy/telemetry-compose.yml`](deploy/telemetry-compose.yml). Live mode uses live metrics, logs, and traces for correlation while the R8 request SLI remains fixture-derived.

1. **Prepare Prometheus blocks from Scenario I counters:**

```powershell
New-Item -ItemType Directory -Force deploy/prometheus-data
python tools/counters_to_openmetrics.py I > scenario-I.om
docker run --rm --user root -v "${PWD}:/w" --entrypoint promtool prom/prometheus:v2.54.1 `
  tsdb create-blocks-from openmetrics /w/scenario-I.om /w/deploy/prometheus-data
```

2. **Start the API with live telemetry adapters enabled, then start the stack:**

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

3. **Rehearse telemetry faults (one fault at a time):**

```powershell
# Split one trace across independent tail samplers
docker compose -f deploy/telemetry-compose.yml -f deploy/telemetry-faults-compose.yml up -d
python tools/replay_otlp.py I --split

# Simulate a 90s Collector outage; API stays up and marks live analysis degraded
.\tools\collector-outage.ps1 90
```

Inspect `telemetry_sources`, gaps, and `/api/obs/health` after reloading the scenario. A missing Collector is detected and causes live evidence to be omitted rather than silently replaced.

</details>

---

## Known Limitations & Design Trade-Offs

- **Simulated Git PR Saga** — With `REMEDIATION_ADAPTER=git_pr`, `GitPRSagaRemediation` runs a compensable in-process state machine (`open_revert_pr → await_approval_ci → sync_confirmed`) with reverse compensations rather than calling live GitHub/GitLab APIs.
- **Fixture vs. Live Telemetry Boundary** — Default runs use in-memory `SelfTelemetry` and fixture adapters so the system works offline. Live Prometheus/Loki/Tempo adapters ([`adapters/telemetry/live.py`](backend/src/cha_bagan/adapters/telemetry/live.py)) require running the external Docker stack, while the R8 request SLI remains fixture-backed.
- **SQLite WAL / Turso Single-Writer** — Sharing `cha_bagan.db` in WAL mode gives ACID guarantees with zero external broker overhead, but remains single-writer bound compared to a dedicated client-server RDBMS.
- **Demo RBAC** — Role enforcement (`operator` vs `viewer`) relies on the request `actor` field and UI switcher for demonstration rather than OIDC/JWT identity verification.

---

## Tech Stack & Attribution

- **Backend:** [FastAPI](https://fastapi.tiangolo.com/) · [Uvicorn](https://www.uvicorn.org/) · [Pydantic](https://docs.pydantic.dev/) · [PyYAML](https://pyyaml.org/) · [httpx](https://www.python-httpx.org/) · [pytest](https://docs.pytest.org/) · [respx](https://lundberg.github.io/respx/) · [Ruff](https://docs.astral.sh/ruff/) · [mypy](https://mypy-lang.org/)
- **Frontend:** [React](https://react.dev/) · [Vite](https://vite.dev/) · [TypeScript](https://www.typescriptlang.org/) · [Tailwind CSS](https://tailwindcss.com/) · [TanStack React Query](https://tanstack.com/query) · [Lucide React](https://lucide.dev/) · [oxlint](https://oxc.rs/) · [Vitest](https://vitest.dev/)
- **Optional Integrations:** [Ollama](https://ollama.com/) · [Groq](https://groq.com/) · [Google Gemini](https://ai.google.dev/) · [Turso](https://turso.tech/) · [Nginx](https://nginx.org/) · [Prometheus](https://prometheus.io/) · [Grafana Loki](https://grafana.com/oss/loki/) · [Grafana Tempo](https://grafana.com/oss/tempo/)
