import { describe, expect, it } from 'vitest'
import { EVIDENCE_KIND_LABEL, guardLabel, modeLabel, statusLabel } from './labels'

describe('modeLabel', () => {
  it('maps known failure modes to plain language', () => {
    expect(modeLabel('pool_overflow')).toBe('Connection pool overflow')
    expect(modeLabel('insufficient')).toBe('Insufficient evidence')
  })

  it('falls back to the raw code for unknown modes and handles null', () => {
    expect(modeLabel('brand_new_mode')).toBe('brand_new_mode')
    expect(modeLabel(null)).toBe('No failure mode')
    expect(modeLabel('')).toBe('No failure mode')
  })
})

describe('guardLabel', () => {
  it('maps safety-chain guards and keeps unknown codes unchanged', () => {
    expect(guardLabel('blast_radius')).toBe('Blast radius')
    expect(guardLabel('human_recency')).toBe('Recent human change')
    expect(guardLabel('custom_guard')).toBe('custom_guard')
    expect(guardLabel(null)).toBe('—')
  })
})

describe('statusLabel', () => {
  it('has a label for every lifecycle status', () => {
    expect(statusLabel('AWAITING_APPROVAL')).toBe('Awaiting approval')
    expect(statusLabel('NEEDS_REVIEW')).toBe('Needs review')
    expect(statusLabel('RESOLVED')).toBe('Resolved')
  })
})

describe('EVIDENCE_KIND_LABEL', () => {
  it('covers each evidence kind the backend emits', () => {
    expect(Object.keys(EVIDENCE_KIND_LABEL).sort()).toEqual(['log', 'metric', 'revision', 'span'])
  })
})
