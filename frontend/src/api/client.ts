import { SAMPLE } from '../data/sample'
import type {
  AcceptanceReport,
  AlertGroupsResponse,
  AlertIngestItem,
  AnalyzeResult,
  Approval,
  Attribution,
  AttributionGap,
  CalibrationReport,
  Chain,
  ChangeRecord,
  DiagnosticReport,
  EvidenceRef,
  GuardrailBlock,
  Incident,
  Indicator,
  MerchantSli,
  NotificationItem,
  ObservationsReport,
  ObsHealth,
  ReadyStatus,
  SampleData,
  ScenarioInfo,
  ServiceEntry,
  Severity,
  SloConfig,
  Status,
  TrajectoryStep,
} from '../types'

export type ReasoningMode = 'rules' | 'llm' | 'fault'

export interface KillSwitchState {
  active: boolean
  actor?: string
}

export interface AuditLogEvent {
  id: string
  entity_id: string
  event_type: string
  actor: string
  timestamp: string
  note?: string
  after?: Record<string, unknown> | null
}

export interface ExecuteResult {
  incident?: Incident
  replayed?: boolean
  [key: string]: unknown
}

export interface ObservationsParams {
  total_requests?: number
  raw_failures?: number
  canary_excluded?: number
  ratelimit_excluded?: number
  retry_excluded?: number
  min_requests?: number
  service_name?: string
}

export class ApiError extends Error {
  status: number
  code?: string
  details?: unknown

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  })
  const text = await res.text()
  let parsed: Record<string, unknown> | null = null
  if (text) {
    try {
      const json: unknown = JSON.parse(text)
      if (json && typeof json === 'object') {
        parsed = json as Record<string, unknown>
      }
    } catch {
      parsed = null
    }
  }
  if (!res.ok) {
    const detail = asRecord(parsed?.detail)
    const message =
      (typeof parsed?.message === 'string' && parsed.message) ||
      (typeof detail.message === 'string' && detail.message) ||
      (typeof parsed?.detail === 'string' && parsed.detail) ||
      text.trim() ||
      `HTTP ${res.status}`
    const code = parsed?.code ?? detail.code
    throw new ApiError(res.status, message, typeof code === 'string' ? code : undefined, parsed?.details ?? detail.details)
  }
  if (text && parsed === null) {
    throw new ApiError(res.status, `Invalid JSON response (${res.status})`)
  }
  return (parsed ?? {}) as T
}

function isNetworkError(err: unknown): boolean {
  return err instanceof TypeError
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item)) : []
}

function normalizeNumberRecord(raw: unknown): Record<string, number> {
  const obj = asRecord(raw)
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(obj)) {
    out[k] = typeof v === 'number' ? v : Number(v) || 0
  }
  return out
}

function normalizeIndicator(raw: unknown): Indicator {
  const ind = asRecord(raw)
  const excluded = normalizeNumberRecord(ind.excluded ?? ind.excluded_counts)
  const withoutEachExclusion = ind.without_each_exclusion
    ? normalizeNumberRecord(ind.without_each_exclusion)
    : undefined

  const burn = typeof ind.burn === 'number' ? ind.burn : Number(ind.burn_rate ?? 0)
  const rawErrorRate = Number(ind.rawErrorRate ?? ind.raw_error_rate ?? 0)
  const uvErrorRate = Number(ind.uvErrorRate ?? ind.user_visible_error_rate ?? 0)
  const requests = Number(ind.requests ?? ind.user_visible_requests ?? 0)
  const errors = Number(ind.errors ?? ind.user_visible_errors ?? 0)
  const tier = typeof ind.tier === 'number' ? ind.tier : null
  const service = typeof ind.service === 'string' ? ind.service : 'payments-api'

  return {
    burn,
    longBurn: typeof ind.longBurn === 'number' ? ind.longBurn : null,
    shortBurn: typeof ind.shortBurn === 'number' ? ind.shortBurn : burn,
    tier,
    page: Boolean(ind.page),
    requests,
    errors,
    rawErrorRate,
    uvErrorRate,
    excluded,
    withoutEachExclusion,
    objective: typeof ind.objective === 'number' ? ind.objective : undefined,
    blast: typeof ind.blast === 'string' ? ind.blast : `service ${service}`,
    ladder: Array.isArray(ind.ladder) ? (ind.ladder as Indicator['ladder']) : [],
    naive: typeof ind.naive === 'number' ? ind.naive : burn,
    pod: typeof ind.pod === 'string' ? ind.pod : null,
    dataQualityFlags: asStringArray(ind.data_quality_flags),
    merchantSlis: Array.isArray(ind.merchant_slis) ? (ind.merchant_slis as MerchantSli[]) : [],
    lowTrafficSuppressed: Boolean(ind.low_traffic_suppressed),
    latencyP99Ms: typeof ind.latency_p99_ms === 'number' ? ind.latency_p99_ms : null,
    budgetingMethod: typeof ind.budgeting_method === 'string' ? ind.budgeting_method : undefined,
  }
}

