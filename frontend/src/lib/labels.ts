import type { Status } from '../types'

// Plain-language labels for values the core emits. The codes themselves are never changed here.

const MODE_LABEL: Record<string, string> = {
  pool_overflow: 'Connection pool overflow',
  host_ejection: 'Host ejection',
  deadline_exceeded: 'Deadline exceeded',
  rate_limited: 'Rate limited',
  genuine_upstream_error: 'Genuine upstream error',
  insufficient: 'Insufficient evidence',
}

export function modeLabel(mode: string | null): string {
  if (!mode) return 'No failure mode'
  return MODE_LABEL[mode] ?? mode
}

const GUARD_LABEL: Record<string, string> = {
  human_recency: 'Recent human change',
  emergency_pattern: 'Emergency change',
  self_heal_owner: 'Self-healing controller',
  sync_window: 'Sync window',
  idempotency: 'Idempotency',
  reversibility: 'Reversibility',
  blast_radius: 'Blast radius',
  autonomy_level: 'Autonomy level',
  approval: 'Approval',
}

export function guardLabel(guard: string | null): string {
  if (!guard) return '—'
  return GUARD_LABEL[guard] ?? guard
}

export const EVIDENCE_KIND_LABEL: Record<string, string> = {
  metric: 'Metric',
  log: 'Log',
  span: 'Trace span',
  revision: 'Config revision',
}

const STATUS_LABEL: Record<Status, string> = {
  DETECTED: 'Detected',
  ATTRIBUTING: 'Attributing',
  ATTRIBUTED: 'Attributed',
  NEEDS_REVIEW: 'Needs review',
  PLANNING: 'Planning',
  AWAITING_APPROVAL: 'Awaiting approval',
  EXECUTING: 'Executing',
  VERIFYING: 'Verifying',
  RESOLVED: 'Resolved',
  ESCALATED: 'Escalated',
}

export function statusLabel(status: Status): string {
  return STATUS_LABEL[status]
}
