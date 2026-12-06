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
  actual_burn: number | null
  expected_error_rate: number | null
  actual_error_rate: number | null
  excluded: Record<string, number>
  check_scope?: 'sli' | 'guardrails' | 'not_evaluated'
  passed: boolean
}

export interface AcceptanceReport {
  reading: string
  evaluated?: number
  missing_manifests?: string[]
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
  withoutEachExclusion?: Record<string, number>
  objective?: number
  blast: string
  ladder: LadderTier[]
  naive: number
  pod: string | null
  dataQualityFlags?: string[]
  merchantSlis?: MerchantSli[]
  lowTrafficSuppressed?: boolean
  latencyP99Ms?: number | null
  budgetingMethod?: string
}

export interface EvidenceRef {
  kind: 'metric' | 'log' | 'span' | 'revision'
  id: string
  query: string
}

export interface AttributionGap {
  source: string
  detail: string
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
  sourcesSearched?: string[]
  gaps?: AttributionGap[]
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

export interface ChangeRecord {
  id: string
  source: string
  path: string
  object_kind: string
  object_name: string
  field: string
  previous_value: string
  current_value: string
  author: string
  commit_sha: string
  commit_message: string
  is_emergency: boolean
  committed_at: string
}

export interface Incident {
  id: string
  scenario: string
  title: string
  status: Status
  severity: Severity
  sevReason: string
  detectedAt: string
  window?: { start: string; end: string }
  indicator: Indicator
  attribution: Attribution | null
  chain: Chain | null
  audit: string | null
  approvalGranted?: boolean
  verified?: { cause_reverted: boolean; symptom_cleared: boolean }
  injectionHits?: string[]
  guardrailBlock?: GuardrailBlock | null
  fallbackReason?: string | null
  reasoningMode?: string
  autonomyLevel?: 'L0' | 'L1' | 'L2' | 'L3'
  trajectory?: TrajectoryStep[]
  remediationResult?: Record<string, unknown> | null
  operatorCorrection?: { object_ref?: string; field?: string; note?: string; actor?: string } | null
  operatorCorrectionReuse?: {
    correction_id?: string
    source_incident_id?: string
    actor?: string
    object_ref?: string
    field?: string
  } | null
  changes?: ChangeRecord[]
  telemetrySources?: Record<string, string>
  approvalBinding?: { action?: string; target?: string; actor?: string } | null
  recoveryEvidence?: {
    mode?: string
    source?: string
    cause_removed?: boolean
    hold_period_seconds?: number
    windows?: Array<Record<string, unknown>>
  } | null
  verificationResult?: {
    passed?: boolean
    reason?: string
    windows_checked?: number
    cause_reverted?: boolean
    symptom_cleared?: boolean
    stage?: string
    cause_removed_observed?: boolean
    symptom_cleared_observed?: boolean
    source?: string | null
    hold_period_seconds?: number
    windows?: Array<Record<string, unknown>>
  } | null
}

export interface Approval {
  id: string
  incidentId: string | null
  action: string
  target: string
  chain: Chain
  retryAt: string | null
  synthetic: boolean
  guardrailBlock?: GuardrailBlock | null
  status?: Status
  approvalGranted?: boolean
}

export interface SampleData {
  objective: number
  window: { start: string; end: string }
  incidents: Incident[]
  approvals: Approval[]
  source?: 'live' | 'sample'
}

export interface ScenarioInfo {
  id: string
  path: string
  title?: string
  group?: 'part1' | 'part2'
}

export interface ReadyStatus {
  status: string
  db?: { ok: boolean; backend: string }
  analysis_available?: boolean
  telemetry?: { status: string; reason?: string }
  adapters: Record<string, string>
}

export interface ObsAlert {
  id: string
  condition: string
  state: 'firing' | 'cleared'
  value: number
}

export interface ObsSpan {
  name: string
  kind: string
  status: string
  duration_ms: number
  timestamp: string
}

export interface ObsHealth {
  dead_mans_switch: { status: string; last_heartbeat_at: string }
  degraded_mode: boolean
  degraded_reasons: string[]
  alerts: ObsAlert[]
  recent_spans: ObsSpan[]
}

export interface CalibrationReport {
  total_incidents: number
  attribution_completeness: number
  /** @deprecated Use attribution_completeness; ground-truth precision is not available. */
  attribution_precision: number
  abstention_rate: number
  evidence_path_validity: number
}

export interface SloServiceConfig {
  edge_path?: boolean
  measured_at?: string
  objective: number
  window_days: number
  budgeting_method: string
  min_requests?: number
}

export interface SloConfig {
  services?: Record<string, SloServiceConfig>
  exclusions?: { id: string; enabled: boolean }[]
  burn_rate_ladder?: { tier: number; long: string; short: string; factor: number; action: string }[]
}

export interface ServiceEntry {
  id: string
  owner: string
  edge_path: boolean
  depends_on: string[]
}

export interface NotificationItem {
  channel: string
  payload: Record<string, unknown>
  timestamp: string
}

export interface ObservationsReport {
  source: string
  total_requests: number
  raw_failures: number
  user_visible_failures: number
  raw_error_rate: number
  user_visible_error_rate: number
  objective: number
  error_budget: number
  error_budget_remaining: number
  burn_rate: number
  page: boolean
  low_traffic_guarded: boolean
  exclusions: {
    canary: number
    ratelimit_429: number
    retry_amplification: number
  }
  merchants: MerchantSli[]
}

export interface AnalyzeResult {
  incident_id: string
  injection_attempt_blocked: boolean
  sanitized_text: string
}

export interface AlertIngestItem {
  source: string
  service: string
  title: string
  severity: Severity
  labels?: Record<string, string>
}

export interface CorrelatedAlertGroup {
  group_id: string
  fingerprint: string
  service: string
  title: string
  severity: Severity
  sources: string[]
  count: number
  suppressed_count: number
  first_seen: string
  last_seen: string
  status: 'firing' | 'suppressed' | 'escalated' | 'resolved'
  incident_id: string | null
  labels: Record<string, string>
}

export interface AlertGroupsResponse {
  groups: CorrelatedAlertGroup[]
  total_raw: number
  total_groups: number
  suppressed_count: number
  noise_reduction_pct: number
}

export interface DiagnosticFinding {
  tool: string
  category: 'kubernetes' | 'git' | 'observability'
  service: string
  status: 'ok' | 'warning' | 'error'
  summary: string
  details: Record<string, unknown>
  collected_at: string
}

export interface DiagnosticReport {
  service: string
  read_only: boolean
  tools_run: string[]
  findings: DiagnosticFinding[]
}
