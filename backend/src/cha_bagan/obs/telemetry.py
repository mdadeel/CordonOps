"""Platform self-telemetry (R13): OTel-shaped spans/metrics, 3 14B alerts, and dead-man's switch."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any


@dataclass
class SelfSpan:
    name: str
    kind: str
    status: str
    duration_ms: int
    timestamp: str


@dataclass
class SelfTelemetry:
    """Tracks the platform's own spans, metrics, 3 14B alerts, and dead-man's switch."""

    spans: list[SelfSpan] = field(default_factory=list)
    last_heartbeat_at: str = field(default_factory=lambda: datetime.now(UTC).isoformat())
    degraded_reasons: list[str] = field(default_factory=list)
    heartbeat_timeout_seconds: int = 60

    def record_span(self, name: str, kind: str, *, status: str = "OK", duration_ms: int = 1) -> None:
        now = datetime.now(UTC).isoformat()
        self.last_heartbeat_at = now
        self.spans.append(SelfSpan(name=name, kind=kind, status=status, duration_ms=duration_ms, timestamp=now))
        if len(self.spans) > 200:
            self.spans = self.spans[-200:]

    def evaluate_alerts(
        self,
        *,
        burning_incidents: int = 0,
        queue_age_seconds: int = 0,
        self_heal_reverts: int = 0,
    ) -> list[dict[str, Any]]:
        """Evaluate the three 14B alerts with firing/clearing state."""
        return [
            {
                "id": "alert-page-burn",
                "condition": "indicator crosses page burn threshold",
                "state": "firing" if burning_incidents > 0 else "cleared",
                "value": burning_incidents,
            },
            {
                "id": "alert-worker-stall",
                "condition": "worker stalls or action queue age > 60s",
                "state": "firing" if queue_age_seconds > 60 else "cleared",
                "value": queue_age_seconds,
            },
            {
                "id": "alert-self-heal-revert",
                "condition": "self-healing controller reverts a platform action",
                "state": "firing" if self_heal_reverts > 0 else "cleared",
                "value": self_heal_reverts,
            },
        ]

    def snapshot(
        self,
        *,
        burning_incidents: int = 0,
        queue_age_seconds: int = 0,
        self_heal_reverts: int = 0,
    ) -> dict[str, Any]:
        try:
            heartbeat = datetime.fromisoformat(self.last_heartbeat_at)
            age = (datetime.now(UTC) - heartbeat).total_seconds()
            heartbeat_status = "alive" if 0 <= age <= self.heartbeat_timeout_seconds else "stale"
        except (TypeError, ValueError):
            heartbeat_status = "unknown"
        return {
            "dead_mans_switch": {"status": heartbeat_status, "last_heartbeat_at": self.last_heartbeat_at},
            "degraded_mode": bool(self.degraded_reasons),
            "degraded_reasons": list(self.degraded_reasons),
            "alerts": self.evaluate_alerts(
                burning_incidents=burning_incidents,
                queue_age_seconds=queue_age_seconds,
                self_heal_reverts=self_heal_reverts,
            ),
            "recent_spans": [asdict(s) for s in self.spans[-20:]],
        }


SELF_TELEMETRY = SelfTelemetry()
