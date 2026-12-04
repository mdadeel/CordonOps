import type { ReactNode } from 'react'
import { statusLabel } from '../lib/labels'
import type { Chain, Severity, Status } from '../types'

export type Tone = 'neutral' | 'red' | 'amber' | 'sky' | 'green' | 'violet'

const TONES: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-300',
  red: 'bg-red-50 text-red-800 ring-red-300',
  amber: 'bg-amber-50 text-amber-900 ring-amber-300',
  sky: 'bg-sky-50 text-sky-900 ring-sky-300',
  green: 'bg-emerald-50 text-emerald-900 ring-emerald-300',
  violet: 'bg-fuchsia-50 text-fuchsia-900 ring-fuchsia-300',
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap ${TONES[tone]}`}
    >
      {children}
    </span>
  )
}

const SEVERITY_TONE: Record<Severity, Tone> = { 'SEV-1': 'red', 'SEV-2': 'amber', 'SEV-3': 'sky' }

export function SeverityBadge({ severity }: { severity: Severity }) {
  return <Badge tone={SEVERITY_TONE[severity]}>{severity}</Badge>
}

export function StatusBadge({ status }: { status: Status }) {
  const tone: Tone =
    status === 'RESOLVED'
      ? 'green'
      : status === 'DETECTED'
        ? 'red'
        : status === 'NEEDS_REVIEW' || status === 'ESCALATED' || status === 'AWAITING_APPROVAL'
          ? 'amber'
          : 'sky'
  return <Badge tone={tone}>{statusLabel(status)}</Badge>
}

export function ChainOutcomeBadge({ chain }: { chain: Chain }) {
  if (chain.outcome === 'allowed') return <Badge tone="green">Allowed</Badge>
  if (chain.outcome === 'replayed') return <Badge tone="sky">Replayed</Badge>
  return <Badge tone="red">Refused</Badge>
}

export function Panel({
  id,
  title,
  description,
  children,
  className = '',
}: {
  id?: string
  title: string
  description?: string
  children: ReactNode
  className?: string
}) {
  return (
    <section
      id={id}
      aria-labelledby={id ? `${id}-title` : undefined}
      className={`rounded-md border border-slate-200 bg-white ${className}`}
    >
      <header className="border-b border-slate-200 px-4 py-2.5">
        <h2 id={id ? `${id}-title` : undefined} className="text-sm font-semibold text-slate-900">
          {title}
        </h2>
        {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  )
}

const KPI_ACCENT: Record<Tone, string> = {
  neutral: 'border-slate-200',
  red: 'border-slate-200 border-l-4 border-l-red-600',
  amber: 'border-slate-200 border-l-4 border-l-amber-500',
  sky: 'border-slate-200 border-l-4 border-l-sky-600',
  green: 'border-slate-200 border-l-4 border-l-emerald-600',
  violet: 'border-slate-200 border-l-4 border-l-fuchsia-600',
}

const KPI_VAL: Record<Tone, string> = {
  neutral: 'text-slate-900',
  red: 'text-red-800',
  amber: 'text-amber-900',
  sky: 'text-sky-900',
  green: 'text-emerald-800',
  violet: 'text-fuchsia-900',
}

export function Kpi({
  label,
  value,
  sub,
  tone = 'neutral',
}: {
  label: string
  value: ReactNode
  sub?: string
  tone?: Tone
}) {
  return (
    <div className={`rounded-md border bg-white px-3 py-2.5 shadow-2xs ${KPI_ACCENT[tone]}`}>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${KPI_VAL[tone]}`}>{value}</dd>
      {sub && <dd className="text-xs text-slate-500">{sub}</dd>}
    </div>
  )
}

const METER_FILL: Record<Tone, string> = {
  neutral: 'bg-slate-600',
  red: 'bg-red-600',
  amber: 'bg-amber-500',
  sky: 'bg-sky-600',
  green: 'bg-emerald-600',
  violet: 'bg-fuchsia-600',
}

export function MeterBar({
  value,
  max = 100,
  tone = 'sky',
  thresholdPct,
  label,
  heightClass = 'h-2',
}: {
  value: number
  max?: number
  tone?: Tone
  thresholdPct?: number
  label: string
  heightClass?: string
}) {
  const safeMax = max > 0 ? max : 1
  const pct = Math.max(0, Math.min(100, (value / safeMax) * 100))
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={Number(value.toFixed(2))}
      className={`relative w-full overflow-hidden rounded-full bg-slate-200/80 ${heightClass}`}
    >
      <div className={`h-full rounded-full ${METER_FILL[tone]}`} style={{ width: `${pct}%` }} />
      {thresholdPct !== undefined && thresholdPct > 0 && thresholdPct < 100 && (
        <span
          aria-hidden="true"
          className="absolute inset-y-0 w-0.5 bg-slate-900/70"
          style={{ left: `${thresholdPct}%` }}
        />
      )}
    </div>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-0.5 py-2 text-sm sm:grid-cols-[9rem_1fr] sm:gap-y-0 sm:py-1.5">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-slate-900">{children}</dd>
    </div>
  )
}

export function Mono({ children }: { children: ReactNode }) {
  return <span className="break-words font-mono text-[0.8125rem]">{children}</span>
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-slate-500">{children}</p>
}

const BTN_VARIANT = {
  primary: 'bg-slate-900 text-white hover:bg-slate-700 disabled:bg-slate-300 disabled:text-slate-600',
  secondary:
    'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:bg-slate-100 disabled:text-slate-400',
  danger: 'bg-red-600 text-white hover:bg-red-700 disabled:bg-red-300',
}

export function Button({
  children,
  disabled,
  title,
  onClick,
  variant = 'primary',
  size = 'md',
}: {
  children: ReactNode
  disabled?: boolean
  title?: string
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'danger'
  size?: 'sm' | 'md'
}) {
  const pad = size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm'
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`inline-flex items-center justify-center rounded-md font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 disabled:cursor-not-allowed ${pad} ${BTN_VARIANT[variant]}`}
    >
      {children}
    </button>
  )
}

export function Th({ children, align = 'left' }: { children: ReactNode; align?: 'left' | 'right' }) {
  return (
    <th
      scope="col"
      className={`px-3 py-2 text-xs font-medium text-slate-500 ${align === 'right' ? 'text-right' : 'text-left'}`}
    >
      {children}
    </th>
  )
}

export function Td({
  children,
  align = 'left',
  className = '',
}: {
  children: ReactNode
  align?: 'left' | 'right'
  className?: string
}) {
  return (
    <td className={`px-3 py-2.5 align-top text-sm ${align === 'right' ? 'text-right tabular-nums' : ''} ${className}`}>
      {children}
    </td>
  )
}
