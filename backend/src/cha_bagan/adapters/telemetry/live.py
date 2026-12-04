"""Live local telemetry adapters (R7/R9): Prometheus, Loki, Tempo HTTP query ports with degraded-mode fallback."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from urllib.parse import quote

import httpx

from cha_bagan.core.domain import LogLine, MetricSeries, TraceSpan, Window, to_utc
from cha_bagan.obs.telemetry import SELF_TELEMETRY

MAX_TRACE_LOOKUPS = 20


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
            for item in results:
                vals = item.get("values") or []
                latest = float(vals[-1][1]) if vals else 0.0
                result_labels = dict(item.get("metric") or labels)
                digest = hashlib.sha256(
                    json.dumps([name, result_labels], sort_keys=True).encode()
                ).hexdigest()[:20]
                out.append(
                    MetricSeries(
                        id=f"PROM-{digest}",
                        name=name,
                        labels=result_labels,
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
        self._trace_cache: dict[str, list[TraceSpan]] = {}

    def by_trace(self, trace_id: str) -> list[TraceSpan]:
        """Fetch and normalize all spans for one trace from Tempo's trace-by-ID API."""
        if trace_id in self._trace_cache:
            return list(self._trace_cache[trace_id])

        def attrs(value: object) -> dict[str, object]:
            if isinstance(value, Mapping):
                return dict(value)
            if not isinstance(value, list):
                return {}
            result: dict[str, object] = {}
            for item in value:
                if not isinstance(item, Mapping):
                    continue
                raw = item.get("value")
                if isinstance(raw, Mapping):
                    raw = next(
                        (raw[k] for k in ("stringValue", "intValue", "boolValue", "doubleValue") if k in raw),
                        "",
                    )
                result[str(item.get("key", ""))] = raw
            return result

        try:
            resp = httpx.get(
                f"{self.base_url}/api/traces/{quote(trace_id, safe='')}",
                timeout=self.timeout,
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, Mapping):
                raise TypeError("Tempo trace response must be a JSON object")
            batches = payload.get("batches") or payload.get("resourceSpans") or []
            if not isinstance(batches, list):
                raise TypeError("Tempo trace response has an invalid batch list")
            spans: list[TraceSpan] = []
            for batch in batches:
                if not isinstance(batch, Mapping):
                    continue
                resource = attrs(batch.get("resource") or {})
                service = str(resource.get("service.name") or "unknown")
                scopes = batch.get("scopeSpans") or batch.get("instrumentationLibrarySpans") or []
                if not scopes and batch.get("spans"):
                    scopes = [{"spans": batch["spans"]}]
                if not isinstance(scopes, list):
                    continue
                for scope in scopes:
                    if not isinstance(scope, Mapping):
                        continue
                    batch_spans = scope.get("spans") or []
                    if not isinstance(batch_spans, list):
                        continue
                    for idx, span in enumerate(batch_spans, start=1):
                        if not isinstance(span, Mapping):
                            continue
                        tid = str(span.get("traceId") or trace_id)
                        if tid != trace_id:
                            continue
                        span_id = str(span.get("spanId") or f"span-{idx}")
                        kind_raw = span.get("kind", 2)
                        try:
                            kind_value = int(kind_raw)
                        except (TypeError, ValueError):
                            kind_value = {"CLIENT": 3, "SERVER": 2, "INTERNAL": 1}.get(
                                str(kind_raw).upper().removeprefix("SPAN_KIND_"), 1
                            )
                        kind = {2: "SERVER", 3: "CLIENT"}.get(kind_value, "INTERNAL")
                        attributes = attrs(span.get("attributes") or {})
                        status = span.get("status") or {}
                        status_code = status.get("code") if isinstance(status, Mapping) else status
                        http_status = attributes.get("http.response.status_code", attributes.get("http.status_code", 0))
                        try:
                            http_error = int(http_status) >= 500
                        except (TypeError, ValueError):
                            http_error = False
                        status_text = str(status_code).upper()
                        is_error = status_code == 2 or status_text in {"ERROR", "STATUS_CODE_ERROR"} or http_error
                        spans.append(
                            TraceSpan(
                                id=f"TEMPO-{tid}-{span_id}",
                                trace_id=tid,
                                span_id=span_id,
                                parent_span_id=str(span["parentSpanId"]) if span.get("parentSpanId") else None,
                                service=str(attributes.get("service.name") or service),
                                span_kind=kind,
                                status_code="ERROR" if is_error else "OK",
                                attributes=attributes,
                            )
                        )
            self._trace_cache[trace_id] = spans
            return list(spans)
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            self._trace_cache[trace_id] = []
            reason = f"tempo_unreachable:{type(exc).__name__}"
            if reason not in SELF_TELEMETRY.degraded_reasons:
                SELF_TELEMETRY.degraded_reasons.append(reason)
            return []

    def failing_client_spans(self, window: Window) -> list[TraceSpan]:
        try:
            resp = httpx.get(
                f"{self.base_url}/api/search",
                params={
                    "q": "{ status = error }",
                    "start": int(window.start.timestamp()),
                    "end": int(window.end.timestamp()),
                    "limit": MAX_TRACE_LOOKUPS,
                },
                timeout=self.timeout,
            )
            resp.raise_for_status()
            traces = resp.json().get("traces") or []
            if len(traces) > MAX_TRACE_LOOKUPS:
                SELF_TELEMETRY.degraded_reasons.append(
                    f"tempo_trace_query_limit:{len(traces)}>{MAX_TRACE_LOOKUPS}"
                )
            trace_ids = sorted({str(trace.get("traceID", "")) for trace in traces if trace.get("traceID")})
            return [
                span
                for trace_id in trace_ids[:MAX_TRACE_LOOKUPS]
                for span in self.by_trace(trace_id)
                if span.span_kind == "CLIENT" and span.status_code == "ERROR"
            ]
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            if "tempo_unreachable" not in SELF_TELEMETRY.degraded_reasons:
                SELF_TELEMETRY.degraded_reasons.append(f"tempo_unreachable:{type(exc).__name__}")
            return []

    def orphans(self, window: Window) -> list[TraceSpan]:
        return [s for s in self.failing_client_spans(window) if s.parent_span_id is None]
