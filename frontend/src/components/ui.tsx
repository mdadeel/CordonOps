import { useId, type ReactNode, type RefObject } from 'react'
import { statusLabel } from '../lib/labels'
import { navigate } from '../lib/route'
import type { Chain, Severity, Status } from '../types'

export type Tone = 'neutral' | 'red' | 'amber' | 'sky' | 'green' | 'violet' | 'blue'

const TONES: Record<Tone, string> = {
  neutral: 'bg-[#F8FAFC] text-[#475569] ring-[#E2E8F0]',
  red: 'bg-red-50 text-red-700 ring-red-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  sky: 'bg-sky-50 text-sky-800 ring-sky-200',
  blue: 'bg-blue-50 text-[#1D4ED8] ring-blue-200',
  green: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  violet: 'bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-200',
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

const SEVERITY_TONE: Record<Severity, Tone> = { 'SEV-1': 'red', 'SEV-2': 'amber', 'SEV-3': 'blue' }

const SEVERITY_DOT: Record<Severity, string> = {
  'SEV-1': 'bg-red-600',
  'SEV-2': 'bg-amber-500',
  'SEV-3': 'bg-[#2563EB]',
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  return <Badge tone={SEVERITY_TONE[severity]}>{severity}</Badge>
}

export function SeverityIndicator({ severity }: { severity: Severity }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[#172033]">
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${SEVERITY_DOT[severity]}`} />
      {severity}
    </span>
  )
}

export function StatusBadge({ status }: { status: Status }) {
  const tone: Tone =
    status === 'RESOLVED'
      ? 'green'
      : status === 'DETECTED'
        ? 'red'
        : status === 'NEEDS_REVIEW' || status === 'ESCALATED' || status === 'AWAITING_APPROVAL'
          ? 'amber'
          : 'blue'
  return <Badge tone={tone}>{statusLabel(status)}</Badge>
}

export function ChainOutcomeBadge({ chain }: { chain: Chain }) {
  if (chain.outcome === 'allowed') return <Badge tone="green">Allowed</Badge>
  if (chain.outcome === 'replayed') return <Badge tone="blue">Replayed</Badge>
  return <Badge tone="red">Refused</Badge>
}

export interface BreadcrumbItem {
  label: string
  href?: string
}

export function Breadcrumbs({ items }: { items: BreadcrumbItem[] }) {
  if (items.length === 0) return null
  return (
    <nav aria-label="Breadcrumb" className="mb-2 flex flex-wrap items-center gap-1.5 text-xs text-[#64748B]">
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1
        const routePath = item.href?.startsWith('#') ? item.href.slice(1) : item.href
        return (
          <span key={`${item.label}-${idx}`} className="inline-flex items-center gap-1.5">
            {idx > 0 && <span aria-hidden="true" className="text-[#CBD5E1]">/</span>}
            {item.href && !isLast ? (
              <a
                href={item.href.startsWith('#') ? item.href : `#${item.href}`}
                onClick={(e) => {
                  if (routePath) {
                    e.preventDefault()
                    navigate(routePath)
                  }
                }}
                className="font-medium text-[#64748B] hover:text-[#172033] hover:underline underline-offset-2"
              >
                {item.label}
              </a>
            ) : (
              <span className={isLast ? 'font-medium text-[#172033]' : ''}>{item.label}</span>
            )}
          </span>
        )
      })}
    </nav>
  )
}

export function PageHeader({
  title,
  subtitle,
  breadcrumbs,
  actions,
}: {
  title: ReactNode
  subtitle?: ReactNode
  breadcrumbs?: BreadcrumbItem[]
  actions?: ReactNode
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E2E8F0] pb-4">
      <div className="min-w-0">
        {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} />}
        <h1 className="text-2xl font-semibold tracking-tight text-[#172033]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-[#64748B]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

