"""Platform self-telemetry (R13): OTel-shaped spans/metrics, 3 14B alerts, and dead-man's switch."""

from __future__ import annotations

import json
from collections import Counter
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

    def prometheus_text(self) -> str:
        """Expose bounded self-telemetry as Prometheus text for the local Collector receiver."""
        status = self.snapshot()["dead_mans_switch"]["status"]
        counts = Counter((span.kind, span.status) for span in self.spans)
        lines = [
            "# HELP cha_bagan_dead_mans_switch_up Whether the platform heartbeat is fresh.",
            "# TYPE cha_bagan_dead_mans_switch_up gauge",
            f"cha_bagan_dead_mans_switch_up {1 if status == 'alive' else 0}",
            "# HELP cha_bagan_degraded_mode Whether an adapter reported degraded operation.",
            "# TYPE cha_bagan_degraded_mode gauge",
            f"cha_bagan_degraded_mode {1 if self.degraded_reasons else 0}",
            "# HELP cha_bagan_buffered_spans Number of recent self-telemetry spans retained.",
            "# TYPE cha_bagan_buffered_spans gauge",
            f"cha_bagan_buffered_spans {len(self.spans)}",
            "# HELP cha_bagan_spans_by_kind_status Recent spans by operation kind and status.",
            "# TYPE cha_bagan_spans_by_kind_status gauge",
        ]
        lines.extend(
            f"cha_bagan_spans_by_kind_status{{kind={json.dumps(kind)},status={json.dumps(span_status)}}} {count}"
            for (kind, span_status), count in sorted(counts.items())
        )
        return "\n".join(lines) + "\n"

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
