"""Static contracts for the optional local R7/R9 telemetry stack."""

from __future__ import annotations

from pathlib import Path

import yaml

APP_ROOT = Path(__file__).resolve().parents[2]
DEPLOY = APP_ROOT / "deploy"


def test_local_collector_has_required_receivers_processors_and_backends() -> None:
    collector = yaml.safe_load((DEPLOY / "otel-collector.yaml").read_text(encoding="utf-8"))
    compose = yaml.safe_load((DEPLOY / "telemetry-compose.yml").read_text(encoding="utf-8"))

    assert {"otlp", "prometheus"} <= collector["receivers"].keys()
    assert "health_check" in collector["extensions"]
    assert "health_check" in collector["service"]["extensions"]
    assert "127.0.0.1:13133:13133" in compose["services"]["otel-collector"]["ports"]
    assert {"memory_limiter", "resource", "transform", "tail_sampling", "batch"} <= collector[
        "processors"
    ].keys()
    assert {"otlp/tempo", "otlphttp/loki", "prometheus"} <= collector["exporters"].keys()
    assert {"traces", "logs", "metrics"} <= collector["service"]["pipelines"].keys()
    assert {"otel-collector", "prometheus", "loki", "tempo"} <= compose["services"].keys()


def test_split_tail_sampler_override_and_outage_injector_exist() -> None:
    fault_compose = yaml.safe_load((DEPLOY / "telemetry-faults-compose.yml").read_text(encoding="utf-8"))

    assert "otel-collector-b" in fault_compose["services"]
    assert "127.0.0.1:14318:4318" in fault_compose["services"]["otel-collector-b"]["ports"]
    assert (APP_ROOT / "tools" / "collector-outage.ps1").is_file()
    assert (APP_ROOT / "tools" / "replay_otlp.py").is_file()


def test_collector_scrapes_local_platform_metrics() -> None:
    collector = yaml.safe_load((DEPLOY / "otel-collector.yaml").read_text(encoding="utf-8"))
    scrape_configs = collector["receivers"]["prometheus"]["config"]["scrape_configs"]

    assert any(
        scrape.get("metrics_path") == "/metrics"
        and any("host.docker.internal:8001" in target for group in scrape.get("static_configs", []) for target in group.get("targets", []))
        for scrape in scrape_configs
    )
