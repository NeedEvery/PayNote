import { describe, expect, it } from '@guchho/test'

import {
  computeTds,
  formatTdsRate,
  isValidTdsRate,
  parseTdsRate,
} from './tds.ts'

describe('tds domain', () => {
  it('deducts the configured percentage from the gross amount', () => {
    expect(computeTds(4300000, 10)).toEqual({
      grossPaise: 4300000,
      ratePercent: 10,
      tdsPaise: 430000,
      netPaise: 3870000,
    })
  })

  it('rounds the deduction to the nearest paise', () => {
    expect(computeTds(100, 7.5).tdsPaise).toBe(8)
    expect(computeTds(100, 7.5).netPaise).toBe(92)
  })

  it('never deducts more than the gross amount', () => {
    expect(computeTds(500, 100)).toMatchObject({
      tdsPaise: 500,
      netPaise: 0,
    })
    expect(computeTds(500, 250).tdsPaise).toBe(500)
  })

  it('treats zero or invalid rates as no deduction', () => {
    expect(computeTds(1000, 0).tdsPaise).toBe(0)
    expect(computeTds(1000, -5).tdsPaise).toBe(0)
    expect(computeTds(1000, Number.NaN).tdsPaise).toBe(0)
  })

  it('parses and validates rate input', () => {
    expect(parseTdsRate('')).toBeNull()
    expect(parseTdsRate('  ')).toBeNull()
    expect(parseTdsRate('10')).toBe(10)
    expect(parseTdsRate('abc')).toBe(Number.NaN)
    expect(isValidTdsRate(10)).toBe(true)
    expect(isValidTdsRate(0)).toBe(false)
    expect(isValidTdsRate(101)).toBe(false)
    expect(isValidTdsRate(Number.NaN)).toBe(false)
    expect(formatTdsRate(10)).toBe('10')
    expect(formatTdsRate(10.5)).toBe('10.5')
  })
})
