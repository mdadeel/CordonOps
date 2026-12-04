# SARDAR Missing Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the remaining SARDAR features from `SARDAR_Project_Statement.md` across fixtures (`F–H`, `I–Q`), SLO edge-case math (per-merchant `M-1007`, `DATA_GAP`, counter reset, `min_requests`), free-tier LLM + `RulesReasoning` fallback, RBAC/scorecard APIs, and full React operator console wiring.

**Architecture:** Preserve the existing hexagonal boundary (`core/` has zero imports from `adapters/`, `fastapi`, `sqlalchemy`, or `httpx`, enforced by `tests/architecture/test_import_boundary.py`). Extend `core/slo/` for deterministic SLI edge cases, extend `adapters/reasoning/llm.py` + `api/service.py` for cloud free-tier LLM + automatic `rules` fallback, and wire `frontend/src/` directly to the existing `frontend/src/api/client.ts` methods.

**Tech Stack:** Python 3.12, FastAPI, Pydantic v2, SQLite WAL, pytest, ruff; React 19, Vite, TypeScript, TanStack Query, Tailwind CSS, oxlint.

**Spec:** `c:\Users\Moft\Downloads\SARDAR_Project_Statement.md`

## Global Constraints

- `core/` must NEVER import `adapters/`, `fastapi`, `sqlalchemy`, `httpx`, or any LLM SDK (`tests/architecture/test_import_boundary.py`).
- Never hard-code outcomes for scenario IDs or record IDs; compute all SLIs, burn rates, and attributions dynamically from input fixtures and `config/slo.yaml`.
- Keep LLM prompts `<800` tokens, single-shot JSON, cached in SQLite, with automatic fallback to `RulesReasoning` on `429`, network error, timeout, or guardrail failure.
- Frontend must use existing helpers in `frontend/src/api/client.ts` and `frontend/src/components/ui.tsx` without adding new npm dependencies.

## Review Focus

- `null` scrape points in metric/observation streams must produce `DATA_GAP` flags, never `0%` healthy error rate.
- Counter resets (`curr < prev` on pod restart) must compute positive delta (`curr`) without negative spikes.
- `viewer` role calling `approve` / `execute` / `close` must return HTTP `403`, never `200` or `409`.
- `OllamaReasoning` / `FreeTierLLMReasoning` hitting `429` or `ConnectError` must fall back cleanly to `RulesReasoning` and preserve evidence IDs.
- Rapid double-click on Execute in the UI must send the same `idempotency_key` and render the idempotent replay badge without executing twice.

---

### Task 1: Copy Missing Fixtures (`F–H` and `I–Q`) from `pset_final/`

**Files:**
- Copy: `pset_final/fixtures/corrected/scenario-{F,G,H}.compact.json` → `cha-bagan-ops/fixtures/corrected/`
- Copy: `pset_final/fixtures/advanced/**` → `cha-bagan-ops/fixtures/advanced/`
- Test: `cha-bagan-ops/backend/tests/test_api_endpoints.py`

- [ ] **Step 1: Copy missing corrected and advanced fixtures**
  Run PowerShell `Copy-Item` from `pset_final/fixtures/corrected/scenario-[FGH].compact.json` into `cha-bagan-ops/fixtures/corrected/` and `pset_final/fixtures/advanced` recursively into `cha-bagan-ops/fixtures/advanced`.
- [ ] **Step 2: Update `_available_scenarios()` in `api/service.py`**
  Modify `cha-bagan-ops/backend/src/cha_bagan/api/service.py:116-125` so `_available_scenarios()` also scans `root / "fixtures" / "advanced"` for `scenario-*.json` (excluding `index.json`).
- [ ] **Step 3: Write & run test**
  Add a test in `backend/tests/test_api_endpoints.py` asserting `GET /api/scenarios` includes `A–H` and `I–Q`, and `POST /api/scenarios/G/load` + `POST /api/scenarios/M/load` + `POST /api/scenarios/Q/load` return `200`. Run `pytest`.

---

### Task 2: SLO Edge-Case Engine (`DATA_GAP`, Counter Resets, `min_requests`, Per-Merchant SLI)

**Files:**
- Modify: `cha-bagan-ops/config/slo.yaml` (add `min_requests` guard & `merchant_slo` threshold)
- Modify: `cha-bagan-ops/backend/src/cha_bagan/config.py` (parse `min_requests` & `merchant_slo`)
- Modify: `cha-bagan-ops/backend/src/cha_bagan/core/slo/exclusions.py` (add `compute_merchant_indicators`, `detect_data_gaps`, `compute_counter_deltas`, `low_traffic_suppressed`)
- Modify: `cha-bagan-ops/backend/src/cha_bagan/api/service.py` (include `merchant_slis`, `data_quality_flags`, and `low_traffic_suppressed` on `indicator` in `load_and_evaluate_scenario`)
- Test: `cha-bagan-ops/backend/tests/test_slo_edge_cases.py`

- [ ] **Step 1: Write failing tests in `backend/tests/test_slo_edge_cases.py`**
  Cover Edge Cases #1 (`[100, None, 120]` → `DATA_GAP`), #2 (`[1000, 1050, 0, 15]` → delta `15`), #4 (`M-1007` 100% fail inside healthy global aggregate → `CRITICAL` merchant alert), #5 (`/v1/payments/payout` with `requests < min_requests` → `page=False`, `suppressed=True`).
- [ ] **Step 2: Implement pure functions in `core/slo/exclusions.py` + config fields in `config/slo.yaml` & `config.py`**
  Keep `core/` pure stdlib + domain types only.
