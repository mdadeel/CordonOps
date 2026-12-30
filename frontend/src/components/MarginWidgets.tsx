import { AlertTriangle, ArrowRight, CheckCircle2, Clock, ShieldAlert, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { fmtBurn, fmtInt, fmtPct } from '../lib/format'
import { navigate } from '../lib/route'
import type { Approval, CorrelatedAlertGroup, Incident } from '../types'
import { Badge, Mono } from './ui'

export function SloHeroCard({
  objective,
  incidents,
}: {
  objective: number
  incidents: Incident[]
}) {
  const totalRequests = incidents.reduce((acc, i) => acc + (i.indicator?.requests ?? 0), 0)
  const totalErrors = incidents.reduce((acc, i) => acc + (i.indicator?.errors ?? 0), 0)
  const openCount = incidents.filter((i) => i.status !== 'RESOLVED').length
  const actualReliability = totalRequests > 0 ? Math.max(0, 1 - totalErrors / totalRequests) : objective
  const targetPct = objective * 100
  const actualPct = actualReliability * 100
  const gapPts = actualPct - targetPct
  const fillPct = Math.min(100, Math.max(8, (actualPct / Math.max(0.01, targetPct)) * 100))

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-xs">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-ink">Service Reliability</span>
          <Badge tone={gapPts >= 0 ? 'green' : 'red'}>
            {gapPts >= 0 ? `+${gapPts.toFixed(2)}` : gapPts.toFixed(2)} pts vs target
          </Badge>
        </div>

        <div className="mt-3 flex items-baseline gap-2">
          <span className="text-4xl font-bold tracking-tight tabular-nums text-ink">
            {actualPct.toFixed(2)}%
          </span>
          <span className="text-xs text-muted">target {targetPct.toFixed(2)}%</span>
        </div>

        <p className="mt-2 text-xs text-muted">
          {openCount > 0
            ? `${openCount} active incident${openCount > 1 ? 's' : ''} consuming error budget.`
            : 'All services operating within SLO error budget.'}
        </p>

        {/* Striped progress bar */}
        <div className="mt-4">
          <div className="h-3 w-full overflow-hidden rounded-full bg-secondary ring-1 ring-border/70">
            <div
              className="h-full rounded-full transition-[color,background-color,border-color,box-shadow,transform]"
              style={{
                width: `${fillPct}%`,
                backgroundImage:
                  'repeating-linear-gradient(135deg, #2563eb 0px, #2563eb 6px, #60a5fa 6px, #60a5fa 12px)',
              }}
            />
          </div>
          <div className="mt-1 flex justify-between text-[11px] text-muted tabular-nums">
            <span>0%</span>
            <span>Target {targetPct.toFixed(1)}%</span>
          </div>
        </div>
      </div>

      <dl className="mt-5 space-y-2 border-t border-border/70 pt-3 text-xs">
        <div className="flex items-center justify-between">
          <dt className="text-muted">Total requests</dt>
          <dd className="font-mono font-semibold text-ink">{fmtInt(totalRequests)}</dd>
        </div>
        <div className="flex items-center justify-between">
          <dt className="text-muted">User-visible errors</dt>
          <dd className="font-mono font-semibold text-ink">{fmtInt(totalErrors)}</dd>
        </div>
        <div className="flex items-center justify-between">
          <dt className="text-muted">Open incidents</dt>
          <dd className="font-mono font-semibold text-ink">{openCount}</dd>
        </div>
      </dl>
    </div>
  )
}

