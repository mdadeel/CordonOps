"""Read-only diagnostic models for HolmesGPT-inspired connectors."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

DiagnosticCategory = Literal["kubernetes", "git", "observability"]
DiagnosticStatus = Literal["ok", "warning", "error"]


def _utcnow() -> datetime:
    return datetime.now(UTC)


class DiagnosticToolInfo(BaseModel):
    """Metadata for a read-only investigation connector."""

    name: str
    category: DiagnosticCategory
    read_only: Literal[True] = True
    description: str
    available: bool = True


class DiagnosticFinding(BaseModel):
    """Result produced by a single read-only diagnostic connector."""

    tool: str
    category: DiagnosticCategory
    service: str
    status: DiagnosticStatus = "ok"
    summary: str
    details: dict[str, Any] = Field(default_factory=dict)
    collected_at: datetime = Field(default_factory=_utcnow)


class DiagnosticReport(BaseModel):
    """Aggregated read-only diagnostic report for a service."""

    service: str
    read_only: Literal[True] = True
    tools_run: list[str] = Field(default_factory=list)
    findings: list[DiagnosticFinding] = Field(default_factory=list)
