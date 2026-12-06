"""Alert ingestion, fingerprinting, deduplication, and correlation (Keep-inspired)."""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, Field

AlertSeverity = Literal["SEV-1", "SEV-2", "SEV-3"]
GroupStatus = Literal["firing", "suppressed", "escalated", "resolved"]

_SEVERITY_RANK: dict[AlertSeverity, int] = {"SEV-1": 3, "SEV-2": 2, "SEV-3": 1}


def _utcnow() -> datetime:
    return datetime.now(UTC)


def compute_fingerprint(service: str, title: str, labels: dict[str, str] | None = None) -> str:
    """Compute a deterministic alert fingerprint from service, title, and sorted labels."""
    label_str = ",".join(f"{k}={v}" for k, v in sorted((labels or {}).items()))
    raw = f"{service.strip().lower()}|{title.strip().lower()}|{label_str}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


class AlertPayload(BaseModel):
    """Normalized incoming alert from Prometheus, Loki, Datadog, PagerDuty, or manual sources."""

    source: str = "prometheus"
    service: str
    title: str
    severity: AlertSeverity = "SEV-2"
    fingerprint: str | None = None
    labels: dict[str, str] = Field(default_factory=dict)
    fired_at: datetime = Field(default_factory=_utcnow)

    def resolved_fingerprint(self) -> str:
        return self.fingerprint or compute_fingerprint(self.service, self.title, self.labels)


class CorrelatedAlertGroup(BaseModel):
    """A deduplicated group of alerts sharing a fingerprint within a correlation window."""

    group_id: str
    fingerprint: str
    service: str
    title: str
    severity: AlertSeverity
    sources: list[str] = Field(default_factory=list)
    count: int = 1
    suppressed_count: int = 0
    first_seen: datetime
    last_seen: datetime
    status: GroupStatus = "firing"
    incident_id: str | None = None
    labels: dict[str, str] = Field(default_factory=dict)


class AlertDeduplicator:
    """Deduplicates and correlates incoming alerts by fingerprint within a time window."""

    def __init__(self, window_seconds: int = 300) -> None:
        self.window_seconds = window_seconds

    def ingest(
        self,
        incoming: list[AlertPayload],
        existing_groups: list[CorrelatedAlertGroup] | None = None,
    ) -> tuple[list[CorrelatedAlertGroup], int, int]:
        """Merge incoming alerts into existing groups.

        Returns (updated_groups, newly_created_groups, suppressed_duplicates).
        """
        groups = [g.model_copy(deep=True) for g in (existing_groups or [])]
        created = 0
        suppressed = 0

        for alert in incoming:
            fp = alert.resolved_fingerprint()
            match = self._find_open_match(groups, fp, alert.fired_at)
            if match is None:
                group_id = f"grp-{fp}-{len(groups) + 1}"
                groups.append(
                    CorrelatedAlertGroup(
                        group_id=group_id,
                        fingerprint=fp,
                        service=alert.service,
                        title=alert.title,
                        severity=alert.severity,
                        sources=[alert.source],
                        count=1,
                        suppressed_count=0,
                        first_seen=alert.fired_at,
                        last_seen=alert.fired_at,
                        status="firing",
                        labels=dict(alert.labels),
                    )
                )
                created += 1
            else:
                match.count += 1
                match.suppressed_count += 1
                suppressed += 1
                if alert.source not in match.sources:
                    match.sources.append(alert.source)
                match.last_seen = max(match.last_seen, alert.fired_at)
                match.first_seen = min(match.first_seen, alert.fired_at)
                if _SEVERITY_RANK[alert.severity] > _SEVERITY_RANK[match.severity]:
                    match.severity = alert.severity
                for k, v in alert.labels.items():
                    match.labels.setdefault(k, v)

        groups.sort(key=lambda g: g.last_seen, reverse=True)
        return groups, created, suppressed

    def _find_open_match(
        self,
        groups: list[CorrelatedAlertGroup],
        fingerprint: str,
        fired_at: datetime,
    ) -> CorrelatedAlertGroup | None:
        for group in groups:
            if group.status == "resolved":
                continue
            if group.fingerprint != fingerprint:
                continue
            delta = abs((fired_at - group.last_seen).total_seconds())
            if delta <= self.window_seconds:
                return group
        return None
