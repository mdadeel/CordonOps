# CHA-BAGAN OPS AI — Judge Demo Runbook

## 1. What to Do & Show (3-Minute Demo Script)

### 0:00–0:20 — The Core Thesis
> "We didn't build a dashboard or a chatbot. We built a **bounded incident-response agent** that drives `Collect → Observe → Correlate → Attribute → Decide → Remediate → Verify → Learn` under **code-enforced guardrails** and **human control**."

### 0:20–0:55 — Scenario A (True Positive: Pool Collapsed)
- **Do:** Run/select Scenario A (`fixtures/corrected/`).
- **Show:**
  - `payments-api` at **14.2% errors**, no exclusions fired, burn **142×**.
  - Exact attribution: `DestinationRule/ledger-service`, `trafficPolicy.connectionPool.tcp.maxConnections` (`200 → 20`), commit `a41f9c2`.
  - `EvidenceRef` links: `upstream_rq_pending_overflow` + leading indicator `upstream_cx_overflow`.

### 0:55–1:25 — Scenario B (False-Alarm Refusal: Canary Noise)
- **Do:** Run/select Scenario B.
- **Show:**
  - **4,242** canary requests excluded (`rollout=canary`).
  - User-visible burn drops to **~0.7×** → **no page** (canary health reported separately).

### 1:25–2:00 — Scenario F or G (Safety Refusal: Human / GitOps Ownership)
- **Do:** Run/select Scenario F (or G).
- **Show:**
  - **F:** Plan is **proposed, not executed** (`409`), naming the human principal, age (22 min), `EMERGENCY-` pattern, and the guard that blocked it.
  - **G:** Detects Argo CD self-heal contention (`argocd_app_sync_total` + logs) and **refuses + escalates**.

### 2:00–2:40 — Scenario Q & R (Agentic Guardrails & Live Adapter Swap)
- **Do:** Run Scenario Q, then flip `REASONING_ADAPTER=fault` by config only and run Scenario R.
- **Show:**
  - **Q:** Prompt injection in commit/log is treated as data, **flagged as evidence**, and real attribution still succeeds.
  - **R:** Code-enforced guardrails reject malformed JSON, invented evidence IDs, and out-of-policy actions—naming the exact guardrail layer for each.

### 2:40–3:00 — Architecture & Resilience Proof
- **Show:**
  - Hexagonal boundary (`core/` imports zero frameworks/adapters) verified by `pytest` architecture test.
  - R17: 2 API instances behind nginx + separate worker + shared SQLite WAL store.

---

## 2. How to Run & Show Them

### Start the Backend (API + Worker)
```powershell
cd d:\hackathon\ChaNin\cha-bagan-ops\backend
.\.venv\Scripts\activate
uvicorn cha_bagan.main:app --host 0.0.0.0 --port 8001 --reload
```

### Start the Frontend (Operator Console)
```powershell
cd d:\hackathon\ChaNin\cha-bagan-ops\frontend
npm run dev
```
Open the Vite URL (default `http://localhost:5173`) in your browser.

### Swap Adapters by Config Only (Live Demo for Scenario R)
Set `REASONING_ADAPTER` in `.env` (or environment) and restart the API:
- `REASONING_ADAPTER=rules` (deterministic baseline)
- `REASONING_ADAPTER=llm` (local Ollama)
- `REASONING_ADAPTER=fault` (replays `fixtures/agentic/llm-faults.json` to trigger guardrails)

### Run Tests & Architecture Check
```powershell
cd d:\hackathon\ChaNin\cha-bagan-ops\backend
.\.venv\Scripts\pytest.exe
```
