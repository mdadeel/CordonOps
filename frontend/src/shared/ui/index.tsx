import type { ReactNode } from 'react'

export function Button({
  children,
  onClick,
  variant = 'secondary',
  disabled,
  type = 'button',
}: {
  children: ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'danger' | 'quiet'
  disabled?: boolean
  type?: 'button' | 'submit'
}) {
  return <button className={`ui-button ui-button--${variant}`} type={type} onClick={onClick} disabled={disabled}>{children}</button>
}

export function Chip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'lime' | 'warn' | 'danger' }) {
  return <span className={`ui-chip ui-chip--${tone}`}>{children}</span>
}

export function Panel({ title, children, className = '' }: { title?: string; children: ReactNode; className?: string }) {
  return <section className={`ui-panel ${className}`}>{title && <h2 className="ui-panel__title">{title}</h2>}{children}</section>
}

export function PageHeader({ eyebrow, title, lead, children }: { eyebrow: string; title: string; lead: string; children?: ReactNode }) {
  return <header className="page-header"><p className="eyebrow">{eyebrow}</p><div className="page-header__row"><div><h1>{title}</h1><p className="page-lead">{lead}</p></div>{children && <div className="page-header__actions">{children}</div>}</div></header>
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return <article className="stat-card"><p className="stat-label">{label}</p><strong className="metric stat-value">{value}</strong>{note && <p className="stat-note">{note}</p>}</article>
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="empty-state">{children}</p>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field-row"><dt>{label}</dt><dd>{children}</dd></div>
}