function normalizeAttribution(raw: unknown, narration: unknown): Attribution | null {
  if (!raw || typeof raw !== 'object') return null
  const attr = asRecord(raw)
  const evidenceRaw = Array.isArray(attr.evidence) ? attr.evidence : []
  const evidence: EvidenceRef[] = evidenceRaw.map((item) => {
    const ref = asRecord(item)
    const kind = ref.kind
    return {
      kind:
        kind === 'metric' || kind === 'log' || kind === 'span' || kind === 'revision'
          ? kind
          : 'metric',
      id: String(ref.id ?? ''),
      query: String(ref.query ?? ''),
    }
  })

  const gapsRaw = Array.isArray(attr.gaps) ? attr.gaps : []
  const gaps: AttributionGap[] = gapsRaw.map((item) => {
    const g = asRecord(item)
    return { source: String(g.source ?? ''), detail: String(g.detail ?? '') }
  })

  return {
    status: attr.status === 'declined' ? 'declined' : 'attributed',
    object: (attr.object ?? attr.object_ref ?? null) as string | null,
    field: (attr.field ?? null) as string | null,
    previous: (attr.previous ?? attr.previous_value ?? null) as string | null,
    current: (attr.current ?? attr.current_value ?? null) as string | null,
    commit: (attr.commit ?? attr.change_id ?? null) as string | null,
    mode: (attr.mode ?? null) as string | null,
    metric: (attr.metric ?? null) as string | null,
    note: (attr.note ?? null) as string | null,
    declined: asStringArray(attr.declined ?? attr.decline_reasons),
    ruledOut: asStringArray(attr.ruledOut ?? attr.ruled_out),
    evidence,
    narrative:
      typeof attr.narrative === 'string'
        ? attr.narrative
        : typeof narration === 'string'
          ? narration
          : '',
    sourcesSearched: asStringArray(attr.sources_searched),
    gaps,
  }
}

function normalizeChain(raw: unknown, lastConflict: unknown): Chain | null {
  if (raw && typeof raw === 'object') {
    const chain = asRecord(raw)
    const ev = asRecord(chain.evidence)
    const evidence: Record<string, string> = {}
    for (const [k, v] of Object.entries(ev)) {
      evidence[k] = String(v)
    }
    return {
      outcome:
        chain.outcome === 'refused' || chain.outcome === 'replayed' ? chain.outcome : 'allowed',
      guard: (chain.guard ?? null) as string | null,
      code: String(chain.code ?? ''),
      text: String(chain.text ?? ''),
      evidence,
      decisions: Array.isArray(chain.decisions) ? (chain.decisions as Chain['decisions']) : [],
    }
  }
  if (lastConflict && typeof lastConflict === 'object') {
    const conflict = asRecord(lastConflict)
    const ev = asRecord(conflict.evidence)
    const evidence: Record<string, string> = {}
    for (const [k, v] of Object.entries(ev)) {
      evidence[k] = String(v)
    }
    return {
      outcome: 'refused',
      guard: typeof conflict.code === 'string' ? conflict.code : null,
      code: String(conflict.code ?? 'SAFETY_GATE_BLOCKED'),
      text: String(conflict.message ?? ''),
      evidence,
      decisions: [],
    }
  }
  return null
}