export function BurnWaterfallCard({
  objective,
  incidents,
}: {
  objective: number
  incidents: Incident[]
}) {
  const targetPct = objective * 100
  const totalRequests = incidents.reduce((acc, i) => acc + (i.indicator?.requests ?? 0), 0)
  const totalErrors = incidents.reduce((acc, i) => acc + (i.indicator?.errors ?? 0), 0)
  const overallActualPct = totalRequests > 0 ? Math.max(0, (1 - totalErrors / totalRequests) * 100) : targetPct
  const totalLoss = Math.max(0, targetPct - overallActualPct)

  const burning = incidents.filter((i) => i.indicator?.burn > 0).slice(0, 4)
  const totalBurningErrors = burning.reduce((acc, i) => acc + (i.indicator?.errors ?? 0), 0)

  const drivers = burning.map((inc) => {
    const share =
      totalBurningErrors > 0
        ? (inc.indicator?.errors ?? 0) / totalBurningErrors
        : 1 / Math.max(1, burning.length)
    const cause = inc.attribution?.object || inc.indicator?.blast || inc.title
    return {
      id: inc.id,
      label: `${inc.id} · ${cause}`,
      burn: inc.indicator.burn,
      lossPts: totalLoss * share,
    }
  })

  const maxLoss = Math.max(0.1, ...drivers.map((d) => d.lossPts))

  return (
    <div className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-xs">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">Why it is under target</h3>
            <p className="text-xs text-muted">
              {totalLoss.toFixed(2)} pts lost against {targetPct.toFixed(1)}% SLO target
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/budget')}
            className="text-xs font-medium text-muted hover:text-ink"
          >
            Budget &rsaquo;
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {/* Target baseline */}
          <div className="grid grid-cols-[1fr_110px_58px] items-center gap-2 text-xs">
            <span className="font-medium text-ink">Target</span>
            <div className="h-3.5 rounded bg-secondary" />
            <span className="text-right font-mono font-semibold text-ink">{targetPct.toFixed(1)}%</span>
          </div>

          {drivers.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted">No burn-rate drivers recorded.</p>
          ) : (
            drivers.map((d) => {
              const barW = Math.max(14, Math.round((d.lossPts / maxLoss) * 100))
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => navigate(`/incidents/${encodeURIComponent(d.id)}`)}
                  className="grid w-full grid-cols-[1fr_110px_58px] items-center gap-2 rounded py-0.5 text-left text-xs hover:bg-secondary/40"
                >
                  <span className="truncate text-ink/85" title={d.label}>{d.label}</span>
                  <div className="flex justify-end">
                    <div
                      className="h-3.5 rounded-sm border border-rose-300"
                      style={{
                        width: `${barW}%`,
                        backgroundImage:
                          'repeating-linear-gradient(135deg, #fb7185 0px, #fb7185 4px, #ffe4e6 4px, #ffe4e6 8px)',
                      }}
                    />
                  </div>
                  <span className="text-right font-mono text-[11px] font-medium text-rose-600">
                    -{d.lossPts.toFixed(2)}%
                  </span>
                </button>
              )
            })
          )}

          {/* Actual */}
          <div className="grid grid-cols-[1fr_110px_58px] items-center gap-2 border-t border-border/70 pt-2.5 text-xs">
            <span className="font-semibold text-ink">Actual</span>
            <div className="flex justify-end">
              <div className="h-3.5 w-10 rounded-sm bg-blue-600" />
            </div>
            <span className="text-right font-mono font-semibold text-ink">{overallActualPct.toFixed(2)}%</span>
          </div>
        </div>
      </div>

      <p className="mt-4 border-t border-border/70 pt-3 text-xs text-muted">
        {drivers[0]
          ? `Top driver: ${drivers[0].label} (${fmtBurn(drivers[0].burn)} burn).`
          : 'System operating cleanly at target.'}
      </p>
    </div>
  )
}

