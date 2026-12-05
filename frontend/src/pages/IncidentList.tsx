import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { replayScenario } from '../api/client'
import { useIncidents, useSample, useScenarios } from '../api/queries'
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Kpi,
  LoadingState,
  MeterBar,
  Mono,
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
  if (!attribution) return <span className="text-muted">Not yet attributed</span>
  if (attribution.status === 'attributed' && attribution.object) {
    return (
      <Mono>
        {attribution.object} · {attribution.commit}
      </Mono>
    )
  }
  return (
    <span className="text-ink/80">
      Declined <span className="text-muted">({modeLabel(attribution.mode)})</span>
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
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</p>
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
                    : 'border-border bg-card text-ink hover:bg-secondary'
              }`}
            >
              <Mono className="text-xs font-semibold">{sc.id}</Mono>
              {isLoading ? (
                <span className="ml-1.5 font-medium text-sky-800">Loading…</span>
              ) : (
                sc.title && <span className="ml-1.5 text-muted">{sc.title}</span>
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
  const queueHeadingRef = useRef<HTMLHeadingElement>(null)
  const { data, isPending, isError, error, refetch } = useIncidents()
  const { data: sample } = useSample()
  const { data: scenarios, isPending: catalogPending, isError: catalogError } = useScenarios()
  const canReplay = role !== 'viewer' && !catalogError
  const hasScenarioA = scenarios?.some((s) => s.id === 'A') ?? false
  const [filter, setFilter] = useState<'all' | 'action' | 'resolved'>('all')

  const replay = useMutation({
    mutationFn: (scenarioId: string) => replayScenario(scenarioId, role),
    onSettled: (_incident, _error, scenarioId) => {
      if (scenarioId !== 'R') return
      void qc.invalidateQueries({ queryKey: ['reasoning-adapter'] })
      void qc.invalidateQueries({ queryKey: ['ready'] })
    },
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

  const replayMutate = replay.mutate
  useEffect(() => {
    if (!scenarioParam || !canReplay || !scenarios || scenarioParam === 'R') return
    if (!scenarios.some((s) => s.id === scenarioParam)) return
    if (autoLoadedRef.current === scenarioParam) return
    autoLoadedRef.current = scenarioParam
    replayMutate(scenarioParam)
  }, [scenarioParam, canReplay, scenarios, replayMutate])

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
  const replayPending = replay.isPending
  const faultPending = replayPending && replay.variables === 'R'
  const replayError = replay.error
  const runScenarioA = canReplay && hasScenarioA ? (
    <Button className="min-h-11" disabled={replayPending} onClick={() => replay.mutate('A')}>
      {replay.isPending && replay.variables === 'A' ? 'Loading Scenario A…' : 'Run Scenario A'}
    </Button>
  ) : undefined

  return (
    <div className="space-y-4">
      <PageHeader
        title="Incidents"
        subtitle={
          win
            ? `Indicator window ${fmtLocal(win.start)}–${fmtLocal(win.end)} (Asia/Dhaka)`
            : 'Bounded detection, attribution, safety chain, and verification queue'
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

      {replayError && (
        <p role="alert" className="wrap-anywhere rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          Failed to load scenario: {replayError.message}
        </p>
      )}
      {role === 'viewer' && <p role="status" className="text-sm text-muted">Observers can inspect incidents but cannot run scenarios.</p>}
      {scenarioParam === 'R' && (
        <div className="space-y-2 rounded-lg border border-border bg-card p-4">
          <p className="text-sm text-ink">Scenario R switches the global reasoning adapter to fault mode, then replays Scenario A.</p>
          <Button disabled={!canReplay || !hasScenarioA || replayPending} onClick={() => replay.mutate('R')}>Run Scenario R</Button>
        </div>
      )}
      {scenarioParam && scenarioParam !== 'R' && scenarios && !scenarios.some((s) => s.id === scenarioParam) && (
        <p role="alert" className="text-sm text-red-700">Scenario {scenarioParam} is not available in this catalog.</p>
      )}
      {replayPending && (
        <p role="status" className="text-sm text-muted">{faultPending ? 'Running guardrail replay…' : `Loading Scenario ${replay.variables}…`}</p>
      )}

      <section aria-labelledby="incident-queue" className="overflow-hidden rounded-xl border border-border bg-card">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h2 id="incident-queue" ref={queueHeadingRef} tabIndex={-1} className="text-base font-semibold text-ink">Incident queue</h2>
            <p className="text-sm text-muted">Review impact and open an incident to see its next step.</p>
          </div>
          {data && data.length > 0 && (
            <div aria-label="Incident filters" role="group" className="flex flex-wrap gap-1 rounded-lg border border-border bg-card p-0.5 text-xs">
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
                  className={`min-h-11 rounded-md px-3 font-medium ${
                    filter === key ? 'bg-accent text-white' : 'text-muted hover:bg-secondary hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </header>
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
          <EmptyState action={runScenarioA}>No incidents loaded.{runScenarioA && ' Run Scenario A to walk through the response workflow with fixture data.'}</EmptyState>
        )}
        {data && data.length > 0 && filtered.length === 0 && (
          <EmptyState action={<Button variant="secondary" onClick={() => { setFilter('all'); queueHeadingRef.current?.focus() }}>Show all incidents</Button>}>No incidents match this filter.</EmptyState>
        )}
        {filtered.length > 0 && (
          <ul className="divide-y divide-border lg:hidden" aria-label="Incidents">
            {filtered.map((incident) => (
              <li key={incident.id} className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <a href={`#/incidents/${encodeURIComponent(incident.id)}`} aria-label={`${incident.title} (${incident.id})`} className="text-sm font-semibold text-accent underline-offset-2 hover:underline">
                      {incident.title}
                    </a>
                    <p className="text-xs text-muted"><Mono>{incident.id}</Mono></p>
                  </div>
                  <Mono className="shrink-0 text-sm font-medium text-ink">{fmtBurn(incident.indicator.burn)}</Mono>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <SeverityIndicator severity={incident.severity} />
                  {incident.indicator.page && <Badge tone="red">Paged</Badge>}
                  <StatusBadge status={incident.status} />
                  {incident.injectionHits && incident.injectionHits.length > 0 && <Badge tone="violet">Injection blocked</Badge>}
                  {incident.guardrailBlock?.blocked && <Badge tone="amber">Guardrail</Badge>}
                  {incident.indicator.lowTrafficSuppressed && <Badge tone="sky">Low traffic guard</Badge>}
                </div>
                <p className="text-sm text-muted">{causeCell(incident)}</p>
                <p className="text-xs text-muted">
                  {fmtInt(incident.indicator.errors)} of {fmtInt(incident.indicator.requests)} failed · detected {fmtLocal(incident.detectedAt)}
                </p>
              </li>
            ))}
          </ul>
        )}
        {filtered.length > 0 && (
          <DataTable
            caption="Incidents with status, severity, burn and cause"
            className="hidden lg:block"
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
            <tbody className="divide-y divide-border/70">
              {filtered.map((incident) => (
                <tr key={incident.id} className="hover:bg-secondary focus-within:bg-secondary">
                  <Td>
                    <a href={`#/incidents/${encodeURIComponent(incident.id)}`} aria-label={`${incident.title} (${incident.id})`} className="font-medium text-accent underline-offset-2 hover:underline">
                      {incident.title}
                    </a>
                    <div className="text-xs text-muted"><Mono>{incident.id}</Mono></div>
                    <div className="text-xs text-muted" title={fmtUtc(incident.detectedAt)}>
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
                      <Mono>{fmtBurn(incident.indicator.burn)}</Mono>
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
                    <span className="text-muted"> / {fmtInt(incident.indicator.requests)}</span>
                  </Td>
                  <Td>{causeCell(incident)}</Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </section>

      <details className="rounded-lg border border-border bg-card">
        <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold text-ink">Scenario catalog and guardrail replay</summary>
        <div className="space-y-4 border-t border-border p-4">
          <p className="text-sm text-muted">Replay fixture data to explore detection, approval, execution, and recovery. Highlighted scenarios are already loaded.</p>
          {scenarios && scenarios.length > 0 ? (
            <div className="space-y-3">
              <ScenarioGroup
                label="Part I · Core SLO & Safety (A–H)"
                items={part1}
                loadedScenarios={loadedScenarios}
                pending={replayPending || !canReplay}
                loadingId={replay.isPending ? (replay.variables ?? null) : null}
                recommendId={loadedScenarios.size === 0 ? 'A' : undefined}
                onLoad={(id) => replay.mutate(id)}
              />
              <ScenarioGroup
                label="Part II · Agentic, Multi-Source & Adversarial (I–Q)"
                items={part2}
                loadedScenarios={loadedScenarios}
                pending={replayPending || !canReplay}
                loadingId={replay.isPending ? (replay.variables ?? null) : null}
                onLoad={(id) => replay.mutate(id)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                <p className="text-[11px] text-muted">
                  Faulty-LLM guardrail test switches reasoning mode to <Mono className="text-[11px]">fault</Mono> and replays Scenario A.
                </p>
                <button
                  type="button"
                  disabled={replayPending || !canReplay || !hasScenarioA}
                  onClick={() => replay.mutate('R')}
                  className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                >
                  <Mono className="text-xs font-semibold">R</Mono> ·{' '}
                  {faultPending ? 'Testing guardrails…' : 'Test AI Guardrails (llm-faults.json)'}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted" role="status">
              {catalogPending ? 'Loading scenario catalog…' : catalogError ? 'Scenario catalog unavailable. Check the API connection.' : 'No scenarios are listed by the API.'}
            </p>
          )}
        </div>
      </details>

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
                    : 'border-border bg-secondary text-ink'
                }`}
              >
                <Mono className="text-xs font-semibold">{m.merchant_id}</Mono> ·{' '}
                <span>{fmtPct(m.error_rate, 1)} error</span> ({m.errors}/{m.requests}) ·{' '}
                <Badge tone={m.status === 'CRITICAL' ? 'red' : 'green'}>{m.status}</Badge>
              </a>
            ))}
          </div>
        </Panel>
      )}
    </div>
  )
}
