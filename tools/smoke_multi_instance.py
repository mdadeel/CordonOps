#!/usr/bin/env python3
"""Smoke-test shared R17 state across two API instances and the load balancer.

Start two API processes and one worker against the same CHA_BAGAN_DB, then run:
    python tools/smoke_multi_instance.py
The script creates and closes one Scenario A incident; it does not reset the demo DB.
"""
from __future__ import annotations

import argparse
import uuid

import httpx


def request(client: httpx.Client, method: str, base: str, path: str, **kwargs) -> dict:
    response = client.request(method, f"{base.rstrip('/')}{path}", **kwargs)
    if response.status_code >= 400:
        raise RuntimeError(f"{method} {path} returned {response.status_code}: {response.text}")
    return response.json()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--api-a", default="http://127.0.0.1:8001")
    parser.add_argument("--api-b", default="http://127.0.0.1:8002")
    parser.add_argument("--lb", default="http://127.0.0.1:8000")
    args = parser.parse_args()

    with httpx.Client(timeout=10) as client:
        for base in (args.api_a, args.api_b, args.lb):
            request(client, "GET", base, "/ready")

        loaded = request(client, "POST", args.lb, "/api/scenarios/A/load")
        incident_id = loaded["incident"]["id"]
        request(client, "POST", args.api_b, f"/api/incidents/{incident_id}/approve", json={"actor": "sre-lead"})

        key = f"r17-smoke-{uuid.uuid4().hex}"
        first = request(
            client,
            "POST",
            args.lb,
            f"/api/incidents/{incident_id}/execute",
            json={"idempotency_key": key, "actor": "sre-lead"},
        )
        replay = request(
            client,
            "POST",
            args.api_b,
            f"/api/incidents/{incident_id}/execute",
            json={"idempotency_key": key, "actor": "sre-lead"},
        )
        if first.get("replayed") or not replay.get("replayed"):
            raise RuntimeError("cross-instance idempotency replay was not preserved")

        verified = request(
            client,
            "POST",
            args.api_b,
            f"/api/incidents/{incident_id}/verify",
            json={"cause_reverted": True, "symptom_cleared": True, "actor": "sre-lead"},
        )
        if not verified["incident"].get("verification_result", {}).get("passed"):
            raise RuntimeError("post-fix verification did not pass in the fixture simulator")
        closed = request(
            client,
            "POST",
            args.lb,
            f"/api/incidents/{incident_id}/close",
            json={"actor": "sre-lead"},
        )
        if closed["incident"]["status"] != "RESOLVED":
            raise RuntimeError("incident did not resolve across API instances")

    print(f"R17 shared-state smoke passed for {incident_id}; one effect, replay recorded.")


if __name__ == "__main__":
    main()
