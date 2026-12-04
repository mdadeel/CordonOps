import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  ApiError,
  approveIncident,
  closeIncident,
  executeIncident,
  getIncidentPir,
  overrideIncident,
  setAutonomy,
  verifyIncident,
} from '../api/client'
import { useApprovals, useAuditLogs, useIncident, useSample } from '../api/queries'
import { useActiveRole } from '../lib/role'
import {
  Badge,
  Button,
  ChainOutcomeBadge,
  EmptyState,
  Field,
  Kpi,
  MeterBar,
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

function approvalBlockReason(
  incident: Incident,
  chain: Chain | null,
): { code: string; message: string } | null {
  if (
    chain?.outcome === 'refused' &&
    chain.code !== 'APPROVAL_REQUIRED' &&
    chain.code !== 'HELD_FOR_APPROVAL'
  ) {
    return {
      code: chain.code || 'SAFETY_GATE_BLOCKED',
      message: chain.text || 'A safety guard refused this remediation.',
    }
  }
  if (incident.status !== 'RESOLVED' && incident.attribution?.status !== 'attributed') {
    return {
      code: 'INSUFFICIENT_EVIDENCE',
      message: 'Cannot approve remediation without a burning incident and an attributed cause.',
    }
  }
  return null
}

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
        {attribution.gaps && attribution.gaps.length > 0 && (
          <div>
            <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">Telemetry gaps</h3>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-slate-700">
              {attribution.gaps.map((gap, i) => (
                <li key={`${gap.source}-${i}`}>
                  <span className="font-mono font-medium">{gap.source}</span>: {gap.detail}
                </li>
              ))}
            </ul>
          </div>
        )}
        {attribution.sourcesSearched && attribution.sourcesSearched.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
            <span>Sources searched:</span>
            {attribution.sourcesSearched.map((src) => (
              <Badge key={src}>{src}</Badge>
            ))}
          </div>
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
      {attribution.sourcesSearched && attribution.sourcesSearched.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
          <span>Sources searched:</span>
          {attribution.sourcesSearched.map((src) => (
            <Badge key={src}>{src}</Badge>
          ))}
        </div>
      )}
      {attribution.gaps && attribution.gaps.length > 0 && (
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">Telemetry gaps</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-slate-700">
            {attribution.gaps.map((gap, i) => (
              <li key={`${gap.source}-${i}`}>
                <span className="font-mono font-medium">{gap.source}</span>: {gap.detail}
              </li>
            ))}
          </ul>
        </div>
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

  const [idemKey, setIdemKey] = useState(() => `exec-${id}-${Date.now()}`)
  const { role: actor } = useActiveRole()
  const [causeReverted, setCauseReverted] = useState(true)
  const [symptomCleared, setSymptomCleared] = useState(true)
  const [conflict, setConflict] = useState<{ code: string; message: string } | null>(null)
  const [replayNote, setReplayNote] = useState<string | null>(null)
  const [editObj, setEditObj] = useState('')
  const [editField, setEditField] = useState('')
  const [editNote, setEditNote] = useState('')
  const [overrideError, setOverrideError] = useState<string | null>(null)
  const [pirMarkdown, setPirMarkdown] = useState<string | null>(null)
  const [pirLoading, setPirLoading] = useState(false)
  const [pirCopied, setPirCopied] = useState(false)

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['incident', id] })
    void qc.invalidateQueries({ queryKey: ['incidents'] })
    void qc.invalidateQueries({ queryKey: ['approvals'] })
    void qc.invalidateQueries({ queryKey: ['audit-logs'] })
    void qc.invalidateQueries({ queryKey: ['obs-health'] })
    void qc.invalidateQueries({ queryKey: ['calibration'] })
    void qc.invalidateQueries({ queryKey: ['notifications'] })
  }

  const onActionError = (err: unknown) => {
    if (err instanceof ApiError) {
      setConflict({ code: err.code ?? `HTTP_${err.status}`, message: err.message })
    } else {
      setConflict({ code: 'ERROR', message: String(err) })
    }
  }

  const approveMut = useMutation({
    mutationFn: () => approveIncident(id, actor),
    onSuccess: () => {
      setConflict(null)
      invalidate()
    },
    onError: (err) => {
      onActionError(err)
      if (err instanceof ApiError && err.status === 409) {
        void qc.invalidateQueries({ queryKey: ['incident', id] })
        void qc.invalidateQueries({ queryKey: ['incidents'] })
        void qc.invalidateQueries({ queryKey: ['approvals'] })
      }
    },
  })

  const executeMut = useMutation({
    mutationFn: () => executeIncident(id, idemKey, actor),
    onSuccess: (res) => {
      setConflict(null)
      setReplayNote(res.replayed ? `Idempotent replay (200) — key ${idemKey} already executed once.` : `Executed cleanly (key ${idemKey}).`)
      invalidate()
    },
    onError: onActionError,
  })

  const verifyMut = useMutation({
    mutationFn: () => verifyIncident(id, { cause_reverted: causeReverted, symptom_cleared: symptomCleared, actor }),
    onSuccess: () => {
      setConflict(null)
      invalidate()
    },
    onError: onActionError,
  })

  const closeMut = useMutation({
    mutationFn: () => closeIncident(id, actor),
    onSuccess: () => {
      setConflict(null)
      invalidate()
    },
    onError: onActionError,
  })

  const autonomyMut = useMutation({
    mutationFn: (level: 'L0' | 'L1' | 'L2' | 'L3') => setAutonomy(id, level, actor),
    onSuccess: () => {
      setConflict(null)
      invalidate()
    },
    onError: onActionError,
  })

  const overrideMut = useMutation({
    mutationFn: () =>
      overrideIncident(id, {
        object_ref: editObj.trim() || undefined,
        field: editField.trim() || undefined,
        note: editNote.trim(),
        actor,
      }),
    onSuccess: () => {
      setOverrideError(null)
      setConflict(null)
      setEditNote('')
      invalidate()
    },
    onError: onActionError,
  })

  const handleSaveOverride = () => {
    if (!editObj.trim() && !editField.trim() && !editNote.trim()) {
      setOverrideError('Enter an object, field, or correction note before saving.')
      return
    }
    setOverrideError(null)
    overrideMut.mutate()
  }

  const handleGeneratePir = async () => {
    setPirLoading(true)
    setPirCopied(false)
    try {
      const res = await getIncidentPir(id)
      setPirMarkdown(res.markdown)
    } catch (err) {
      onActionError(err)
    } finally {
      setPirLoading(false)
    }
  }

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
  const approvalBlock = approvalBlockReason(incident, chain)

  return (
    <div className="space-y-4">
      <div className="border-b border-slate-200 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <a href="#/incidents" className="text-xs font-medium text-slate-500 underline-offset-2 hover:text-slate-900 hover:underline">
            Incidents
          </a>
          <span className="text-xs text-slate-400">/</span>
          <h1 className="font-mono text-lg font-semibold text-slate-900">{incident.id}</h1>
          <SeverityBadge severity={incident.severity} />
          <StatusBadge status={incident.status} />
          {indicator.page && <Badge tone="red">Paged</Badge>}
          <span className="text-xs text-slate-500 sm:ml-auto" title={fmtUtc(incident.detectedAt)}>
            Detected {fmtLocal(incident.detectedAt)} · scenario {incident.scenario}
          </span>
        </div>
        <p className="mt-1 text-sm font-medium text-slate-700">{incident.title}</p>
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
              <Kpi
                label="Burn rate"
                value={fmtBurn(indicator.burn)}
                tone={indicator.burn >= 14.4 ? 'red' : indicator.burn >= 2 ? 'amber' : 'green'}
                sub="user-visible ÷ budget"
              />
              <Kpi
                label="User-visible error rate"
                value={fmtPct(indicator.uvErrorRate, 2)}
                tone={indicator.uvErrorRate >= 0.01 ? 'red' : indicator.uvErrorRate > 0.001 ? 'amber' : 'green'}
              />
              <Kpi label="Raw error rate" value={fmtPct(indicator.rawErrorRate, 2)} sub="before exclusions" />
              <Kpi
                label="Failed requests"
                value={fmtInt(indicator.errors)}
                sub={`of ${fmtInt(indicator.requests)} user-visible`}
              />
            </dl>
            <div className="mt-4 rounded-md border border-slate-200 bg-slate-50/70 p-3 text-xs">
              <div className="flex items-center justify-between font-medium text-slate-700">
                <span>Signal vs. noise (exclusion filtering)</span>
                <span className="font-mono text-slate-500">
                  {fmtPct(indicator.uvErrorRate, 2)} signal vs {fmtPct(indicator.rawErrorRate, 2)} raw
                </span>
              </div>
              {(() => {
                const rateMax = Math.max(indicator.rawErrorRate, indicator.uvErrorRate, 0.0001)
                return (
                  <div className="mt-2 space-y-1.5">
                    <div className="grid grid-cols-[6.5rem_1fr_4rem] items-center gap-2">
                      <span className="text-slate-600">User-visible</span>
                      <MeterBar
                        value={indicator.uvErrorRate}
                        max={rateMax}
                        tone={indicator.burn >= 14.4 ? 'red' : indicator.burn >= 2 ? 'amber' : 'green'}
                        label="User-visible error rate"
                      />
                      <span className="text-right font-mono text-slate-800">{fmtPct(indicator.uvErrorRate, 2)}</span>
                    </div>
                    <div className="grid grid-cols-[6.5rem_1fr_4rem] items-center gap-2">
                      <span className="text-slate-500">Raw (noisy)</span>
                      <MeterBar
                        value={indicator.rawErrorRate}
                        max={rateMax}
                        tone="neutral"
                        label="Raw error rate before exclusions"
                      />
                      <span className="text-right font-mono text-slate-600">{fmtPct(indicator.rawErrorRate, 2)}</span>
                    </div>
                  </div>
                )
              })()}
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200">
                <caption className="sr-only">Burn-rate tiers for this incident</caption>
                <thead className="bg-slate-50">
                  <tr>
                    <Th>Tier</Th>
                    <Th align="right">Long</Th>
                    <Th align="right">Short</Th>
                    <Th align="right">Factor</Th>
                    <Th>Threshold meter</Th>
                    <Th>Result</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {indicator.ladder.map((tier) => {
                    const effectiveBurn = Math.max(tier.long ?? 0, tier.short ?? 0)
                    const meterMax = Math.max(tier.factor * 2, effectiveBurn, 1)
                    const thresholdPct = (tier.factor / meterMax) * 100
                    return (
                      <tr key={tier.tier}>
                        <Td>Tier {tier.tier}</Td>
                        <Td align="right">{tier.long === null ? 'not covered' : fmtBurn(tier.long)}</Td>
                        <Td align="right">{tier.short === null ? 'not covered' : fmtBurn(tier.short)}</Td>
                        <Td align="right">{fmtBurn(tier.factor)}</Td>
                        <Td className="min-w-28">
                          <MeterBar
                            value={effectiveBurn}
                            max={meterMax}
                            tone={tier.firing ? (tier.action === 'page' ? 'red' : 'amber') : 'green'}
                            thresholdPct={thresholdPct}
                            label={`Tier ${tier.tier} burn vs ${fmtBurn(tier.factor)} threshold`}
                          />
                        </Td>
                        <Td>
                          {tier.firing ? (
                            <Badge tone={tier.action === 'page' ? 'red' : 'amber'}>Fires · {tier.action}</Badge>
                          ) : (
                            <Badge tone="green">Below threshold</Badge>
                          )}
                        </Td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <dl className="mt-4">
              <Field label="Blast radius">{indicator.blast}</Field>
              {indicator.pod && <Field label="Pod">{indicator.pod}</Field>}
              {indicator.latencyP99Ms !== null && indicator.latencyP99Ms !== undefined && (
                <Field label="Latency P99">
                  <Mono>{indicator.latencyP99Ms.toFixed(1)} ms</Mono>
                </Field>
              )}
              {indicator.budgetingMethod && (
                <Field label="Budget method">
                  <Mono>{indicator.budgetingMethod}</Mono>
                </Field>
              )}
              <Field label="Naive rate">
                {fmtBurn(indicator.naive)} over all requests, no long-window check
              </Field>
            </dl>
            {(indicator.lowTrafficSuppressed || (indicator.dataQualityFlags && indicator.dataQualityFlags.length > 0)) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {indicator.lowTrafficSuppressed && (
                  <Badge tone="sky">Low-traffic guard suppressed paging</Badge>
                )}
                {(indicator.dataQualityFlags ?? []).map((flag) => (
                  <Badge key={flag} tone="amber">Data quality: {flag}</Badge>
                ))}
              </div>
            )}
            {indicator.withoutEachExclusion && Object.keys(indicator.withoutEachExclusion).length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-3">
                <p className="text-xs font-medium text-slate-600">
                  Burn rate without each exclusion (R1 sensitivity · current {fmtBurn(indicator.burn)})
                </p>
                {(() => {
                  const entries = Object.entries(indicator.withoutEachExclusion).sort((a, b) => b[1] - a[1])
                  const maxSens = Math.max(indicator.burn, ...entries.map(([, v]) => v), 1)
                  return (
                    <div className="mt-2 space-y-2 text-xs">
                      {entries.map(([rule, burnVal]) => (
                        <div key={rule} className="grid grid-cols-1 gap-1 sm:grid-cols-[11rem_1fr_9rem] sm:items-center sm:gap-3">
                          <span className="truncate font-mono text-slate-700">-{rule}</span>
                          <MeterBar
                            value={burnVal}
                            max={maxSens}
                            tone={burnVal >= 14.4 ? 'red' : burnVal > indicator.burn * 1.1 ? 'amber' : 'sky'}
                            thresholdPct={(indicator.burn / maxSens) * 100}
                            label={`Burn rate without ${rule}`}
                          />
                          <span className="font-mono text-slate-700 sm:text-right">
                            {fmtBurn(burnVal)} ({fmtInt(indicator.excluded[rule] ?? 0)} reqs)
                          </span>
                        </div>
                      ))}
                    </div>
                  )
                })()}
              </div>
            )}
          </Panel>

          <Panel id="cause" title="Cause" description="Attributed only when mechanism, timing and evidence agree.">
            <CausePanel attribution={attribution} />
            <div className="mt-4 border-t border-slate-200 pt-3">
              <p className="text-xs font-medium text-slate-700">Operator correction / override</p>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="block text-xs text-slate-600">
                  <span>Target object</span>
                  <input
                    type="text"
                    placeholder="DestinationRule/ledger-service"
                    value={editObj}
                    onChange={(e) => setEditObj(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs text-slate-900"
                  />
                </label>
                <label className="block text-xs text-slate-600">
                  <span>Config field</span>
                  <input
                    type="text"
                    placeholder="maxConnections"
                    value={editField}
                    onChange={(e) => setEditField(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs text-slate-900"
                  />
                </label>
                <label className="block text-xs text-slate-600">
                  <span>Correction note</span>
                  <input
                    type="text"
                    placeholder="Reason for override"
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                    className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs text-slate-900"
                  />
                </label>
              </div>
              {overrideError && (
                <p role="alert" className="mt-2 text-xs text-red-700">{overrideError}</p>
              )}
              <div className="mt-2">
                <Button size="sm" variant="secondary" disabled={overrideMut.isPending} onClick={handleSaveOverride}>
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

          <Panel
            id="changes"
            title="All change events"
            description="Normalised across git, gitops, k8s_audit, and feature_flag sources."
          >
            {incident.changes && incident.changes.length > 0 ? (
              <div className="-m-4 overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <caption className="sr-only">Normalised change events across all 4 sources</caption>
                  <thead className="bg-slate-50">
                    <tr>
                      <Th>Source</Th>
                      <Th>Object</Th>
                      <Th>Change</Th>
                      <Th>Author</Th>
                      <Th>Commit</Th>
                      <Th>Time</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {incident.changes.map((c) => (
                      <tr key={c.id}>
                        <Td className="whitespace-nowrap">
                          <Badge tone={c.is_emergency ? 'amber' : 'neutral'}>{c.source}</Badge>
                          {c.is_emergency && <span className="ml-1 text-[10px] font-semibold text-amber-800">EMERG</span>}
                        </Td>
                        <Td className="whitespace-nowrap font-mono">
                          {c.object_kind}/{c.object_name}
                        </Td>
                        <Td className="font-mono text-slate-700">
                          {c.field}: {c.previous_value} → {c.current_value}
                        </Td>
                        <Td className="whitespace-nowrap text-slate-600">{c.author}</Td>
                        <Td className="whitespace-nowrap font-mono text-slate-600">{c.commit_sha.slice(0, 7)}</Td>
                        <Td className="whitespace-nowrap text-slate-500">
                          <span title={fmtUtc(c.committed_at)}>{fmtLocal(c.committed_at)}</span>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState>No change events recorded for this incident window.</EmptyState>
            )}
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
              <div className="flex flex-wrap items-center gap-1 text-[11px]">
                <Badge tone={incident.approvalGranted ? 'green' : 'neutral'}>1. Approve</Badge>
                <span className="text-slate-400">→</span>
                <Badge tone={incident.remediationResult ? 'green' : 'neutral'}>2. Execute</Badge>
                <span className="text-slate-400">→</span>
                <Badge tone={incident.verified?.cause_reverted && incident.verified?.symptom_cleared ? 'green' : 'neutral'}>
                  3. Verify
                </Badge>
                <span className="text-slate-400">→</span>
                <Badge tone={incident.status === 'RESOLVED' ? 'green' : 'neutral'}>4. Close</Badge>
              </div>
              {approvalBlock && (
                <div role="alert" className="rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                  <p className="font-mono font-semibold">Approval blocked · {approvalBlock.code}</p>
                  <p className="mt-1">{approvalBlock.message}</p>
                </div>
              )}
              {conflict && (
                <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-xs text-red-900">
                  <p className="font-mono font-semibold">{conflict.code}</p>
                  <p className="mt-1">{conflict.message}</p>
                </div>
              )}
              {replayNote && (
                <div aria-live="polite" className="rounded border border-sky-200 bg-sky-50 p-2.5 text-xs text-sky-900">
                  {replayNote}
                </div>
              )}
              {approval && (
                <dl>
                  <Field label="Action">{approval.action}</Field>
                  <Field label="Target">{approval.target}</Field>
                </dl>
              )}
              <div className="space-y-1">
                <label htmlFor="exec-idem-key" className="block text-xs font-medium text-slate-700">
                  Idempotency key
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="exec-idem-key"
                    type="text"
                    value={idemKey}
                    onChange={(e) => setIdemKey(e.target.value)}
                    className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 font-mono text-[11px] text-slate-900"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setIdemKey(`exec-${id}-${Date.now()}`)}
                  >
                    New key
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={
                    approveMut.isPending ||
                    incident.approvalGranted ||
                    incident.status === 'RESOLVED' ||
                    Boolean(approvalBlock)
                  }
                  onClick={() => approveMut.mutate()}
                >
                  {incident.approvalGranted ? 'Approved' : 'Approve'}
                </Button>
                <Button
                  disabled={executeMut.isPending || incident.status === 'RESOLVED'}
                  onClick={() => executeMut.mutate()}
                >
                  Execute
                </Button>
              </div>
              {incident.remediationResult && (
                <pre className="max-h-36 overflow-auto rounded bg-slate-900 p-2.5 font-mono text-[11px] text-slate-100">
                  {JSON.stringify(incident.remediationResult, null, 2)}
                </pre>
              )}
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
                    variant="secondary"
                    disabled={verifyMut.isPending || incident.status === 'RESOLVED'}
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
              <div className="space-y-2 border-t border-slate-200 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">Post-Incident Review (R14)</span>
                  <Button size="sm" variant="secondary" disabled={pirLoading} onClick={() => void handleGeneratePir()}>
                    {pirLoading ? 'Generating…' : pirMarkdown ? 'Refresh PIR' : 'Generate PIR'}
                  </Button>
                </div>
                {pirMarkdown && (
                  <div className="space-y-1.5">
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-slate-900 p-2.5 font-mono text-[11px] text-slate-100">
                      {pirMarkdown}
                    </pre>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        void navigator.clipboard.writeText(pirMarkdown).then(() => setPirCopied(true))
                      }}
                    >
                      {pirCopied ? 'Copied Markdown' : 'Copy Markdown'}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </Panel>

          <Panel id="facts" title="Record">
            <dl>
              <Field label="Incident">
                <Mono>{incident.id}</Mono>
              </Field>
              <Field label="Objective">
                {incident.indicator.objective !== undefined
                  ? fmtPct(incident.indicator.objective, 1)
                  : sample
                    ? fmtPct(sample.objective, 1)
                    : '—'}
              </Field>
              <Field label="Window">
                {incident.window
                  ? `${fmtLocal(incident.window.start)}–${fmtLocal(incident.window.end)}`
                  : '—'}
              </Field>
              <Field label="Detected">{fmtLocal(incident.detectedAt)}</Field>
              {incident.reasoningMode && <Field label="Reasoning">{incident.reasoningMode}</Field>}
            </dl>
          </Panel>
        </aside>
      </div>
    </div>
  )
}
