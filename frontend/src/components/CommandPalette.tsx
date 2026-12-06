import { Activity, AlertTriangle, ArrowRight, BookOpen, GitBranch, LayoutGrid, Search, ShieldCheck } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useIncidents, useSample, useServices } from '../api/queries'
import { navigate } from '../lib/route'
import { Badge, Mono } from './ui'

interface CommandItem {
  id: string
  group: 'Pages' | 'Incidents' | 'Services'
  title: string
  subtitle: string
  path: string
  badge?: string
}

const PAGES: CommandItem[] = [
  { id: 'pg-overview', group: 'Pages', title: 'Overview', subtitle: 'Reliability posture, waterfall & burn distribution', path: '/overview' },
  { id: 'pg-incidents', group: 'Pages', title: 'Incidents', subtitle: 'Live incident queue & triage', path: '/incidents' },
  { id: 'pg-alerts', group: 'Pages', title: 'Alert Feed', subtitle: 'Multi-source alert deduplication & noise reduction', path: '/alerts' },
  { id: 'pg-topology', group: 'Pages', title: 'Topology', subtitle: 'Service dependency mesh & read-only diagnostics', path: '/topology' },
  { id: 'pg-memory', group: 'Pages', title: 'Memory', subtitle: 'Past root causes, operator corrections & config', path: '/memory' },
  { id: 'pg-approvals', group: 'Pages', title: 'Approvals', subtitle: 'Human-in-the-loop remediation queue', path: '/approvals' },
  { id: 'pg-budget', group: 'Pages', title: 'Error budget', subtitle: 'SLO burn-rate ladder & exclusions', path: '/budget' },
  { id: 'pg-scorecard', group: 'Pages', title: 'Scorecard', subtitle: 'Acceptance & calibration metrics', path: '/scorecard' },
]

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null
  return <CommandPaletteInner onClose={onClose} />
}

function CommandPaletteInner({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const { data: incidents } = useIncidents()
  const { data: sample } = useSample()
  const { data: servicesData } = useServices()

  const allItems = useMemo<CommandItem[]>(() => {
    const incList = incidents ?? sample?.incidents ?? []
    const svcList = servicesData?.services ?? []
    return [
      ...PAGES,
      ...incList.map((inc) => ({
        id: `inc-${inc.id}`,
        group: 'Incidents' as const,
        title: inc.title,
        subtitle: `${inc.id} · ${inc.status}`,
        path: `/incidents/${encodeURIComponent(inc.id)}`,
        badge: inc.severity,
      })),
      ...svcList.map((svc) => ({
        id: `svc-${svc.id}`,
        group: 'Services' as const,
        title: svc.id,
        subtitle: `Owner: ${svc.owner}${svc.edge_path ? ' · Edge path' : ''}`,
        path: '/topology',
      })),
    ]
  }, [incidents, sample, servicesData])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allItems.slice(0, 12)
    return allItems
      .filter((item) => `${item.title} ${item.subtitle} ${item.group}`.toLowerCase().includes(q))
      .slice(0, 12)
  }, [allItems, query])

  useEffect(() => {
    const timer = setTimeout(() => inputRef.current?.focus(), 10)
    return () => clearTimeout(timer)
  }, [])

  const go = (item: CommandItem) => {
    onClose()
    navigate(item.path)
  }

  const iconFor = (group: CommandItem['group']) => {
    if (group === 'Incidents') return <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
    if (group === 'Services') return <GitBranch className="h-3.5 w-3.5 text-sky-600" />
    if (group === 'Pages') return <LayoutGrid className="h-3.5 w-3.5 text-muted" />
    return <Activity className="h-3.5 w-3.5 text-muted" />
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-zinc-950/40 px-4 pt-20 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick navigation"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <Search className="h-4 w-4 text-muted" />
          <input
            ref={inputRef}
            id="command-palette-search"
            name="command-palette-search"
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelectedIdx(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              else if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSelectedIdx((i) => Math.min(filtered.length - 1, i + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSelectedIdx((i) => Math.max(0, i - 1))
              } else if (e.key === 'Enter' && filtered[selectedIdx]) {
                e.preventDefault()
                go(filtered[selectedIdx])
              }
            }}
            placeholder="Jump to page, incident ID, or service…"
            className="w-full bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
          />
          <kbd className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted">ESC</kbd>
        </div>

        <ul className="max-h-80 overflow-auto p-1.5">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs text-muted">No matching pages, incidents, or services.</li>
          ) : (
            filtered.map((item, idx) => (
              <li key={item.id}>
                <button
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => go(item)}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                    idx === selectedIdx ? 'bg-zinc-900 text-white' : 'text-ink hover:bg-secondary/60'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="shrink-0">{iconFor(item.group)}</span>
                    <div className="min-w-0">
                      <p className="truncate font-medium">{item.title}</p>
                      <p className={`truncate text-[11px] ${idx === selectedIdx ? 'text-zinc-300' : 'text-muted'}`}>
                        {item.subtitle}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {item.badge && (
                      <Badge tone={item.badge === 'SEV-1' ? 'red' : 'amber'}>{item.badge}</Badge>
                    )}
                    <Mono className={`text-[10px] ${idx === selectedIdx ? 'text-zinc-300' : 'text-muted'}`}>
                      {item.group}
                    </Mono>
                    <ArrowRight className="h-3 w-3 opacity-60" />
                  </div>
                </button>
              </li>
            ))
          )}
        </ul>

        <div className="flex items-center justify-between border-t border-border bg-secondary/30 px-4 py-2 text-[11px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <BookOpen className="h-3 w-3" /> Use ↑↓ and Enter to navigate
          </span>
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="h-3 w-3 text-emerald-600" /> CordonOps
          </span>
        </div>
      </div>
    </div>
  )
}
