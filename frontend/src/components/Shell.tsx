import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { resetDemo, setKillSwitch, setReasoningAdapter, type ReasoningMode } from '../api/client'
import { useAuditLogs, useKillSwitch, useNotifications, useReadyStatus, useReasoningAdapter, useSample } from '../api/queries'
import { fmtLocal, fmtPct, fmtUtc } from '../lib/format'
import { ActiveRoleContext, type ActiveRole } from '../lib/role'
import { navigate } from '../lib/route'
import type { NotificationItem } from '../types'
import { Badge, Button, ConfirmationDialog, ErrorState, Mono, Td, Th } from './ui'

type NavKey = 'incidents' | 'approvals' | 'budget' | 'scorecard'

const NAV: { key: NavKey; label: string; path: string }[] = [
  { key: 'incidents', label: 'Incidents', path: '/incidents' },
  { key: 'approvals', label: 'Approvals', path: '/approvals' },
  { key: 'budget', label: 'Error budget', path: '/budget' },
  { key: 'scorecard', label: 'Scorecard', path: '/scorecard' },
]

function NavLink({
  item,
  current,
  badge,
}: {
  item: (typeof NAV)[number]
  current: boolean
  badge?: number
}) {
  return (
    <a
      href={`#${item.path}`}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        event.preventDefault()
        navigate(item.path)
      }}
      className={`flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm md:min-h-0 md:px-2.5 md:py-1.5 ${
        current
          ? 'bg-accent font-medium text-white md:bg-blue-50 md:font-semibold md:text-accent-hover'
          : 'text-ink/80 hover:bg-secondary hover:text-ink'
      }`}
    >
      <span>{item.label}</span>
      {badge !== undefined && badge > 0 && (
        <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-amber-900 md:ml-auto">
          {badge}
        </span>
      )}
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
        className="flex cursor-pointer list-none items-center gap-1.5 rounded border border-border bg-card px-2 py-1 text-ink hover:bg-secondary"
      >
        Alerts
        <span className={`rounded px-1 text-[10px] font-semibold tabular-nums ${items.length > 0 ? 'bg-ink text-white' : 'bg-secondary text-muted'}`}>
          {items.length}
        </span>
      </summary>
      <div className="absolute right-0 z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-card p-2 shadow-md">
        <p className="border-b border-border pb-1.5 text-xs font-semibold text-ink">In-app notifications</p>
        {items.length === 0 ? (
          <p className="py-2 text-xs text-muted">No notifications recorded.</p>
        ) : (
          <ul className="max-h-56 divide-y divide-border/70 overflow-auto">
            {items.slice(0, 8).map((n, idx) => {
              const incidentId = typeof n.payload?.incident_id === 'string' ? n.payload.incident_id : null
              const content = (
                <>
                  <div className="flex justify-between gap-2 text-ink/80">
                    <Mono className="truncate text-xs">{incidentId ?? n.channel}</Mono>
                    <span className="shrink-0 text-muted">{fmtLocal(n.timestamp)}</span>
                  </div>
                  <p className="text-slate-600">
                    {String(n.payload?.severity ?? '')} · {String(n.payload?.status ?? '')}
                  </p>
                </>
              )
              return (
                <li key={`${n.timestamp}-${idx}`} className="text-[11px]">
                  {incidentId ? (
                    <a
                      href={`#/incidents/${encodeURIComponent(incidentId)}`}
                      onClick={(e) => {
                        e.preventDefault()
                        detailsRef.current?.removeAttribute('open')
                        navigate(`/incidents/${encodeURIComponent(incidentId)}`)
                      }}
                      className="block rounded px-1 py-1.5 hover:bg-slate-50"
                    >
                      {content}
                    </a>
                  ) : (
                    <div className="px-1 py-1.5">{content}</div>
                  )}
                </li>
              )
            })}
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
    </div>
  )
}