function normalizeIncident(raw: unknown): Incident {
  const doc = asRecord(raw)
  const scenario = String(doc.scenario ?? doc.scenario_id ?? '')
  const indicator = normalizeIndicator(doc.indicator)
  const attribution = normalizeAttribution(doc.attribution, doc.narration)
  const chain = normalizeChain(doc.chain, doc.last_conflict)

  const rawWindow = asRecord(doc.window)
  const window =
    typeof rawWindow.start === 'string' && typeof rawWindow.end === 'string'
      ? { start: rawWindow.start, end: rawWindow.end }
      : undefined

  return {
    id: String(doc.id ?? ''),
    scenario,
    title:
      typeof doc.title === 'string' && doc.title
        ? doc.title
        : scenario
          ? `Scenario ${scenario}`
          : String(doc.id ?? 'Incident'),
    status: (doc.status as Status) ?? 'DETECTED',
    severity: (doc.severity as Severity) ?? 'SEV-2',
    sevReason:
      typeof doc.sevReason === 'string'
        ? doc.sevReason
        : `burn ${indicator.burn.toFixed(1)}x; ${indicator.blast}`,
    detectedAt: String(doc.detectedAt ?? doc.updated_at ?? new Date().toISOString()),
    window,
    indicator,
    attribution,
    chain,
    audit: (doc.audit ?? null) as string | null,
    approvalGranted: Boolean(doc.approval_granted),
    verified:
      doc.verified && typeof doc.verified === 'object'
        ? (doc.verified as { cause_reverted: boolean; symptom_cleared: boolean })
        : { cause_reverted: false, symptom_cleared: false },
    injectionHits: asStringArray(doc.injection_hits ?? doc.injection_flags),
    guardrailBlock:
      doc.guardrail_block && typeof doc.guardrail_block === 'object'
        ? (doc.guardrail_block as GuardrailBlock)
        : null,
    fallbackReason: typeof doc.fallback_reason === 'string' ? doc.fallback_reason : null,
    reasoningMode: typeof doc.reasoning_mode === 'string' ? doc.reasoning_mode : undefined,
    autonomyLevel:
      doc.autonomy_level === 'L0' ||
      doc.autonomy_level === 'L1' ||
      doc.autonomy_level === 'L2' ||
      doc.autonomy_level === 'L3'
        ? doc.autonomy_level
        : 'L2',
    trajectory: Array.isArray(doc.trajectory) ? (doc.trajectory as TrajectoryStep[]) : [],
    remediationResult:
      doc.remediation_result && typeof doc.remediation_result === 'object'
        ? (doc.remediation_result as Record<string, unknown>)
        : null,
    operatorCorrection:
      doc.operator_correction && typeof doc.operator_correction === 'object'
        ? (doc.operator_correction as Incident['operatorCorrection'])
        : null,
    operatorCorrectionReuse:
      doc.operator_correction_reuse && typeof doc.operator_correction_reuse === 'object'
        ? (doc.operator_correction_reuse as Incident['operatorCorrectionReuse'])
        : null,
    changes: Array.isArray(doc.changes) ? (doc.changes as ChangeRecord[]) : [],
    telemetrySources:
      doc.telemetry_sources && typeof doc.telemetry_sources === 'object'
        ? (doc.telemetry_sources as Record<string, string>)
        : undefined,
    approvalBinding:
      doc.approval_binding && typeof doc.approval_binding === 'object'
        ? (doc.approval_binding as Incident['approvalBinding'])
        : null,
    recoveryEvidence:
      doc.recovery_evidence && typeof doc.recovery_evidence === 'object'
        ? (doc.recovery_evidence as Incident['recoveryEvidence'])
        : null,
    verificationResult:
      doc.verification_result && typeof doc.verification_result === 'object'
        ? (doc.verification_result as Incident['verificationResult'])
        : null,
  }
}

type IncidentLoad = { incidents: Incident[]; source: 'live' | 'sample' }

