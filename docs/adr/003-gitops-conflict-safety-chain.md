# ADR-003: GitOps-Safe Remediation via Safety Chain & Compensable Saga

- **Status:** Accepted
- **Decision:** Gate every remediation action through the Chain of Responsibility (`human_recency -> emergency -> self_heal -> sync_window -> idempotency -> blast_radius -> autonomy -> approval`). When `self_heal` is active on a target path, refuse out-of-band execution with `409 CONTROLLER_CONFLICT` and route remediations through `GitPRSagaRemediation` (`open_revert_pr -> await_approval_ci -> sync_confirmed`) with reverse compensations on failure.
- **Consequences:** Prevents 30-second Argo CD / Flux flap loops and protects recent `EMERGENCY-` human commits.
