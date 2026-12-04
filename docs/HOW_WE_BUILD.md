# How We Are Building CHA-BAGAN OPS AI (Guide & Judge Q&A)

## 1. What We Are Building
We are **not** building a dashboard or a chatbot. We are building a **bounded incident-response agent** that drives one workflow end-to-end:

`Collect → Observe → Correlate → Attribute → Decide → Remediate → Verify → Learn`

Every decision comes down to **three judgements**:
1. **D1 (Observe — Is the SLO actually burning?):** Measure user-visible requests at the edge, **excluding** canary traffic, mesh rate-limit shedding (429 RL), and retried attempts of an already-failed request. Show what each exclusion removed.
2. **D2 (Attribute — Is the failing service the broken thing?):** `payments-api` failing with 503s doesn't mean `payments-api` is broken. Attribute the exact `object + field + old_value → new_value + change_event + EvidenceRef`. Decline when evidence is insufficient (Scenario P).
3. **D3 (Decide — Can it auto-remediate, or does a human/controller own it?):** Never auto-revert a recent human commit, an `EMERGENCY-` commit, or an object owned by Argo CD self-heal. Every refusal names the exact guard.

---

## 2. How We Are Building It
- **Hexagonal Architecture (`core/` vs `adapters/`):**
  - `core/` has **zero** imports from FastAPI, SQLAlchemy, httpx, or LLM SDKs.
  - `adapters/` implements swappable ports (`MetricsQuery`, `LogQuery`, `TraceQuery`, `ChangeEvent`, `Reasoning`, `Remediation`, `Notification`, `AuditStore`, `Clock`).
  - We can swap `REASONING_ADAPTER=rules|llm|fault` by changing one env var.
- **Stack:**
  - **Backend:** Python 3.12 + FastAPI + Pydantic v2 + SQLite (WAL mode) + separate worker process.
  - **AI:** Local Ollama (`qwen2.5:7b-instruct`) behind the `Reasoning` port, plus deterministic `rules` and `fault` adapters.
  - **Frontend:** React + Vite + TypeScript + TanStack Query + Tailwind.
- **Code-Enforced Guardrails (R16):**
  - The LLM **never** decides safety classification, approval gating, budget math, or state transitions. Code guardrails validate every tool call, JSON schema, and evidence ID.

---

## 3. How to Answer When Judges / Others Ask

### Q1: "Why didn't you use LangChain / LangGraph?"
> "R16 requires **auditable, code-enforced guardrails**—a prompt is not a guardrail. A ~300-line bounded Python loop gives us full control over tool allowlists, JSON schema validation, evidence-ID existence checks, and per-incident budgets without black-box abstractions."

### Q2: "Where is AI actually used, and where is it NOT used?"
> "AI is used for the four genuinely ambiguous tasks behind the `Reasoning` port: (1) classifying unstructured proxy logs, (2) weighing commit diff/message intent, (3) tracing dependency ownership, and (4) writing uncertainty-calibrated narratives. **AI never touches** SLO math, safety gates, approval checks, or state transitions."

### Q3: "How do you prove your guardrails actually work?"
> "We flip `REASONING_ADAPTER=fault` by config only and run Scenario R (`llm-faults.json`). Our code guardrails reject malformed JSON, invented evidence IDs, and out-of-policy actions—and log the exact guardrail layer that blocked each one."

### Q4: "Why SQLite instead of Postgres + Redis?"
> "SQLite in WAL mode with a DB-backed jobs table gives us a shared store across two FastAPI instances behind nginx and a separate worker process (satisfying R17) with zero broker ops."

### Q5: "What happens if a human or Argo CD already touched the service?"
> "Our safety gate is a **Chain of Responsibility** (human-recency → emergency pattern → self-heal ownership → sync window → idempotency → blast radius → autonomy → approval). In Scenarios F and G, it refuses to execute, returns `409`, and names the exact guard and human/controller."

### Q6: "How do you prevent the agent from hallucinating a root cause when traces are missing?"
> "Every claim requires an `EvidenceRef(kind, id, query, snapshot)`. In Scenario P (blind spot), when traces are sampled out or metrics have gaps, the pipeline declines to attribute and lists what evidence is missing."
