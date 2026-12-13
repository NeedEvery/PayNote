import { describe, expect, it } from '@guchho/test'

import {
  DEFAULT_TAX_CONFIG,
  calculateTax,
  createTaxRule,
  normalizeTaxConfig,
  parseTaxConfig,
  serializeTaxConfig,
  taxConfigFromSettings,
  taxConfigToSettings,
  taxForPartialPayment,
  validateTaxRule,
  type CountryTaxConfig,
  type TaxCalculationInput,
} from './tax.ts'

function indiaConfig(): CountryTaxConfig {
  return parseTaxConfig(serializeTaxConfig(DEFAULT_TAX_CONFIG))
}

function input(overrides: Partial<TaxCalculationInput> = {}): TaxCalculationInput {
  return {
    grossPaise: 1_000_000,
    category: 'rent',
    direction: 'paid',
    date: '2026-06-01',
    ...overrides,
  }
}

function withRules(rules: CountryTaxConfig['rules']): CountryTaxConfig {
  return normalizeTaxConfig({
    ...indiaConfig(),
    rules,
    defaultRuleId: rules[0]?.id ?? null,
    taxEnabled: true,
  })
}

describe('tax configuration', () => {
  it('round-trips through settings without changing the rules', () => {
    const config = indiaConfig()
    const stored = taxConfigToSettings(config)
    const restored = taxConfigFromSettings(stored)

    expect(restored.countryCode).toBe('IN')
    expect(restored.rules.map((rule) => rule.id)).toEqual(
      config.rules.map((rule) => rule.id),
    )
    expect(restored.terminology.taxName).toBe('TDS')
  })

  it('falls back to the default configuration for invalid JSON', () => {
    const restored = parseTaxConfig('{not json')

    expect(restored.countryCode).toBe('IN')
    expect(restored.rules.length).toBe(DEFAULT_TAX_CONFIG.rules.length)
  })

  it('validates rule ids and rates', () => {
    const rule = {
      ...createTaxRule('invalid'),
      id: '',
      name: '',
      calculation: {
        method: 'percentage' as const,
        basis: 'gross' as const,
        ratePercent: 120,
        fixedAmountPaise: null,
        slabs: [],
      },
    }
    const errors = validateTaxRule(rule)

    expect(errors.id).toBeTruthy()
    expect(errors.name).toBeTruthy()
    expect(errors.ratePercent).toBeTruthy()
  })
})

describe('tax engine', () => {
  it('applies the legacy rent rule only when a manual rate is provided', () => {
    const config = indiaConfig()
    const withoutRate = calculateTax(input(), config)

    expect(withoutRate.applies).toBe(false)
    expect(withoutRate.taxPaise).toBe(0)

    const withRate = calculateTax(input({ manualRatePercent: 10 }), config)

    expect(withRate.applies).toBe(true)
    expect(withRate.ruleId).toBe('in-rent-tds-legacy')
    expect(withRate.taxPaise).toBe(100_000)
    expect(withRate.netPaise).toBe(900_000)
    expect(withRate.manualOverride).toBe(true)
  })

  it('ignores rules when the category or direction does not match', () => {
    const config = indiaConfig()

    expect(
      calculateTax(input({ category: 'utilities', manualRatePercent: 10 }), config)
        .applies,
    ).toBe(false)
  })

  it('honours the statutory threshold when the rule is enabled', () => {
    const base = indiaConfig()
    const config = normalizeTaxConfig({
      ...base,
      rules: base.rules.map((rule) => ({
        ...rule,
        enabled: rule.id === 'in-rent-tds-194i-building',
      })),
    })

    const below = calculateTax(
      input({
        grossPaise: 24_000_000,
        payerType: 'company',
        propertyType: 'house',
      }),
      config,
    )
    const above = calculateTax(
      input({
        grossPaise: 30_000_000,
        payerType: 'company',
        propertyType: 'house',
      }),
      config,
    )

    expect(below.applies).toBe(false)
    expect(above.applies).toBe(true)
    expect(above.taxPaise).toBe(3_000_000)
  })

  it('computes fixed amounts and slabs', () => {
    const fixed = withRules([
      createTaxRule('fixed', {
        name: 'Fixed fee',
        calculation: {
          method: 'fixed',
          basis: 'gross',
          ratePercent: null,
          fixedAmountPaise: 50_000,
          slabs: [],
        },
      }),
    ])
    const slab = withRules([
      createTaxRule('slab', {
        name: 'Slab fee',
        calculation: {
          method: 'slab',
          basis: 'gross',
          ratePercent: null,
          fixedAmountPaise: null,
          slabs: [
            { upToPaise: 100_000, ratePercent: 0 },
            { upToPaise: null, ratePercent: 10 },
          ],
        },
      }),
    ])

    expect(calculateTax(input(), fixed).taxPaise).toBe(50_000)
    expect(calculateTax(input(), slab).taxPaise).toBe(90_000)
  })

  it('matches property type conditions', () => {
    const config = withRules([
      createTaxRule('commercial-only', {
        name: 'Commercial only',
        conditions: { propertyTypes: ['commercial'] },
        calculation: {
          method: 'percentage',
          basis: 'gross',
          ratePercent: 5,
          fixedAmountPaise: null,
          slabs: [],
        },
      }),
    ])

    expect(
      calculateTax(input({ propertyType: 'residential' }), config).applies,
    ).toBe(false)
    expect(
      calculateTax(input({ propertyType: 'commercial' }), config).taxPaise,
    ).toBe(50_000)
  })

  it('scales the withholding amount for partial payments', () => {
    const calculation = calculateTax(
      input({ manualRatePercent: 10 }),
      indiaConfig(),
    )

    expect(taxForPartialPayment(calculation, 500_000)).toBe(50_000)
    expect(taxForPartialPayment(calculation, 0)).toBe(0)
  })
})
