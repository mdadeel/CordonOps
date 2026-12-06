import { ArrowRight, BookOpen, CheckCircle2, Database, Search, Sliders, Wrench } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useIncidents, useObsHealth, useReadyStatus, useSample, useSloConfig } from '../api/queries'
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorState,
  LoadingState,
  MetricCard,
  Mono,
  PageHeader,
  Panel,
  SeverityBadge,
  StatusBadge,
  Td,
  Th,
} from '../components/ui'
import { fmtLocal } from '../lib/format'
import { navigate } from '../lib/route'

export function Memory() {
  const [tab, setTab] = useState<'memory' | 'config'>('memory')
  const [query, setQuery] = useState('')
  const [onlyCorrected, setOnlyCorrected] = useState(false)

  const { data: incidents, isLoading, isError, error, refetch } = useIncidents()
  const { data: sample } = useSample()
  const { data: sloConfig } = useSloConfig()
  const { data: ready } = useReadyStatus()
  const { data: obsHealth } = useObsHealth()

  const list = useMemo(() => incidents ?? sample?.incidents ?? [], [incidents, sample])

  const stats = useMemo(() => {
    const attributed = list.filter((i) => i.attribution?.status === 'attributed').length
    const corrected = list.filter((i) => i.operatorCorrection || i.operatorCorrectionReuse).length
    const resolved = list.filter((i) => i.status === 'RESOLVED').length
    return { total: list.length, attributed, corrected, resolved }
  }, [list])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return list.filter((inc) => {
      if (onlyCorrected && !inc.operatorCorrection && !inc.operatorCorrectionReuse) return false
      if (!q) return true
      const hay = [
        inc.id,
        inc.title,
        inc.scenario,
        inc.attribution?.object,
        inc.attribution?.field,
        inc.attribution?.narrative,
        inc.operatorCorrection?.note,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [list, query, onlyCorrected])

  if (isLoading) return <LoadingState>Loading incident memory…</LoadingState>
  if (isError) return <ErrorState message={(error as Error)?.message ?? 'Failed to load incident memory'} onRetry={() => refetch()} />

  return (
    <div className="space-y-6">
      <PageHeader
        title="Incident Memory & Policy Inspector"
        subtitle="Searchable history of attributed root causes, operator corrections, and live SLO/adapter configuration."
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <MetricCard label="Stored Incidents" value={String(stats.total)} sub="Across all scenarios" />
        <MetricCard label="Attributed Causes" value={String(stats.attributed)} sub="With evidence refs" />
        <MetricCard label="Operator Corrections" value={String(stats.corrected)} sub="Reusable memory" />
        <MetricCard label="Resolved" value={String(stats.resolved)} sub="Verified recovery" />
      </div>

      {/* Tab Switcher */}
      <div className="flex items-center gap-2 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setTab('memory')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
            tab === 'memory' ? 'bg-accent text-white' : 'bg-card text-ink/80 ring-1 ring-border hover:bg-secondary'
          }`}
        >
          <BookOpen className="h-3.5 w-3.5" />
          Incident Memory ({list.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('config')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
            tab === 'config' ? 'bg-accent text-white' : 'bg-card text-ink/80 ring-1 ring-border hover:bg-secondary'
          }`}
        >
          <Sliders className="h-3.5 w-3.5" />
          Live Config &amp; Adapters
        </button>
      </div>

      {tab === 'memory' ? (
        <Panel
          title="Past Investigations &amp; Root-Cause Memory"
          description="Use past attributions and operator corrections to spot recurring failure modes."
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
              <input
                id="memory-search"
                name="memory-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by incident, service, config field, commit, or correction note…"
                className="w-full rounded-md border border-border bg-card py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </div>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs text-ink/80 hover:bg-secondary">
              <input
                id="memory-only-corrected"
                name="memory-only-corrected"
                type="checkbox"
                checked={onlyCorrected}
                onChange={(e) => setOnlyCorrected(e.target.checked)}
                className="rounded border-border text-accent"
              />
              Only operator corrections
            </label>
          </div>

          {filtered.length === 0 ? (
            <EmptyState>No matching incidents in memory.</EmptyState>
          ) : (
            <div className="space-y-3">
              {filtered.map((inc) => (
                <div
                  key={inc.id}
                  className="rounded-lg border border-border bg-card p-3.5 transition-colors hover:border-slate-300"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <SeverityBadge severity={inc.severity} />
                        <StatusBadge status={inc.status} />
                        <Mono className="text-xs text-muted">{inc.id}</Mono>
                        {inc.operatorCorrectionReuse && (
                          <Badge tone="violet">Reused correction</Badge>
                        )}
                        {inc.operatorCorrection && (
                          <Badge tone="amber">Operator corrected</Badge>
                        )}
                      </div>
                      <h3 className="text-sm font-semibold text-ink">{inc.title}</h3>
                    </div>

                    <button
                      type="button"
                      onClick={() => navigate(`/incidents/${encodeURIComponent(inc.id)}`)}
                      className="inline-flex items-center gap-1 rounded border border-border bg-secondary/40 px-2.5 py-1 text-xs font-medium text-ink hover:bg-secondary"
                    >
                      Open <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>

                  {inc.attribution && (
                    <div className="mt-2.5 rounded border border-border/70 bg-secondary/25 p-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={inc.attribution.status === 'attributed' ? 'green' : 'amber'}>
                          {inc.attribution.status}
                        </Badge>
                        {inc.attribution.object && (
                          <Mono className="font-medium text-ink">{inc.attribution.object}</Mono>
                        )}
                        {inc.attribution.field && (
                          <span className="text-muted">
                            field: <Mono>{inc.attribution.field}</Mono>
                          </span>
                        )}
                        {inc.attribution.previous && inc.attribution.current && (
                          <span className="font-mono text-[11px] text-ink/80">
                            {inc.attribution.previous} → {inc.attribution.current}
                          </span>
                        )}
                      </div>
                      {inc.attribution.narrative && (
                        <p className="mt-1.5 text-ink/80">{inc.attribution.narrative}</p>
                      )}
                    </div>
                  )}

                  {inc.operatorCorrection?.note && (
                    <p className="mt-2 text-xs text-amber-900">
                      <span className="font-semibold">Operator note:</span> {inc.operatorCorrection.note}
                    </p>
                  )}

                  <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-muted">
                    <span>Detected: {fmtLocal(inc.detectedAt)}</span>
                    <span>Blast: {inc.indicator?.blast || '—'}</span>
                    {inc.verified?.cause_reverted && inc.verified?.symptom_cleared && (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                        <CheckCircle2 className="h-3 w-3" /> Verified recovery
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel title="Active Backend Adapters" description="Runtime ports wired via environment configuration.">
            {ready?.adapters ? (
              <DataTable caption="Active adapters" minWidthClass="min-w-full" className="-m-4 text-xs">
                <thead>
                  <tr>
                    <Th>Port</Th>
                    <Th>Adapter</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {Object.entries(ready.adapters).map(([port, adapter]) => (
                    <tr key={port}>
                      <Td className="font-medium text-ink">
                        <span className="inline-flex items-center gap-1.5">
                          <Wrench className="h-3 w-3 text-muted" />
                          <Mono>{port}</Mono>
                        </span>
                      </Td>
                      <Td><Badge tone="blue">{adapter}</Badge></Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            ) : (
              <EmptyState>Adapter metadata unavailable.</EmptyState>
            )}
          </Panel>

          <Panel title="Observability &amp; State Store" description="Dead-man's switch, database backend, and degraded mode status.">
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between rounded border border-border bg-secondary/25 px-3 py-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                  <Database className="h-3.5 w-3.5 text-muted" /> State Store
                </span>
                <Mono>{ready?.db?.backend ?? 'sqlite'} ({ready?.db?.ok ? 'ok' : 'unknown'})</Mono>
              </div>
              <div className="flex items-center justify-between rounded border border-border bg-secondary/25 px-3 py-2">
                <span className="font-medium text-ink">Dead-man&apos;s Switch</span>
                <Badge tone={obsHealth?.dead_mans_switch?.status === 'ok' ? 'green' : 'amber'}>
                  {obsHealth?.dead_mans_switch?.status ?? 'unknown'}
                </Badge>
              </div>
              <div className="flex items-center justify-between rounded border border-border bg-secondary/25 px-3 py-2">
                <span className="font-medium text-ink">Degraded Mode</span>
                <Badge tone={obsHealth?.degraded_mode ? 'red' : 'green'}>
                  {obsHealth?.degraded_mode ? 'Degraded' : 'Normal'}
                </Badge>
              </div>
            </div>
          </Panel>

          <Panel title="Burn-Rate Ladder (slo.yaml)" description="Multi-window alerting thresholds." className="lg:col-span-2">
            {sloConfig?.burn_rate_ladder && sloConfig.burn_rate_ladder.length > 0 ? (
              <DataTable caption="Burn-rate ladder" minWidthClass="min-w-full" className="-m-4 text-xs">
                <thead>
                  <tr>
                    <Th>Tier</Th>
                    <Th>Long Window</Th>
                    <Th>Short Window</Th>
                    <Th>Burn Factor</Th>
                    <Th>Action</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {sloConfig.burn_rate_ladder.map((t) => (
                    <tr key={t.tier}>
                      <Td><Mono>Tier {t.tier}</Mono></Td>
                      <Td><Mono>{t.long}</Mono></Td>
                      <Td><Mono>{t.short}</Mono></Td>
                      <Td><Mono>{t.factor}x</Mono></Td>
                      <Td><Badge tone={t.action.toLowerCase().includes('page') ? 'red' : 'amber'}>{t.action}</Badge></Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            ) : (
              <EmptyState>No burn-rate ladder configured.</EmptyState>
            )}
          </Panel>
        </div>
      )}
    </div>
  )
}
