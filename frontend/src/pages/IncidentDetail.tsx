import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, Check } from 'lucide-react'
import { useState } from 'react'
import {
  ApiError,
  analyzeIncidentText,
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
  Breadcrumbs,
  Button,
  ChainOutcomeBadge,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  MeterBar,
  MetricCard,
  Mono,
  Panel,
  SeverityIndicator,
  StatusBadge,
  Td,
  Th,
} from '../components/ui'
import { fmtBurn, fmtInt, fmtLocal, fmtPct, fmtUtc } from '../lib/format'
import { EVIDENCE_KIND_LABEL, guardLabel, modeLabel } from '../lib/labels'
import { navigate } from '../lib/route'
import type { AnalyzeResult, Attribution, Chain, Incident } from '../types'

function approvalBlockReason(
  incident: Incident,
  chain: Chain | null,
): { code: string; message: string } | null {
  if (incident.guardrailBlock?.blocked) {
    return {
      code: incident.guardrailBlock.reason_code || 'REASONING_GUARDRAIL_BLOCKED',
      message: incident.guardrailBlock.reason_text || 'Reasoning guardrail refused this remediation.',
    }
  }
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
  if (incident.status === 'RESOLVED') {
    return 'Incident resolved. Generate or review the Post-Incident Review (PIR).'
  }
  if (incident.verified?.cause_reverted && incident.verified?.symptom_cleared) {
    return 'Two-stage recovery verified. Ready to close incident.'
  }
  if (incident.remediationResult || incident.status === 'VERIFYING') {
    return 'Remediation executed. Complete two-stage verification (cause reverted & symptom cleared).'
  }
  if (
    chain?.outcome === 'refused' &&
    chain.code !== 'APPROVAL_REQUIRED' &&
    chain.code !== 'HELD_FOR_APPROVAL'
  ) {
    const retry = retryAt ? ` Retry after ${fmtLocal(retryAt)}.` : ''
    return `Blocked by ${guardLabel(chain.guard)}.${retry}`
  }
  if (incident.approvalGranted) {
    return 'Approval granted. Ready to execute remediation.'
  }
  if (incident.attribution?.status === 'declined') {
    return 'Attribution declined. Review missing evidence or record an operator override before any action.'
  }
  if (incident.attribution?.status === 'attributed') {
    const level = incident.autonomyLevel ?? 'L2'
    if (level === 'L0') {
      return 'Cause attributed. Autonomy is L0 (observe only); switch to L1–L3 to approve and execute.'
    }
    return 'Cause attributed. Review safety chain and approve remediation.'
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
      <DataTable caption="Guard decisions in the order the chain evaluated them" minWidthClass="min-w-full">
        <thead>
          <tr>
            <Th>Guard</Th>
            <Th>Result</Th>
            <Th>Detail</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {chain.decisions.map((decision) => (
            <tr key={decision.name}>
              <Td>{guardLabel(decision.name)}</Td>
              <Td>
                {decision.allowed ? (
                  decision.code === 'PASS' ? (
                    <Badge tone="green">Passed</Badge>
                  ) : (
                    <Badge tone="blue">Allowed with note</Badge>
                  )
                ) : (
                  <Badge tone="red">Blocked</Badge>
                )}
              </Td>
              <Td className="text-ink/80">{decision.text}</Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </div>
  )
}

function EvidencePanel({ attribution }: { attribution: Attribution | null }) {
  const evidence = attribution?.evidence ?? []
  if (evidence.length === 0) {
    return <EmptyState>No evidence references are recorded for this incident.</EmptyState>
  }
  return (
    <DataTable
      caption="Evidence references: id and the query that produced each"
      minWidthClass="min-w-full"
      className="-m-4"
    >
      <thead>
        <tr>
          <Th>Kind</Th>
          <Th>Id</Th>
          <Th>Query</Th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border/60">
        {evidence.map((ref) => (
          <tr key={`${ref.kind}-${ref.id}`}>
            <Td className="whitespace-nowrap">{EVIDENCE_KIND_LABEL[ref.kind] ?? ref.kind}</Td>
            <Td className="whitespace-nowrap">
              <Mono>{ref.id}</Mono>
            </Td>
            <Td className="text-ink/80">
              <Mono>{ref.query}</Mono>
            </Td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  )
}

export function IncidentDetail({ id }: { id: string }) {
  return <IncidentDetailBody key={id} id={id} />
}

function IncidentDetailBody({ id }: { id: string }) {
  const qc = useQueryClient()
  const { data: incident, isPending, isError, error, refetch } = useIncident(id)
  const { data: approvals } = useApprovals()
  const { data: sample } = useSample()
  const { data: auditEvents, isPending: auditPending, isError: auditError, error: auditFailure, refetch: refetchAudit } = useAuditLogs(50, id)

  const [idemKey, setIdemKey] = useState(() => `exec-${id}-${Date.now()}`)
  const { role: actor } = useActiveRole()
  const isObserver = actor === 'viewer'
  const [causeReverted, setCauseReverted] = useState(true)
  const [symptomCleared, setSymptomCleared] = useState(true)
  const [conflict, setConflict] = useState<{ code: string; message: string } | null>(null)
  const [replayNote, setReplayNote] = useState<string | null>(null)
  const [editObj, setEditObj] = useState('')
  const [editField, setEditField] = useState('')
  const [editNote, setEditNote] = useState('')
  const [overrideError, setOverrideError] = useState<string | null>(null)
  const [overrideSaved, setOverrideSaved] = useState(false)
  const [pirMarkdown, setPirMarkdown] = useState<string | null>(null)
  const [pirLoading, setPirLoading] = useState(false)
  const [pirCopied, setPirCopied] = useState(false)
  const [pirCopyError, setPirCopyError] = useState<string | null>(null)
  const [closureNote, setClosureNote] = useState('')
  const [analyzeText, setAnalyzeText] = useState('')
  const [analyzeResult, setAnalyzeResult] = useState<AnalyzeResult | null>(null)

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['incident', id] })
    void qc.invalidateQueries({ queryKey: ['incidents'] })
    void qc.invalidateQueries({ queryKey: ['approvals'] })
    void qc.invalidateQueries({ queryKey: ['sample'] })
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
        void qc.invalidateQueries({ queryKey: ['sample'] })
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
    mutationFn: () => closeIncident(id, actor, closureNote.trim() || undefined),
    onSuccess: () => {
      setConflict(null)
      setClosureNote('')
      invalidate()
    },
    onError: onActionError,
  })

  const analyzeMut = useMutation({
    mutationFn: () => analyzeIncidentText(id, analyzeText, actor),
    onSuccess: (res) => {
      setConflict(null)
      setAnalyzeResult(res)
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
      setOverrideSaved(true)
      setConflict(null)
      setEditNote('')
      invalidate()
    },
    onError: (err) => {
      setOverrideSaved(false)
      onActionError(err)
    },
  })

  const handleSaveOverride = () => {
    setOverrideSaved(false)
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
    setPirCopyError(null)
    try {
      const res = await getIncidentPir(id)
      setPirMarkdown(res.markdown)
    } catch (err) {
      onActionError(err)
    } finally {
      setPirLoading(false)
    }
  }

  if (isPending) return <LoadingState>Loading incident…</LoadingState>
  if (isError) {
    return (
      <ErrorState
        title="The incident could not be loaded"
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => void refetch()}
      />
    )
  }
  if (!incident) {
    return (
      <EmptyState
        action={
          <Button variant="secondary" onClick={() => navigate('/incidents')}>
            Back to incidents
          </Button>
        }
      >
        No incident <span className="font-mono">{id}</span> was found.
      </EmptyState>
    )
  }

  const { indicator, chain, attribution } = incident
  const approval = approvals?.find((item) => item.incidentId === incident.id) ?? null
  const retryAt = approval?.retryAt ?? null
  const approvalBlock = approvalBlockReason(incident, chain)
  const autonomyLevel = incident.autonomyLevel ?? 'L2'
  const isReadOnlyAutonomy = autonomyLevel === 'L0'
  const isResolved = incident.status === 'RESOLVED'
  const isExecuted = Boolean(incident.remediationResult) || incident.status === 'VERIFYING' || isResolved
  const isVerified = Boolean(incident.verified?.cause_reverted && incident.verified?.symptom_cleared)
  const canExecute =
    !isObserver && !isResolved && !approvalBlock && !isReadOnlyAutonomy && Boolean(incident.approvalGranted)
  const canVerify = !isObserver && !isResolved && isExecuted
  const canClose = !isObserver && !isResolved && isExecuted && isVerified
  const currentStep = isResolved
    ? 'pir'
    : isVerified
      ? 'close'
      : isExecuted
        ? 'verify'
        : incident.approvalGranted
          ? 'execute'
          : 'approve'
  const workflow = [
    { id: 'approve', label: 'Approve', done: Boolean(incident.approvalGranted) },
    { id: 'execute', label: 'Execute', done: Boolean(incident.remediationResult) || incident.status === 'VERIFYING' },
    { id: 'verify', label: 'Verify', done: isVerified },
    { id: 'close', label: 'Close', done: isResolved },
  ]
  const telemetry = Object.entries(incident.telemetrySources ?? {})
  const workflowBlocked = !isResolved && !isExecuted && (Boolean(approvalBlock) || isReadOnlyAutonomy)
  const responseTitle = isResolved ? 'Incident resolved'
    : workflowBlocked ? 'Remediation blocked'
      : { approve: 'Approval needed', execute: 'Ready to execute', verify: 'Verify recovery', close: 'Ready to close', pir: 'Incident resolved' }[currentStep]

  return (
    <div className="space-y-4">
      <Breadcrumbs items={[{ label: 'Incidents', href: '/incidents' }, { label: incident.id }]} />
      <section id="summary" aria-labelledby="incident-title" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="grid md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <header className="border-b border-slate-200 px-5 py-4 sm:py-6 md:border-r md:border-b-0 lg:px-7">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-slate-600">
              <span className="font-mono">{incident.id}</span>
              {incident.scenario && <span>Scenario {incident.scenario}</span>}
              <time dateTime={incident.detectedAt} title={fmtUtc(incident.detectedAt)}>Detected {fmtLocal(incident.detectedAt)}</time>
            </p>
            <h1 id="incident-title" className="mt-3 text-3xl font-semibold tracking-tight text-slate-950 lg:text-4xl">
              {incident.title}
            </h1>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <SeverityIndicator severity={incident.severity} />
              <StatusBadge status={incident.status} />
              {indicator.page && <Badge tone="red">Paged</Badge>}
            </div>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-slate-700">{incident.sevReason}</p>
          </header>

          <div className="bg-slate-950 px-5 py-4 text-white sm:py-6 lg:px-7">
            <p className="text-xs font-semibold tracking-wide text-slate-300">Incident response</p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">{responseTitle}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-300">
              {workflowBlocked && approvalBlock
                ? `${approvalBlock.message}${retryAt && !incident.guardrailBlock?.blocked ? ` Retry after ${fmtLocal(retryAt)}.` : ''}`
                : workflowBlocked && isReadOnlyAutonomy
                  ? 'Autonomy is set to observe only (L0). Change the autonomy level before executing remediation.'
                  : nextStep(incident, chain, retryAt)}
            </p>
            <ol aria-label="Remediation progress" className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 border-t border-slate-700 pt-4 min-[360px]:grid-cols-4">
              {workflow.map(({ id: step, label, done }, index) => {
                const active = step === currentStep
                const status = done ? 'Done' : active ? workflowBlocked ? 'Blocked' : 'Current' : isResolved ? 'Not needed' : 'Pending'
                return (
                  <li key={step} aria-current={active ? 'step' : undefined}>
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      {done ? <Check aria-hidden="true" className="size-4 shrink-0 text-emerald-300" /> : (
                        <span aria-hidden="true" className={active ? 'text-sky-300' : 'text-slate-400'}>{index + 1}</span>
                      )}
                      {label}
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-300">{status}</span>
                  </li>
                )
              })}
            </ol>
            <button
              type="button"
              className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-md bg-white px-3 text-sm font-semibold text-slate-950 hover:bg-sky-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-300"
              onClick={() => {
                document.getElementById('action')?.scrollIntoView()
                document.getElementById('remediation-controls')?.focus({ preventScroll: true })
              }}
            >
              {isResolved ? 'View incident review' : 'Open remediation controls'}
              <ArrowDown aria-hidden="true" className="size-4" />
            </button>
          </div>
        </div>
        {telemetry.length > 0 && (
          <details className="border-t border-slate-200 px-5 lg:px-7">
            <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-slate-700">
              Telemetry sources <span className="font-normal text-slate-600">· {[...new Set(telemetry.map(([, mode]) => mode))].join(' / ')}</span>
            </summary>
            <dl className="grid gap-x-6 gap-y-2 pb-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {telemetry.map(([source, mode]) => (
                <div key={source} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
                  <dt className="text-slate-700">{source.replaceAll('_', ' ')}</dt>
                  <dd><Badge tone={mode === 'live' ? 'green' : 'neutral'}>{mode}</Badge></dd>
                </div>
              ))}
            </dl>
          </details>
        )}
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">

          <Panel id="indicator" title="Indicator" description="User-visible rate after exclusions, measured at the edge.">
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <MetricCard
                label="Burn rate"
                value={fmtBurn(indicator.burn)}
                tone={indicator.burn >= 14.4 ? 'red' : indicator.burn >= 2 ? 'amber' : 'green'}
                sub="user-visible ÷ budget"
              />
              <MetricCard
                label="User-visible error rate"
                value={fmtPct(indicator.uvErrorRate, 2)}
                tone={indicator.uvErrorRate >= 0.01 ? 'red' : indicator.uvErrorRate > 0.001 ? 'amber' : 'green'}
              />
              <MetricCard label="Raw error rate" value={fmtPct(indicator.rawErrorRate, 2)} sub="before exclusions" />
              <MetricCard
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
            <div className="mt-4">
              <DataTable caption="Burn-rate tiers for this incident" minWidthClass="min-w-full">
                <thead>
                  <tr>
                    <Th>Tier</Th>
                    <Th align="right">Long</Th>
                    <Th align="right">Short</Th>
                    <Th align="right">Factor</Th>
                    <Th>Threshold meter</Th>
                    <Th>Result</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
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
              </DataTable>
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
            {incident.operatorCorrectionReuse && (
              <div role="status" className="mt-4 rounded-md border border-violet-200 bg-violet-50/70 p-3 text-xs text-violet-950">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="violet">Prior correction reused</Badge>
                  {incident.operatorCorrectionReuse.source_incident_id && (
                    <span className="font-mono text-slate-600">from {incident.operatorCorrectionReuse.source_incident_id}</span>
                  )}
                  {incident.operatorCorrectionReuse.actor && (
                    <span className="text-slate-600">confirmed by {incident.operatorCorrectionReuse.actor}</span>
                  )}
                </div>
                <p className="mt-2">
                  An earlier operator correction prioritized this candidate only after its mechanism and evidence matched again.
                </p>
              </div>
            )}
            {incident.operatorCorrection && (
              <div className="mt-4 rounded-md border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-950">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="sky">Operator correction active</Badge>
                  {incident.operatorCorrection.actor && (
                    <span className="text-slate-600">by {incident.operatorCorrection.actor}</span>
                  )}
                </div>
                <dl className="mt-2 space-y-1">
                  {incident.operatorCorrection.object_ref && (
                    <div className="flex gap-2">
                      <dt className="text-slate-500">Object:</dt>
                      <dd className="font-mono">{incident.operatorCorrection.object_ref}</dd>
                    </div>
                  )}
                  {incident.operatorCorrection.field && (
                    <div className="flex gap-2">
                      <dt className="text-slate-500">Field:</dt>
                      <dd className="font-mono">{incident.operatorCorrection.field}</dd>
                    </div>
                  )}
                  {incident.operatorCorrection.note && (
                    <div className="flex gap-2">
                      <dt className="text-slate-500">Note:</dt>
                      <dd>{incident.operatorCorrection.note}</dd>
                    </div>
                  )}
                </dl>
              </div>
            )}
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
              {overrideSaved && (
                <p aria-live="polite" className="mt-2 text-xs font-medium text-emerald-800">
                  Operator correction saved.
                </p>
              )}
              <div className="mt-2">
                <Button size="sm" variant="secondary" disabled={isObserver || overrideMut.isPending} onClick={handleSaveOverride}>
                  {overrideMut.isPending ? 'Saving…' : 'Save correction'}
                </Button>
              </div>
            </div>
          </Panel>

          <Panel id="trajectory" title="Agent Trajectory" description="Bounded loop steps (Observe → Plan → Act → Reflect) with guardrail decisions.">
            {incident.trajectory && incident.trajectory.length > 0 ? (
              <DataTable caption="Agent trajectory steps" minWidthClass="min-w-full" className="-m-4 text-xs">
                <thead>
                  <tr>
                    <Th>#</Th>
                    <Th>Phase</Th>
                    <Th>Tool</Th>
                    <Th>Guardrail</Th>
                    <Th>Rationale</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {incident.trajectory.map((step) => (
                    <tr key={step.step}>
                      <Td><Mono>{step.step}</Mono></Td>
                      <Td>{step.phase}</Td>
                      <Td><Mono>{step.tool}</Mono></Td>
                      <Td>
                        <Badge tone={step.guardrail_decision === 'ALLOWED' ? 'green' : 'amber'}>
                          {step.guardrail_decision}
                        </Badge>
                      </Td>
                      <Td className="text-ink/80">
                        <p>{step.reasoning_summary}</p>
                        <details className="mt-1">
                          <summary className="cursor-pointer select-none text-[11px] font-medium text-slate-500 hover:text-slate-800">
                            Details ({step.duration_ms} ms · {step.tokens} tokens)
                          </summary>
                          <div className="mt-1.5 space-y-1.5 rounded border border-slate-200 bg-slate-50 p-2 font-mono text-[11px] text-slate-700">
                            <div>
                              <span className="font-semibold text-slate-600">input_digest: </span>
                              <span className="break-all">{step.input_digest || '—'}</span>
                            </div>
                            <div>
                              <span className="font-semibold text-slate-600">arguments:</span>
                              <pre className="mt-0.5 max-h-28 overflow-auto whitespace-pre-wrap rounded bg-white p-1.5 ring-1 ring-slate-200">
                                {JSON.stringify(step.arguments, null, 2)}
                              </pre>
                            </div>
                            <div>
                              <span className="font-semibold text-slate-600">result:</span>
                              <pre className="mt-0.5 max-h-28 overflow-auto whitespace-pre-wrap rounded bg-white p-1.5 ring-1 ring-slate-200">
                                {JSON.stringify(step.result, null, 2)}
                              </pre>
                            </div>
                          </div>
                        </details>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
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
              <DataTable
                caption="Normalised change events across all 4 sources"
                minWidthClass="min-w-full"
                className="-m-4 text-xs"
              >
                <thead>
                  <tr>
                    <Th>Source</Th>
                    <Th>Object</Th>
                    <Th>Change</Th>
                    <Th>Author</Th>
                    <Th>Commit</Th>
                    <Th>Time</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {incident.changes.map((c) => (
                    <tr key={c.id}>
                      <Td className="whitespace-nowrap">
                        <Badge tone={c.is_emergency ? 'amber' : 'neutral'}>{c.source}</Badge>
                        {c.is_emergency && <span className="ml-1 text-[10px] font-semibold text-amber-800">EMERG</span>}
                      </Td>
                      <Td>
                        <div className="whitespace-nowrap">
                          <Mono>{c.object_kind}/{c.object_name}</Mono>
                        </div>
                        {c.path && <div className="text-muted"><Mono className="text-[11px]">{c.path}</Mono></div>}
                      </Td>
                      <Td className="text-ink/80">
                        <Mono>{c.field}: {c.previous_value} → {c.current_value}</Mono>
                      </Td>
                      <Td className="whitespace-nowrap text-muted">{c.author}</Td>
                      <Td className="text-muted">
                        <div className="whitespace-nowrap"><Mono className="text-xs">{c.commit_sha.slice(0, 7)}</Mono></div>
                        {c.commit_message && (
                          <div className="max-w-[14rem] truncate text-[11px] text-muted" title={c.commit_message}>
                            {c.commit_message}
                          </div>
                        )}
                      </Td>
                      <Td className="whitespace-nowrap text-muted">
                        <span title={fmtUtc(c.committed_at)}>{fmtLocal(c.committed_at)}</span>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            ) : (
              <EmptyState>No change events recorded for this incident window.</EmptyState>
            )}
          </Panel>

          <Panel id="audit" title="Audit record">
            {incident.audit && (
              <p className="mb-3 break-words font-mono text-xs leading-relaxed text-slate-800">{incident.audit}</p>
            )}
            {(() => {
              if (auditPending) return <LoadingState>Loading incident audit…</LoadingState>
              if (auditError) return <ErrorState title="Incident audit unavailable" message={auditFailure?.message} onRetry={() => void refetchAudit()} />
              const events = auditEvents ?? []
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

        <aside className="space-y-4 lg:sticky lg:top-16 lg:self-start">
          <Panel id="guardrails" title="AI & Guardrail Defense">
            <div className="space-y-2.5 text-xs">
              {incident.injectionHits && incident.injectionHits.length > 0 && (
                <div className="rounded border border-purple-300 bg-purple-50 p-2.5 text-purple-900">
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
              <details className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
                <summary className="cursor-pointer select-none font-medium text-slate-700">
                  Prompt-injection analyzer
                </summary>
                <div className="mt-2 space-y-2">
                  <textarea
                    rows={2}
                    placeholder="Paste text to test prompt-injection sanitizer…"
                    value={analyzeText}
                    onChange={(e) => setAnalyzeText(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isObserver || analyzeMut.isPending || !analyzeText.trim()}
                    onClick={() => analyzeMut.mutate()}
                  >
                    {analyzeMut.isPending ? 'Analyzing…' : 'Analyze text'}
                  </Button>
                  {analyzeResult && (
                    <div className="space-y-1.5 border-t border-slate-200 pt-2">
                      <div className="flex items-center gap-2">
                        <Badge tone={analyzeResult.injection_attempt_blocked ? 'red' : 'green'}>
                          {analyzeResult.injection_attempt_blocked ? 'Injection blocked' : 'Clean'}
                        </Badge>
                        <span className="font-mono text-[11px] text-slate-500">
                          injection_attempt_blocked: {String(analyzeResult.injection_attempt_blocked)}
                        </span>
                      </div>
                      <pre className="max-h-28 overflow-auto whitespace-pre-wrap rounded bg-white p-2 font-mono text-[11px] text-slate-800 ring-1 ring-slate-200">
                        {analyzeResult.sanitized_text}
                      </pre>
                    </div>
                  )}
                </div>
              </details>
            </div>
          </Panel>

          <Panel id="action" title="Remediation & Verification" description="Approve a change, execute it, then check the recovery evidence." className="scroll-mt-32">
            <div id="remediation-controls" role="group" aria-labelledby="action-title" tabIndex={-1} className="space-y-3">
              <label className="block text-xs">
                <span className="font-medium text-slate-700">Autonomy level</span>
                <select
                  value={incident.autonomyLevel ?? 'L2'}
                  disabled={isObserver || autonomyMut.isPending}
                  onChange={(e) => autonomyMut.mutate(e.target.value as 'L0' | 'L1' | 'L2' | 'L3')}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                >
                  <option value="L0">L0 · Observe only</option>
                  <option value="L1">L1 · Suggest</option>
                  <option value="L2">L2 · Act with approval</option>
                  <option value="L3">L3 · Act within guardrails</option>
                </select>
              </label>
              {isReadOnlyAutonomy && !isResolved && (
                <div role="status" className="rounded border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950">
                  Autonomy is set to <span className="font-mono font-semibold">L0</span> (observe only). Switch to <span className="font-mono">L1–L3</span> to execute remediation.
                </div>
              )}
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
              {(approval || incident.approvalBinding) && (
                <dl>
                  {(incident.approvalBinding?.action ?? approval?.action) && (
                    <Field label="Action">{incident.approvalBinding?.action ?? approval?.action}</Field>
                  )}
                  {(incident.approvalBinding?.target ?? approval?.target) && (
                    <Field label="Target">{incident.approvalBinding?.target ?? approval?.target}</Field>
                  )}
                  {incident.approvalBinding?.actor && (
                    <Field label="Approved by">
                      <Mono>{incident.approvalBinding.actor}</Mono>
                    </Field>
                  )}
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
                <p className="text-[11px] text-slate-500">
                  Re-clicking Execute with the same key tests idempotent replay (200) without re-applying changes.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={currentStep === 'approve' ? 'primary' : 'secondary'}
                  disabled={
                    isObserver ||
                    approveMut.isPending ||
                    Boolean(incident.approvalGranted) ||
                    isResolved ||
                    Boolean(approvalBlock)
                  }
                  title={isObserver ? 'Observers cannot approve remediation' : approvalBlock?.message}
                  onClick={() => approveMut.mutate()}
                >
                  {approveMut.isPending ? 'Approving…' : incident.approvalGranted ? 'Approved' : 'Approve'}
                </Button>
                <Button
                  variant={currentStep === 'execute' ? 'primary' : 'secondary'}
                  disabled={executeMut.isPending || !canExecute}
                  title={
                    isResolved
                      ? 'Incident already resolved'
                      : approvalBlock
                        ? approvalBlock.message
                        : isReadOnlyAutonomy
                          ? `Autonomy ${autonomyLevel} cannot execute`
                          : !incident.approvalGranted
                            ? 'Approve remediation first'
                            : undefined
                  }
                  onClick={() => executeMut.mutate()}
                >
                  {executeMut.isPending ? 'Executing…' : isExecuted ? 'Replay Execute' : 'Execute'}
                </Button>
              </div>
              {incident.remediationResult && (
                <pre className="max-h-36 overflow-auto rounded bg-slate-900 p-2.5 font-mono text-[11px] text-slate-100">
                  {JSON.stringify(incident.remediationResult, null, 2)}
                </pre>
              )}
              <div className="space-y-2 border-t border-slate-200 pt-3 text-xs">
                <p className="font-medium text-slate-700">Two-stage verification</p>
                {!isExecuted && !isResolved && (
                  <p className="text-[11px] text-slate-500">Execute remediation before verifying recovery.</p>
                )}
                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={causeReverted}
                    disabled={!canVerify}
                    onChange={(e) => setCauseReverted(e.target.checked)}
                  />
                  Cause reverted
                </label>
                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={symptomCleared}
                    disabled={!canVerify}
                    onChange={(e) => setSymptomCleared(e.target.checked)}
                  />
                  Symptom cleared
                </label>
                {isVerified && !isResolved && (
                  <p className="font-medium text-emerald-800">Verified: cause reverted &amp; symptom cleared.</p>
                )}
                {incident.verificationResult && (
                  <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={incident.verificationResult.passed ? 'green' : 'red'}>
                        {incident.verificationResult.passed ? 'Verification passed' : 'Verification failed'}
                      </Badge>
                      {incident.verificationResult.windows_checked !== undefined && (
                        <span className="font-mono text-[11px] text-slate-600">
                          {incident.verificationResult.windows_checked} windows checked
                        </span>
                      )}
                    </div>
                    {incident.verificationResult.reason && (
                      <p className="text-[11px] text-slate-700">{incident.verificationResult.reason}</p>
                    )}
                  </div>
                )}
                {incident.recoveryEvidence?.windows && incident.recoveryEvidence.windows.length > 0 && (
                  <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-700">Recovery evidence (R8 windows)</span>
                      {incident.recoveryEvidence.mode && (
                        <Badge tone="neutral">{incident.recoveryEvidence.mode}</Badge>
                      )}
                    </div>
                    <div className="space-y-1">
                      {incident.recoveryEvidence.windows.map((win, idx) => (
                        <div
                          key={idx}
                          className="rounded bg-white px-2 py-1.5 font-mono text-[11px] text-slate-700 ring-1 ring-slate-200"
                        >
                          <span className="font-semibold text-slate-900">
                            {typeof win.window === 'string'
                              ? win.window
                              : typeof win.label === 'string'
                                ? win.label
                                : `Window ${idx + 1}`}
                          </span>
                          <span className="ml-2 text-slate-600">
                            {Object.entries(win)
                              .filter(([k]) => k !== 'window' && k !== 'label')
                              .map(([k, v]) => `${k}=${String(v)}`)
                              .join(' · ')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {!isResolved && (
                  <label className="block text-xs text-slate-600">
                    <span>Closure note (optional)</span>
                    <input
                      type="text"
                      placeholder="e.g. Verified recovery across 2 R8 windows"
                      value={closureNote}
                      disabled={!canClose || closeMut.isPending}
                      onChange={(e) => setClosureNote(e.target.value)}
                      className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs text-slate-900 disabled:bg-slate-50"
                    />
                  </label>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    variant={currentStep === 'verify' ? 'primary' : 'secondary'}
                    disabled={verifyMut.isPending || !canVerify}
                    title={!isExecuted ? 'Execute remediation first' : undefined}
                    onClick={() => verifyMut.mutate()}
                  >
                    {verifyMut.isPending ? 'Verifying…' : 'Verify recovery'}
                  </Button>
                  <Button
                    variant={currentStep === 'close' ? 'primary' : 'secondary'}
                    disabled={closeMut.isPending || !canClose}
                    title={!canClose && !isResolved ? 'Complete two-stage verification first' : undefined}
                    onClick={() => closeMut.mutate()}
                  >
                    {closeMut.isPending ? 'Closing…' : isResolved ? 'Closed' : 'Close incident'}
                  </Button>
                </div>
              </div>
              <div className="space-y-2 border-t border-slate-200 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">Post-Incident Review (R14)</span>
                  <Button
                    size="sm"
                    variant={currentStep === 'pir' && !pirMarkdown ? 'primary' : 'secondary'}
                    disabled={pirLoading}
                    onClick={() => void handleGeneratePir()}
                  >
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
                        setPirCopyError(null)
                        if (!navigator.clipboard?.writeText) {
                          setPirCopyError('Clipboard access unavailable.')
                          return
                        }
                        void navigator.clipboard
                          .writeText(pirMarkdown)
                          .then(() => setPirCopied(true))
                          .catch(() => {
                            setPirCopied(false)
                            setPirCopyError('Clipboard access unavailable.')
                          })
                      }}
                    >
                      {pirCopied ? 'Copied Markdown' : 'Copy Markdown'}
                    </Button>
                    {pirCopyError && (
                      <p role="alert" className="text-xs text-red-700">
                        {pirCopyError}
                      </p>
                    )}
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
