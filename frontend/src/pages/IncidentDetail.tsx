import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  ApiError,
  approveIncident,
  closeIncident,
  executeIncident,
  overrideIncident,
  setAutonomy,
  verifyIncident,
} from '../api/client'
import { useApprovals, useAuditLogs, useIncident, useSample } from '../api/queries'
import {
  Badge,
  Button,
  ChainOutcomeBadge,
  EmptyState,
  Field,
  Kpi,
  Mono,
  Panel,
  SeverityBadge,
  StatusBadge,
  Td,
  Th,
} from '../components/ui'
import { fmtBurn, fmtInt, fmtLocal, fmtPct, fmtUtc } from '../lib/format'
import { EVIDENCE_KIND_LABEL, guardLabel, modeLabel } from '../lib/labels'
import type { Attribution, Chain, Incident } from '../types'

function nextStep(incident: Incident, chain: Chain | null, retryAt: string | null): string {
  if (chain?.outcome === 'refused') {
    const retry = retryAt ? ` Retry after ${fmtLocal(retryAt)}.` : ''
    return `Blocked by ${guardLabel(chain.guard)}.${retry}`
  }
  if (incident.attribution?.status === 'declined') {
    return 'Attribution declined. Review the missing evidence before any action.'
  }
  if (incident.attribution?.status === 'attributed') {
    return 'Cause attributed. Awaiting review.'
  }
  return 'Attribution in progress.'
}

