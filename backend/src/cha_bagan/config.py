"""Configuration loading: YAML files to validated pydantic models, cached with explicit reload."""

from __future__ import annotations

import itertools
import os
import re
from datetime import timedelta
from functools import lru_cache
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from cha_bagan.core.contracts import EXCLUSION_IDS
from cha_bagan.core.slo.burn import parse_window

CONFIG_DIR_ENV = "CHA_BAGAN_CONFIG_DIR"
_P2_CONFIG = Path(__file__).resolve().parents[2] / "config"
_REPO_CONFIG = _P2_CONFIG if _P2_CONFIG.exists() else Path(__file__).resolve().parents[3] / "config"
_MATCH_SPEC: dict[str, dict[str, object]] = {
    "canary-route": {"is_canary": True},
    "mesh-local-rate-limit": {"mesh_rejected": True},
    "retried-attempt": {"attempt_number_gt": 1},
}


class ConfigError(ValueError):
    """Raised for missing, unreadable or invalid configuration."""


def parse_duration(text: str) -> timedelta:
    """Parse a window such as '5m', '1h', '3d' into a timedelta (core owns the grammar)."""
    try:
        return parse_window(text)
    except ValueError as exc:
        raise ConfigError(str(exc)) from exc


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class ExclusionRule(_Strict):
    """One configured exclusion; its match spec must agree with the rule id."""

    id: str
    enabled: bool = True
    match: dict[str, object]

    @field_validator("id")
    @classmethod
    def _known_id(cls, value: str) -> str:
        if value not in EXCLUSION_IDS:
            raise ValueError(f"exclusion id {value!r} not in {EXCLUSION_IDS}")
        return value

    @model_validator(mode="after")
    def _match_matches_id(self) -> ExclusionRule:
        if self.match != _MATCH_SPEC[self.id]:
            raise ValueError(f"match for {self.id!r} must be {_MATCH_SPEC[self.id]}")
        return self


class LadderTier(_Strict):
    """One burn-rate tier: long AND short windows must both reach the factor."""

    tier: int = Field(ge=1)
    long: str
    short: str
    factor: float = Field(gt=0)
    action: Literal["page", "ticket", "notify"] = "page"

    @model_validator(mode="after")
    def _long_longer_than_short(self) -> LadderTier:
        if parse_duration(self.long) <= parse_duration(self.short):
            raise ValueError(f"tier {self.tier}: long window must exceed short window")
        return self


class ServiceSlo(_Strict):
    """Per-service objective and window."""

    edge_path: bool = False
    measured_at: str = "gateway-edge"
    objective: float
    window_days: int = Field(gt=0)
    budgeting_method: Literal["occurrences", "timeslices"] = "occurrences"
    min_requests: int = Field(default=50, ge=1)

    @field_validator("objective")
    @classmethod
    def _open_unit_interval(cls, value: float) -> float:
        if not 0.0 < value < 1.0:
            raise ValueError(f"objective must be in (0, 1), got {value}")
        return value


class SafetyConfig(_Strict):
    """Human-change hold, emergency pattern and self-heal controllers."""

    human_change_hold_minutes: int = Field(default=30, ge=0)
    emergency_pattern: str = r"^EMERGENCY-"
    self_heal_controllers: list[dict[str, object]] = Field(default_factory=list)

    @field_validator("emergency_pattern")
    @classmethod
    def _compiles(cls, value: str) -> str:
        try:
            re.compile(value)
        except re.error as exc:
            raise ValueError(f"emergency_pattern is not a valid regex: {exc}") from exc
        return value


class SloConfig(_Strict):
    """Full SLO configuration: services, exclusions, burn ladder and safety."""

    services: dict[str, ServiceSlo]
    exclusions: list[ExclusionRule]
    burn_rate_ladder: list[LadderTier]
    safety: SafetyConfig = Field(default_factory=SafetyConfig)
    timezone: dict[str, str] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _ladder_strictly_ordered(self) -> SloConfig:
        tiers = self.burn_rate_ladder
        if not tiers:
            raise ValueError("burn_rate_ladder must define at least one tier")
        for prev, cur in itertools.pairwise(tiers):
            if not cur.tier > prev.tier:
                raise ValueError("tiers must be strictly increasing")
            if not parse_duration(cur.long) > parse_duration(prev.long):
                raise ValueError("long windows must be strictly increasing across tiers")
            if not cur.factor < prev.factor:
                raise ValueError("factors must be strictly decreasing across tiers")
        return self

    @model_validator(mode="after")
    def _unique_exclusions(self) -> SloConfig:
        ids = [rule.id for rule in self.exclusions]
        if len(ids) != len(set(ids)):
            raise ValueError("exclusion ids must be unique")
        return self

    def objective_for(self, service: str) -> float:
        """Objective configured for a service; raises ConfigError if unknown."""
        if service not in self.services:
            raise ConfigError(f"no SLO configured for service {service!r}")
        return self.services[service].objective