let inFlightIncidents: Promise<IncidentLoad> | null = null

async function loadIncidentsWithSource(): Promise<IncidentLoad> {
  if (!inFlightIncidents) {
    inFlightIncidents = (async () => {
      try {
        const data = await requestJson<{ incidents?: unknown[] }>('/api/incidents')
        const rawIncidents = Array.isArray(data.incidents) ? data.incidents : []
        return { incidents: rawIncidents.map(normalizeIncident), source: 'live' as const }
      } catch (err) {
        if (isNetworkError(err)) return { incidents: SAMPLE.incidents, source: 'sample' as const }
        throw err
      } finally {
        inFlightIncidents = null
      }
    })()
  }
  return inFlightIncidents
}

export async function getIncidents(): Promise<Incident[]> {
  return (await loadIncidentsWithSource()).incidents
}

export async function getIncident(id: string): Promise<Incident | null> {
  try {
    const data = await requestJson<{ incident?: unknown }>(
      `/api/incidents/${encodeURIComponent(id)}`,
    )
    if (!data.incident) throw new ApiError(200, 'Incident response is missing its incident record.')
    return normalizeIncident(data.incident)
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null
    if (isNetworkError(err)) {
      const sample = SAMPLE.incidents.find((incident) => incident.id === id)
      if (sample) return sample
    }
    throw err
  }
}

function approvalsForIncidents(incidents: Incident[]): Approval[] {
  return incidents
    .filter((inc) => inc.status !== 'RESOLVED' && (
      inc.status === 'AWAITING_APPROVAL' || inc.chain?.outcome === 'refused' || inc.guardrailBlock?.blocked
    ))
    .map((inc) => ({
      id: `APR-${inc.id}`,
      incidentId: inc.id,
      action: 'open_revert_pr',
      target: inc.attribution?.object ?? inc.indicator.blast,
      chain: inc.chain ?? {
        outcome: 'refused',
        guard: 'approval',
        code: 'APPROVAL_REQUIRED',
        text: 'Awaiting operator approval before execution.',
        evidence: {},
        decisions: [],
      },
      retryAt: null,
      synthetic: false,
      guardrailBlock: inc.guardrailBlock,
      status: inc.status,
      approvalGranted: inc.approvalGranted,
    }))
}

export async function getApprovals(): Promise<Approval[]> {
  try {
    return approvalsForIncidents(await getIncidents())
  } catch (err) {
    if (isNetworkError(err)) return SAMPLE.approvals
    throw err
  }
}

export async function getSample(): Promise<SampleData> {
  const [{ incidents, source }, slo] = await Promise.all([
    loadIncidentsWithSource(),
    getSloConfig().catch(() => null),
  ])
  const approvals = approvalsForIncidents(incidents)
  const firstSvc = slo?.services ? Object.values(slo.services)[0] : undefined
  const objective = firstSvc?.objective ?? incidents[0]?.indicator.objective ?? SAMPLE.objective
  const win = incidents[0]?.window ?? SAMPLE.window
  return {
    objective,
    window: win,
    incidents,
    approvals,
    source,
  }
}

export async function loadScenario(scenarioId: string, actor?: string): Promise<Incident> {
  const query = actor ? `?actor=${encodeURIComponent(actor)}` : ''
  const data = await requestJson<{ incident: unknown }>(
    `/api/scenarios/${encodeURIComponent(scenarioId)}/load${query}`,
    {
      method: 'POST',
      headers: actor ? { 'X-Actor': actor } : undefined,
      body: actor ? JSON.stringify({ actor }) : undefined,
    },
  )
  return normalizeIncident(data.incident)
}