export function Shell({ active, children }: { active: NavKey; children: ReactNode }) {
  const qc = useQueryClient()
  const [role, setRole] = useState<ActiveRole>('operator')
  const [confirmKind, setConfirmKind] = useState<'reset' | 'kill' | null>(null)
  const [resetNotice, setResetNotice] = useState(false)
  const [confirmKillActive, setConfirmKillActive] = useState<boolean | null>(null)
  const confirmDialogRef = useRef<HTMLDialogElement>(null)
  const confirmOpenerRef = useRef<HTMLElement | null>(null)
  const auditDialogRef = useRef<HTMLDialogElement>(null)
  const auditOpenerRef = useRef<HTMLElement | null>(null)
  const { data: sample, isError: sampleError, error: sampleErrObj } = useSample()
  const { data: ks, isError: ksError, isPending: ksPending, isFetching: ksFetching, refetch: refetchKs } = useKillSwitch()
  const ksActive = !ksError && typeof ks?.active === 'boolean' ? ks.active : null
  const killConfirmationValid = ksActive !== null && ksActive === confirmKillActive
  const { data: reasoning } = useReasoningAdapter()
  const { data: ready } = useReadyStatus()
  const { data: notifications } = useNotifications()
  const { data: auditLogs, isPending: auditPending, isError: auditError, error: auditFailure, refetch: refetchAudit } = useAuditLogs(100)

  const openConfirm = (kind: 'reset' | 'kill') => {
    if (kind === 'kill' && ksActive === null) return
    setConfirmKillActive(kind === 'kill' ? ksActive : null)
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
    onSuccess: (state) => {
      qc.setQueryData(['kill-switch'], state)
      void qc.invalidateQueries({ queryKey: ['kill-switch'] })
      void qc.invalidateQueries({ queryKey: ['incidents'] })
      void qc.invalidateQueries({ queryKey: ['approvals'] })
      void qc.invalidateQueries({ queryKey: ['sample'] })
    },
  })

  const switchMode = useMutation({
    mutationFn: (mode: ReasoningMode) => setReasoningAdapter(mode, role),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['reasoning-adapter'] })
      void qc.invalidateQueries({ queryKey: ['ready'] })
    },
  })

  const doReset = useMutation({
    mutationFn: () => resetDemo(role),
    onSuccess: () => {
      void qc.invalidateQueries()
      setResetNotice(true)
      navigate('/incidents')
    },
  })

  const mode = reasoning?.mode ?? 'rules'
  const isLive = sample?.source === 'live'
  const statusBadge = sampleError
    ? {
        tone: 'red' as const,
        label: 'API Error',
        title: sampleErrObj instanceof Error ? sampleErrObj.message : 'Backend request failed',
      }
    : isLive
      ? { tone: 'green' as const, label: 'API online', title: 'Connected to the backend; incident telemetry may be fixture data.' }
      : sample?.source === 'sample'
        ? { tone: 'amber' as const, label: 'Offline', title: 'Offline fallback' }
        : { tone: 'neutral' as const, label: 'Connecting', title: 'Checking backend status' }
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
  const clearControlErrors = () => {
    toggleKs.reset()
    switchMode.reset()
    doReset.reset()
  }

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
          className="sidebar hidden w-52 shrink-0 flex-col border-r border-border bg-card md:sticky md:top-0 md:flex md:h-screen md:overflow-hidden"
        >
          <div className="shrink-0 px-3.5 py-3">
            <a
              href="#/incidents"
              onClick={(e) => {
                e.preventDefault()
                navigate('/incidents')
              }}
              className="-mx-1 block rounded px-1 py-0.5 hover:bg-secondary"
            >
              <span className="block text-sm font-semibold tracking-tight text-ink">Cha-Bagan Ops</span>
              <span className="block text-xs text-muted">Operator console</span>
            </a>
          </div>
          <nav aria-label="Primary" className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2.5">
            <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
              Workspace
            </p>
            <ul className="space-y-1">
              {NAV.map((item) => (
                <li key={item.key}>
                  <NavLink
                    item={item}
                    current={item.key === active}
                    badge={item.key === 'approvals' ? pendingApprovals : undefined}
                  />
                </li>
              ))}
            </ul>
          </nav>
          <footer className="shrink-0 border-t border-slate-200 bg-white px-3.5 py-2.5">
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
            <nav aria-label="Primary mobile" className="flex flex-wrap gap-1 px-3 pb-2 pt-2">
              {NAV.map((item) => (
                <NavLink
                  key={item.key}
                  item={item}
                  current={item.key === active}
                  badge={item.key === 'approvals' ? pendingApprovals : undefined}
                />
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
          <header className="topbar sticky top-0 z-20 border-b border-border bg-card/95 backdrop-blur-xs">
            <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-2 px-3 py-2 md:flex-nowrap md:px-5">
              <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
                <span className="whitespace-nowrap">
                  SLO <Mono className="text-xs font-medium tabular-nums text-ink">{sample ? fmtPct(sample.objective, 1) : '—'}</Mono>{' '}
                  <span className="hidden sm:inline">(30d)</span>
                </span>
                <span title={statusBadge.title}>
                  <Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
                </span>
                {ready?.adapters && (() => {
                  const dbStatus = ready.db ? `${ready.db.backend}${ready.db.ok ? '' : ' unavailable'}` : null
                  const adapterSummary = Object.entries(ready.adapters)
                    .map(([k, v]) => `${k}: ${k === 'reasoning' ? mode : v}`)
                    .join(', ')
                  const readyTitle = [
                    `status: ${ready.status}`,
                    dbStatus ? `db: ${dbStatus}` : null,
                    `adapters: ${adapterSummary}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  return (
                    <span
                      title={readyTitle}
                      className="hidden truncate font-mono text-[11px] text-slate-500 xl:inline"
                    >
                      Pipeline: {ready.adapters.metrics}/{mode}/{ready.adapters.remediation}
                      {dbStatus ? ` · db:${dbStatus}` : ''}
                    </span>
                  )
                })()}
                {ready?.analysis_available === false && (
                  <span title={ready.telemetry?.reason ?? 'Telemetry analysis is unavailable.'}>
                    <Badge tone="amber">Analysis unavailable</Badge>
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

              <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5 text-xs text-slate-600">
                <button
                  type="button"
                  onClick={openAudit}
                  className="whitespace-nowrap rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {auditError || auditPending ? 'Audit' : `Audit (${auditLogs?.length ?? 0})`}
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
                    className="max-w-[7.5rem] rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 sm:max-w-[8.5rem]"
                  >
                    <option value="operator">SRE on call</option>
                    <option value="sre-lead">Platform engineer</option>
                    <option value="viewer">Observer (403)</option>
                  </select>
                </label>
                <button
                  type="button"
                  aria-pressed={ksActive ?? undefined}
                  title="Global kill switch"
                  onClick={() => openConfirm('kill')}
                  disabled={ksActive === null || toggleKs.isPending}
                  className={`whitespace-nowrap rounded px-2 py-1 font-mono text-xs font-medium ${
                    ksActive
                      ? 'bg-red-600 text-white hover:bg-red-700'
                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Kill switch: {ksActive === null ? (ksPending ? 'Checking…' : 'Unavailable') : ksActive ? 'ACTIVE' : 'OFF'}
                </button>
                {ksActive === null && !ksPending && (
                  <Button size="sm" variant="secondary" disabled={ksFetching} onClick={() => void refetchKs()}>
                    Retry kill switch status
                  </Button>
                )}
              </div>
            </div>
          </header>

          <ConfirmationDialog
            dialogRef={confirmDialogRef}
            title={
              confirmKind === 'reset'
                ? 'Reset demo state?'
                : confirmKillActive
                  ? 'Disarm global kill switch?'
                  : 'Activate global kill switch?'
            }
            description={
              confirmKind === 'reset'
                ? 'This clears all loaded incidents, audit logs, idempotency keys, and jobs in SQLite, and resets the kill switch to OFF.'
                : !killConfirmationValid
                  ? 'The switch state changed or is unavailable. Cancel and check the status before trying again.'
                  : confirmKillActive
                    ? 'Restores normal guardrail-gated remediation execution. You can re-arm at any time.'
                    : 'Immediately blocks all automated and operator-approved remediations (returns 409 KILL_SWITCH_ACTIVE) until disarmed.'
            }
            confirmLabel={
              confirmKind === 'reset'
                ? 'Confirm reset'
                : confirmKillActive
                  ? 'Disarm kill switch'
                  : 'Activate kill switch'
            }
            confirmVariant={confirmKind === 'kill' && confirmKillActive ? 'primary' : 'danger'}
            confirmDisabled={confirmKind === 'kill' && !killConfirmationValid}
            onCancel={closeConfirm}
            onConfirm={() => {
              if (confirmKind === 'reset') {
                doReset.mutate()
              } else if (confirmKind === 'kill' && killConfirmationValid) {
                toggleKs.mutate(!confirmKillActive)
              }
              closeConfirm()
            }}
            onClose={() => {
              setConfirmKind(null)
              confirmOpenerRef.current?.focus()
            }}
          />

          <dialog
            ref={auditDialogRef}
            aria-labelledby="audit-dialog-title"
            onClose={() => {
              auditOpenerRef.current?.focus()
            }}
            className="m-auto w-full max-w-4xl rounded-lg border border-border bg-card p-5 shadow-lg backdrop:bg-ink/40"
          >
            <div className="flex items-start justify-between gap-4 border-b border-border pb-3">
              <div>
                <h2 id="audit-dialog-title" className="text-base font-semibold text-ink">
                  Global Audit Log
                </h2>
                <p className="text-xs text-muted">
                  Platform-wide immutable event ledger across incidents, approvals, and kill-switch toggles.
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={closeAudit}>
                Close
              </Button>
            </div>
            <div className="mt-3 max-h-[65vh] overflow-auto">
              {auditPending ? (
                <p className="py-6 text-center text-xs text-muted">Loading audit events…</p>
              ) : auditError ? (
                <ErrorState title="Audit log unavailable" message={auditFailure?.message} onRetry={() => void refetchAudit()} />
              ) : !auditLogs || auditLogs.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted">No audit events recorded yet.</p>
              ) : (
                <table className="min-w-full divide-y divide-border text-xs">
                  <caption className="sr-only">Global platform audit log events</caption>
                  <thead className="sticky top-0 bg-secondary">
                    <tr>
                      <Th>Time</Th>
                      <Th>Entity</Th>
                      <Th>Event</Th>
                      <Th>Actor</Th>
                      <Th>Note</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {auditLogs.map((ev) => (
                      <tr key={ev.id}>
                        <Td className="whitespace-nowrap text-muted">
                          <span title={fmtUtc(ev.timestamp)}>{fmtLocal(ev.timestamp)}</span>
                        </Td>
                        <Td className="whitespace-nowrap text-ink"><Mono className="text-xs">{ev.entity_id}</Mono></Td>
                        <Td className="whitespace-nowrap text-ink"><Mono className="text-xs font-medium">{ev.event_type}</Mono></Td>
                        <Td className="whitespace-nowrap text-muted">{ev.actor}</Td>
                        <Td className="text-muted">
                          <Mono className="text-xs">{ev.note ?? '—'}</Mono>
                          {ev.after && Object.keys(ev.after).length > 0 && (
                            <details className="mt-1">
                              <summary className="cursor-pointer font-sans text-[11px] font-medium text-accent hover:text-accent-hover">
                                After state ({Object.keys(ev.after).length})
                              </summary>
                              <pre className="mt-1 max-w-md overflow-x-auto rounded border border-border bg-secondary p-1.5 font-mono text-[11px] text-ink">
                                {JSON.stringify(ev.after, null, 2)}
                              </pre>
                            </details>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </dialog>

          <main id="main" tabIndex={-1} className="mx-auto w-full max-w-7xl min-w-0 flex-1 px-3 py-4 focus:outline-none md:px-5 md:py-5">
            {controlError && (
              <div
                role="alert"
                className="mb-4 flex items-center justify-between gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900"
              >
                <span>Control action failed: {controlError}</span>
                <button
                  type="button"
                  onClick={clearControlErrors}
                  className="rounded border border-red-300 bg-white px-2 py-0.5 font-medium text-red-900 hover:bg-red-100"
                >
                  Dismiss
                </button>
              </div>
            )}
            {resetNotice && (
              <div
                role="status"
                className="mb-4 flex items-center justify-between gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900"
              >
                <span>Demo state reset. Loaded incidents, audit logs, and kill switch were restored to defaults.</span>
                <button
                  type="button"
                  onClick={() => setResetNotice(false)}
                  className="rounded border border-emerald-300 bg-white px-2 py-0.5 font-medium text-emerald-900 hover:bg-emerald-100"
                >
                  Dismiss
                </button>
              </div>
            )}
            {children}
          </main>
        </div>
      </div>
    </ActiveRoleContext.Provider>
  )
}
