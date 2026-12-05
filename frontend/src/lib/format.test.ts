import { describe, expect, it } from 'vitest'
import { fmtBurn, fmtLocal, fmtOptionalLocal, fmtPct, fmtUtc } from './format'

describe('format date helpers', () => {
  it('formats valid ISO timestamps in Asia/Dhaka and UTC', () => {
    const iso = '2026-12-02T20:01:00Z'
    expect(fmtUtc(iso)).toBe('2026-12-02 20:01 UTC')
    expect(fmtLocal(iso)).toMatch(/3 Dec.*02:01/)
    expect(fmtOptionalLocal(iso)).toBe(fmtLocal(iso))
  })

  it('returns "—" for empty or invalid timestamps without throwing', () => {
    expect(fmtLocal('')).toBe('—')
    expect(fmtLocal('not-a-date')).toBe('—')
    expect(fmtUtc('')).toBe('—')
    expect(fmtUtc('invalid-iso')).toBe('—')
    expect(fmtOptionalLocal(null)).toBe('—')
    expect(fmtOptionalLocal('bad')).toBe('—')
  })
})

describe('format numeric helpers', () => {
  it('returns "—" for nullish or non-finite values without throwing', () => {
    expect(fmtBurn(142)).toBe('142x')
    expect(fmtBurn(0.4)).toBe('0.4x')
    expect(fmtBurn(null as unknown as number)).toBe('—')
    expect(fmtBurn(Number.NaN)).toBe('—')
    expect(fmtPct(0.142, 1)).toBe('14.2%')
    expect(fmtPct(null as unknown as number, 2)).toBe('—')
  })
})