function CausePanel({ attribution }: { attribution: Attribution | null }) {
  if (!attribution) {
    return <EmptyState>No attribution has run for this incident.</EmptyState>
  }

  if (attribution.status === 'declined') {
    return (
      <div className="space-y-4">
        <p className="text-sm text-slate-700">
          The cause was not attributed. The pipeline lists what evidence is missing rather than guessing.
        </p>
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">Missing evidence</h3>
          {attribution.declined.length === 0 ? (
            <p className="mt-1 text-sm text-slate-500">None recorded.</p>
          ) : (
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-800">
              {attribution.declined.map((reason) => (
                <li key={reason} className="break-words">{reason}</li>
              ))}
            </ul>
          )}
        </div>
        {attribution.note && (
          <Field label="Failure mode">
            {modeLabel(attribution.mode)}. {attribution.note}
          </Field>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <dl>
        <Field label="Object">
          <Mono>{attribution.object}</Mono>
        </Field>
        <Field label="Field">
          <Mono>{attribution.field}</Mono>
        </Field>
        <Field label="Change">
          <Mono>
            {attribution.previous} → {attribution.current}
          </Mono>
        </Field>
        <Field label="Commit">
          <Mono>{attribution.commit}</Mono>
        </Field>
        <Field label="Failure mode">{modeLabel(attribution.mode)}</Field>
        <Field label="Distinguishing metric">
          {attribution.metric ? <Mono>{attribution.metric}</Mono> : '—'}
        </Field>
      </dl>
      {attribution.narrative && (
        <p className="rounded bg-slate-50 p-3 text-sm text-slate-800">{attribution.narrative}</p>
      )}
      {attribution.ruledOut.length > 0 && (
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">Ruled out</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">
            {attribution.ruledOut.map((reason) => (
              <li key={reason} className="break-words">{reason}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function ChainPanel({ chain }: { chain: Chain | null }) {
  if (!chain) {
    return <EmptyState>No action has been proposed, so the safety chain has not run.</EmptyState>
  }
  const evidenceEntries = Object.entries(chain.evidence)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <ChainOutcomeBadge chain={chain} />
        {chain.guard && <span className="text-sm text-slate-700">by {guardLabel(chain.guard)}</span>}
        <span className="font-mono text-xs text-slate-500">{chain.code}</span>
      </div>
      <p className="text-sm text-slate-800">{chain.text}</p>
      {evidenceEntries.length > 0 && (
        <dl className="rounded bg-slate-50 px-3 py-2">
          {evidenceEntries.map(([key, value]) => (
            <Field key={key} label={key}>
              <Mono>{value}</Mono>
            </Field>
          ))}
        </dl>
      )}
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <caption className="sr-only">Guard decisions in the order the chain evaluated them</caption>
          <thead className="bg-slate-50">
            <tr>
              <Th>Guard</Th>
              <Th>Result</Th>
              <Th>Detail</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {chain.decisions.map((decision) => (
              <tr key={decision.name}>
                <Td>{guardLabel(decision.name)}</Td>
                <Td>
                  {decision.allowed ? (
                    decision.code === 'PASS' ? (
                      <Badge tone="green">Passed</Badge>
                    ) : (
                      <Badge tone="sky">Allowed with note</Badge>
                    )
                  ) : (
                    <Badge tone="red">Blocked</Badge>
                  )}
                </Td>
                <Td className="text-slate-700">{decision.text}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function EvidencePanel({ attribution }: { attribution: Attribution | null }) {
  const evidence = attribution?.evidence ?? []
  if (evidence.length === 0) {
    return <EmptyState>No evidence references are recorded for this incident.</EmptyState>
  }
  return (
    <div className="-m-4 overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200">
        <caption className="sr-only">Evidence references: id and the query that produced each</caption>
        <thead className="bg-slate-50">
          <tr>
            <Th>Kind</Th>
            <Th>Id</Th>
            <Th>Query</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {evidence.map((ref) => (
            <tr key={`${ref.kind}-${ref.id}`}>
              <Td className="whitespace-nowrap">{EVIDENCE_KIND_LABEL[ref.kind] ?? ref.kind}</Td>
              <Td className="whitespace-nowrap">
                <Mono>{ref.id}</Mono>
              </Td>
              <Td className="text-slate-700">
                <Mono>{ref.query}</Mono>
              </Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function IncidentDetail({ id }: { id: string }) {
  const qc = useQueryClient()
  const { data: incident, isPending, isError } = useIncident(id)
  const { data: approvals } = useApprovals()
  const { data: sample } = useSample()
  const { data: auditEvents } = useAuditLogs(50)

  const [idemKey] = useState(() => `exec-${id}-${Date.now()}`)
  const [causeReverted, setCauseReverted] = useState(true)
  const [symptomCleared, setSymptomCleared] = useState(true)
  const [conflict, setConflict] = useState<{ code: string; message: string } | null>(null)
  const [replayNote, setReplayNote] = useState<string | null>(null)
  const [editObj, setEditObj] = useState('')
  const [editField, setEditField] = useState('')
  const [editNote, setEditNote] = useState('')

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['incident', id] })
    void qc.invalidateQueries({ queryKey: ['incidents'] })
    void qc.invalidateQueries({ queryKey: ['approvals'] })
    void qc.invalidateQueries({ queryKey: ['audit-logs'] })
  }

  const onActionError = (err: unknown) => {
    if (err instanceof ApiError) {
      setConflict({ code: err.code ?? `HTTP_${err.status}`, message: err.message })
    } else {
      setConflict({ code: 'ERROR', message: String(err) })
    }
  }

  const approveMut = useMutation({
    mutationFn: () => approveIncident(id),
    onSuccess: () => {
      setConflict(null)
      invalidate()
    },
    onError: onActionError,
  })

  const executeMut = useMutation({
    mutationFn: () => executeIncident(id, idemKey),
    onSuccess: (res) => {
      setConflict(null)
      setReplayNote(res.replayed ? `Idempotent replay (200) — key ${idemKey} already executed once.` : `Executed cleanly (key ${idemKey}).`)
      invalidate()
    },
    onError: onActionError,
  })

  const verifyMut = useMutation({
    mutationFn: () => verifyIncident(id, { cause_reverted: causeReverted, symptom_cleared: symptomCleared }),
    onSuccess: () => {
      setConflict(null)
      invalidate()
    },
    onError: onActionError,
  })

  const closeMut = useMutation({
    mutationFn: () => closeIncident(id),
    onSuccess: () => {
      setConflict(null)
      invalidate()
    },
    onError: onActionError,
  })

  const autonomyMut = useMutation({
    mutationFn: (level: 'L0' | 'L1' | 'L2' | 'L3') => setAutonomy(id, level),
    onSuccess: () => invalidate(),
    onError: onActionError,
  })

  const overrideMut = useMutation({
    mutationFn: () =>
      overrideIncident(id, {
        object_ref: editObj || undefined,
        field: editField || undefined,
        note: editNote,
      }),
    onSuccess: () => {
      setEditNote('')
      invalidate()
    },
    onError: onActionError,
  })

  if (isPending) return <EmptyState>Loading incident…</EmptyState>
  if (isError) return <EmptyState>The incident could not be loaded.</EmptyState>
  if (!incident) {
    return (
      <div className="space-y-3">
        <EmptyState>No incident {id} was found.</EmptyState>
        <a href="#/incidents" className="text-sm underline underline-offset-2">Back to incidents</a>
      </div>
    )
  }

  const { indicator, chain, attribution } = incident
  const approval = approvals?.find((item) => item.incidentId === incident.id) ?? null
  const retryAt = approval?.retryAt ?? null

  return (
    <div className="space-y-6">
      <div>
        <a href="#/incidents" className="text-sm text-slate-600 underline underline-offset-2 hover:text-slate-900">
          Incidents
        </a>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <h1 className="font-mono text-xl font-semibold text-slate-900">{incident.id}</h1>
          <SeverityBadge severity={incident.severity} />
          <StatusBadge status={incident.status} />
          {indicator.page && <Badge tone="red">Paged</Badge>}
        </div>
        <p className="mt-1 text-base text-slate-800">{incident.title}</p>
        <p className="text-sm text-slate-500" title={fmtUtc(incident.detectedAt)}>
          Detected {fmtLocal(incident.detectedAt)} · scenario {incident.scenario}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Panel id="summary" title="Summary" description="What was measured and why it has this severity.">
            <p className="text-sm text-slate-800">{incident.sevReason}</p>
            <p className="mt-3 text-sm text-slate-600">
              <span className="font-medium text-slate-800">Next step: </span>
              {nextStep(incident, chain, retryAt)}
            </p>
          </Panel>

          <Panel id="indicator" title="Indicator" description="User-visible rate after exclusions, measured at the edge.">
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Kpi label="Burn rate" value={fmtBurn(indicator.burn)} sub="user-visible ÷ budget" />
              <Kpi label="User-visible error rate" value={fmtPct(indicator.uvErrorRate, 2)} />
              <Kpi label="Raw error rate" value={fmtPct(indicator.rawErrorRate, 2)} sub="before exclusions" />
              <Kpi
                label="Failed requests"
                value={fmtInt(indicator.errors)}
                sub={`of ${fmtInt(indicator.requests)} user-visible`}
              />
            </dl>
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200">
                <caption className="sr-only">Burn-rate tiers for this incident</caption>
                <thead className="bg-slate-50">
                  <tr>
                    <Th>Tier</Th>
                    <Th align="right">Long</Th>
                    <Th align="right">Short</Th>
                    <Th align="right">Factor</Th>
                    <Th>Result</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {indicator.ladder.map((tier) => (
                    <tr key={tier.tier}>
                      <Td>Tier {tier.tier}</Td>
                      <Td align="right">{tier.long === null ? 'not covered' : fmtBurn(tier.long)}</Td>
                      <Td align="right">{tier.short === null ? 'not covered' : fmtBurn(tier.short)}</Td>
                      <Td align="right">{fmtBurn(tier.factor)}</Td>
                      <Td>{tier.firing ? <Badge tone="red">Fires · {tier.action}</Badge> : <Badge>Below threshold</Badge>}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="mt-4">
              <Field label="Blast radius">{indicator.blast}</Field>
              {indicator.pod && <Field label="Pod">{indicator.pod}</Field>}
              <Field label="Naive rate">
                {fmtBurn(indicator.naive)} over all requests, no long-window check
              </Field>
            </dl>
          </Panel>

          <Panel id="cause" title="Cause" description="Attributed only when mechanism, timing and evidence agree.">
            <CausePanel attribution={attribution} />
            <div className="mt-4 border-t border-slate-200 pt-3">
              <p className="text-xs font-medium text-slate-700">Operator correction / override</p>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  placeholder="Object (e.g. DestinationRule/...)"
                  value={editObj}
                  onChange={(e) => setEditObj(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                />
                <input
                  type="text"
                  placeholder="Field"
                  value={editField}
                  onChange={(e) => setEditField(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                />
                <input
                  type="text"
                  placeholder="Correction note"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                />
              </div>
              <div className="mt-2">
                <Button disabled={overrideMut.isPending} onClick={() => overrideMut.mutate()}>
                  Save correction
                </Button>
              </div>
            </div>
          </Panel>

          <Panel id="trajectory" title="Agent Trajectory" description="Bounded loop steps (Observe → Plan → Act → Reflect) with guardrail decisions.">
            {incident.trajectory && incident.trajectory.length > 0 ? (
              <div className="-m-4 overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50">
                    <tr>
                      <Th>#</Th>
                      <Th>Phase</Th>
                      <Th>Tool</Th>
                      <Th>Guardrail</Th>
                      <Th>Rationale</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {incident.trajectory.map((step) => (
                      <tr key={step.step}>
                        <Td className="font-mono">{step.step}</Td>
                        <Td>{step.phase}</Td>
                        <Td className="font-mono">{step.tool}</Td>
                        <Td>
                          <Badge tone={step.guardrail_decision === 'ALLOWED' ? 'green' : 'amber'}>
                            {step.guardrail_decision}
                          </Badge>
                        </Td>
                        <Td className="text-slate-700">{step.reasoning_summary}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState>No trajectory steps recorded.</EmptyState>
            )}
          </Panel>

          <Panel id="chain" title="Safety chain" description="Guards run in a fixed order. The first blocking guard wins.">
            <ChainPanel chain={chain} />
          </Panel>

          <Panel id="evidence" title="Evidence" description="Each cause claim links to the records it used.">
            <EvidencePanel attribution={attribution} />
          </Panel>

          <Panel id="audit" title="Audit record">
            {incident.audit && (
              <p className="mb-3 break-words font-mono text-xs leading-relaxed text-slate-800">{incident.audit}</p>
            )}
            {(() => {
              const events = (auditEvents ?? []).filter((ev) => ev.entity_id === incident.id)
              if (events.length === 0) {
                return <p className="text-sm text-slate-500">No audit events recorded for this incident yet.</p>
              }
              return (
                <ul className="divide-y divide-slate-100 text-xs">
                  {events.map((ev) => (
                    <li key={ev.id} className="flex items-center justify-between gap-2 py-2">
                      <div>
                        <span className="font-mono font-medium text-slate-900">{ev.event_type}</span>{' '}
                        <span className="text-slate-500">by {ev.actor}</span>
                        {ev.note && <span className="ml-2 font-mono text-slate-600">{ev.note}</span>}
                      </div>
                      <span className="shrink-0 text-slate-400">{fmtLocal(ev.timestamp)}</span>
                    </li>
                  ))}
                </ul>
              )
            })()}
          </Panel>
        </div>

        <aside className="space-y-6">
          {(incident.injectionHits?.length || incident.guardrailBlock || incident.fallbackReason) && (
            <Panel id="guardrails" title="AI & Guardrail Defense">
              <div className="space-y-2 text-xs">
                {incident.injectionHits && incident.injectionHits.length > 0 && (
                  <div className="rounded border border-red-300 bg-red-50 p-2.5 text-red-900">
                    <p className="font-semibold">INJECTION_BLOCKED</p>
                    <p>Caught hostile payload: {incident.injectionHits.join(', ')}</p>
                  </div>
                )}
                {incident.guardrailBlock?.blocked && (
                  <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-amber-900">
                    <p className="font-semibold">
                      Guardrail [{incident.guardrailBlock.guardrail_layer}] · {incident.guardrailBlock.reason_code}
                    </p>
                    <p>{incident.guardrailBlock.reason_text}</p>
                  </div>
                )}
                {incident.fallbackReason && (
                  <p className="text-slate-600">Fallback to deterministic rules: {incident.fallbackReason}</p>
                )}
              </div>
            </Panel>
          )}

          <Panel id="action" title="Remediation & Verification" description="Human-approved execution, idempotency, and two-stage verify.">
            <div className="space-y-3">
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Autonomy level</span>
                <select
                  value={incident.autonomyLevel ?? 'L2'}
                  disabled={autonomyMut.isPending}
                  onChange={(e) => autonomyMut.mutate(e.target.value as 'L0' | 'L1' | 'L2' | 'L3')}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                >
                  <option value="L0">L0 · Observe only</option>
                  <option value="L1">L1 · Suggest</option>
                  <option value="L2">L2 · Act with approval</option>
                  <option value="L3">L3 · Act within guardrails</option>
                </select>
              </label>
              {conflict && (
                <div className="rounded border border-red-300 bg-red-50 p-3 text-xs text-red-900">
                  <p className="font-mono font-semibold">409 {conflict.code}</p>
                  <p className="mt-1">{conflict.message}</p>
                </div>
              )}
              {replayNote && (
                <div className="rounded border border-sky-200 bg-sky-50 p-2.5 text-xs text-sky-900">
                  {replayNote}
                </div>
              )}
              {approval && (
                <dl>
                  <Field label="Action">{approval.action}</Field>
                  <Field label="Target">{approval.target}</Field>
                </dl>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={approveMut.isPending || incident.approvalGranted}
                  onClick={() => approveMut.mutate()}
                >
                  {incident.approvalGranted ? 'Approved' : 'Approve'}
                </Button>
                <Button
                  disabled={executeMut.isPending}
                  onClick={() => executeMut.mutate()}
                >
                  Execute
                </Button>
              </div>
              <div className="space-y-2 border-t border-slate-200 pt-3 text-xs">
                <p className="font-medium text-slate-700">Two-stage verification</p>
                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={causeReverted}
                    onChange={(e) => setCauseReverted(e.target.checked)}
                  />
                  Cause reverted
                </label>
                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={symptomCleared}
                    onChange={(e) => setSymptomCleared(e.target.checked)}
                  />
                  Symptom cleared
                </label>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    disabled={verifyMut.isPending}
                    onClick={() => verifyMut.mutate()}
                  >
                    Verify recovery
                  </Button>
                  <Button
                    disabled={closeMut.isPending || incident.status === 'RESOLVED'}
                    onClick={() => closeMut.mutate()}
                  >
                    {incident.status === 'RESOLVED' ? 'Closed' : 'Close incident'}
                  </Button>
                </div>
              </div>
            </div>
          </Panel>

          <Panel id="facts" title="Record">
            <dl>
              <Field label="Incident">
                <Mono>{incident.id}</Mono>
              </Field>
              <Field label="Objective">{sample ? fmtPct(sample.objective, 1) : '—'}</Field>
              <Field label="Window">02:00–02:05 BDT</Field>
              <Field label="Detected">{fmtLocal(incident.detectedAt)}</Field>
            </dl>
          </Panel>
        </aside>
      </div>
    </div>
  )
}
