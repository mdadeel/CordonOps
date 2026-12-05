const LOCAL_ZONE = 'Asia/Dhaka'

/** Whole numbers with thousands separators. */
export function fmtInt(value: number): string {
  return value.toLocaleString('en-US')
}

/** Burn multiple: one decimal below 10x, whole number above. 142 -> "142x", 0.4 -> "0.4x". */
export function fmtBurn(value: number): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return value >= 10 ? `${Math.round(value)}x` : `${value.toFixed(1)}x`
}

/** Ratio as a percentage with the given number of decimals. 0.142 -> "14.2%". */
export function fmtPct(value: number, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${(value * 100).toFixed(digits)}%`
}

/** Local (Asia/Dhaka) date and time, e.g. "3 Dec 02:01". */
export function fmtLocal(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: LOCAL_ZONE,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d)
}

/** UTC time for tooltips, e.g. "2026-12-02 20:01 UTC". */
export function fmtUtc(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return `${d.toISOString().replace('T', ' ').slice(0, 16)} UTC`
}

export function fmtOptionalLocal(iso: string | null): string {
  return iso ? fmtLocal(iso) : '—'
}
