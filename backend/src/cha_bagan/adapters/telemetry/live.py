"""Live local telemetry adapters (R7/R9): Prometheus, Loki, Tempo HTTP query ports with degraded-mode fallback."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta

import httpx

from cha_bagan.core.domain import LogLine, MetricSeries, TraceSpan, Window, to_utc
from cha_bagan.obs.telemetry import SELF_TELEMETRY


class PrometheusMetrics:
    """MetricsQuery adapter querying a local Prometheus /api/v1/query_range endpoint."""

    def __init__(self, base_url: str = "http://127.0.0.1:9090", timeout: float = 5.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def query(self, name: str, labels: Mapping[str, str], window: Window) -> list[MetricSeries]:
        label_str = ",".join(f'{k}="{v}"' for k, v in labels.items())
        promql = f"{name}{{{label_str}}}" if label_str else name
        try:
            resp = httpx.get(
                f"{self.base_url}/api/v1/query_range",
                params={"query": promql, "start": window.start.isoformat(), "end": window.end.isoformat(), "step": "60s"},
                timeout=self.timeout,
            )
            resp.raise_for_status()
            results = resp.json().get("data", {}).get("result", [])
            out: list[MetricSeries] = []
            for idx, item in enumerate(results, start=1):
                vals = item.get("values") or []
                latest = float(vals[-1][1]) if vals else 0.0
                out.append(
                    MetricSeries(
                        id=f"PROM-{idx:03d}",
                        name=name,
                        labels=dict(item.get("metric") or labels),
                        window_start=to_utc(window.start),
                        window_end=to_utc(window.end),
                        value=latest,
                    )
                )
            return out
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            if "prometheus_unreachable" not in SELF_TELEMETRY.degraded_reasons:
                SELF_TELEMETRY.degraded_reasons.append(f"prometheus_unreachable:{type(exc).__name__}")
            return []


class LokiLogs:
    """LogQuery adapter querying a local Loki /loki/api/v1/query_range endpoint."""

    def __init__(self, base_url: str = "http://127.0.0.1:3100", timeout: float = 5.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def query(self, service: str, window: Window, flags: Sequence[str] | None = None) -> list[LogLine]:
        logql = f'{{service_name="{service}"}}'
        try:
            resp = httpx.get(
                f"{self.base_url}/loki/api/v1/query_range",
                params={"query": logql, "start": window.start.isoformat(), "end": window.end.isoformat()},
                timeout=self.timeout,
            )
            resp.raise_for_status()
            streams = resp.json().get("data", {}).get("result", [])
            lines: list[LogLine] = []
            for stream in streams:
                meta = stream.get("stream") or {}
                for ts_ns, msg in stream.get("values") or []:
                    flag = meta.get("response_flags")
                    if flags is not None and flag not in flags:
                        continue
                    lines.append(
                        LogLine(
                            id="LOKI-" + hashlib.sha256(json.dumps([meta, ts_ns, msg], sort_keys=True).encode()).hexdigest()[:24],
                            timestamp=datetime.fromtimestamp(int(ts_ns) // 1_000_000_000, UTC) + timedelta(microseconds=(int(ts_ns) % 1_000_000_000) // 1000),
                            service=service,
                            level=str(meta.get("level", "INFO")),
                            message=str(msg),
                            trace_id=meta.get("trace_id"),
                            response_flags=flag,
                        )
                    )
            return lines
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            if "loki_unreachable" not in SELF_TELEMETRY.degraded_reasons:
                SELF_TELEMETRY.degraded_reasons.append(f"loki_unreachable:{type(exc).__name__}")
            return []


class TempoTraces:
    """TraceQuery adapter querying a local Tempo /api/search endpoint."""

    def __init__(self, base_url: str = "http://127.0.0.1:3200", timeout: float = 5.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def by_trace(self, trace_id: str) -> list[TraceSpan]:
        return []

    def failing_client_spans(self, window: Window) -> list[TraceSpan]:
        try:
            resp = httpx.get(f"{self.base_url}/api/search", params={"q": "{ status = error }"}, timeout=self.timeout)
            resp.raise_for_status()
            traces = resp.json().get("traces") or []
            return [
                TraceSpan(
                    id=f"TEMPO-{idx:03d}",
                    trace_id=str(t.get("traceID", "")),
                    span_id=f"sp-{idx}",
                    parent_span_id=None,
                    service=str(t.get("rootServiceName", "payments-api")),
                    span_kind="CLIENT",
                    status_code="ERROR",
                    attributes={},
                )
                for idx, t in enumerate(traces, start=1)
            ]
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            if "tempo_unreachable" not in SELF_TELEMETRY.degraded_reasons:
                SELF_TELEMETRY.degraded_reasons.append(f"tempo_unreachable:{type(exc).__name__}")
            return []

    def orphans(self, window: Window) -> list[TraceSpan]:
        return [s for s in self.failing_client_spans(window) if s.parent_span_id is None]
