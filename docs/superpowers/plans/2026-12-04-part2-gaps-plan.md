# CHA-BAGAN OPS AI — Part II Gaps Closure Plan (via `opencode`)

> **For agentic workers:** Execute task-by-task using `opencode run --auto -m <provider/model> "<task prompt>"` from `d:\hackathon\ChaNin\cha-bagan-ops`. If a free-tier model/provider hits token or rate limits, switch to the next fallback model in the Provider Rotation table below.

**Goal:** Close every remaining Part II gap from the 45-page PDF (`R7–R17`, Scenarios `I–R`, Section 7 operator edit, Section 19 ADRs + C4 diagram, Section 20 bounded agent loop + trajectories).

**Architecture:** Preserve strict hexagonal boundaries (`core/` must never import `adapters/`, `fastapi`, `sqlalchemy`, or `httpx`, enforced by `backend/tests/architecture/test_import_boundary.py`). All new features plug into existing ports (`MetricsQuery`, `LogQuery`, `TraceQuery`, `Remediation`, `AuditStore`) and SQLite WAL.

**Tech Stack:** Python 3.12, FastAPI, Pydantic v2, SQLite WAL, pytest, ruff; React 19, Vite, TypeScript, TanStack Query, Tailwind CSS, oxlint.

## `opencode` Execution & Provider Rotation Strategy

Run tasks non-interactively with `opencode run --auto -m <model>`:
1. **Primary (fast/free):** `opencode/deepseek-v4.1-flash-free`
2. **Fallback 1 (free):** `opencode/mimo-v2.6-flash-free`
3. **Fallback 2 (free):** `opencode/nemotron-3.5-lightning-free`
4. **Fallback 3 (free):** `opencode/flint-40b-free`
5. **Fallback 4 (routed):** `agentrouter/deepseek-v4-flash` or `agentrouter/glm-5.3`
6. **Offline local fallback:** `ollama/qwen2.5:3b`

After each `opencode` task completes, run `.\.venv\Scripts\python.exe -m pytest -q` (backend) and `npm run build; npx oxlint src` (frontend) before moving to the next task.

---

### Task 1: R15 Bounded Agent Loop, Typed Tools, `L0–L3` Autonomy & Trajectories + Operator Override (Section 7)

**Files:**
- Create: `backend/src/cha_bagan/core/agent/loop.py`
- Modify: `backend/src/cha_bagan/api/routes.py`, `backend/src/cha_bagan/api/service.py`
- Modify: `frontend/src/types.ts`, `frontend/src/api/client.ts`, `frontend/src/pages/IncidentDetail.tsx`
- Test: `backend/tests/test_agent_loop.py`

**Deliverables:**
- `BoundedAgentLoop` in `core/agent/loop.py`: `Observe -> Plan -> Act -> Reflect` over allowlisted typed tools (`query_metrics`, `query_logs`, `get_trace`, `list_changes`, `propose_attribution`, `propose_plan`, `open_revert_pr`), enforcing `L0` (observe only / kill switch), `L1` (suggest), `L2` (act with approval), `L3` (act within guardrails for idempotent/reversible single-route actions), and step/tool/token/loop budgets.
- Record every step as a `trajectory` entry (`step`, `input_digest`, `reasoning_summary`, `tool`, `arguments`, `result`, `guardrail_decision`, `duration_ms`, `tokens`) in `incident_doc["trajectory"]` and SQLite audit events.
- Add `POST /api/incidents/{id}/autonomy` (`L0`–`L3`) and `POST /api/incidents/{id}/override` (operator edits attribution/plan before confirming, stored as a correction).
- UI in `IncidentDetail.tsx`: `L0–L3` autonomy selector, step-by-step Trajectory viewer, and "Edit Attribution / Plan" form.

---

### Task 2: R8 Remaining Items — `p99` Latency SLI (Scenario `N`), `Occurrences` vs `Timeslices`, & OpenSLO Export

**Files:**
- Modify: `backend/src/cha_bagan/core/slo/exclusions.py`
- Modify: `backend/src/cha_bagan/api/routes.py`, `backend/src/cha_bagan/api/service.py`
- Modify: `frontend/src/pages/Budget.tsx`, `frontend/src/pages/IncidentDetail.tsx`
- Test: `backend/tests/test_slo_edge_cases.py`

