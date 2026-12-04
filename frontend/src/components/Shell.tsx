import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { resetDemo, setKillSwitch, setReasoningAdapter, type ReasoningMode } from '../api/client'
import { useAuditLogs, useKillSwitch, useNotifications, useReadyStatus, useReasoningAdapter, useSample } from '../api/queries'
import { fmtLocal, fmtPct, fmtUtc } from '../lib/format'
import { ActiveRoleContext, type ActiveRole } from '../lib/role'
import { navigate } from '../lib/route'
import type { NotificationItem } from '../types'
import { Badge, Td, Th } from './ui'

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
      className={`flex min-h-11 items-center whitespace-nowrap rounded-md px-3 text-sm md:min-h-0 md:px-2.5 md:py-1.5 ${
        current
          ? 'bg-slate-900 font-medium text-white md:bg-slate-100 md:font-semibold md:text-slate-900'
          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
      }`}
    >
      {item.label}
    </a>
  )
}

function NotificationsMenu({ items }: { items: NotificationItem[] }) {
  const detailsRef = useRef<HTMLDetailsElement>(null)

  useEffect(() => {
    const el = detailsRef.current
    if (!el) return
    const close = () => el.removeAttribute('open')
    const onPointerDown = (event: PointerEvent) => {
      if (el.open && !el.contains(event.target as Node)) close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && el.open) {
        close()
        el.querySelector('summary')?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  return (
    <details ref={detailsRef} className="relative">
      <summary
        aria-label={`Notifications (${items.length})`}
        className="flex cursor-pointer list-none items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1 text-slate-700 hover:bg-slate-50"
      >
        Alerts
        <span className="rounded bg-slate-900 px-1 text-[10px] font-semibold tabular-nums text-white">
          {items.length}
        </span>
      </summary>
      <div className="absolute right-0 z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-md border border-slate-200 bg-white p-2 shadow-md">
        <p className="border-b border-slate-100 pb-1 text-xs font-semibold text-slate-900">In-app notifications</p>
        {items.length === 0 ? (
          <p className="py-2 text-xs text-slate-500">No notifications recorded.</p>
        ) : (
          <ul className="max-h-56 divide-y divide-slate-100 overflow-auto">
            {items.slice(0, 8).map((n, idx) => (
              <li key={`${n.timestamp}-${idx}`} className="py-1.5 text-[11px]">
                <div className="flex justify-between gap-2 font-mono text-slate-700">
                  <span className="truncate">{String(n.payload?.incident_id ?? n.channel)}</span>
                  <span className="shrink-0 text-slate-400">{fmtLocal(n.timestamp)}</span>
                </div>
                <p className="text-slate-600">
                  {String(n.payload?.severity ?? '')} · {String(n.payload?.status ?? '')}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}

function SidebarControls({
  mode,
  modePending,
  onSwitchMode,
  resetPending,
  onRequestReset,
  errorMsg,
}: {
  mode: ReasoningMode
  modePending: boolean
  onSwitchMode: (m: ReasoningMode) => void
  resetPending: boolean
  onRequestReset: () => void
  errorMsg: string | null
}) {
  return (
    <div className="space-y-3 text-xs">
      <label className="block space-y-1">
        <span className="font-medium text-slate-700">AI / Guardrail mode</span>
        <select
          value={mode}
          disabled={modePending}
          onChange={(e) => onSwitchMode(e.target.value as ReasoningMode)}
          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
        >
          <option value="rules">rules (deterministic)</option>
          <option value="llm">llm (bounded + fallback)</option>
          <option value="fault">fault (test guardrails)</option>
        </select>
      </label>
      <button
        type="button"
        onClick={onRequestReset}
        disabled={resetPending}
        className="w-full rounded border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
      >
        {resetPending ? 'Resetting…' : 'Reset demo'}
      </button>
      {errorMsg && (
        <p role="alert" className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] text-red-800">
          {errorMsg}
        </p>
      )}
      <p className="text-[11px] leading-snug text-slate-400">
        Every person, service, and record in this fixture is fictional.
      </p>
      <a
        href="#/"
        onClick={(e) => {
          e.preventDefault()
          navigate('/')
        }}
        className="inline-block text-xs font-medium text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline"
      >
        ← Back to landing
      </a>
    </div>
  )
}

export function Shell({ active, children }: { active: NavKey; children: ReactNode }) {
  const qc = useQueryClient()
  const [role, setRole] = useState<ActiveRole>('operator')
  const [confirmKind, setConfirmKind] = useState<'reset' | 'kill' | null>(null)
  const confirmDialogRef = useRef<HTMLDialogElement>(null)
  const confirmOpenerRef = useRef<HTMLElement | null>(null)
  const auditDialogRef = useRef<HTMLDialogElement>(null)
  const auditOpenerRef = useRef<HTMLElement | null>(null)
  const { data: sample } = useSample()
  const { data: ks } = useKillSwitch()
  const { data: reasoning } = useReasoningAdapter()
  const { data: ready } = useReadyStatus()
  const { data: notifications } = useNotifications()
  const { data: auditLogs, isPending: auditPending } = useAuditLogs(100)

  const openConfirm = (kind: 'reset' | 'kill') => {
    confirmOpenerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    setConfirmKind(kind)
    confirmDialogRef.current?.showModal()
  }

  const closeConfirm = () => {
    confirmDialogRef.current?.close()
    setConfirmKind(null)
  }

  const openAudit = () => {
    auditOpenerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    auditDialogRef.current?.showModal()
  }

  const closeAudit = () => {
    auditDialogRef.current?.close()
  }

  const toggleKs = useMutation({
    mutationFn: (next: boolean) => setKillSwitch(next, role),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['kill-switch'] })
      void qc.invalidateQueries({ queryKey: ['incidents'] })
    },
  })

  const switchMode = useMutation({
    mutationFn: (mode: ReasoningMode) => setReasoningAdapter(mode),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['reasoning-adapter'] })
      void qc.invalidateQueries({ queryKey: ['ready'] })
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
  const isLive = sample?.source === 'live'
  const controlError =
    (toggleKs.error as Error | null)?.message ??
    (switchMode.error as Error | null)?.message ??
    (doReset.error as Error | null)?.message ??
    null

  const sidebarProps = {
    mode,
    modePending: switchMode.isPending,
    onSwitchMode: (m: ReasoningMode) => switchMode.mutate(m),
    resetPending: doReset.isPending,
    onRequestReset: () => openConfirm('reset'),
    errorMsg: controlError,
  }

  const pendingApprovals = (sample?.approvals ?? []).filter((a) => !a.approvalGranted).length
  const recentNotifs = notifications ?? []

  return (
    <ActiveRoleContext.Provider value={{ role, setRole }}>
      <div className="console-app flex min-h-full flex-col md:flex-row">
        <a
          href="#main"
          onClick={(e) => {
            e.preventDefault()
            document.getElementById('main')?.focus()
          }}
          className="skip-link sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-30 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:shadow"
        >
          Skip to content
        </a>

        {/* Desktop sidebar: sticky full-height with non-scrolling pinned footer */}
        <aside
          aria-label="Console navigation"
          className="sidebar hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:sticky md:top-0 md:flex md:h-screen md:overflow-hidden"
        >
          <div className="shrink-0 px-4 py-4">
            <a
              href="#/incidents"
              onClick={(e) => {
                e.preventDefault()
                navigate('/incidents')
              }}
              className="-mx-1 block rounded px-1 py-0.5 hover:bg-slate-50"
            >
              <span className="block text-sm font-semibold tracking-tight text-slate-900">Cha-Bagan Ops</span>
              <span className="block text-xs text-slate-500">Operator console</span>
            </a>
          </div>
          <nav aria-label="Primary" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
            <p className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Workspace
            </p>
            <ul className="space-y-1">
              {NAV.map((item) => (
                <li key={item.key}>
                  <NavLink item={item} current={item.key === active} />
                </li>
              ))}
            </ul>
          </nav>
          <footer className="shrink-0 border-t border-slate-200 bg-white px-4 py-3">
            <SidebarControls {...sidebarProps} />
          </footer>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Mobile top bar */}
          <div className="border-b border-slate-200 bg-white md:hidden">
            <div className="flex items-baseline justify-between gap-2 px-4 pt-3">
              <p className="text-sm font-semibold tracking-tight text-slate-900">Cha-Bagan Ops</p>
              <p className="text-[11px] text-slate-500">Operator console</p>
            </div>
            <nav aria-label="Primary mobile" className="-mx-1 flex gap-1 overflow-x-auto px-3 pb-2 pt-2">
              {NAV.map((item) => (
                <NavLink key={item.key} item={item} current={item.key === active} />
              ))}
            </nav>
            <details className="border-t border-slate-100 px-4 py-2 text-xs">
              <summary className="cursor-pointer font-medium text-slate-700">
                Operator controls {ksActive ? '· Kill switch ACTIVE' : ''}
              </summary>
              <div className="pt-3">
                <SidebarControls {...sidebarProps} />
              </div>
            </details>
          </div>

          {/* Sticky topbar: aligned with the content column, status left, controls right */}
          <header className="topbar sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
            <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2 md:flex-nowrap md:px-8">
              <div className="flex min-w-0 items-center gap-2 text-xs text-slate-600">
                <span className="whitespace-nowrap">
                  SLO <span className="font-mono font-medium tabular-nums text-slate-800">{sample ? fmtPct(sample.objective, 1) : '—'}</span>{' '}
                  <span className="hidden sm:inline">(30d)</span>
                </span>
                <span title={isLive ? 'SQLite WAL · Live' : 'Offline fallback'}>
                  <Badge tone={isLive ? 'green' : 'amber'}>{isLive ? 'Live' : 'Offline'}</Badge>
                </span>
                {ready?.adapters && (
                  <span className="hidden truncate font-mono text-[11px] text-slate-500 xl:inline">
                    {ready.adapters.metrics}/{mode}/{ready.adapters.remediation}
                  </span>
                )}
                {pendingApprovals > 0 && (
                  <a
                    href="#/approvals"
                    className="whitespace-nowrap font-medium text-amber-800 underline-offset-2 hover:underline"
                  >
                    {pendingApprovals} pending
                  </a>
                )}
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-slate-600">
                <button
                  type="button"
                  onClick={openAudit}
                  className="whitespace-nowrap rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Audit ({(auditLogs ?? []).length})
                </button>
                <NotificationsMenu items={recentNotifs} />
                <label className="flex items-center">
                  <span className="sr-only">Active role</span>
                  <select
                    id="active-role"
                    aria-label="Active role"
                    title="Role IDs: operator, sre-lead, viewer"
                    value={role}
                    onChange={(e) => setRole(e.target.value as ActiveRole)}
                    className="max-w-[8.5rem] rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                  >
                    <option value="operator">SRE on call</option>
                    <option value="sre-lead">Platform engineer</option>
                    <option value="viewer">Observer (403)</option>
                  </select>
                </label>
                <button
                  type="button"
                  aria-pressed={ksActive}
                  title="Global kill switch"
                  onClick={() => openConfirm('kill')}
                  disabled={toggleKs.isPending}
                  className={`whitespace-nowrap rounded px-2 py-1 font-mono text-xs font-medium ${
                    ksActive
                      ? 'bg-red-600 text-white hover:bg-red-700'
                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Kill: {ksActive ? 'ACTIVE' : 'ARMED'}
                </button>
              </div>
            </div>
          </header>

          <dialog
            ref={confirmDialogRef}
            onClose={() => {
              setConfirmKind(null)
              confirmOpenerRef.current?.focus()
            }}
            className="m-auto w-full max-w-md rounded-md border border-slate-200 bg-white p-5 shadow-lg backdrop:bg-slate-900/40"
          >
            {confirmKind === 'reset' && (
              <div className="space-y-3">
                <h2 className="text-base font-semibold text-slate-900">Reset demo state?</h2>
                <p className="text-sm text-slate-600">
                  This clears all loaded incidents, audit logs, idempotency keys, and jobs in SQLite, and resets the kill switch to ARMED.
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeConfirm}
                    className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      doReset.mutate()
                      closeConfirm()
                    }}
                    className="rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                  >
                    Confirm reset
                  </button>
                </div>
              </div>
            )}
            {confirmKind === 'kill' && (
              <div className="space-y-3">
                <h2 className="text-base font-semibold text-slate-900">
                  {ksActive ? 'Disarm global kill switch?' : 'Activate global kill switch?'}
                </h2>
                <p className="text-sm text-slate-600">
                  {ksActive
                    ? 'Restores normal guardrail-gated remediation execution. You can re-arm at any time.'
                    : 'Immediately blocks all automated and operator-approved remediations (returns 409 KILL_SWITCH_ACTIVE) until disarmed.'}
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={closeConfirm}
                    className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      toggleKs.mutate(!ksActive)
                      closeConfirm()
                    }}
                    className={`rounded px-3 py-1.5 text-xs font-medium text-white ${
                      ksActive ? 'bg-slate-900 hover:bg-slate-700' : 'bg-red-600 hover:bg-red-700'
                    }`}
                  >
                    {ksActive ? 'Disarm kill switch' : 'Activate kill switch'}
                  </button>
                </div>
              </div>
            )}
          </dialog>

          <dialog
            ref={auditDialogRef}
            aria-labelledby="audit-dialog-title"
            onClose={() => {
              auditOpenerRef.current?.focus()
            }}
            className="m-auto w-full max-w-4xl rounded-md border border-slate-200 bg-white p-5 shadow-lg backdrop:bg-slate-900/40"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3">
              <div>
                <h2 id="audit-dialog-title" className="text-base font-semibold text-slate-900">
                  Global Audit Log
                </h2>
                <p className="text-xs text-slate-500">
                  Platform-wide immutable event ledger across incidents, approvals, and kill-switch toggles.
                </p>
              </div>
              <button
                type="button"
                onClick={closeAudit}
                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
            <div className="mt-3 max-h-[65vh] overflow-auto">
              {auditPending ? (
                <p className="py-6 text-center text-xs text-slate-500">Loading audit events…</p>
              ) : !auditLogs || auditLogs.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">No audit events recorded yet.</p>
              ) : (
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <caption className="sr-only">Global platform audit log events</caption>
                  <thead className="sticky top-0 bg-slate-50">
                    <tr>
                      <Th>Time</Th>
                      <Th>Entity</Th>
                      <Th>Event</Th>
                      <Th>Actor</Th>
                      <Th>Note</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.map((ev) => (
                      <tr key={ev.id}>
                        <Td className="whitespace-nowrap text-slate-500">
                          <span title={fmtUtc(ev.timestamp)}>{fmtLocal(ev.timestamp)}</span>
                        </Td>
                        <Td className="whitespace-nowrap font-mono text-slate-800">{ev.entity_id}</Td>
                        <Td className="whitespace-nowrap font-mono font-medium text-slate-900">{ev.event_type}</Td>
                        <Td className="whitespace-nowrap text-slate-600">{ev.actor}</Td>
                        <Td className="font-mono text-slate-600">{ev.note ?? '—'}</Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </dialog>

          <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl min-w-0 flex-1 px-4 py-6 focus:outline-none md:px-8 md:py-8">
            {children}
          </main>
        </div>
      </div>
    </ActiveRoleContext.Provider>
  )
}
