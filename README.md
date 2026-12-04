# Cha-Bagan Ops AI

Bounded incident-response agent driving the end-to-end workflow:
`Collect → Observe → Correlate → Attribute → Decide → Remediate → Verify → Learn`

## Architecture

- **Hexagonal Core (`backend/src/cha_bagan/core/`)**: Pure domain logic, ports, pipes-and-filters stages, SLO math, safety chain-of-responsibility, state machine, bounded agent loop, and code-enforced guardrails.
- **Adapters (`backend/src/cha_bagan/adapters/`)**: Swappable via environment config (`METRICS_ADAPTER`, `REASONING_ADAPTER`, etc.) — fixture, live telemetry, Ollama LLM, fault replay, and simulated cluster.
- **Frontend (`frontend/`)**: React + Vite + TypeScript operator console.

## Setup

```bash
# Backend
cd backend
python -m venv .venv
.venv/Scripts/activate   # Windows
pip install -e ".[dev]"

# Frontend
cd frontend
npm install
npm run dev
```
