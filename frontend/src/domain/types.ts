// Shapes the console renders. The API will return these; today they come from api/fixtures/sample.ts.

export type Severity = 'SEV-1' | 'SEV-2' | 'SEV-3'

export type Status =
  | 'DETECTED'
  | 'ATTRIBUTING'
  | 'ATTRIBUTED'
  | 'NEEDS_REVIEW'
  | 'PLANNING'
  | 'AWAITING_APPROVAL'
  | 'EXECUTING'
  | 'VERIFYING'
  | 'RESOLVED'
  | 'ESCALATED'

export interface LadderTier {
  tier: number
  long: number | null
  short: number | null
  factor: number
  firing: boolean
  action: string
}

export interface Indicator {
  burn: number
  longBurn: number | null
  shortBurn: number | null
  tier: number | null
  page: boolean
  requests: number
  errors: number
  rawErrorRate: number
  uvErrorRate: number
  excluded: Record<string, number>
  blast: string
  ladder: LadderTier[]
  naive: number
  pod: string | null
}

export interface EvidenceRef {
  kind: 'metric' | 'log' | 'span' | 'revision'
  id: string
  query: string
}

export interface Attribution {
  status: 'attributed' | 'declined'
  object: string | null
  field: string | null
  previous: string | null
  current: string | null
  commit: string | null
  mode: string | null
  metric: string | null
  note: string | null
  declined: string[]
  ruledOut: string[]
  evidence: EvidenceRef[]
  narrative: string
}

export interface GuardDecision {
  name: string
  allowed: boolean
  code: string
  text: string
}

export interface Chain {
  outcome: 'allowed' | 'refused' | 'replayed'
  guard: string | null
  code: string
  text: string
  evidence: Record<string, string>
  decisions: GuardDecision[]
}

export interface Incident {
  id: string
  scenario: string
  title: string
  status: Status
  severity: Severity
  sevReason: string
  detectedAt: string
  indicator: Indicator
  attribution: Attribution | null
  chain: Chain | null
  audit: string | null
}

export interface Approval {
  id: string
  incidentId: string | null
  action: string
  target: string
  chain: Chain
  retryAt: string | null
  synthetic: boolean
}

export interface SampleData {
  objective: number
  window: { start: string; end: string }
  incidents: Incident[]
  approvals: Approval[]
}
