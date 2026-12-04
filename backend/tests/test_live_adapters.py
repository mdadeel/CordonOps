"""Tests for R7/R9 live telemetry adapters (Prometheus, Loki, Tempo) and degraded-mode handling."""

from __future__ import annotations

from datetime import UTC, datetime

import httpx
import respx

from cha_bagan.adapters.telemetry.live import LokiLogs, PrometheusMetrics, TempoTraces
from cha_bagan.core.domain import Window
from cha_bagan.obs.telemetry import SELF_TELEMETRY


@respx.mock
def test_live_adapters_query_and_degraded_mode() -> None:
    win = Window(datetime(2026, 12, 3, 2, 0, tzinfo=UTC), datetime(2026, 12, 3, 2, 5, tzinfo=UTC))

    respx.get("http://127.0.0.1:9090/api/v1/query_range").mock(
        return_value=httpx.Response(
            200,
            json={"data": {"result": [{"metric": {"destination_service": "payments-api"}, "values": [[1, "4260"]]}]}},
        )
    )
    prom = PrometheusMetrics()
    series = prom.query("istio_requests_total", {"destination_service": "payments-api"}, win)
    assert len(series) == 1
    assert series[0].value == 4260.0

    # Simulate Loki unreachable -> enters degraded mode without crashing
    SELF_TELEMETRY.degraded_reasons.clear()
    respx.get("http://127.0.0.1:3100/loki/api/v1/query_range").mock(side_effect=httpx.ConnectError("down"))
    loki = LokiLogs()
    assert loki.query("payments-api", win) == []
    assert any("loki_unreachable" in r for r in SELF_TELEMETRY.degraded_reasons)

    respx.get("http://127.0.0.1:3200/api/search").mock(
        return_value=httpx.Response(200, json={"traces": [{"traceID": "t-1", "rootServiceName": "payments-api"}]})
    )
    respx.get("http://127.0.0.1:3200/api/traces/t-1").mock(
        return_value=httpx.Response(
            200,
            json={
                "batches": [
                    {
                        "resource": {"service.name": "payments-api"},
                        "scopeSpans": [
                            {
                                "spans": [
                                    {
                                        "traceId": "t-1",
                                        "spanId": "span-1",
                                        "kind": 3,
                                        "status": {"code": 2},
                                    }
                                ]
                            }
                        ],
                    }
                ]
            },
        ),
    )
    tempo = TempoTraces()
    assert len(tempo.failing_client_spans(win)) == 1


@respx.mock
def test_tempo_by_trace_normalizes_otlp_spans() -> None:
    trace_id = "trace-1"
    respx.get(f"http://127.0.0.1:3200/api/traces/{trace_id}").mock(
        return_value=httpx.Response(
            200,
            json={
                "batches": [
                    {
                        "resource": {"service.name": "ledger-service"},
                        "scopeSpans": [
                            {
                                "spans": [
                                    {
                                        "traceId": trace_id,
                                        "spanId": "client-1",
                                        "parentSpanId": "server-1",
                                        "kind": 3,
                                        "status": {"code": 2},
                                        "attributes": [
                                            {
                                                "key": "http.response.status_code",
                                                "value": {"intValue": 503},
                                            }
                                        ],
                                    }
                                ]
                            }
                        ],
                    }
                ]
            },
        )
    )

    spans = TempoTraces().by_trace(trace_id)

    assert len(spans) == 1
    assert spans[0].trace_id == trace_id
    assert spans[0].span_id == "client-1"
    assert spans[0].parent_span_id == "server-1"
    assert spans[0].service == "ledger-service"
    assert spans[0].span_kind == "CLIENT"
    assert spans[0].status_code == "ERROR"
    assert spans[0].attributes["http.response.status_code"] == 503


@respx.mock
def test_tempo_by_trace_marks_unavailable_trace_store_degraded() -> None:
    SELF_TELEMETRY.degraded_reasons.clear()
    respx.get("http://127.0.0.1:3200/api/traces/missing").mock(
        side_effect=httpx.ConnectError("down")
    )

    assert TempoTraces().by_trace("missing") == []
    assert any("tempo_unreachable" in reason for reason in SELF_TELEMETRY.degraded_reasons)


@respx.mock
def test_loki_preserves_timestamps_and_distinct_log_ids() -> None:
    win = Window(datetime(2026, 12, 3, 2, 0, tzinfo=UTC), datetime(2026, 12, 3, 2, 5, tzinfo=UTC))
    ns = int(datetime(2026, 12, 3, 2, 1, tzinfo=UTC).timestamp()) * 1_000_000_000
    respx.get("http://127.0.0.1:3100/loki/api/v1/query_range").mock(
        return_value=httpx.Response(200, json={"data": {"result": [
            {"stream": {"level": "ERROR"}, "values": [[str(ns), "first"], [str(ns + 1_000_000_000), "second"]]}
        ]}})
    )
    logs = LokiLogs().query("payments-api", win)
    assert len(logs) == 2
    assert logs[0].timestamp == datetime(2026, 12, 3, 2, 1, tzinfo=UTC)
    assert logs[1].timestamp == datetime(2026, 12, 3, 2, 1, 1, tzinfo=UTC)
    assert logs[0].id != logs[1].id
