# C4 Architecture Diagrams — CHA-BAGAN OPS AI

## Level 1: System Context

```mermaid
flowchart LR
    SRE["On-Call SRE / Platform Engineer"] -->|Reviews incidents, approves & overrides| UI["CHA-BAGAN OPS Console"]
    UI -->|REST /api/*| API["CHA-BAGAN OPS Backend"]
    API -->|Reads fixtures or live Prom/Loki/Tempo| TEL["Telemetry Sources (Fixtures / OTel Stack)"]
    API -->|Reads 4 change sources| CHG["Change Sources (Git / GitOps / K8s Audit / Flags)"]
    API -->|Bounded 1-shot JSON <800 tok| LLM["Free-Tier LLM (Groq / Gemini / Ollama)"]
    API -->|Opens revert PR / simulated apply| GIT["GitOps Repo / Simulated Cluster"]
```

## Level 2: Container Diagram

```mermaid
flowchart TB
    LB["Nginx Load Balancer :8000 (R17)"] --> API1["FastAPI Instance 1 :8001"]
    LB --> API2["FastAPI Instance 2 :8002"]
    FE["React + Vite + Tailwind UI"] -->|/api/*| LB
    API1 --> CORE["Hexagonal Core (SLO, Correlate, Attribute, Safety Chain, BoundedAgentLoop)"]
    API2 --> CORE
    CORE --> ADAPTERS["Adapters (Fixture/Live Telemetry, Rules/LLM/Fault Reasoning, Simulated/GitPR Saga)"]
    API1 --> DB[("SQLite WAL (cha_bagan.db)")]
    API2 --> DB
    WORKER["Background Worker (worker/loop.py)"] --> DB
```
