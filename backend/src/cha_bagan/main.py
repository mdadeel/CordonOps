import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(
    title="Cha-Bagan Ops AI",
    version="0.1.0",
    description="Bounded incident-response agent with hexagonal architecture",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_adapter_config() -> dict[str, str]:
    """Read active port-to-adapter bindings from environment."""
    return {
        "metrics": os.getenv("METRICS_ADAPTER", "fixture"),
        "logs": os.getenv("LOGS_ADAPTER", "fixture"),
        "traces": os.getenv("TRACES_ADAPTER", "fixture"),
        "change_event": os.getenv("CHANGE_EVENT_ADAPTER", "fixture"),
        "reasoning": os.getenv("REASONING_ADAPTER", "rules"),
        "remediation": os.getenv("REMEDIATION_ADAPTER", "simulated-cluster"),
        "notification": os.getenv("NOTIFICATION_ADAPTER", "inapp"),
    }


@app.get("/health")
def health() -> dict[str, str]:
    """Liveness probe for load balancer and container orchestration."""
    return {"status": "ok"}


@app.get("/ready")
def ready() -> dict[str, object]:
    """Readiness probe reporting active adapter wiring."""
    return {"status": "ready", "adapters": get_adapter_config()}