export function SectionHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="text-sm font-semibold text-[#172033]">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-[#64748B]">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Panel({
  id,
  title,
  description,
  actions,
  children,
  className = '',
}: {
  id?: string
  title: string
  description?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      id={id}
      aria-labelledby={id ? `${id}-title` : undefined}
      className={`rounded-lg border border-[#E2E8F0] bg-white ${className}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC]/60 px-4 py-3">
        <div>
          <h2 id={id ? `${id}-title` : undefined} className="text-sm font-semibold text-[#172033]">
            {title}
          </h2>
          {description && <p className="mt-0.5 text-xs text-[#64748B]">{description}</p>}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  )
}

const KPI_ACCENT: Record<Tone, string> = {
  neutral: 'border-[#E2E8F0]',
  red: 'border-[#E2E8F0] border-l-4 border-l-red-600',
  amber: 'border-[#E2E8F0] border-l-4 border-l-amber-500',
  sky: 'border-[#E2E8F0] border-l-4 border-l-sky-600',
  blue: 'border-[#E2E8F0] border-l-4 border-l-[#2563EB]',
  green: 'border-[#E2E8F0] border-l-4 border-l-emerald-600',
  violet: 'border-[#E2E8F0] border-l-4 border-l-fuchsia-600',
}

const KPI_VAL: Record<Tone, string> = {
  neutral: 'text-[#172033]',
  red: 'text-red-700',
  amber: 'text-amber-800',
  sky: 'text-sky-800',
  blue: 'text-[#1D4ED8]',
  green: 'text-emerald-700',
  violet: 'text-fuchsia-800',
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
    <div className={`rounded-lg border bg-white px-4 py-3 ${KPI_ACCENT[tone]}`}>
      <dt className="text-xs font-medium text-[#64748B]">{label}</dt>
      <dd className={`mt-1 font-mono text-xl font-semibold tabular-nums ${KPI_VAL[tone]}`}>{value}</dd>
      {sub && <dd className="mt-0.5 text-xs text-[#64748B]">{sub}</dd>}
    </div>
  )
}

export const MetricCard = Kpi

const METER_FILL: Record<Tone, string> = {
  neutral: 'bg-slate-600',
  red: 'bg-red-600',
  amber: 'bg-amber-500',
  sky: 'bg-sky-600',
  blue: 'bg-[#2563EB]',
  green: 'bg-emerald-600',
  violet: 'bg-fuchsia-600',
}

export function MeterBar({
  value,
  max = 100,
  tone = 'blue',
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
      className={`relative w-full overflow-hidden rounded-full bg-[#E2E8F0] ${heightClass}`}
    >
      <div className={`h-full rounded-full ${METER_FILL[tone]}`} style={{ width: `${pct}%` }} />
      {thresholdPct !== undefined && thresholdPct > 0 && thresholdPct < 100 && (
        <span
          aria-hidden="true"
          className="absolute inset-y-0 w-0.5 bg-[#172033]/70"
          style={{ left: `${thresholdPct}%` }}
        />
      )}
    </div>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-0.5 py-2 text-sm sm:grid-cols-[9rem_1fr] sm:gap-y-0 sm:py-1.5">
      <dt className="text-[#64748B]">{label}</dt>
      <dd className="min-w-0 break-words text-[#172033]">{children}</dd>
    </div>
  )
}

export function Mono({ children }: { children: ReactNode }) {
  return <span className="break-words font-mono text-[0.8125rem]">{children}</span>
}

export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="px-4 py-8 text-center">
      <p className="text-sm text-[#64748B]">{children}</p>
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  )
}

export function LoadingState({ children = 'Loading…' }: { children?: ReactNode }) {
  return <p className="px-4 py-8 text-center text-sm text-[#64748B]">{children}</p>
}

export function ErrorState({
  title = 'Unable to load data',
  message,
  onRetry,
}: {
  title?: string
  message?: string
  onRetry?: () => void
}) {
  return (
    <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
      <p className="font-semibold">{title}</p>
      {message && <p className="mt-0.5 font-mono text-xs text-red-800">{message}</p>}
      {onRetry && (
        <div className="mt-2.5">
          <Button size="sm" variant="secondary" onClick={onRetry}>
            Retry
          </Button>
        </div>
      )}
    </div>
  )
}

const BTN_VARIANT = {
  primary: 'bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:bg-slate-200 disabled:text-slate-500',
  secondary:
    'border border-[#E2E8F0] bg-white text-[#172033] hover:bg-[#F8FAFC] disabled:bg-slate-100 disabled:text-slate-400',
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
  const pad = size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm'
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`inline-flex items-center justify-center rounded-md font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed ${pad} ${BTN_VARIANT[variant]}`}
    >
      {children}
    </button>
  )
}

export function DataTable({
  caption,
  children,
  minWidthClass = 'min-w-[44rem]',
  className = '',
}: {
  caption?: string
  children: ReactNode
  minWidthClass?: string
  className?: string
}) {
  return (
    <div className={`overflow-x-auto ${className}`}>
      <table className={`${minWidthClass} w-full divide-y divide-[#E2E8F0]`}>
        {caption && <caption className="sr-only">{caption}</caption>}
        {children}
      </table>
    </div>
  )
}

export function Th({ children, align = 'left' }: { children: ReactNode; align?: 'left' | 'right' }) {
  return (
    <th
      scope="col"
      className={`bg-[#F8FAFC] px-3 py-2.5 text-xs font-medium text-[#64748B] ${align === 'right' ? 'text-right' : 'text-left'}`}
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
    <td className={`px-3 py-2.5 align-top text-sm text-[#172033] ${align === 'right' ? 'text-right tabular-nums' : ''} ${className}`}>
      {children}
    </td>
  )
}

export function ConfirmationDialog({
  dialogRef,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  confirmVariant = 'danger',
  onConfirm,
  onCancel,
  onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>
  title: string
  description: string
  confirmLabel: string
  cancelLabel?: string
  confirmVariant?: 'primary' | 'secondary' | 'danger'
  onConfirm: () => void
  onCancel: () => void
  onClose?: () => void
}) {
  const titleId = useId()
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-full max-w-md rounded-lg border border-[#E2E8F0] bg-white p-5 shadow-lg backdrop:bg-[#172033]/40"
    >
      <div className="space-y-3">
        <h2 id={titleId} className="text-base font-semibold text-[#172033]">{title}</h2>
        <p className="text-sm text-[#64748B]">{description}</p>
        <div className="flex justify-end gap-2 pt-2">
          <Button size="sm" variant="secondary" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button size="sm" variant={confirmVariant} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  )
}
