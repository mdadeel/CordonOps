// Shapes the console renders. The API will return these; today they come from src/data/sample.ts.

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

export interface MerchantSli {
  merchant_id: string
  requests: number
  errors: number
  error_rate: number
  status: 'OK' | 'CRITICAL'
}

export interface TrajectoryStep {
  step: number
  phase: 'Observe' | 'Plan' | 'Act' | 'Reflect'
  tool: string
  arguments: Record<string, unknown>
  input_digest: string
  reasoning_summary: string
  result: Record<string, unknown>
  guardrail_decision: string
  duration_ms: number
  tokens: number
}

export interface GuardrailBlock {
  blocked: boolean
  fault_id?: string | null
  guardrail_layer?: string | null
  reason_code?: string | null
  reason_text?: string | null
}

export interface AcceptanceCase {
  id: string
  title: string
  expected_burn: number | null
  actual_burn: number
  expected_error_rate: number | null
  actual_error_rate: number
  excluded: Record<string, number>
  passed: boolean
}

export interface AcceptanceReport {
  reading: string
  passed: number
  total: number
  cases: AcceptanceCase[]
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
  dataQualityFlags?: string[]
  merchantSlis?: MerchantSli[]
  lowTrafficSuppressed?: boolean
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
  approvalGranted?: boolean
  verified?: { cause_reverted: boolean; symptom_cleared: boolean }
  injectionHits?: string[]
  guardrailBlock?: GuardrailBlock | null
  fallbackReason?: string | null
  autonomyLevel?: 'L0' | 'L1' | 'L2' | 'L3'
  trajectory?: TrajectoryStep[]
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
