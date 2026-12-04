import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { resetDemo, setKillSwitch, setReasoningAdapter, type ReasoningMode } from '../api/client'
import { useKillSwitch, useReasoningAdapter, useSample } from '../api/queries'
import { fmtPct } from '../lib/format'
import { navigate } from '../lib/route'

type NavKey = 'incidents' | 'approvals' | 'budget' | 'scorecard'

const NAV: { key: NavKey; label: string; path: string }[] = [
  { key: 'incidents', label: 'Incidents', path: '/incidents' },
  { key: 'approvals', label: 'Approvals', path: '/approvals' },
  { key: 'budget', label: 'Error budget', path: '/budget' },
  { key: 'scorecard', label: 'Scorecard', path: '/scorecard' },
]

function NavLink({ item, current }: { item: (typeof NAV)[number]; current: boolean }) {
  return (
    <a
      href={`#${item.path}`}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        event.preventDefault()
        navigate(item.path)
      }}
      className={`flex items-center whitespace-nowrap rounded-md px-2.5 py-1.5 text-sm ${
        current
          ? 'bg-slate-900 font-medium text-white md:bg-slate-100 md:text-slate-900'
          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
      }`}
    >
      {item.label}
    </a>
  )
}

export function Shell({ active, children }: { active: NavKey; children: ReactNode }) {
  const qc = useQueryClient()
  const { data: sample } = useSample()
  const { data: ks } = useKillSwitch()
  const { data: reasoning } = useReasoningAdapter()

  const toggleKs = useMutation({
    mutationFn: (next: boolean) => setKillSwitch(next),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['kill-switch'] })
      void qc.invalidateQueries({ queryKey: ['incidents'] })
    },
  })

  const switchMode = useMutation({
    mutationFn: (mode: ReasoningMode) => setReasoningAdapter(mode),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['reasoning-adapter'] })
    },
  })

  const doReset = useMutation({
    mutationFn: () => resetDemo(),
    onSuccess: () => {
      void qc.invalidateQueries()
    },
  })

  const ksActive = Boolean(ks?.active)
  const mode = reasoning?.mode ?? 'rules'

  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:shadow"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:sticky md:top-0 md:flex md:h-screen">
        <div className="px-5 py-4">
          <p className="text-sm font-semibold tracking-tight text-slate-900">Cha-Bagan Ops</p>
          <p className="text-xs text-slate-500">Operator console</p>
        </div>
        <nav aria-label="Primary" className="flex-1 px-3">
          <ul className="space-y-0.5">
            {NAV.map((item) => (
              <li key={item.key}>
                <NavLink item={item} current={item.key === active} />
              </li>
            ))}
          </ul>
        </nav>
        <div className="space-y-3 border-t border-slate-200 px-4 py-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-slate-700">Kill switch</span>
            <button
              type="button"
              onClick={() => toggleKs.mutate(!ksActive)}
              disabled={toggleKs.isPending}
              className={`rounded px-2 py-1 font-mono text-[11px] font-medium ${
                ksActive
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {ksActive ? 'ACTIVE' : 'ARMED'}
            </button>
          </div>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700">AI / Guardrail mode</span>
            <select
              value={mode}
              disabled={switchMode.isPending}
              onChange={(e) => switchMode.mutate(e.target.value as ReasoningMode)}
              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
            >
              <option value="rules">rules (deterministic)</option>
              <option value="llm">llm (bounded + fallback)</option>
              <option value="fault">fault (Test AI Guardrails)</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => doReset.mutate()}
            disabled={doReset.isPending}
            className="w-full rounded border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            {doReset.isPending ? 'Resetting…' : 'Reset Demo'}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar: brand and horizontally scrollable navigation */}
        <div className="border-b border-slate-200 bg-white md:hidden">
          <div className="flex items-baseline justify-between px-4 pt-3">
            <p className="text-sm font-semibold tracking-tight text-slate-900">Cha-Bagan Ops</p>
            <p className="text-xs text-slate-500">Sample data</p>
          </div>
          <nav aria-label="Primary mobile" className="flex gap-1 overflow-x-auto px-3 pb-2 pt-2">
            {NAV.map((item) => (
              <NavLink key={item.key} item={item} current={item.key === active} />
            ))}
          </nav>
        </div>

        <header className="flex flex-col gap-0.5 border-b border-slate-200 bg-white px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 md:px-8">
          <p className="text-sm text-slate-600">
            Edge objective <span className="font-mono">{sample ? fmtPct(sample.objective, 1) : '—'}</span> over 30 days
          </p>
          <p className="text-xs text-slate-500">Times in Asia/Dhaka (UTC+06:00)</p>
        </header>

        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl min-w-0 flex-1 px-4 py-6 focus:outline-none md:px-8 md:py-8">
          {children}
        </main>
      </div>
    </div>
  )
}
