"""Architecture invariant: cha_bagan.core imports only the stdlib, pydantic and itself."""

from __future__ import annotations

import ast
import sys
from pathlib import Path

import pytest

CORE_DIR = Path(__file__).resolve().parents[2] / "src" / "cha_bagan" / "core"
FORBIDDEN_TOP_LEVEL = {"fastapi", "sqlalchemy", "httpx", "requests", "openai", "yaml"}
ALLOWED_THIRD_PARTY = {"pydantic"}
CORE_FILES = sorted(p for p in CORE_DIR.rglob("*.py"))


def _imported_modules(path: Path) -> list[tuple[int, str]]:
    """Return (level, dotted module name) for every import statement in the file."""
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    found: list[tuple[int, str]] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found.extend((0, alias.name) for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            found.append((node.level, node.module or ""))
    return found


def test_core_files_discovered() -> None:
    names = {p.name for p in CORE_FILES}
    assert {"evidence.py", "contracts.py"} <= names, "expected the core package to be scanned"


@pytest.mark.parametrize("path", CORE_FILES, ids=lambda p: str(p.relative_to(CORE_DIR)))
def test_core_module_imports_only_allowed(path: Path) -> None:
    for level, name in _imported_modules(path):
        if level > 0:
            continue  # relative import: stays inside cha_bagan.core
        top = name.split(".")[0]
        if top == "cha_bagan":
            assert name == "cha_bagan.core" or name.startswith("cha_bagan.core."), (
                f"{path.name} imports {name!r}: core may only import itself"
            )
            continue
        assert top not in FORBIDDEN_TOP_LEVEL, f"{path.name} imports forbidden {name!r}"
        assert top in sys.stdlib_module_names or top in ALLOWED_THIRD_PARTY, (
            f"{path.name} imports {name!r}: not stdlib or pydantic"
        )
