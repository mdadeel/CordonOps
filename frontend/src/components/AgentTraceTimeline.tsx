import { Activity, CheckCircle2, ChevronDown, ChevronRight, Clock, Cpu, ShieldAlert, Table2, Terminal } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { TrajectoryStep } from '../types'
import { Badge, DataTable, EmptyState, Mono, Td, Th } from './ui'

const PHASE_STYLES: Record<
  TrajectoryStep['phase'],
  { dot: string; badge: 'sky' | 'violet' | 'amber' | 'green'; border: string }
> = {
  Observe: { dot: 'bg-sky-500 ring-sky-100', badge: 'sky', border: 'border-l-sky-400' },
  Plan: { dot: 'bg-purple-500 ring-purple-100', badge: 'violet', border: 'border-l-purple-400' },
  Act: { dot: 'bg-amber-500 ring-amber-100', badge: 'amber', border: 'border-l-amber-400' },
  Reflect: { dot: 'bg-emerald-500 ring-emerald-100', badge: 'green', border: 'border-l-emerald-400' },
}

export function AgentTraceTimeline({ steps }: { steps: TrajectoryStep[] }) {
  const [view, setView] = useState<'timeline' | 'table'>('timeline')
  const [phaseFilter, setPhaseFilter] = useState<string>('ALL')
  const [expanded, setExpanded] = useState<Record<number, boolean>>({})

  const summary = useMemo(() => {
    const totalDuration = steps.reduce((acc, s) => acc + (s.duration_ms || 0), 0)
    const totalTokens = steps.reduce((acc, s) => acc + (s.tokens || 0), 0)
    const blocked = steps.filter((s) => s.guardrail_decision !== 'ALLOWED').length
    const maxDuration = Math.max(1, ...steps.map((s) => s.duration_ms || 0))
    return { totalDuration, totalTokens, blocked, maxDuration }
  }, [steps])

  const filtered = useMemo(
    () => (phaseFilter === 'ALL' ? steps : steps.filter((s) => s.phase === phaseFilter)),
    [steps, phaseFilter],
  )

  if (steps.length === 0) {
    return <EmptyState>No trajectory steps recorded.</EmptyState>
  }

  const toggleStep = (stepNum: number) => {
    setExpanded((prev) => ({ ...prev, [stepNum]: !prev[stepNum] }))
  }

  return (
    <div className="space-y-3">
      {/* Summary & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-secondary/40 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-4 text-ink/80">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Activity className="h-3.5 w-3.5 text-accent" />
            <Mono>{steps.length}</Mono> steps
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-muted" />
            <Mono>{summary.totalDuration}</Mono> ms total
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5 text-muted" />
            <Mono>{summary.totalTokens.toLocaleString()}</Mono> tokens
          </span>
          {summary.blocked > 0 ? (
            <Badge tone="amber">{summary.blocked} guardrail block{summary.blocked > 1 ? 's' : ''}</Badge>
          ) : (
            <Badge tone="green">All steps allowed</Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['ALL', 'Observe', 'Plan', 'Act', 'Reflect'] as const).map((phase) => (
            <button
              key={phase}
              type="button"
              onClick={() => setPhaseFilter(phase)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                phaseFilter === phase
                  ? 'bg-accent text-white'
                  : 'bg-card text-ink/75 ring-1 ring-border hover:bg-secondary'
              }`}
            >
              {phase === 'ALL' ? 'All' : phase}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setView(view === 'timeline' ? 'table' : 'timeline')}
            className="inline-flex items-center gap-1 rounded bg-card px-2 py-0.5 text-[11px] font-medium text-ink/80 ring-1 ring-border hover:bg-secondary"
          >
            <Table2 className="h-3 w-3" />
            {view === 'timeline' ? 'Table' : 'Timeline'}
          </button>
        </div>
      </div>

      {view === 'table' ? (
        <DataTable caption="Agent trajectory steps" minWidthClass="min-w-full" className="text-xs">
          <thead>
            <tr>
              <Th>#</Th>
              <Th>Phase</Th>
              <Th>Tool</Th>
              <Th>Guardrail</Th>
              <Th>Latency</Th>
              <Th>Rationale</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {filtered.map((step) => (
              <tr key={step.step}>
                <Td><Mono>{step.step}</Mono></Td>
                <Td><Badge tone={PHASE_STYLES[step.phase]?.badge ?? 'neutral'}>{step.phase}</Badge></Td>
                <Td><Mono>{step.tool}</Mono></Td>
                <Td>
                  <Badge tone={step.guardrail_decision === 'ALLOWED' ? 'green' : 'amber'}>
                    {step.guardrail_decision}
                  </Badge>
                </Td>
                <Td className="tabular-nums text-muted">{step.duration_ms} ms</Td>
                <Td className="text-ink/80">{step.reasoning_summary}</Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : (
        <ol className="relative ml-3 space-y-3 border-l-2 border-border pl-5">
          {filtered.map((step) => {
            const style = PHASE_STYLES[step.phase] ?? {
              dot: 'bg-slate-500 ring-slate-100',
              badge: 'neutral' as const,
              border: 'border-l-slate-400',
            }
            const isOpen = Boolean(expanded[step.step])
            const allowed = step.guardrail_decision === 'ALLOWED'
            const durationPct = Math.max(6, Math.round(((step.duration_ms || 0) / summary.maxDuration) * 100))

            return (
              <li key={step.step} className="relative">
                <span
                  aria-hidden="true"
                  className={`absolute -left-[27px] top-3 h-3 w-3 rounded-full ring-4 ${style.dot}`}
                />
                <div
                  className={`rounded-md border border-border border-l-4 ${style.border} bg-card p-3 shadow-xs transition-colors`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Mono className="text-xs font-semibold text-muted">#{step.step}</Mono>
                      <Badge tone={style.badge}>{step.phase}</Badge>
                      <span className="inline-flex items-center gap-1 rounded bg-secondary px-1.5 py-0.5 font-mono text-xs font-medium text-ink">
                        <Terminal className="h-3 w-3 text-muted" />
                        {step.tool}
                      </span>
                      <Badge tone={allowed ? 'green' : 'amber'}>
                        {allowed ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <ShieldAlert className="h-3 w-3" />
                        )}
                        {step.guardrail_decision}
                      </Badge>
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-muted tabular-nums">
                      <div className="flex items-center gap-1.5" title="Step duration relative to slowest step">
                        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-secondary">
                          <div className="h-full rounded-full bg-accent/70" style={{ width: `${durationPct}%` }} />
                        </div>
                        <span>{step.duration_ms} ms</span>
                      </div>
                      <span>{step.tokens} tok</span>
                      <button
                        type="button"
                        onClick={() => toggleStep(step.step)}
                        aria-expanded={isOpen}
                        className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-medium text-ink/75 hover:bg-secondary"
                      >
                        {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        {isOpen ? 'Hide I/O' : 'Inspect I/O'}
                      </button>
                    </div>
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-ink/85">{step.reasoning_summary}</p>

                  {isOpen && (
                    <div className="mt-2.5 space-y-2 rounded border border-border bg-secondary/30 p-2.5 font-mono text-[11px] text-ink/80">
                      <div>
                        <span className="font-semibold text-muted">input_digest: </span>
                        <span className="break-all">{step.input_digest || '—'}</span>
                      </div>
                      <div className="grid gap-2 md:grid-cols-2">
                        <div>
                          <span className="font-semibold text-muted">arguments:</span>
                          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-card p-2 ring-1 ring-border">
                            {JSON.stringify(step.arguments, null, 2)}
                          </pre>
                        </div>
                        <div>
                          <span className="font-semibold text-muted">result:</span>
                          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-card p-2 ring-1 ring-border">
                            {JSON.stringify(step.result, null, 2)}
                          </pre>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
