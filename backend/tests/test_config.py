"""Config loading: the three YAML files load, validate, and recompute on reload."""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest

from cha_bagan.config import (
    CONFIG_DIR_ENV,
    ConfigError,
    load_agent,
    load_services,
    load_settings,
    load_slo,
    reload_config,
    settings,
)

REPO_CONFIG = Path(__file__).resolve().parents[2] / "config"


@pytest.fixture(autouse=True)
def _fresh_cache() -> object:
    reload_config()
    yield
    reload_config()


def _copy_config(tmp_path: Path) -> Path:
    dest = tmp_path / "config"
    shutil.copytree(REPO_CONFIG, dest)
    return dest


def test_loads_all_three_files() -> None:
    slo = load_slo(REPO_CONFIG / "slo.yaml")
    agent = load_agent(REPO_CONFIG / "agent.yaml")
    services = load_services(REPO_CONFIG / "services.yaml")
    assert set(slo.services) == {"payments-api", "ledger-service", "kyc-service", "fx-rates-service"}
    assert slo.objective_for("payments-api") == 0.999
    assert [t.tier for t in slo.burn_rate_ladder] == [1, 2, 3, 4]
    assert [t.factor for t in slo.burn_rate_ladder] == [14.4, 6, 3, 1]
    assert agent.reasoning.adapter == "rules"
    assert agent.autonomy.kill_switch is False
    assert agent.budgets.max_agent_steps == 12
    assert agent.budgets.max_identical_plans == 2
    assert agent.approvals.timeout_minutes == 10
    assert agent.tool_allowed("query_metrics") and not agent.tool_allowed("kubectl_delete")
    assert len(services.services) == 8
    assert services.edge_path[0] == "gateway-edge"
    assert services.edge_path[2] == ["ledger-service", "kyc-service", "fx-rates-service"]


def test_settings_cross_validates_repo_config() -> None:
    s = load_settings(REPO_CONFIG)
    assert s.services.names() >= set(s.slo.services)


def test_objective_change_recomputes_after_reload(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    cfg = _copy_config(tmp_path)
    slo_file = cfg / "slo.yaml"
    slo_file.write_text(
        slo_file.read_text(encoding="utf-8").replace("objective: 0.999", "objective: 0.99", 1),
        encoding="utf-8",
    )
    monkeypatch.setenv(CONFIG_DIR_ENV, str(cfg))
    reload_config()
    assert settings().slo.objective_for("payments-api") == 0.99


def test_missing_file_raises_clear_error(tmp_path: Path) -> None:
    with pytest.raises(ConfigError, match="config file not found"):
        load_slo(tmp_path / "slo.yaml")


def test_objective_must_be_open_unit_interval(tmp_path: Path) -> None:
    cfg = _copy_config(tmp_path)
    text = (cfg / "slo.yaml").read_text(encoding="utf-8").replace("objective: 0.999", "objective: 1.0", 1)
    (cfg / "slo.yaml").write_text(text, encoding="utf-8")
    with pytest.raises(ConfigError, match=r"objective must be in \(0, 1\)"):
        load_slo(cfg / "slo.yaml")


def test_tiers_must_be_strictly_ordered(tmp_path: Path) -> None:
    cfg = _copy_config(tmp_path)
    text = (cfg / "slo.yaml").read_text(encoding="utf-8").replace("factor: 6,", "factor: 20,", 1)
    (cfg / "slo.yaml").write_text(text, encoding="utf-8")
    with pytest.raises(ConfigError, match="factors must be strictly decreasing"):
        load_slo(cfg / "slo.yaml")


def test_unknown_exclusion_id_rejected(tmp_path: Path) -> None:
    cfg = _copy_config(tmp_path)
    text = (cfg / "slo.yaml").read_text(encoding="utf-8").replace("id: canary-route", "id: canary-typo", 1)
    (cfg / "slo.yaml").write_text(text, encoding="utf-8")
    with pytest.raises(ConfigError, match="not in"):
        load_slo(cfg / "slo.yaml")


def test_slo_service_missing_from_directory_rejected(tmp_path: Path) -> None:
    cfg = _copy_config(tmp_path)
    text = (cfg / "slo.yaml").read_text(encoding="utf-8").replace("  fx-rates-service:", "  fx-rates-svc:", 1)
    (cfg / "slo.yaml").write_text(text, encoding="utf-8")
    with pytest.raises(ValueError, match="missing from services.yaml"):
        load_settings(cfg)
