"""Helpers shared by tests: locate fixtures and load scenarios (corrected readings)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURES = REPO_ROOT / "fixtures"
CORRECTED = FIXTURES / "corrected"
ACCEPTANCE = Path(__file__).resolve().parent / "acceptance" / "cases-part1.json"


def load_scenario(letter: str) -> dict[str, Any]:
    """Load corrected scenario A-H (compact form) as a dict."""
    path = CORRECTED / f"scenario-{letter}.compact.json"
    return json.loads(path.read_text(encoding="utf-8"))


def load_acceptance() -> dict[str, Any]:
    """Load the expected numbers for scenarios A-H (cases-part1.json)."""
    return json.loads(ACCEPTANCE.read_text(encoding="utf-8"))
