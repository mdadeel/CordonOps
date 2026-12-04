"""Frozen shared evidence model: every claim carries an EvidenceRef (kind, id, query, snapshot)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal, get_args

EvidenceKind = Literal["metric", "log", "span", "revision"]
EVIDENCE_KINDS: tuple[str, ...] = get_args(EvidenceKind)


@dataclass(frozen=True)
class EvidenceRef:
    """A pointer to one observed fact, with the query that produced it and a snapshot of its value."""

    kind: EvidenceKind
    id: str
    query: str
    snapshot: dict
    captured_at: datetime

    def __post_init__(self) -> None:
        if self.kind not in EVIDENCE_KINDS:
            raise ValueError(f"evidence kind must be one of {EVIDENCE_KINDS}, got {self.kind!r}")
        if not self.id or not self.id.strip():
            raise ValueError("evidence id must be non-empty")
        if not self.query or not self.query.strip():
            raise ValueError(f"evidence {self.id!r} must carry the query that produced it")
        if self.captured_at.tzinfo is None or self.captured_at.utcoffset() != timedelta(0):
            raise ValueError(f"evidence {self.id!r} captured_at must be timezone-aware UTC")
