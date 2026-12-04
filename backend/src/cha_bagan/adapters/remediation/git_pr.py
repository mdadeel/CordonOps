"""Git PR Saga remediation adapter (R11): compensable steps for GitOps-safe rollback."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any


@dataclass
class SagaStepResult:
    step: str
    status: str
    detail: dict[str, Any] = field(default_factory=dict)


class GitPRSagaRemediation:
    """Executes GitOps-safe remediation as a compensable Saga (open PR -> approve/CI -> sync -> verify)."""

    def __init__(self, *, repo: str = "infra/mesh") -> None:
        self.repo = repo
        self.applied_prs: list[dict[str, Any]] = []
        self.compensations: list[dict[str, Any]] = []

    def execute_saga(
        self,
        *,
        target: str,
        field_name: str,
        previous_value: str,
        current_value: str,
        actor: str,
        fail_at_step: str | None = None,
    ) -> dict[str, Any]:
        """Simulate Saga steps only; this does not perform Git, approval, CI or sync."""
        pr_id = f"PR-{uuid.uuid4().hex[:6].upper()}"
        completed: list[str] = []
        steps: list[dict[str, Any]] = []

        saga_plan = [
            ("open_revert_pr", {"pr_id": pr_id, "repo": self.repo, "target": target, "revert_to": previous_value}),
            ("await_approval_ci", {"pr_id": pr_id, "approved_by": actor, "ci": "passed"}),
            ("sync_confirmed", {"controller": "argocd", "revision": pr_id, "sync_window": "ok"}),
        ]

        for step_name, payload in saga_plan:
            if fail_at_step == step_name:
                comp_log: list[str] = []
                for done_step in reversed(completed):
                    if done_step == "open_revert_pr":
                        comp_log.append(f"close_pr:{pr_id}")
                    elif done_step == "sync_confirmed":
                        comp_log.append(f"reapply_previous:{current_value}")
                self.compensations.append({"pr_id": pr_id, "failed_step": step_name, "compensated": comp_log})
                return {
                    "ok": False,
                    "adapter": "git_pr_saga",
                    "simulation_only": True,
                    "pr_id": pr_id,
                    "failed_step": step_name,
                    "steps": steps,
                    "compensated": comp_log,
                }
            completed.append(step_name)
            steps.append({"step": step_name, "status": "completed", **payload})

        record = {"ok": True, "simulation_only": True, "adapter": "git_pr_saga", "pr_id": pr_id, "steps": steps, "compensated": []}
        self.applied_prs.append(record)
        return record
