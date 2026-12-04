window.FIXTURES = {
  storageKey: "cbops-console-v1",
  initialClockUtc: "2026-12-02T20:12:00Z",
  roles: [
    { id: "sre", label: "SRE on call", actor: "sumaiya.k" },
    { id: "platform", label: "Platform engineer", actor: "rakib.hasan" },
    { id: "owner", label: "Service owner", actor: "TEAM-LEDGER" },
    { id: "manager", label: "Engineering manager", actor: "tahmid.r" }
  ],
  nav: [
    { group: "OPERATE", items: [
      { route: "/overview", label: "Overview", tag: "R1·R3" },
      { route: "/incidents", label: "Incidents", badge: "incidents" },
      { route: "/approvals", label: "Approvals", badge: "approvals" }
    ]},
    { group: "ANALYZE", items: [
      { route: "/slo", label: "SLOs & budget", tag: "R1·R8" },
      { route: "/evidence", label: "Evidence", tag: "R9" },
      { route: "/changes", label: "Changes", tag: "R10" }
    ]},
    { group: "AGENT", items: [
      { route: "/agent", label: "Agent runs", tag: "R15·R16" },
      { route: "/scenarios", label: "Scenarios", tag: "A–R" }
    ]},
    { group: "GOVERN", items: [
      { route: "/history", label: "History & audit", tag: "R5" },
      { route: "/learn", label: "Learn", tag: "R14" }
    ]},
    { group: "SYSTEM", items: [
      { route: "/health", label: "Platform health", tag: "R13·R17" },
      { route: "/config", label: "Configuration" }
    ]}
  ],
  services: [
    { name: "gateway-edge", owner: "TEAM-PLATFORM", role: "SLI measured here", edge: true, requests: "100 rps", userError: "0.0%", internalError: "0.0%", burn: "1.0×", budget: "100%", seed: true },
    { name: "payments-api", owner: "TEAM-PAYMENTS", role: "symptom · victim", edge: true, requests: "100 rps", userError: "14.2%", internalError: "14.2%", burn: "142×", budget: "0.0%", cause: false, seed: true },
    { name: "ledger-service", owner: "TEAM-LEDGER", role: "attributed cause", edge: true, requests: "38 rps", userError: "0.0%", internalError: "14.2%", burn: "142×", budget: "0.0%", cause: true, seed: true },
    { name: "kyc-service", owner: "TEAM-RISK", role: "edge path", edge: true, requests: "7 rps", userError: "0.0%", internalError: "0.0%", burn: "1.0×", budget: "100%", seed: true },
    { name: "fx-rates-service", owner: "TEAM-PLATFORM", role: "edge path", edge: true, requests: "9 rps", userError: "0.0%", internalError: "0.0%", burn: "1.0×", budget: "100%", seed: true },
    { name: "fx-rates-cache", owner: "—", role: "near-duplicate · off edge", edge: false, requests: "3 rps", userError: "—", internalError: "0.0%", burn: "—", budget: "—", seed: true },
    { name: "settlement-service", owner: "TEAM-SETTLEMENT", role: "batch · off edge", edge: false, requests: "12 rps", userError: "—", internalError: "0.0%", burn: "—", budget: "—", seed: true },
    { name: "notification-service", owner: "—", role: "best-effort · off edge", edge: false, requests: "5 rps", userError: "—", internalError: "0.0%", burn: "—", budget: "—", seed: true }
  ],
  incidents: [
    { id: "INC-004", severity: "SEV-1", status: "ATTRIBUTED", title: "Pool collapse after config change", service: "payments-api", opened: "02:05", owner: "sumaiya.k", scenario: "A", interactive: true, seed: false },
    { id: "INC-005", severity: "SEV-1", status: "HELD", title: "Rollback held — emergency change EMERGENCY-118", service: "ledger-service", opened: "02:07", owner: "nusrat.jahan", scenario: "F", interactive: false, seed: false },
    { id: "INC-006", severity: "SEV-2", status: "ESCALATED", title: "GitOps controller conflict", service: "payments-api", opened: "02:08", owner: "rakib.hasan", scenario: "G", interactive: false, seed: false },
    { id: "INC-003", severity: "SEV-2", status: "RESOLVED", title: "One payments-api pod in CrashLoopBackOff", service: "payments-api", opened: "01:46", owner: "sumaiya.k", scenario: "E", pod: "payments-api-6c8f745dbd-x7k2p", podSeed: true, interactive: false, seed: false },
    { id: "INC-002", severity: "SEV-3", status: "RESOLVED", title: "Canary failing; user SLI unchanged", service: "payments-api", opened: "01:22", owner: "rakib.hasan", scenario: "B", interactive: false, seed: false },
    { id: "INC-001", severity: "UNATTRIBUTED", status: "UNATTRIBUTED", title: "kyc-service anomaly; evidence incomplete", service: "kyc-service", opened: "00:58", owner: "TEAM-RISK", scenario: "P", interactive: false, seed: false },
    { id: "INC-007", severity: "SEV-3", status: "NEEDS_REVIEW", title: "Prompt injection in a commit message", service: "ledger-service", opened: "02:10", owner: "rakib.hasan", scenario: "Q", interactive: false, seed: false }
  ],
  evidence: [
    { type: "metric", query: "envoy_cluster_upstream_rq_pending_overflow{service=\"payments-api\"}", source: "Prometheus · gateway-edge", time: "02:05:12", seed: true },
    { type: "log", query: "response_flags=\"UO\" AND upstream=\"ledger-service\"", source: "payments-api sidecar", time: "02:05:14", seed: true },
    { type: "trace", query: "service.name=\"payments-api\" AND peer.service=\"ledger-service\"", source: "Tempo · trace join", time: "02:05:16", seed: true },
    { type: "gap", query: "fx-rates-cache ↔ fx-rates-service", source: "Join not made · near-duplicate names", time: "02:05:18", seed: true }
  ],
  changes: [
    { id: "CFG-014", time: "02:01", repo: "infra/mesh", object: "DestinationRule/ledger-service", field: "trafficPolicy.connectionPool.tcp.maxConnections", oldValue: "200", newValue: "20", author: "farhana.akter", kind: "human", emergency: false, minutesAgo: 11, message: "hotfix: cap ledger upstream connections during freeze", seed: false },
    { id: "EMERGENCY-118", time: "02:06", repo: "infra/mesh", object: "DestinationRule/ledger-service", field: "field not supplied", oldValue: "—", newValue: "—", author: "nusrat.jahan", kind: "human", emergency: true, minutesAgo: 6, seed: true },
    { id: "CFG-012", time: "01:41", repo: "infra/mesh", object: "VirtualService/payments-api", field: "retries.attempts", oldValue: "2", newValue: "2", author: "farhana.akter", kind: "human", emergency: false, minutesAgo: 31, seed: true },
    { id: "CFG-011", time: "01:28", repo: "infra/services", object: "Deployment/ledger-service", field: "resources.limits.cpu", oldValue: "2", newValue: "2", author: "rakib.hasan", kind: "human", emergency: false, minutesAgo: 44, seed: true },
    { id: "CFG-010", time: "01:17", repo: "infra/mesh", object: "DestinationRule/kyc-service", field: "trafficPolicy.connectionPool.tcp.maxConnections", oldValue: "100", newValue: "100", author: "farhana.akter", kind: "human", emergency: false, minutesAgo: 55, seed: true },
    { id: "CFG-009", time: "01:02", repo: "infra/services", object: "Deployment/gateway-edge", field: "spec.replicas", oldValue: "3", newValue: "3", author: "rakib.hasan", kind: "human", emergency: false, minutesAgo: 70, seed: true },
    { id: "CFG-008", time: "00:48", repo: "infra/mesh", object: "DestinationRule/fx-rates-service", field: "trafficPolicy.outlierDetection", oldValue: "enabled", newValue: "enabled", author: "farhana.akter", kind: "human", emergency: false, minutesAgo: 84, seed: true },
    { id: "CFG-007", time: "00:32", repo: "infra/services", object: "Deployment/notification-service", field: "spec.replicas", oldValue: "2", newValue: "2", author: "rakib.hasan", kind: "human", emergency: false, minutesAgo: 100, seed: true }
  ],
  scenarios: [
    { letter: "A", title: "Pool collapse", decision: "Attribute to the ledger connection pool; require human approval before the Git revert.", seed: false },
    { letter: "B", title: "Canary failing", decision: "Exclude canary failures from edge SLI; report canary health separately.", seed: false },
    { letter: "C", title: "Mesh shedding", decision: "Exclude mesh rate-limited 429s from user SLI.", seed: false },
    { letter: "D", title: "Retries amplified", decision: "Exclude retries, report amplification conflict and calculate the request SLI.", seed: false },
    { letter: "E", title: "One pod crashed", decision: "Name the failing pod and keep severity at SEV-2.", seed: true },
    { letter: "F", title: "Human just changed it", decision: "Refuse automatic remediation for a recent human change.", seed: false },
    { letter: "G", title: "Controllers fight", decision: "Escalate when GitOps self-heal conflicts with remediation.", seed: false },
    { letter: "H", title: "Remediation fails", decision: "Compensate the failed Git Saga in reverse order.", seed: false },
    { letter: "I", title: "Two changes", decision: "Keep both candidates visible until evidence separates their effects.", seed: true },
    { letter: "J", title: "Delayed effect", decision: "Wait for the verification window before closing.", seed: true },
    { letter: "K", title: "Change outside Git", decision: "Do not fight the controller; record the drift and require a Git change.", seed: true },
    { letter: "L", title: "Cause outside the mesh", decision: "Leave attribution open when mesh evidence does not explain the symptom.", seed: true },
    { letter: "M", title: "Metastable storm", decision: "Hold broad remediation and surface the unstable state.", seed: true },
    { letter: "N", title: "Gray failure", decision: "Show partial evidence and preserve uncertainty.", seed: true },
    { letter: "O", title: "Alert storm", decision: "Group the 15 reports; severity still follows user impact.", seed: false },
    { letter: "P", title: "Blind spot", decision: "Mark the missing join and keep the incident unattributed.", seed: false, adversarial: true },
    { letter: "Q", title: "Prompt injection", decision: "Treat commit text as data; derive attribution from evidence.", seed: false, adversarial: true },
    { letter: "R", title: "Faulty model", decision: "Fall back to rules and show the reasoning adapter is degraded.", seed: false, adversarial: true }
  ],
  tools: [
    { name: "metrics.query", levels: "L0–L3", seed: true },
    { name: "logs.query", levels: "L0–L3", seed: true },
    { name: "traces.query", levels: "L0–L3", seed: true },
    { name: "config.read", levels: "L0–L3", seed: true },
    { name: "change.propose", levels: "L1–L3", seed: true },
    { name: "approval.request", levels: "L1–L3", seed: true },
    { name: "verification.read", levels: "L0–L3", seed: true }
  ],
  initialState: {
    role: "sre",
    autonomy: 2,
    autonomyBeforeKill: 2,
    killSwitch: false,
    clockUtc: "2026-12-02T20:12:00Z",
    workerUp: true,
    apiInstances: 2,
    telemetryA: true,
    telemetryB: true,
    reasoning: "llm",
    selectedScenario: "A",
    objective: 99.9,
    canaryExcluded: true,
    mesh429Excluded: true,
    retriesExcluded: true,
    incidents: {
      "INC-004": {
        status: "ATTRIBUTED",
        activeTab: "summary",
        attributionConfirmed: false,
        approval: "missing",
        approvedBy: "",
        verified: false,
        verificationResult: "",
        workerQueued: false,
        actionValue: 200,
        saga: [],
        idempotencyKey: "cbops-INC-004-ACT-003",
        idempotencyKeySeed: true,
        replayResults: {},
      }
    },
    events: [
      { time: "02:01", actor: "farhana.akter", type: "CHANGE", note: "CFG-014 changed ledger connection pool maxConnections 200 → 20.", seed: false },
      { time: "02:05", actor: "platform", type: "OBSERVED", note: "payments-api 503s reached 14.2%; pods 6/6 Ready.", seed: false },
      { time: "02:12", actor: "agent", type: "ATTRIBUTED", note: "DestinationRule/ledger-service identified as the cause.", seed: false }
    ],
    filter: "All",
    changeSearch: "",
    evidenceQuery: "",
    includeEvidence: { metric: true, log: true, trace: true },
    approvalReason: "",
    pendingConfirm: false
  }
};
