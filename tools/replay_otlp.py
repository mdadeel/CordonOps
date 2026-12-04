#!/usr/bin/env python3
"""Replay an advanced fixture's OTLP traces/logs into a local Collector.

Examples:
    python tools/replay_otlp.py I --shift-to-now
    python tools/replay_otlp.py --variant http2 --shift-to-now
    python tools/replay_otlp.py I --split --endpoint-b http://localhost:14318
"""
from __future__ import annotations

import argparse
import json
import time
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "advanced"


def shift_timestamps(value: Any, delta_ns: int) -> Any:
    if isinstance(value, dict):
        return {
            key: str(int(item) + delta_ns)
            if key.endswith("UnixNano") and isinstance(item, str)
            else shift_timestamps(item, delta_ns)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [shift_timestamps(item, delta_ns) for item in value]
    return value


def post(url: str, body: dict[str, Any]) -> int:
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        return response.status


def split_traces(traces: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Split spans deterministically to exercise an incomplete tail-sampling fault."""
    first, second = {"resourceSpans": []}, {"resourceSpans": []}
    index = 0
    for resource_spans in traces.get("resourceSpans", []):
        left = {"resource": resource_spans.get("resource", {}), "scopeSpans": []}
        right = {"resource": resource_spans.get("resource", {}), "scopeSpans": []}
        for scope_spans in resource_spans.get("scopeSpans", []):
            left_spans, right_spans = [], []
            for span in scope_spans.get("spans", []):
                (left_spans if index % 2 == 0 else right_spans).append(span)
                index += 1
            left["scopeSpans"].append({"scope": scope_spans.get("scope", {}), "spans": left_spans})
            right["scopeSpans"].append({"scope": scope_spans.get("scope", {}), "spans": right_spans})
        first["resourceSpans"].append(left)
        second["resourceSpans"].append(right)
    return first, second


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("scenario", nargs="?", help="advanced scenario I-Q")
    parser.add_argument("--variant", help="variant name without .json")
    parser.add_argument("--endpoint", default="http://localhost:4318")
    parser.add_argument("--endpoint-b", default="http://localhost:14318")
    parser.add_argument("--shift-to-now", action="store_true")
    parser.add_argument("--split", action="store_true")
    args = parser.parse_args()
    if not args.scenario and not args.variant:
        parser.error("provide a scenario (I-Q) or --variant NAME")

    path = (
        FIXTURES / "variants" / f"{args.variant}.json"
        if args.variant
        else FIXTURES / f"scenario-{args.scenario.upper()}.json"
    )
    document = json.loads(path.read_text(encoding="utf-8"))
    traces = document.get("otlp", {}).get("traces", {})
    logs = document.get("otlp", {}).get("logs", {})
    if args.shift_to_now:
        fixture_end = datetime.fromisoformat(document["window"]["end"])
        delta_ns = time.time_ns() - int(fixture_end.timestamp() * 1_000_000_000)
        traces = shift_timestamps(traces, delta_ns)
        logs = shift_timestamps(logs, delta_ns)

    if traces.get("resourceSpans") and args.split:
        first, second = split_traces(traces)
        print("traces A:", post(args.endpoint + "/v1/traces", first))
        print("traces B:", post(args.endpoint_b + "/v1/traces", second))
    elif traces.get("resourceSpans"):
        print("traces:", post(args.endpoint + "/v1/traces", traces))
    if logs.get("resourceLogs"):
        print("logs:", post(args.endpoint + "/v1/logs", logs))


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:
        pass