- [ ] **Step 3: Wire into `api/service.py` and run `pytest`**
  Verify all new and existing tests pass, including `tests/architecture/test_import_boundary.py`.

---

### Task 3: Free-Tier Cloud LLM Adapter, `<800`-Token Cap & Automatic `RulesReasoning` Fallback

**Files:**
- Modify: `cha-bagan-ops/backend/src/cha_bagan/adapters/reasoning/llm.py` (add `FreeTierLLMReasoning` supporting Groq/Gemini OpenAI-compatible or REST free tier via env `LLM_PROVIDER`/`GROQ_API_KEY`/`GEMINI_API_KEY`, enforce `<800` token prompt truncation, and wrap provider errors/`429` with SQLite cache + `RulesReasoning` fallback)
- Modify: `cha-bagan-ops/backend/src/cha_bagan/api/service.py:93-100` (use `FreeTierLLMReasoning` when cloud key is configured, otherwise `OllamaReasoning`, both with automatic `RulesReasoning` fallback)
- Test: `cha-bagan-ops/backend/tests/test_reasoning.py`

- [ ] **Step 1: Write failing tests in `backend/tests/test_reasoning.py`**
  Mock `httpx.post` returning `429` and `httpx.ConnectError`; assert `service.load_and_evaluate_scenario("A")` with `reasoning_adapter="llm"` succeeds via `RulesReasoning` fallback and records `fallback_reason` without crashing.
- [ ] **Step 2: Implement `FreeTierLLMReasoning` + token cap + fallback in `llm.py` and `service.py`**
- [ ] **Step 3: Run `pytest`**

---

### Task 4: Role-Gated Approvals (`403` for `viewer`) & Acceptance Scorecard Endpoint

**Files:**
- Modify: `cha-bagan-ops/backend/src/cha_bagan/api/routes.py` & `api/service.py` (enforce `viewer` → HTTP `403 FORBIDDEN` on `approve`, `execute`, `verify`, `close`, and `set_kill_switch`; add `GET /api/acceptance` comparing `cases-part1.json` expected outcomes against dynamic `slo_engine` + `correlate` evaluation)
- Test: `cha-bagan-ops/backend/tests/test_api_endpoints.py`

- [ ] **Step 1: Write failing tests**
  Assert `POST /api/incidents/{id}/execute` with `actor="viewer"` returns `403`; assert `GET /api/acceptance` returns parity rows for `A–H`.
- [ ] **Step 2: Implement role check & `/api/acceptance` in `routes.py` + `service.py`**
- [ ] **Step 3: Run `pytest` and `ruff check`**

---

### Task 5: Wire Frontend Operator Console (`Shell`, `IncidentList`, `IncidentDetail`, `Approvals`, `Scorecard`)

**Files:**
- Modify: `cha-bagan-ops/frontend/src/types.ts` (add `merchantSlis`, `dataQualityFlags`, `guardrailBlock`, `injectionHits`, `verified`, `acceptance` types)
- Modify: `cha-bagan-ops/frontend/src/api/client.ts` (add `getAcceptance()`, normalize new incident fields)
- Modify: `cha-bagan-ops/frontend/src/api/queries.ts` (add `useScenarios`, `useKillSwitch`, `useReasoningAdapter`, `useAuditLogs`, `useAcceptance` + mutations invalidating `['incidents']`, `['incident', id]`, `['audit-logs']`)
- Modify: `cha-bagan-ops/frontend/src/components/Shell.tsx` (remove `"Sample data, not live"` banner; add Kill Switch toggle, Reasoning Mode selector `rules | llm | fault`, 1-click **Reset Demo**, and **Scorecard** nav link)
- Modify: `cha-bagan-ops/frontend/src/pages/IncidentList.tsx` (add Scenario Replay bar `A–H, M, Q, R` + **Merchant Watchlist** card surfacing `M-1007` `CRITICAL`)
- Modify: `cha-bagan-ops/frontend/src/pages/IncidentDetail.tsx` (wire **Approve**, **Execute** with stable `idempotency_key` for double-click replay test, **Two-Stage Verify** checkboxes + button, **Close** button, red `409` conflict alert cards, `INJECTION_BLOCKED` / guardrail banner, and **Audit Log** drawer/section)
- Create: `cha-bagan-ops/frontend/src/pages/Scorecard.tsx` + route `/scorecard` in `frontend/src/App.tsx`

- [ ] **Step 1: Update `types.ts`, `client.ts`, and `queries.ts`**
- [ ] **Step 2: Update `Shell.tsx` (Kill Switch, Reasoning Mode, Reset Demo, Scorecard nav)**
- [ ] **Step 3: Update `IncidentList.tsx` (Scenario Replay + Merchant Watchlist)**
- [ ] **Step 4: Update `IncidentDetail.tsx` (Approve/Execute/Verify/Close + `409` cards + Audit Log)**
- [ ] **Step 5: Create `Scorecard.tsx` and wire `/scorecard` in `App.tsx`**
- [ ] **Step 6: Verify with `npm run build`, `npm run lint` (`oxlint`), and live smoke test**

---

### Task 6: Final End-to-End Verification

- [ ] **Step 1:** Run `pytest` in `cha-bagan-ops/backend` (all unit, architecture, and API tests pass).
- [ ] **Step 2:** Run `ruff check` in `cha-bagan-ops/backend`.
- [ ] **Step 3:** Run `npm run build` and `oxlint` in `cha-bagan-ops/frontend`.
- [ ] **Step 4:** Update `.ai/session.md` and `.ai/memory.md`.