class AgentConfig(_Strict):
    """Agent reasoning adapter, autonomy, tool allowlist, budgets and approvals."""

    class Reasoning(_Strict):
        adapter: Literal["rules", "llm", "fault"] = "rules"
        llm: dict[str, object] = Field(default_factory=dict)

    class Autonomy(_Strict):
        default: Literal["L0", "L1", "L2", "L3"] = "L1"
        per_action: dict[str, Literal["L0", "L1", "L2", "L3"]] = Field(default_factory=dict)
        kill_switch: bool = False

    class Tools(_Strict):
        read: list[str] = Field(default_factory=list)
        propose: list[str] = Field(default_factory=list)
        write: list[str] = Field(default_factory=list)

    class Budgets(_Strict):
        max_agent_steps: int = Field(ge=1)
        max_tool_calls: int = Field(ge=1)
        max_tokens: int = Field(ge=1)
        max_wall_clock_seconds: int = Field(ge=1)
        max_identical_plans: int = Field(ge=1)
        max_actions_per_hour: int = Field(ge=1)

    class Approvals(_Strict):
        timeout_minutes: int = Field(ge=1)
        on_timeout: Literal["escalate"] = "escalate"

    reasoning: Reasoning = Field(default_factory=Reasoning)
    autonomy: Autonomy = Field(default_factory=Autonomy)
    tools: Tools = Field(default_factory=Tools)
    budgets: Budgets
    approvals: Approvals = Field(default_factory=lambda: AgentConfig.Approvals(timeout_minutes=10))

    def tool_allowed(self, name: str) -> bool:
        """True when the tool appears in any allowlist section."""
        return name in set(self.tools.read) | set(self.tools.propose) | set(self.tools.write)


class ControllerRef(_Strict):
    """A GitOps controller that may own an object (self-heal or not)."""

    name: str
    kind: str
    app: str
    path: str
    self_heal: bool = False


class ServiceEntry(_Strict):
    """One service in the directory."""

    id: str
    owner: str
    edge_path: bool = False
    depends_on: list[str] = Field(default_factory=list)


class ServicesConfig(_Strict):
    """Service directory, edge path and controllers."""

    services: list[ServiceEntry]
    edge_path: list[str | list[str]]
    controllers: list[ControllerRef] = Field(default_factory=list)

    @model_validator(mode="after")
    def _references_resolve(self) -> ServicesConfig:
        known = {svc.id for svc in self.services}
        if len(known) != len(self.services):
            raise ValueError("service ids must be unique")
        for svc in self.services:
            missing = [dep for dep in svc.depends_on if dep not in known]
            if missing:
                raise ValueError(f"{svc.id} depends on unknown services {missing}")
        for stage in self.edge_path:
            for name in [stage] if isinstance(stage, str) else stage:
                if name not in known:
                    raise ValueError(f"edge_path names unknown service {name!r}")
        return self

    def names(self) -> set[str]:
        """All service ids in the directory."""
        return {svc.id for svc in self.services}


def _read_yaml(path: Path) -> dict[str, object]:
    if not path.is_file():
        raise ConfigError(f"config file not found: {path}")
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise ConfigError(f"{path}: invalid YAML: {exc}") from exc
    if not isinstance(data, dict):
        raise ConfigError(f"{path}: top level must be a mapping")
    return data


def _validate(model: type[BaseModel], data: dict[str, object], path: Path) -> BaseModel:
    try:
        return model.model_validate(data)
    except ValueError as exc:  # pydantic ValidationError subclasses ValueError
        raise ConfigError(f"{path}: {exc}") from exc


def load_slo(path: Path | str) -> SloConfig:
    """Load and validate config/slo.yaml."""
    p = Path(path)
    return _validate(SloConfig, _read_yaml(p), p)  # type: ignore[return-value]


def load_agent(path: Path | str) -> AgentConfig:
    """Load and validate config/agent.yaml."""
    p = Path(path)
    return _validate(AgentConfig, _read_yaml(p), p)  # type: ignore[return-value]


def load_services(path: Path | str) -> ServicesConfig:
    """Load and validate config/services.yaml."""
    p = Path(path)
    return _validate(ServicesConfig, _read_yaml(p), p)  # type: ignore[return-value]


class Settings(_Strict):
    """All configuration, cross-validated together."""

    slo: SloConfig
    agent: AgentConfig
    services: ServicesConfig

    @model_validator(mode="after")
    def _slo_services_exist(self) -> Settings:
        known = self.services.names()
        unknown = sorted(set(self.slo.services) - known)
        if unknown:
            raise ValueError(f"slo.yaml configures services missing from services.yaml: {unknown}")
        return self


def repo_root() -> Path:
    """Project root: the backend directory when it holds fixtures and config, else its parent."""
    backend = Path(__file__).resolve().parents[2]
    if (backend / "fixtures").exists() and (backend / "config").exists():
        return backend
    return backend.parent


def database_path() -> str:
    """Single source of truth for the SQLite file used by both the API and the worker.

    Precedence: CHA_BAGAN_DB, then a sqlite:/// DATABASE_URL, then a Vercel scratch path, then the repo default.
    """
    if os.getenv("CHA_BAGAN_DB"):
        return os.environ["CHA_BAGAN_DB"]
    url = os.getenv("DATABASE_URL")
    if url and url.startswith("sqlite:///"):
        raw = Path(url.removeprefix("sqlite:///"))
        return str(raw if raw.is_absolute() else repo_root() / raw)
    if os.getenv("VERCEL"):
        return "/tmp/cha_bagan.db"
    return str(repo_root() / "cha_bagan.db")


def config_dir() -> Path:
    """Config directory: $CHA_BAGAN_CONFIG_DIR, else ./config if present, else the repo config."""
    override = os.environ.get(CONFIG_DIR_ENV)
    if override:
        return Path(override)
    local = Path.cwd() / "config"
    return local if local.is_dir() else _REPO_CONFIG


def load_settings(directory: Path | str) -> Settings:
    """Load slo.yaml, agent.yaml and services.yaml from a directory."""
    base = Path(directory)
    return Settings(
        slo=load_slo(base / "slo.yaml"),
        agent=load_agent(base / "agent.yaml"),
        services=load_services(base / "services.yaml"),
    )


@lru_cache(maxsize=1)
def settings() -> Settings:
    """Cached settings for the configured directory."""
    return load_settings(config_dir())


def reload_config() -> None:
    """Drop cached settings so the next settings() call re-reads YAML (live recompute)."""
    settings.cache_clear()
