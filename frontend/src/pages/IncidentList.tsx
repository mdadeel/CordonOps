import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { loadScenario, setReasoningAdapter } from '../api/client'
import { useIncidents, useSample, useScenarios } from '../api/queries'
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorState,
  Kpi,
  LoadingState,
  MeterBar,
  PageHeader,
  Panel,
  SeverityIndicator,
  StatusBadge,
  Td,
  Th,
} from '../components/ui'
import { fmtBurn, fmtInt, fmtLocal, fmtPct, fmtUtc } from '../lib/format'
import { modeLabel } from '../lib/labels'
import { useActiveRole } from '../lib/role'
import { navigate, useHashSearch } from '../lib/route'
import type { Incident, ScenarioInfo } from '../types'

function causeCell(incident: Incident) {
  const attribution = incident.attribution
  if (!attribution) return <span className="text-slate-500">Not yet attributed</span>
  if (attribution.status === 'attributed' && attribution.object) {
    return (
      <span className="font-mono text-[0.8125rem]">
        {attribution.object} · {attribution.commit}
      </span>
    )
  }
  return (
    <span className="text-slate-700">
      Declined <span className="text-slate-500">({modeLabel(attribution.mode)})</span>
    </span>
  )
}

function ScenarioGroup({
  label,
  items,
  loadedScenarios,
  pending,
  loadingId,
  recommendId,
  onLoad,
}: {
  label: string
  items: ScenarioInfo[]
  loadedScenarios: Set<string>
  pending: boolean
  loadingId: string | null
  recommendId?: string
  onLoad: (id: string) => void
}) {
  if (items.length === 0) return null
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {items.map((sc) => {
          const loaded = loadedScenarios.has(sc.id)
          const isLoading = loadingId === sc.id
          const isRecommended = !loaded && recommendId === sc.id
          return (
            <button
              key={sc.id}
              type="button"
              disabled={pending}
              title={sc.title ?? `Scenario ${sc.id}`}
              onClick={() => onLoad(sc.id)}
              className={`rounded border px-2.5 py-1 text-left text-xs disabled:opacity-50 ${
                loaded
                  ? 'border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100'
                  : isRecommended
                    ? 'border-emerald-400 bg-emerald-50 text-emerald-950 hover:bg-emerald-100'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              <span className="font-mono font-semibold">{sc.id}</span>
              {isLoading ? (
                <span className="ml-1.5 font-medium text-sky-800">Loading…</span>
              ) : (
                sc.title && <span className="ml-1.5 text-slate-600">{sc.title}</span>
              )}
              {isRecommended && !isLoading && (
                <span className="ml-1.5 rounded bg-emerald-200/70 px-1 py-0.5 text-[10px] font-semibold text-emerald-900">
                  Start here
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function IncidentList() {
  const qc = useQueryClient()
  const { role } = useActiveRole()
  const hashSearch = useHashSearch()
  const scenarioParam = useMemo(
    () => new URLSearchParams(hashSearch).get('scenario')?.trim() || null,
    [hashSearch],
  )
  const autoLoadedRef = useRef<string | null>(null)
  const { data, isPending, isError, error, refetch } = useIncidents()
  const { data: sample } = useSample()
  const { data: scenarios } = useScenarios()
  const [filter, setFilter] = useState<'all' | 'action' | 'resolved'>('all')

  const replay = useMutation({
    mutationFn: (scenarioId: string) => loadScenario(scenarioId, role),
    onSuccess: (inc) => {
      qc.setQueryData(['incident', inc.id], inc)
      qc.setQueryData<Incident[]>(['incidents'], (prev) => {
        const rest = (prev ?? []).filter((item) => item.id !== inc.id)
        return [inc, ...rest]
      })
      void qc.invalidateQueries({ queryKey: ['incidents'] })
      void qc.invalidateQueries({ queryKey: ['sample'] })
      void qc.invalidateQueries({ queryKey: ['audit-logs'] })
      void qc.invalidateQueries({ queryKey: ['approvals'] })
      void qc.invalidateQueries({ queryKey: ['obs-health'] })
      void qc.invalidateQueries({ queryKey: ['calibration'] })
      void qc.invalidateQueries({ queryKey: ['notifications'] })
      navigate(`/incidents/${encodeURIComponent(inc.id)}`)
    },
  })

  const testGuardrails = useMutation({
    mutationFn: async () => {
      await setReasoningAdapter('fault', role)
      return loadScenario('A', role)
    },
    onSuccess: (inc) => {
      qc.setQueryData(['incident', inc.id], inc)
      qc.setQueryData<Incident[]>(['incidents'], (prev) => {
        const rest = (prev ?? []).filter((item) => item.id !== inc.id)
        return [inc, ...rest]
      })
      void qc.invalidateQueries({ queryKey: ['incidents'] })
      void qc.invalidateQueries({ queryKey: ['sample'] })
      void qc.invalidateQueries({ queryKey: ['reasoning-adapter'] })
      void qc.invalidateQueries({ queryKey: ['ready'] })
      void qc.invalidateQueries({ queryKey: ['audit-logs'] })
      void qc.invalidateQueries({ queryKey: ['approvals'] })
      void qc.invalidateQueries({ queryKey: ['obs-health'] })
      void qc.invalidateQueries({ queryKey: ['notifications'] })
      navigate(`/incidents/${encodeURIComponent(inc.id)}`)
    },
  })

  const replayMutate = replay.mutate
  useEffect(() => {
    if (!scenarioParam || role === 'viewer') return
    if (autoLoadedRef.current === scenarioParam) return
    autoLoadedRef.current = scenarioParam
    replayMutate(scenarioParam)
  }, [scenarioParam, role, replayMutate])

  const loadedScenarios = useMemo(
    () => new Set((data ?? []).map((inc) => inc.scenario)),
    [data],
  )

  const part1 = useMemo(
    () => (scenarios ?? []).filter((s) => s.group !== 'part2'),
    [scenarios],
  )
  const part2 = useMemo(
    () => (scenarios ?? []).filter((s) => s.group === 'part2'),
    [scenarios],
  )

  const filtered = useMemo(() => {
    const list = data ?? []
    if (filter === 'action') {
      return list.filter((inc) => inc.status !== 'RESOLVED')
    }
    if (filter === 'resolved') {
      return list.filter((inc) => inc.status === 'RESOLVED')
    }
    return list
  }, [data, filter])

  const merchantRows = (data ?? []).flatMap((inc) =>
    (inc.indicator.merchantSlis ?? []).map((m) => ({ ...m, incidentId: inc.id, scenario: inc.scenario })),
  )

  const win = data?.[0]?.window ?? sample?.window
  const openCount = (data ?? []).filter((i) => i.status !== 'RESOLVED').length
  const pagedCount = (data ?? []).filter((i) => i.indicator.page).length
  const resolvedCount = (data ?? []).filter((i) => i.status === 'RESOLVED').length
  const peakBurn = (data ?? []).reduce((max, i) => Math.max(max, i.indicator.burn), 0)
  const burnScale = Math.max(14.4, peakBurn)

  return (
    <div className="space-y-4">
      <PageHeader
        title="Incidents"
        subtitle={
          win
            ? `Indicator window ${fmtLocal(win.start)}–${fmtLocal(win.end)} (Asia/Dhaka)`
            : 'Bounded detection, attribution, safety chain, and verification queue'
        }
        actions={
          data && data.length > 0 ? (
            <div className="flex gap-1 rounded-lg border border-[#E2E8F0] bg-white p-0.5 text-xs">
              {(
                [
                  ['all', `All (${data.length})`],
                  ['action', `Open (${openCount})`],
                  ['resolved', `Resolved (${resolvedCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    filter === key ? 'bg-[#2563EB] text-white' : 'text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#172033]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : undefined
        }
      />

      {data && data.length > 0 && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Kpi label="Open queue" value={fmtInt(openCount)} tone={openCount > 0 ? 'amber' : 'green'} sub={`of ${data.length} loaded`} />
          <Kpi label="Paging (Tier 1)" value={fmtInt(pagedCount)} tone={pagedCount > 0 ? 'red' : 'neutral'} sub="requires immediate action" />
          <Kpi label="Resolved" value={fmtInt(resolvedCount)} tone={resolvedCount > 0 ? 'green' : 'neutral'} sub="verified & closed" />
          <Kpi
            label="Peak burn rate"
            value={fmtBurn(peakBurn)}
            tone={peakBurn >= 14.4 ? 'red' : peakBurn >= 2 ? 'amber' : 'green'}
            sub="14.4x page threshold"
          />
        </dl>
      )}

      <Panel
        title="Scenario Replay"
        description="Quick start: run Scenario A for a full SLO breach → approve → execute → verify → close walkthrough, or load any fixture into SQLite. Highlighted scenarios are currently loaded."
      >
        {scenarios && scenarios.length > 0 ? (
          <div className="space-y-3">
            <ScenarioGroup
              label="Part I · Core SLO & Safety (A–H)"
              items={part1}
              loadedScenarios={loadedScenarios}
              pending={replay.isPending || testGuardrails.isPending}
              loadingId={replay.isPending ? (replay.variables ?? null) : null}
              recommendId={loadedScenarios.size === 0 ? 'A' : undefined}
              onLoad={(id) => replay.mutate(id)}
            />
            <ScenarioGroup
              label="Part II · Agentic, Multi-Source & Adversarial (I–Q)"
              items={part2}
              loadedScenarios={loadedScenarios}
              pending={replay.isPending || testGuardrails.isPending}
              loadingId={replay.isPending ? (replay.variables ?? null) : null}
              onLoad={(id) => replay.mutate(id)}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
              <p className="text-[11px] text-slate-500">
                Faulty-LLM guardrail test switches reasoning mode to <span className="font-mono">fault</span> and replays Scenario A.
              </p>
              <button
                type="button"
                disabled={replay.isPending || testGuardrails.isPending}
                onClick={() => testGuardrails.mutate()}
                className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
              >
                <span className="font-mono font-semibold">R</span> ·{' '}
                {testGuardrails.isPending ? 'Testing guardrails…' : 'Test AI Guardrails (llm-faults.json)'}
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">Backend scenario catalog unavailable (offline fallback active).</p>
        )}
        {(replay.isError || testGuardrails.isError) && (
          <p role="alert" className="mt-2 text-xs text-red-700">
            Failed to load scenario: {((replay.error ?? testGuardrails.error) as Error).message}
          </p>
        )}
      </Panel>

      {merchantRows.length > 0 && (
        <Panel title="Merchant Watchlist" description="Per-merchant SLIs sliced independently of the global platform average.">
          <div className="flex flex-wrap gap-3">
            {merchantRows.map((m) => (
              <a
                key={`${m.incidentId}-${m.merchant_id}`}
                href={`#/incidents/${encodeURIComponent(m.incidentId)}`}
                className={`rounded border px-3 py-2 text-xs ${
                  m.status === 'CRITICAL'
                    ? 'border-red-300 bg-red-50 text-red-900'
                    : 'border-slate-200 bg-slate-50 text-slate-800'
                }`}
              >
                <span className="font-mono font-semibold">{m.merchant_id}</span> ·{' '}
                <span>{fmtPct(m.error_rate, 1)} error</span> ({m.errors}/{m.requests}) ·{' '}
                <Badge tone={m.status === 'CRITICAL' ? 'red' : 'green'}>{m.status}</Badge>
              </a>
            ))}
          </div>
        </Panel>
      )}

      <div className="rounded-lg border border-[#E2E8F0] bg-white">
        {isPending && <LoadingState>Loading incidents…</LoadingState>}
        {isError && (
          <div className="p-4">
            <ErrorState
              title="Incidents could not be loaded"
              message={error instanceof Error ? error.message : undefined}
              onRetry={() => void refetch()}
            />
          </div>
        )}
        {data && data.length === 0 && (
          <EmptyState>No open incidents yet. Select a scenario above to evaluate it end-to-end.</EmptyState>
        )}
        {data && data.length > 0 && filtered.length === 0 && (
          <EmptyState>No incidents match the selected filter.</EmptyState>
        )}
        {filtered.length > 0 && (
          <ul className="divide-y divide-[#E2E8F0] md:hidden" aria-label="Incidents">
            {filtered.map((incident) => (
              <li key={incident.id} className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <a href={`#/incidents/${encodeURIComponent(incident.id)}`} className="font-mono text-sm font-semibold text-[#2563EB] underline-offset-2 hover:underline">
                      {incident.id}
                    </a>
                    <p className="text-sm text-[#172033]">{incident.title}</p>
                  </div>
                  <span className="shrink-0 font-mono text-sm font-medium text-[#172033]">{fmtBurn(incident.indicator.burn)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <SeverityIndicator severity={incident.severity} />
                  {incident.indicator.page && <Badge tone="red">Paged</Badge>}
                  <StatusBadge status={incident.status} />
                  {incident.injectionHits && incident.injectionHits.length > 0 && <Badge tone="violet">Injection blocked</Badge>}
                  {incident.guardrailBlock?.blocked && <Badge tone="amber">Guardrail</Badge>}
                  {incident.indicator.lowTrafficSuppressed && <Badge tone="sky">Low traffic guard</Badge>}
                </div>
                <p className="text-sm text-[#64748B]">{causeCell(incident)}</p>
                <p className="text-xs text-[#64748B]">
                  {fmtInt(incident.indicator.errors)} of {fmtInt(incident.indicator.requests)} failed · detected {fmtLocal(incident.detectedAt)}
                </p>
              </li>
            ))}
          </ul>
        )}
        {filtered.length > 0 && (
          <DataTable
            caption="Incidents with status, severity, burn and cause"
            className="hidden md:block"
          >
            <thead>
              <tr>
                <Th>Incident</Th>
                <Th>Status</Th>
                <Th>Severity</Th>
                <Th align="right">Burn</Th>
                <Th align="right">Failed requests</Th>
                <Th>Cause</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]/70">
              {filtered.map((incident) => (
                <tr
                  key={incident.id}
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('a, button')) return
                    navigate(`/incidents/${encodeURIComponent(incident.id)}`)
                  }}
                  className="cursor-pointer hover:bg-[#F8FAFC]"
                >
                  <Td>
                    <a href={`#/incidents/${encodeURIComponent(incident.id)}`} className="font-medium text-[#2563EB] underline-offset-2 hover:underline">
                      <span className="font-mono text-[0.8125rem]">{incident.id}</span>
                    </a>
                    <div className="text-[#172033]">{incident.title}</div>
                    <div className="text-xs text-[#64748B]" title={fmtUtc(incident.detectedAt)}>
                      Detected {fmtLocal(incident.detectedAt)}
                    </div>
                  </Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge status={incident.status} />
                      {incident.injectionHits && incident.injectionHits.length > 0 && (
                        <Badge tone="violet">Injection blocked</Badge>
                      )}
                      {incident.guardrailBlock?.blocked && <Badge tone="amber">Guardrail</Badge>}
                    </div>
                  </Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SeverityIndicator severity={incident.severity} />
                      {incident.indicator.page && <Badge tone="red">Paged</Badge>}
                      {incident.indicator.lowTrafficSuppressed && <Badge tone="sky">Low traffic</Badge>}
                    </div>
                  </Td>
                  <Td align="right">
                    <div className="ml-auto flex w-24 flex-col items-end gap-1">
                      <span className="font-mono">{fmtBurn(incident.indicator.burn)}</span>
                      <MeterBar
                        value={incident.indicator.burn}
                        max={burnScale}
                        tone={incident.indicator.burn >= 14.4 ? 'red' : incident.indicator.burn >= 2 ? 'amber' : 'green'}
                        thresholdPct={(14.4 / burnScale) * 100}
                        label={`Burn rate ${fmtBurn(incident.indicator.burn)}`}
                        heightClass="h-1.5"
                      />
                    </div>
                  </Td>
                  <Td align="right">
                    {fmtInt(incident.indicator.errors)}
                    <span className="text-[#64748B]"> / {fmtInt(incident.indicator.requests)}</span>
                  </Td>
                  <Td>{causeCell(incident)}</Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </div>
    </div>
  )
}