**Deliverables:**
- `compute_latency_p99(metrics, observations)` in `core/slo/exclusions.py` computing p99 from `istio_request_duration_milliseconds_bucket` / `latency_ms` so Scenario `N` (Gray failure) fires latency SLI without firing availability SLI.
- `compute_timeslices_burn(...)` supporting `budgeting_method: occurrences | timeslices` from `config/slo.yaml`.
- `GET /api/slo/export?format=openslo|prometheus` returning valid OpenSLO / PrometheusRule YAML.
- UI: Latency SLI KPI + `Occurrences | Timeslices` badge + Export OpenSLO/Prometheus button on `Budget.tsx`.

---

### Task 3: R10 Advanced Variant Attribution (`I–L`, `O`) & R11 Git PR Saga Adapter

**Files:**
- Modify: `backend/src/cha_bagan/core/stages/attribute.py`, `backend/src/cha_bagan/core/stages/correlate.py`
- Create: `backend/src/cha_bagan/adapters/remediation/git_pr.py`
- Modify: `backend/src/cha_bagan/api/service.py`
- Test: `backend/tests/test_advanced_scenarios.py`

**Deliverables:**
- Handle `I–L`, `O` variants in `correlate.py`/`attribute.py`: rank multiple candidates, report `sources_searched` (`git`, `gitops`, `k8s_audit`, `feature_flag`), distinguish `UO` at `reporter=source` vs `503` at both reporters (Scenario `L` DB pool saturation), and deduplicate alert storms (Scenario `O`) into one incident.
- `GitPRSagaRemediation` in `adapters/remediation/git_pr.py` implementing compensable Saga steps (`safety_chain -> open_revert_pr -> await_approval_ci -> sync_confirmed -> verify`, with reverse compensation on failure), swappable via `REMEDIATION_ADAPTER=simulated|git_pr`.

---

### Task 4: R13 Self-Telemetry (`obs/`) & R14 Calibration / Post-Incident Review (PIR)

**Files:**
- Create: `backend/src/cha_bagan/obs/telemetry.py`
- Create: `backend/src/cha_bagan/core/learn/calibration.py`
- Modify: `backend/src/cha_bagan/api/routes.py`, `backend/src/cha_bagan/api/service.py`
- Test: `backend/tests/test_obs_and_learn.py`

**Deliverables:**
- `obs/telemetry.py`: OTel-compatible span/metric/log emitter per pipeline stage, tool call, and LLM call; evaluates the 3 14B self-alerts (burn threshold, worker stall/queue age, self-heal revert detected) + dead-man's switch; exposed at `GET /api/obs/health`.
- `core/learn/calibration.py`: computes attribution precision, correct-abstention rate, evidence-path validity; generates a Markdown Post-Incident Review (`GET /api/incidents/{id}/pir`); reuses stored operator corrections from Task 1 on subsequent runs.

---

### Task 5: R7 / R9 Live Telemetry Adapters & R17 2-Instance Local LB + Separate Worker

**Files:**
- Create: `backend/src/cha_bagan/adapters/telemetry/live.py`
- Create: `deploy/nginx.conf`
- Modify: `Makefile`, `backend/src/cha_bagan/api/service.py`
- Test: `backend/tests/test_live_adapters.py`

**Deliverables:**
- `PrometheusMetrics`, `LokiLogs`, `TempoTraces` in `adapters/telemetry/live.py` (free local HTTP adapters using `httpx`, swappable via `TELEMETRY_ADAPTER=fixture|live`, entering labelled `degraded_mode` if unreachable).
- `deploy/nginx.conf` + `Makefile` targets (`run-ha`, `stop-ha`) running 2 FastAPI instances (`:8001`, `:8002`) behind local Nginx LB (`:8000`) + separate `worker/loop.py` sharing SQLite WAL.

---

### Task 6: Section 19 Mandatory Documentation (5 ADRs + C4 Context & Container Diagram)

**Files:**
- Create: `docs/adr/001-hexagonal-architecture.md`
- Create: `docs/adr/002-sqlite-wal-shared-state.md`
- Create: `docs/adr/003-gitops-conflict-safety-chain.md`
- Create: `docs/adr/004-code-enforced-guardrails.md`
- Create: `docs/adr/005-bounded-agent-and-rules-fallback.md`
- Create: `docs/C4_ARCHITECTURE.md`

**Deliverables:**
- 5 concise ADRs (explicitly covering GitOps conflict avoidance and code-enforced guardrails outside the model).
- Mermaid C4 Context and Container diagrams in `docs/C4_ARCHITECTURE.md`.