export async function replayScenario(id: string, actor: string): Promise<Incident> {
  if (id !== 'R') return loadScenario(id, actor)
  await setReasoningAdapter('fault', actor)
  try {
    return await loadScenario('A', actor)
  } catch (error) {
    throw new Error(`Fault mode was enabled, but Scenario A could not load. ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}

export async function resetDemo(actor?: string): Promise<{ status: string }> {
  const query = actor ? `?actor=${encodeURIComponent(actor)}` : ''
  return requestJson<{ status: string }>(`/api/demo/reset${query}`, {
    method: 'POST',
    headers: actor ? { 'X-Actor': actor } : undefined,
    body: actor ? JSON.stringify({ actor }) : undefined,
  })
}

export async function approveIncident(
  incidentId: string,
  actor = 'operator',
): Promise<Incident> {
  const data = await requestJson<{ incident: unknown }>(
    `/api/incidents/${encodeURIComponent(incidentId)}/approve`,
    {
      method: 'POST',
      body: JSON.stringify({ actor }),
    },
  )
  return normalizeIncident(data.incident)
}

export async function executeIncident(
  incidentId: string,
  idempotencyKey: string,
  actor = 'operator',
): Promise<ExecuteResult> {
  const data = await requestJson<Record<string, unknown>>(
    `/api/incidents/${encodeURIComponent(incidentId)}/execute`,
    {
      method: 'POST',
      body: JSON.stringify({ idempotency_key: idempotencyKey, actor }),
    },
  )
  return {
    ...data,
    incident: data.incident ? normalizeIncident(data.incident) : undefined,
  }
}

export async function verifyIncident(
  incidentId: string,
  payload: { cause_reverted?: boolean; symptom_cleared?: boolean; actor?: string } = {},
): Promise<Incident> {
  const data = await requestJson<{ incident: unknown }>(
    `/api/incidents/${encodeURIComponent(incidentId)}/verify`,
    {
      method: 'POST',
      body: JSON.stringify({
        cause_reverted: payload.cause_reverted ?? true,
        symptom_cleared: payload.symptom_cleared ?? true,
        actor: payload.actor ?? 'verifier',
      }),
    },
  )
  return normalizeIncident(data.incident)
}

export async function closeIncident(
  incidentId: string,
  actor = 'operator',
  note?: string,
): Promise<Incident> {
  const trimmedNote = note?.trim()
  if (trimmedNote) {
    const data = await requestJson<{ incident: unknown }>(
      `/api/incidents/${encodeURIComponent(incidentId)}/closure`,
      {
        method: 'POST',
        headers: { 'X-Actor': actor },
        body: JSON.stringify({ actor, note }),
      },
    )
    return normalizeIncident(data.incident)
  }
  const data = await requestJson<{ incident: unknown }>(
    `/api/incidents/${encodeURIComponent(incidentId)}/close`,
    {
      method: 'POST',
      body: JSON.stringify({ actor }),
    },
  )
  return normalizeIncident(data.incident)
}

export async function getKillSwitch(): Promise<KillSwitchState> {
  return requestJson<KillSwitchState>('/api/kill-switch')
}

export async function setKillSwitch(
  active: boolean,
  actor = 'operator',
): Promise<KillSwitchState> {
  return requestJson<KillSwitchState>('/api/kill-switch', {
    method: 'POST',
    body: JSON.stringify({ active, actor }),
  })
}

export async function getReasoningAdapter(): Promise<{ mode: ReasoningMode }> {
  return requestJson<{ mode: ReasoningMode }>('/api/reasoning-adapter')
}

export async function setReasoningAdapter(
  mode: ReasoningMode,
  actor?: string,
): Promise<{ mode: ReasoningMode }> {
  return requestJson<{ mode: ReasoningMode }>('/api/reasoning-adapter', {
    method: 'POST',
    headers: actor ? { 'X-Actor': actor } : undefined,
    body: JSON.stringify(actor ? { mode, actor } : { mode }),
  })
}

export async function getAuditLogs(limit = 100, incidentId?: string): Promise<AuditLogEvent[]> {
  const data = await requestJson<{ events?: AuditLogEvent[] }>(
    `/api/audit-logs?limit=${limit}${incidentId ? `&incident_id=${encodeURIComponent(incidentId)}` : ''}`,
  )
  return data.events ?? []
}

export async function getScenarios(): Promise<ScenarioInfo[]> {
  const data = await requestJson<{ scenarios?: ScenarioInfo[] }>('/api/scenarios')
  return data.scenarios ?? []
}

export async function getReadyStatus(): Promise<ReadyStatus> {
  return requestJson<ReadyStatus>('/ready')
}

export async function getObsHealth(): Promise<ObsHealth> {
  return requestJson<ObsHealth>('/api/obs/health')
}

export async function getCalibration(): Promise<CalibrationReport> {
  return requestJson<CalibrationReport>('/api/calibration')
}

export async function getIncidentPir(incidentId: string): Promise<{ incident_id: string; markdown: string }> {
  return requestJson<{ incident_id: string; markdown: string }>(
    `/api/incidents/${encodeURIComponent(incidentId)}/pir`,
  )
}

export async function getSloConfig(): Promise<SloConfig> {
  return requestJson<SloConfig>('/api/slo')
}

export async function getServices(): Promise<{ services: ServiceEntry[]; edge_path?: unknown[] }> {
  return requestJson<{ services: ServiceEntry[]; edge_path?: unknown[] }>('/api/services')
}

export async function getNotifications(): Promise<NotificationItem[]> {
  const data = await requestJson<{ notifications?: NotificationItem[] }>('/api/notifications')
  return data.notifications ?? []
}

export async function getAcceptance(): Promise<AcceptanceReport> {
  return requestJson<AcceptanceReport>('/api/acceptance')
}

export async function exportSloSpec(format: 'openslo' | 'prometheus'): Promise<{ format: string; yaml: string }> {
  return requestJson<{ format: string; yaml: string }>(`/api/slo/export?format=${format}`)
}

export async function setAutonomy(
  incidentId: string,
  level: 'L0' | 'L1' | 'L2' | 'L3',
  actor = 'operator',
): Promise<Incident> {
  const data = await requestJson<{ incident: unknown }>(
    `/api/incidents/${encodeURIComponent(incidentId)}/autonomy`,
    { method: 'POST', body: JSON.stringify({ level, actor }) },
  )
  return normalizeIncident(data.incident)
}

export async function overrideIncident(
  incidentId: string,
  payload: { object_ref?: string; field?: string; note?: string; actor?: string },
): Promise<Incident> {
  const data = await requestJson<{ incident: unknown }>(
    `/api/incidents/${encodeURIComponent(incidentId)}/override`,
    { method: 'POST', body: JSON.stringify(payload) },
  )
  return normalizeIncident(data.incident)
}

export async function getObservations(
  params: ObservationsParams = {},
): Promise<ObservationsReport> {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      search.set(key, String(value))
    }
  }
  const query = search.toString()
  return requestJson<ObservationsReport>(query ? `/api/observations?${query}` : '/api/observations')
}

export async function analyzeIncidentText(
  incidentId: string,
  text: string,
  actor = 'operator',
): Promise<AnalyzeResult> {
  return requestJson<AnalyzeResult>(
    `/api/incidents/${encodeURIComponent(incidentId)}/analyze`,
    {
      method: 'POST',
      headers: { 'X-Actor': actor },
      body: JSON.stringify({ text, actor }),
    },
  )
}

export async function getAlertGroups(): Promise<AlertGroupsResponse> {
  return requestJson<AlertGroupsResponse>('/api/alerts/groups')
}

export async function ingestAlerts(alerts: AlertIngestItem[], windowSeconds = 300): Promise<AlertGroupsResponse> {
  return requestJson<AlertGroupsResponse>('/api/alerts/ingest', {
    method: 'POST',
    body: JSON.stringify({ alerts, window_seconds: windowSeconds }),
  })
}

export async function resolveAlertGroup(groupId: string, actor = 'operator'): Promise<AlertGroupsResponse> {
  return requestJson<AlertGroupsResponse>(`/api/alerts/groups/${encodeURIComponent(groupId)}/resolve`, {
    method: 'POST',
    headers: { 'X-Actor': actor },
    body: JSON.stringify({ actor }),
  })
}

export async function runReadonlyDiagnostics(serviceId: string): Promise<DiagnosticReport> {
  return requestJson<DiagnosticReport>(`/api/diagnostics/run?service_id=${encodeURIComponent(serviceId)}`)
}
