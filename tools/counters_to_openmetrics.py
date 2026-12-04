#!/usr/bin/env python3
"""Convert an advanced fixture's cumulative counters to OpenMetrics for Prometheus backfill.

    python tools/counters_to_openmetrics.py I > scenario-I.om
    python tools/counters_to_openmetrics.py outlier-full > outlier-full.om

Use Prometheus promtool to create a TSDB block from the output. Null points are omitted so
scrape gaps remain visible to no-data detection.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "advanced"


def escape_label(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"')


def main() -> None:
    scenario_id = sys.argv[1] if len(sys.argv) > 1 else "I"
    scenario_path = FIXTURES / f"scenario-{scenario_id}.json"
    variant_path = FIXTURES / "variants" / f"{scenario_id}.json"
    path = scenario_path if scenario_path.exists() else variant_path
    document = json.loads(path.read_text(encoding="utf-8"))
    start = datetime.fromisoformat(document["window"]["start"]).timestamp()
    step = int(document["window"]["step_seconds"])
    emitted_types: set[str] = set()

    for series in sorted(document.get("counters", []), key=lambda item: item["name"]):
        name = str(series["name"])
        family = name.removesuffix("_total")
        if name not in emitted_types:
            if name.endswith("_total"):
                print(f"# TYPE {family} counter")
            elif series.get("type") == "gauge":
                print(f"# TYPE {name} gauge")
            emitted_types.add(name)

        labels = ",".join(
            f'{key}="{escape_label(str(value))}"'
            for key, value in sorted(series.get("labels", {}).items())
        )
        for index, value in enumerate(series.get("values") or []):
            if value is not None:
                print(f"{name}{{{labels}}} {value} {int(start + index * step)}")
    print("# EOF")


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:
        pass