export function AiPatternSpotlightCard({ incidents }: { incidents: Incident[] }) {
  const top = [...incidents].sort((a, b) => (b.indicator?.burn ?? 0) - (a.indicator?.burn ?? 0))[0]
  const rawNarrative = top?.attribution?.narrative ?? ''
  const summary =
    top && (!rawNarrative || rawNarrative.toLowerCase().includes('unknown on unknown'))
      ? `Attributed to ${top.attribution?.object ?? top.indicator?.blast ?? top.id}${
          top.attribution?.field ? ` (${top.attribution.field})` : ''
        } via ${top.reasoningMode ?? 'rules'} reasoning.`
      : rawNarrative || 'Bounded agent loop continuously correlates telemetry, GitOps changes, and safety gates.'

  return (
    <div
      className="relative flex flex-col justify-between overflow-hidden rounded-2xl p-5 text-white shadow-sm"
      style={{
        background:
          'radial-gradient(circle at 85% 90%, rgba(251, 146, 60, 0.55), transparent 55%), radial-gradient(circle at 15% 15%, rgba(59, 130, 246, 0.45), transparent 50%), linear-gradient(145deg, #0f172a 0%, #1e293b 55%, #334155 100%)',
      }}
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 font-medium backdrop-blur-xs">
            <Sparkles className="h-3 w-3 text-amber-300" />
            Pattern found
          </span>
          <span className="text-white/70">Agent synthesis</span>
        </div>

        <div className="pt-1">
          <p className="text-3xl font-bold tracking-tight tabular-nums">
            {top ? fmtBurn(top.indicator.burn) : '1.0x'}
          </p>
          <p className="mt-1 text-base font-semibold leading-snug text-white/95">
            {top ? top.title : 'No active burn anomalies'}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-white/75">{summary}</p>
        </div>
      </div>

      <div className="mt-5">
        <button
          type="button"
          onClick={() =>
            top
              ? navigate(`/incidents/${encodeURIComponent(top.id)}`)
              : navigate('/incidents')
          }
          className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-zinc-900 shadow-xs transition-transform hover:scale-[1.02]"
        >
          {top ? 'Inspect root cause' : 'View incidents'}
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}

export function NeedsYouCard({
  incidents,
  approvals,
  alertGroups,
}: {
  incidents: Incident[]
  approvals: Approval[]
  alertGroups: CorrelatedAlertGroup[]
}) {
  const pendingApprovals = approvals.filter((a) => !a.approvalGranted)
  const openSev1 = incidents.filter((i) => i.severity === 'SEV-1' && i.status !== 'RESOLVED')
  const firingAlerts = alertGroups.filter((g) => g.status === 'firing')
  const blocked = incidents.filter((i) => i.chain?.outcome === 'refused' || i.guardrailBlock?.blocked)

  const items = [
    {
      key: 'approvals',
      icon: Clock,
      tone: 'bg-amber-50 text-amber-700',
      title: `${pendingApprovals.length} remediation approval${pendingApprovals.length === 1 ? '' : 's'} waiting`,
      sub: pendingApprovals[0] ? `${pendingApprovals[0].action} on ${pendingApprovals[0].target}` : 'Queue clear',
      path: '/approvals',
    },
    {
      key: 'sev1',
      icon: AlertTriangle,
      tone: 'bg-rose-50 text-rose-700',
      title: `${openSev1.length} SEV-1 incident${openSev1.length === 1 ? '' : 's'} burning`,
      sub: openSev1[0] ? openSev1[0].title : 'No SEV-1 pages active',
      path: '/incidents',
    },
    {
      key: 'alerts',
      icon: CheckCircle2,
      tone: 'bg-sky-50 text-sky-700',
      title: `${firingAlerts.length} correlated alert group${firingAlerts.length === 1 ? '' : 's'}`,
      sub: 'Deduplicated across sources',
      path: '/alerts',
    },
    {
      key: 'guardrails',
      icon: ShieldAlert,
      tone: 'bg-purple-50 text-purple-700',
      title: `${blocked.length} safety-gate block${blocked.length === 1 ? '' : 's'}`,
      sub: 'Code-enforced guardrails active',
      path: '/incidents',
    },
  ]

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-ink">Needs you</h3>
          <p className="text-xs text-muted">Operator attention queue</p>
        </div>
      </div>

      <ul className="mt-4 divide-y divide-border/70">
        {items.map((item) => {
          const Icon = item.icon
          return (
            <li key={item.key}>
              <button
                type="button"
                onClick={() => navigate(item.path)}
                className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition-colors hover:bg-secondary/30 rounded-md px-1"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${item.tone}`}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-ink">{item.title}</p>
                    <p className="truncate text-[11px] text-muted">{item.sub}</p>
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted" />
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export function DotDistributionChart({ incidents }: { incidents: Incident[] }) {
  const [hovered, setHovered] = useState<Incident | null>(incidents[0] ?? null)

  const zones = [
    { label: 'On target', range: '<2x', min: 0, max: 2, color: 'bg-emerald-500', band: 'bg-emerald-50/40' },
    { label: 'Elevated', range: '2–6x', min: 2, max: 6, color: 'bg-sky-500', band: 'bg-sky-50/40' },
    { label: 'At risk', range: '6–14x', min: 6, max: 14, color: 'bg-amber-500', band: 'bg-amber-50/40' },
    { label: 'Critical', range: '14x+', min: 14, max: Infinity, color: 'bg-rose-500', band: 'bg-rose-50/50' },
  ]

  const getZone = (burn: number) => zones.find((z) => burn >= z.min && burn < z.max) ?? zones[3]

  // Map burn rate onto a 0–100% piecewise scale so all 4 zones have equal visual width (25% each)
  const burnToPct = (burn: number): number => {
    if (burn < 2) return (burn / 2) * 25
    if (burn < 6) return 25 + ((burn - 2) / 4) * 25
    if (burn < 14) return 50 + ((burn - 6) / 8) * 25
    const capped = Math.min(burn, 200)
    return 75 + ((capped - 14) / 186) * 20
  }

  // Group nearby dots into vertical stacks (buckets of 4% width) so they never overlap
  const stacks = new Map<number, Incident[]>()
  for (const inc of incidents) {
    const pct = burnToPct(inc.indicator?.burn ?? 0)
    const slot = Math.min(96, Math.max(4, Math.round(pct / 4) * 4))
    const list = stacks.get(slot) ?? []
    list.push(inc)
    stacks.set(slot, list)
  }

  return (
    <div className="flex h-full flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">{incidents.length} incidents by burn rate</h3>
          <p className="text-xs text-muted">One dot per incident · hover or click to inspect</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          {zones.map((z) => {
            const count = incidents.filter((i) => {
              const b = i.indicator?.burn ?? 0
              return b >= z.min && b < z.max
            }).length
            return (
              <span key={z.label} className="inline-flex items-center gap-1.5 text-ink/80">
                <span className={`h-2 w-2 rounded-full ${z.color}`} />
                <span>{z.label}</span>
                <Mono className="font-semibold text-ink">{count}</Mono>
              </span>
            )
          })}
        </div>
      </div>

      {/* Continuous Piecewise Scale Canvas */}
      <div className="relative mt-5 select-none">
        {/* Floating Callout Pill for Hovered/Active Incident */}
        {hovered && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/40 px-3 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${getZone(hovered.indicator?.burn ?? 0).color}`} />
              <Mono className="shrink-0 font-semibold text-ink">{hovered.id}</Mono>
              <span className="truncate font-medium text-ink">{hovered.title}</span>
              <Badge tone="neutral">{fmtBurn(hovered.indicator.burn)}</Badge>
              <span className="hidden text-muted sm:inline">UV error {fmtPct(hovered.indicator.uvErrorRate)}</span>
            </div>
            <button
              type="button"
              onClick={() => navigate(`/incidents/${encodeURIComponent(hovered.id)}`)}
              className="inline-flex shrink-0 items-center gap-1 font-semibold text-accent hover:underline"
            >
              Inspect <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* 4-Zone Plot Area */}
        <div className="relative h-28 w-full overflow-hidden rounded-xl border border-border/80 bg-secondary/15">
          <div className="grid h-full grid-cols-4 divide-x divide-dashed divide-border/80">
            {zones.map((z) => (
              <div key={z.label} className={`relative h-full ${z.band}`}>
                <span className="absolute left-2.5 top-2 text-[10px] font-medium text-muted">
                  {z.label} ({z.range})
                </span>
              </div>
            ))}
          </div>

          {/* Stacked Dots */}
          {[...stacks.entries()].map(([slotPct, items]) => (
            <div
              key={slotPct}
              style={{ left: `${slotPct}%` }}
              className="absolute bottom-3 flex -translate-x-1/2 flex-col-reverse items-center gap-1.5"
            >
              {items.map((inc) => {
                const isActive = hovered?.id === inc.id
                const zone = getZone(inc.indicator?.burn ?? 0)
                return (
                  <button
                    key={inc.id}
                    type="button"
                    onMouseEnter={() => setHovered(inc)}
                    onFocus={() => setHovered(inc)}
                    onClick={() => navigate(`/incidents/${encodeURIComponent(inc.id)}`)}
                    aria-label={`${inc.title} (${fmtBurn(inc.indicator.burn)})`}
                    className={`h-3.5 w-3.5 rounded-full ${zone.color} shadow-xs transition-transform ${
                      isActive ? 'scale-125 ring-2 ring-zinc-900 ring-offset-2' : 'opacity-90 hover:scale-115'
                    }`}
                  />
                )
              })}
            </div>
          ))}
        </div>

        {/* Axis Ticks */}
        <div className="mt-1.5 grid grid-cols-4 text-[11px] font-mono text-muted">
          <span>0x</span>
          <span>2x</span>
          <span>6x</span>
          <div className="flex justify-between">
            <span>14x</span>
            <span>100x+</span>
          </div>
        </div>
      </div>
    </div>
  )
}
