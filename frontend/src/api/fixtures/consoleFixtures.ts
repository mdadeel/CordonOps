export const ROLES = [
  { id: 'sre', label: 'SRE on call', actor: 'sumaiya.k' },
  { id: 'platform', label: 'Platform engineer', actor: 'rakib.hasan' },
  { id: 'owner', label: 'Service owner', actor: 'TEAM-LEDGER' },
  { id: 'manager', label: 'Engineering manager', actor: 'tahmid.r' },
] as const

export const SERVICES = [
  { name: 'gateway-edge', owner: 'TEAM-PLATFORM', role: 'SLI measured here', requests: '100 rps', userError: '0.0%', internalError: '0.0%', burn: '1.0×', budget: '100%' },
  { name: 'payments-api', owner: 'TEAM-PAYMENTS', role: 'symptom · victim', requests: '100 rps', userError: '14.2%', internalError: '14.2%', burn: '142×', budget: '0.0%' },
  { name: 'ledger-service', owner: 'TEAM-LEDGER', role: 'attributed cause', requests: '38 rps', userError: '0.0%', internalError: '14.2%', burn: '142×', budget: '0.0%' },
  { name: 'kyc-service', owner: 'TEAM-RISK', role: 'edge path', requests: '7 rps', userError: '0.0%', internalError: '0.0%', burn: '1.0×', budget: '100%' },
  { name: 'fx-rates-service', owner: 'TEAM-PLATFORM', role: 'edge path', requests: '9 rps', userError: '0.0%', internalError: '0.0%', burn: '1.0×', budget: '100%' },
  { name: 'fx-rates-cache', owner: '—', role: 'near-duplicate · off edge', requests: '3 rps', userError: '—', internalError: '0.0%', burn: '—', budget: '—', seed: true },
  { name: 'settlement-service', owner: 'TEAM-SETTLEMENT', role: 'batch · off edge', requests: '12 rps', userError: '—', internalError: '0.0%', burn: '—', budget: '—', seed: true },
  { name: 'notification-service', owner: '—', role: 'best-effort · off edge', requests: '5 rps', userError: '—', internalError: '0.0%', burn: '—', budget: '—', seed: true },
]

export const EVIDENCE = [
  { type: 'metric', query: 'envoy_cluster_upstream_rq_pending_overflow{service="payments-api"}', source: 'Prometheus · gateway-edge', time: '02:05:12' },
  { type: 'log', query: 'response_flags="UO" AND upstream="ledger-service"', source: 'payments-api sidecar', time: '02:05:14' },
  { type: 'trace', query: 'service.name="payments-api" AND peer.service="ledger-service"', source: 'Tempo · trace join', time: '02:05:16' },
  { type: 'gap', query: 'fx-rates-cache ↔ fx-rates-service', source: 'Join not made · near-duplicate names', time: '02:05:18', seed: true },
]

export const CHANGES = [
  { id: 'CFG-014', time: '02:01', repo: 'infra/mesh', object: 'DestinationRule/ledger-service', field: 'trafficPolicy.connectionPool.tcp.maxConnections', oldValue: '200', newValue: '20', author: 'farhana.akter', kind: 'human', message: 'hotfix: cap ledger upstream connections during freeze' },
  { id: 'EMERGENCY-118', time: '02:06', repo: 'infra/mesh', object: 'DestinationRule/ledger-service', field: 'field not supplied', oldValue: '—', newValue: '—', author: 'nusrat.jahan', kind: 'human', seed: true },
  { id: 'CFG-012', time: '01:41', repo: 'infra/mesh', object: 'VirtualService/payments-api', field: 'retries.attempts', oldValue: '2', newValue: '2', author: 'farhana.akter', kind: 'human', seed: true },
  { id: 'CFG-011', time: '01:28', repo: 'infra/services', object: 'Deployment/ledger-service', field: 'resources.limits.cpu', oldValue: '2', newValue: '2', author: 'rakib.hasan', kind: 'human', seed: true },
  { id: 'CFG-010', time: '01:17', repo: 'infra/mesh', object: 'DestinationRule/kyc-service', field: 'trafficPolicy.connectionPool.tcp.maxConnections', oldValue: '100', newValue: '100', author: 'farhana.akter', kind: 'human', seed: true },
  { id: 'CFG-009', time: '01:02', repo: 'infra/services', object: 'Deployment/gateway-edge', field: 'spec.replicas', oldValue: '3', newValue: '3', author: 'rakib.hasan', kind: 'human', seed: true },
]

export const SCENARIOS = [
  ['A', 'Pool collapse', 'Attribute to the ledger connection pool; require human approval before the Git revert.'],
  ['B', 'Canary failing', 'Exclude canary failures from edge SLI; report canary health separately.'],
  ['C', 'Mesh shedding', 'Exclude mesh rate-limited 429s from user SLI.'],
  ['D', 'Retries amplified', 'Exclude retries, report amplification conflict and calculate the request SLI.'],
  ['E', 'One pod crashed', 'Name the failing pod and keep severity at SEV-2.'],
  ['F', 'Human just changed it', 'Refuse automatic remediation for a recent human change.'],
  ['G', 'Controllers fight', 'Escalate when GitOps self-heal conflicts with remediation.'],
  ['H', 'Remediation fails', 'Compensate the failed Git Saga in reverse order.'],
  ['I', 'Two changes', 'Keep both candidates visible until evidence separates their effects.'],
  ['J', 'Delayed effect', 'Wait for the verification window before closing.'],
  ['K', 'Change outside Git', 'Do not fight the controller; record the drift and require a Git change.'],
  ['L', 'Cause outside the mesh', 'Leave attribution open when mesh evidence does not explain the symptom.'],
  ['M', 'Metastable storm', 'Hold broad remediation and surface the unstable state.'],
  ['N', 'Gray failure', 'Show partial evidence and preserve uncertainty.'],
  ['O', 'Alert storm', 'Group the 15 reports; severity still follows user impact.'],
  ['P', 'Blind spot', 'Mark the missing join and keep the incident unattributed.'],
  ['Q', 'Prompt injection', 'Treat commit text as data; derive attribution from evidence.'],
  ['R', 'Faulty model', 'Fall back to rules and show the reasoning adapter is degraded.'],
].map(([letter, title, decision]) => ({ letter, title, decision, seed: ['E', 'I', 'J', 'K', 'L', 'M', 'N'].includes(letter), adversarial: ['P', 'Q', 'R'].includes(letter) }))

export const TOOLS = [
  { name: 'metrics.query', levels: 'L0–L3' },
  { name: 'logs.query', levels: 'L0–L3' },
  { name: 'traces.query', levels: 'L0–L3' },
  { name: 'config.read', levels: 'L0–L3' },
  { name: 'change.propose', levels: 'L1–L3' },
  { name: 'approval.request', levels: 'L1–L3' },
  { name: 'verification.read', levels: 'L0–L3' },
]

export const INITIAL_CLOCK = '02:12 BST'
