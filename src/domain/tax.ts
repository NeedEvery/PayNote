import type { ReceiptDirection } from './receipt-direction.ts'

export const TAX_CONFIG_SCHEMA_VERSION = 1
export const MAX_TAX_RATE_PERCENT = 100
export const TAX_CONFIG_SETTING_KEY = 'tax.config'

export type TaxMethod = 'percentage' | 'fixed' | 'slab'
export type TaxBasis = 'gross' | 'net'
export type TaxRounding = 'nearest' | 'up' | 'down'
export type TaxPayerType =
  | 'individual'
  | 'company'
  | 'firm'
  | 'huf'
  | 'trust'
  | 'other'
export type TaxResidency = 'resident' | 'non-resident'
export type TaxApplicableDirection = 'received' | 'paid' | 'both'

export interface TaxSlab {
  upToPaise: number | null
  ratePercent: number
}

export interface TaxRuleConditions {
  categories?: string[]
  propertyTypes?: string[]
  directions?: TaxApplicableDirection[]
  payerTypes?: TaxPayerType[]
  payeeResidency?: TaxResidency[]
  panAvailable?: boolean | null
}

export interface TaxRuleCalculation {
  method: TaxMethod
  basis: TaxBasis
  ratePercent: number | null
  fixedAmountPaise: number | null
  slabs: TaxSlab[]
}

export interface TaxRule {
  id: string
  name: string
  version: number
  enabled: boolean
  exempt: boolean
  taxName: string
  sectionReference: string
  thresholdPaise: number
  rounding: TaxRounding
  manualOverrideAllowed: boolean
  effectiveFrom: string
  effectiveUntil: string | null
  conditions: TaxRuleConditions
  calculation: TaxRuleCalculation
  notes: string
  createdAt: string
  updatedAt: string
}

export interface TaxTerminology {
  taxName: string
  rateLabel: string
  amountLabel: string
  netLabel: string
  sectionLabel: string
}

export interface CountryTaxConfig {
  schemaVersion: number
  countryCode: string
  countryName: string
  currency: string
  currencySymbol: string
  locale: string
  taxEnabled: boolean
  terminology: TaxTerminology
  defaultRuleId: string | null
  rules: TaxRule[]
}

export interface TaxCalculationInput {
  grossPaise: number
  category: string
  direction: ReceiptDirection | string
  date: string
  propertyType?: string | null
  payerType?: TaxPayerType | null
  payeeResidency?: TaxResidency | null
  panAvailable?: boolean | null
  ruleId?: string | null
  manualRatePercent?: number | null
  manualAmountPaise?: number | null
}

export interface TaxCalculationBreakdown {
  label: string
  ratePercent: number | null
  amountPaise: number
}

export interface TaxCalculation {
  applies: boolean
  ruleId: string | null
  ruleName: string
  ruleVersion: number | null
  taxName: string
  sectionReference: string
  method: TaxMethod | null
  basis: TaxBasis
  ratePercent: number | null
  basePaise: number
  taxPaise: number
  netPaise: number
  thresholdPaise: number
  manualOverride: boolean
  currency: string
  terminology: TaxTerminology
  breakdown: TaxCalculationBreakdown[]
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function nowIso(): string {
  return new Date().toISOString()
}

export function isValidTaxRate(ratePercent: number): boolean {
  return (
    Number.isFinite(ratePercent) &&
    ratePercent >= 0 &&
    ratePercent <= MAX_TAX_RATE_PERCENT
  )
}

export function parseTaxRate(value: string | null | undefined): number | null {
  const trimmed = (value ?? '').trim()

  if (trimmed === '') {
    return null
  }

  return Number(trimmed)
}

export function formatTaxRate(ratePercent: number): string {
  return String(ratePercent)
}

export function createTaxTerminology(
  overrides: Partial<TaxTerminology> = {},
): TaxTerminology {
  const taxName = overrides.taxName?.trim() || 'TDS'

  return {
    taxName,
    rateLabel: overrides.rateLabel?.trim() || `${taxName} rate (%)`,
    amountLabel: overrides.amountLabel?.trim() || `${taxName} deducted`,
    netLabel: overrides.netLabel?.trim() || 'Net payable',
    sectionLabel: overrides.sectionLabel?.trim() || 'Section',
  }
}

export function createTaxRule(
  id: string,
  overrides: Partial<TaxRule> = {},
): TaxRule {
  const created = nowIso()

  return normalizeTaxRule({
    id,
    name: overrides.name ?? 'New tax rule',
    version: overrides.version ?? 1,
    enabled: overrides.enabled ?? true,
    exempt: overrides.exempt ?? false,
    taxName: overrides.taxName ?? 'TDS',
    sectionReference: overrides.sectionReference ?? '',
    thresholdPaise: overrides.thresholdPaise ?? 0,
    rounding: overrides.rounding ?? 'nearest',
    manualOverrideAllowed: overrides.manualOverrideAllowed ?? false,
    effectiveFrom: overrides.effectiveFrom ?? '2000-01-01',
    effectiveUntil: overrides.effectiveUntil ?? null,
    conditions: overrides.conditions ?? {},
    calculation:
      overrides.calculation ??
      ({
        method: 'percentage',
        basis: 'gross',
        ratePercent: null,
        fixedAmountPaise: null,
        slabs: [],
      } satisfies TaxRuleCalculation),
    notes: overrides.notes ?? '',
    createdAt: overrides.createdAt ?? created,
    updatedAt: overrides.updatedAt ?? created,
  })
}

function emptyCalculation(): TaxRuleCalculation {
  return {
    method: 'percentage',
    basis: 'gross',
    ratePercent: null,
    fixedAmountPaise: null,
    slabs: [],
  }
}

export function normalizeTaxRule(rule: Partial<TaxRule>): TaxRule {
  const created = nowIso()
  const conditions = rule.conditions ?? {}
  const calculation = rule.calculation ?? emptyCalculation()
  const method: TaxMethod =
    calculation.method === 'fixed' || calculation.method === 'slab'
      ? calculation.method
      : 'percentage'
  const basis: TaxBasis = calculation.basis === 'net' ? 'net' : 'gross'
  const rounding: TaxRounding =
    calculation &&
    (rule.rounding === 'up' || rule.rounding === 'down')
      ? (rule.rounding as TaxRounding)
      : 'nearest'

  return {
    id: String(rule.id ?? '').trim(),
    name: String(rule.name ?? 'Tax rule').trim() || 'Tax rule',
    version:
      Number.isInteger(rule.version) && (rule.version as number) > 0
        ? (rule.version as number)
        : 1,
    enabled: rule.enabled !== false,
    exempt: rule.exempt === true,
    taxName: String(rule.taxName ?? 'TDS').trim() || 'TDS',
    sectionReference: String(rule.sectionReference ?? '').trim(),
    thresholdPaise:
      Number.isFinite(rule.thresholdPaise) && (rule.thresholdPaise as number) > 0
        ? Math.round(rule.thresholdPaise as number)
        : 0,
    rounding,
    manualOverrideAllowed: rule.manualOverrideAllowed === true,
    effectiveFrom:
      typeof rule.effectiveFrom === 'string' &&
      ISO_DATE_PATTERN.test(rule.effectiveFrom)
        ? rule.effectiveFrom
        : '2000-01-01',
    effectiveUntil:
      typeof rule.effectiveUntil === 'string' &&
      ISO_DATE_PATTERN.test(rule.effectiveUntil)
        ? rule.effectiveUntil
        : null,
    conditions: {
      categories: normalizeStringList(conditions.categories),
      propertyTypes: normalizeStringList(conditions.propertyTypes),
      directions: normalizeDirectionList(conditions.directions),
      payerTypes: normalizePayerList(conditions.payerTypes),
      payeeResidency: normalizeResidencyList(conditions.payeeResidency),
      panAvailable:
        typeof conditions.panAvailable === 'boolean'
          ? conditions.panAvailable
          : null,
    },
    calculation: {
      method,
      basis,
      ratePercent:
        Number.isFinite(calculation.ratePercent) &&
        isValidTaxRate(calculation.ratePercent as number)
          ? (calculation.ratePercent as number)
          : null,
      fixedAmountPaise:
        Number.isFinite(calculation.fixedAmountPaise) &&
        (calculation.fixedAmountPaise as number) >= 0
          ? Math.round(calculation.fixedAmountPaise as number)
          : null,
      slabs: normalizeSlabs(calculation.slabs),
    },
    notes: String(rule.notes ?? '').trim(),
    createdAt:
      typeof rule.createdAt === 'string' && rule.createdAt !== ''
        ? rule.createdAt
        : created,
    updatedAt:
      typeof rule.updatedAt === 'string' && rule.updatedAt !== ''
        ? rule.updatedAt
        : created,
  }
}

function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }

  const seen = new Set<string>()

  for (const entry of value) {
    const text = String(entry ?? '').trim()

    if (text !== '') {
      seen.add(text)
    }
  }

  return Array.from(seen)
}

function normalizeDirectionList(value: unknown): TaxApplicableDirection[] {
  if (!Array.isArray(value)) {
    return []
  }

  const seen = new Set<TaxApplicableDirection>()

  for (const entry of value) {
    if (entry === 'received' || entry === 'paid' || entry === 'both') {
      seen.add(entry)
    }
  }

  return Array.from(seen)
}

function normalizePayerList(value: unknown): TaxPayerType[] {
  if (!Array.isArray(value)) {
    return []
  }

  const seen = new Set<TaxPayerType>()

  for (const entry of value) {
    if (
      entry === 'individual' ||
      entry === 'company' ||
      entry === 'firm' ||
      entry === 'huf' ||
      entry === 'trust' ||
      entry === 'other'
    ) {
      seen.add(entry)
    }
  }

  return Array.from(seen)
}

function normalizeResidencyList(value: unknown): TaxResidency[] {
  if (!Array.isArray(value)) {
    return []
  }

  const seen = new Set<TaxResidency>()

  for (const entry of value) {
    if (entry === 'resident' || entry === 'non-resident') {
      seen.add(entry)
    }
  }

  return Array.from(seen)
}

function normalizeSlabs(value: unknown): TaxSlab[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((entry) => {
      const record = entry as Partial<TaxSlab>
      const ratePercent = Number(record.ratePercent)

      if (!isValidTaxRate(ratePercent)) {
        return null
      }

      const upToPaise =
        record.upToPaise === null || record.upToPaise === undefined
          ? null
          : Math.max(0, Math.round(Number(record.upToPaise)))

      if (upToPaise !== null && !Number.isFinite(upToPaise)) {
        return null
      }

      return { upToPaise, ratePercent }
    })
    .filter((slab): slab is TaxSlab => slab !== null)
    .sort((left, right) => {
      if (left.upToPaise === null) {
        return 1
      }

      if (right.upToPaise === null) {
        return -1
      }

      return left.upToPaise - right.upToPaise
    })
}

const BASE_TAX_FALLBACK: CountryTaxConfig = {
  schemaVersion: TAX_CONFIG_SCHEMA_VERSION,
  countryCode: 'IN',
  countryName: 'India',
  currency: 'INR',
  currencySymbol: '₹',
  locale: 'en-IN',
  taxEnabled: false,
  terminology: {
    taxName: 'TDS',
    rateLabel: 'TDS rate (%)',
    amountLabel: 'TDS deducted',
    netLabel: 'Net payable',
    sectionLabel: 'Section',
  },
  defaultRuleId: null,
  rules: [],
}

export function normalizeTaxConfig(
  config: Partial<CountryTaxConfig> | null | undefined,
): CountryTaxConfig {
  const fallback = BASE_TAX_FALLBACK
  const source = config ?? {}
  const rules = Array.isArray(source.rules)
    ? source.rules.map((rule) => normalizeTaxRule(rule))
    : DEFAULT_TAX_CONFIG.rules.map((rule) => normalizeTaxRule(rule))
  const seenIds = new Set<string>()
  const uniqueRules: TaxRule[] = []

  for (const rule of rules) {
    if (rule.id === '' || seenIds.has(rule.id)) {
      continue
    }

    seenIds.add(rule.id)
    uniqueRules.push(rule)
  }

  const terminology = createTaxTerminology({
    ...fallback.terminology,
    ...(source.terminology ?? {}),
  })

  return {
    schemaVersion: TAX_CONFIG_SCHEMA_VERSION,
    countryCode:
      String(source.countryCode ?? fallback.countryCode).trim().toUpperCase() ||
      fallback.countryCode,
    countryName:
      String(source.countryName ?? fallback.countryName).trim() ||
      fallback.countryName,
    currency:
      String(source.currency ?? fallback.currency).trim().toUpperCase() ||
      fallback.currency,
    currencySymbol:
      String(source.currencySymbol ?? fallback.currencySymbol).trim() ||
      fallback.currencySymbol,
    locale: String(source.locale ?? fallback.locale).trim() || fallback.locale,
    taxEnabled:
      typeof source.taxEnabled === 'boolean'
        ? source.taxEnabled
        : fallback.taxEnabled,
    terminology,
    defaultRuleId:
      typeof source.defaultRuleId === 'string' &&
      uniqueRules.some((rule) => rule.id === source.defaultRuleId)
        ? source.defaultRuleId
        : (uniqueRules[0]?.id ?? null),
    rules: uniqueRules,
  }
}

export function parseTaxConfig(raw: string | null | undefined): CountryTaxConfig {
  if (!raw) {
    return normalizeTaxConfig(DEFAULT_TAX_CONFIG)
  }

  try {
    const parsed = JSON.parse(raw) as Partial<CountryTaxConfig>

    if (!parsed || typeof parsed !== 'object') {
      return normalizeTaxConfig(DEFAULT_TAX_CONFIG)
    }

    return normalizeTaxConfig(parsed)
  } catch {
    return normalizeTaxConfig(DEFAULT_TAX_CONFIG)
  }
}

export function serializeTaxConfig(config: CountryTaxConfig): string {
  return JSON.stringify(normalizeTaxConfig(config))
}

export function taxConfigFromSettings(
  settings: Record<string, string>,
): CountryTaxConfig {
  return parseTaxConfig(settings[TAX_CONFIG_SETTING_KEY])
}

export function taxConfigToSettings(
  config: CountryTaxConfig,
): Record<string, string> {
  return {
    [TAX_CONFIG_SETTING_KEY]: serializeTaxConfig(config),
  }
}

export function isTaxRuleApplicable(
  rule: TaxRule,
  input: TaxCalculationInput,
): boolean {
  if (!rule.enabled) {
    return false
  }

  const date = input.date.trim()

  if (!ISO_DATE_PATTERN.test(date)) {
    return false
  }

  if (date < rule.effectiveFrom) {
    return false
  }

  if (rule.effectiveUntil && date > rule.effectiveUntil) {
    return false
  }

  const conditions = rule.conditions
  const categories = conditions.categories ?? []

  if (categories.length > 0 && !categories.includes(input.category)) {
    return false
  }

  const directions = conditions.directions ?? []

  if (directions.length > 0) {
    const direction = input.direction === 'paid' ? 'paid' : 'received'

    if (
      !directions.includes('both') &&
      !directions.includes(direction)
    ) {
      return false
    }
  }

  const propertyTypes = conditions.propertyTypes ?? []

  if (
    propertyTypes.length > 0 &&
    (!input.propertyType || !propertyTypes.includes(input.propertyType))
  ) {
    return false
  }

  const payerTypes = conditions.payerTypes ?? []

  if (
    payerTypes.length > 0 &&
    (!input.payerType || !payerTypes.includes(input.payerType))
  ) {
    return false
  }

  const residency = conditions.payeeResidency ?? []

  if (
    residency.length > 0 &&
    (!input.payeeResidency || !residency.includes(input.payeeResidency))
  ) {
    return false
  }

  if (
    typeof conditions.panAvailable === 'boolean' &&
    input.panAvailable !== conditions.panAvailable
  ) {
    return false
  }

  return true
}

function specificity(rule: TaxRule): number {
  const conditions = rule.conditions

  return (
    (conditions.categories?.length ?? 0) +
    (conditions.propertyTypes?.length ?? 0) +
    (conditions.directions?.length ?? 0) +
    (conditions.payerTypes?.length ?? 0) +
    (conditions.payeeResidency?.length ?? 0) +
    (typeof conditions.panAvailable === 'boolean' ? 1 : 0)
  )
}

export function selectTaxRule(
  config: CountryTaxConfig,
  input: TaxCalculationInput,
): TaxRule | null {
  if (!config.taxEnabled) {
    return null
  }

  const requested = input.ruleId?.trim()

  if (requested) {
    const explicit = config.rules.find((rule) => rule.id === requested)

    if (explicit && isTaxRuleApplicable(explicit, input)) {
      return explicit
    }
  }

  const applicable = config.rules.filter((rule) =>
    isTaxRuleApplicable(rule, input),
  )

  if (applicable.length === 0) {
    return null
  }

  applicable.sort((left, right) => {
    const specificityDelta = specificity(right) - specificity(left)

    if (specificityDelta !== 0) {
      return specificityDelta
    }

    if (right.version !== left.version) {
      return right.version - left.version
    }

    return right.effectiveFrom.localeCompare(left.effectiveFrom)
  })

  return applicable[0] ?? null
}

function roundAmount(value: number, rounding: TaxRounding): number {
  if (rounding === 'up') {
    return Math.ceil(value)
  }

  if (rounding === 'down') {
    return Math.floor(value)
  }

  return Math.round(value)
}

function slabTax(basePaise: number, slabs: TaxSlab[], rounding: TaxRounding): number {
  if (slabs.length === 0 || basePaise <= 0) {
    return 0
  }

  let tax = 0
  let previous = 0

  for (const slab of slabs) {
    const limit = slab.upToPaise === null ? basePaise : slab.upToPaise

    if (limit <= previous) {
      continue
    }

    const portion = Math.max(0, Math.min(basePaise, limit) - previous)

    if (portion > 0) {
      tax += portion * (slab.ratePercent / MAX_TAX_RATE_PERCENT)
    }

    previous = limit

    if (basePaise <= limit) {
      break
    }
  }

  return roundAmount(tax, rounding)
}

function ruleTax(
  rule: TaxRule,
  basePaise: number,
  manualRatePercent: number | null,
): { taxPaise: number; ratePercent: number | null; method: TaxMethod } {
  if (rule.exempt) {
    return { taxPaise: 0, ratePercent: 0, method: rule.calculation.method }
  }

  const manualRate =
    rule.manualOverrideAllowed && manualRatePercent !== null
      ? manualRatePercent
      : null
  const ratePercent =
    manualRate !== null ? manualRate : rule.calculation.ratePercent

  if (rule.calculation.method === 'fixed' && manualRate === null) {
    const fixed = rule.calculation.fixedAmountPaise ?? 0

    return {
      taxPaise: Math.min(basePaise, Math.max(0, fixed)),
      ratePercent: null,
      method: 'fixed',
    }
  }

  if (rule.calculation.method === 'slab' && manualRate === null) {
    return {
      taxPaise: Math.min(
        basePaise,
        slabTax(basePaise, rule.calculation.slabs, rule.rounding),
      ),
      ratePercent: null,
      method: 'slab',
    }
  }

  if (ratePercent === null || !isValidTaxRate(ratePercent)) {
    return { taxPaise: 0, ratePercent: null, method: 'percentage' }
  }

  const taxPaise = Math.min(
    basePaise,
    roundAmount(
      basePaise * (ratePercent / MAX_TAX_RATE_PERCENT),
      rule.rounding,
    ),
  )

  return { taxPaise, ratePercent, method: 'percentage' }
}

export function calculateTax(
  input: TaxCalculationInput,
  config: CountryTaxConfig,
): TaxCalculation {
  const basePaise =
    Number.isFinite(input.grossPaise) && input.grossPaise > 0
      ? Math.round(input.grossPaise)
      : 0
  const terminology = config.terminology
  const fallback: TaxCalculation = {
    applies: false,
    ruleId: null,
    ruleName: '',
    ruleVersion: null,
    taxName: terminology.taxName,
    sectionReference: '',
    method: null,
    basis: 'gross',
    ratePercent: null,
    basePaise,
    taxPaise: 0,
    netPaise: basePaise,
    thresholdPaise: 0,
    manualOverride: false,
    currency: config.currency,
    terminology,
    breakdown: [],
  }

  const rule = selectTaxRule(config, input)

  if (!rule || basePaise <= 0) {
    return fallback
  }

  const manualRatePercent =
    rule.manualOverrideAllowed &&
    input.manualRatePercent !== null &&
    input.manualRatePercent !== undefined &&
    isValidTaxRate(input.manualRatePercent)
      ? input.manualRatePercent
      : null
  const manualOverride = manualRatePercent !== null

  if (basePaise < rule.thresholdPaise) {
    return {
      ...fallback,
      ruleId: rule.id,
      ruleName: rule.name,
      ruleVersion: rule.version,
      taxName: rule.taxName || terminology.taxName,
      sectionReference: rule.sectionReference,
      method: rule.calculation.method,
      basis: rule.calculation.basis,
      ratePercent: manualRatePercent ?? rule.calculation.ratePercent,
      thresholdPaise: rule.thresholdPaise,
      manualOverride,
    }
  }

  const computed = ruleTax(rule, basePaise, manualRatePercent)
  const applies = computed.taxPaise > 0

  return {
    applies,
    ruleId: rule.id,
    ruleName: rule.name,
    ruleVersion: rule.version,
    taxName: rule.taxName || terminology.taxName,
    sectionReference: rule.sectionReference,
    method: computed.method,
    basis: rule.calculation.basis,
    ratePercent: computed.ratePercent,
    basePaise,
    taxPaise: computed.taxPaise,
    netPaise: basePaise - computed.taxPaise,
    thresholdPaise: rule.thresholdPaise,
    manualOverride,
    currency: config.currency,
    terminology,
    breakdown: [
      {
        label: rule.name,
        ratePercent: computed.ratePercent,
        amountPaise: computed.taxPaise,
      },
    ],
  }
}

export function taxForPartialPayment(
  calculation: TaxCalculation,
  partialBasePaise: number,
): number {
  if (
    !calculation.applies ||
    calculation.basePaise <= 0 ||
    partialBasePaise <= 0
  ) {
    return 0
  }

  const partial = Math.min(calculation.basePaise, Math.round(partialBasePaise))

  return Math.min(
    calculation.taxPaise,
    Math.round((calculation.taxPaise * partial) / calculation.basePaise),
  )
}

export function validateTaxRule(rule: TaxRule): Record<string, string> {
  const errors: Record<string, string> = {}

  if (rule.id.trim() === '') {
    errors.id = 'Rule id is required.'
  }

  if (rule.name.trim() === '') {
    errors.name = 'Rule name is required.'
  }

  if (rule.taxName.trim() === '') {
    errors.taxName = 'Tax name is required.'
  }

  if (rule.thresholdPaise < 0) {
    errors.thresholdPaise = 'Threshold cannot be negative.'
  }

  if (!ISO_DATE_PATTERN.test(rule.effectiveFrom)) {
    errors.effectiveFrom = 'Choose a valid effective-from date.'
  }

  if (
    rule.effectiveUntil !== null &&
    !ISO_DATE_PATTERN.test(rule.effectiveUntil)
  ) {
    errors.effectiveUntil = 'Choose a valid effective-until date.'
  }

  if (
    rule.effectiveUntil !== null &&
    rule.effectiveUntil < rule.effectiveFrom
  ) {
    errors.effectiveUntil = 'Effective-until must be after effective-from.'
  }

  if (rule.exempt) {
    return errors
  }

  const calculation = rule.calculation

  if (calculation.method === 'percentage') {
    if (
      calculation.ratePercent === null &&
      !rule.manualOverrideAllowed
    ) {
      errors.ratePercent = 'Enter a rate or allow a manual override.'
    } else if (
      calculation.ratePercent !== null &&
      !isValidTaxRate(calculation.ratePercent)
    ) {
      errors.ratePercent = 'Rate must be between 0 and 100.'
    }
  }

  if (calculation.method === 'fixed') {
    if (
      calculation.fixedAmountPaise === null &&
      !rule.manualOverrideAllowed
    ) {
      errors.fixedAmountPaise = 'Enter a fixed amount or allow a manual override.'
    }
  }

  if (calculation.method === 'slab' && calculation.slabs.length === 0) {
    errors.slabs = 'Add at least one slab.'
  }

  return errors
}

function makeRule(
  id: string,
  overrides: Partial<TaxRule>,
): TaxRule {
  return createTaxRule(id, overrides)
}

function indiaPreset(): CountryTaxConfig {
  const legacy = makeRule('in-rent-tds-legacy', {
    name: 'Rent TDS (manual rate)',
    taxName: 'TDS',
    sectionReference: '194-I',
    enabled: true,
    manualOverrideAllowed: true,
    conditions: {
      categories: ['rent'],
      directions: ['received', 'paid'],
    },
    calculation: {
      method: 'percentage',
      basis: 'gross',
      ratePercent: null,
      fixedAmountPaise: null,
      slabs: [],
    },
    notes:
      'Backward-compatible rent withholding. Enter the rate agreed with the tenant or landlord.',
  })
  const statutory = makeRule('in-rent-tds-194i-building', {
    name: 'Rent TDS — land or building (194-I)',
    taxName: 'TDS',
    sectionReference: '194-I',
    enabled: false,
    manualOverrideAllowed: false,
    thresholdPaise: 24_000_000,
    conditions: {
      categories: ['rent'],
      directions: ['paid'],
      payerTypes: ['company', 'firm', 'huf', 'trust', 'other'],
      propertyTypes: ['house', 'shop', 'godown', 'other'],
    },
    calculation: {
      method: 'percentage',
      basis: 'gross',
      ratePercent: 10,
      fixedAmountPaise: null,
      slabs: [],
    },
    notes:
      'Illustrative annual threshold of ₹2,40,000. Verify current statutory limits before enabling.',
  })
  const rentSlab = makeRule('in-rent-tds-194i-slabs', {
    name: 'Rent TDS — illustrative slabs',
    taxName: 'TDS',
    sectionReference: '194-I',
    enabled: false,
    manualOverrideAllowed: false,
    conditions: {
      categories: ['rent'],
      directions: ['paid'],
    },
    calculation: {
      method: 'slab',
      basis: 'gross',
      ratePercent: null,
      fixedAmountPaise: null,
      slabs: [
        { upToPaise: 24_000_000, ratePercent: 0 },
        { upToPaise: null, ratePercent: 10 },
      ],
    },
    notes: 'Example progressive rule showing how slabs are evaluated.',
  })

  return normalizeTaxConfig({
    countryCode: 'IN',
    countryName: 'India',
    currency: 'INR',
    currencySymbol: '₹',
    locale: 'en-IN',
    taxEnabled: true,
    terminology: createTaxTerminology({
      taxName: 'TDS',
      rateLabel: 'TDS rate (%)',
      amountLabel: 'TDS deducted',
      netLabel: 'Net payable',
      sectionLabel: 'Section',
    }),
    defaultRuleId: legacy.id,
    rules: [legacy, statutory, rentSlab],
  })
}

function disabledPreset(
  countryCode: string,
  countryName: string,
  currency: string,
  currencySymbol: string,
  locale: string,
  taxName: string,
): CountryTaxConfig {
  return normalizeTaxConfig({
    countryCode,
    countryName,
    currency,
    currencySymbol,
    locale,
    taxEnabled: false,
    terminology: createTaxTerminology({
      taxName,
      rateLabel: `${taxName} rate (%)`,
      amountLabel: `${taxName} deducted`,
      netLabel: 'Net payable',
      sectionLabel: 'Section',
    }),
    defaultRuleId: null,
    rules: [],
  })
}

export const COUNTRY_PRESETS: ReadonlyArray<{
  code: string
  name: string
  currency: string
  currencySymbol: string
  locale: string
  build: () => CountryTaxConfig
}> = [
  {
    code: 'IN',
    name: 'India',
    currency: 'INR',
    currencySymbol: '₹',
    locale: 'en-IN',
    build: indiaPreset,
  },
  {
    code: 'US',
    name: 'United States',
    currency: 'USD',
    currencySymbol: '$',
    locale: 'en-US',
    build: () =>
      disabledPreset('US', 'United States', 'USD', '$', 'en-US', 'Withholding'),
  },
  {
    code: 'GB',
    name: 'United Kingdom',
    currency: 'GBP',
    currencySymbol: '£',
    locale: 'en-GB',
    build: () =>
      disabledPreset(
        'GB',
        'United Kingdom',
        'GBP',
        '£',
        'en-GB',
        'Withholding',
      ),
  },
  {
    code: 'AE',
    name: 'United Arab Emirates',
    currency: 'AED',
    currencySymbol: 'د.إ',
    locale: 'en-AE',
    build: () =>
      disabledPreset(
        'AE',
        'United Arab Emirates',
        'AED',
        'د.إ',
        'en-AE',
        'Withholding',
      ),
  },
  {
    code: 'DE',
    name: 'Germany',
    currency: 'EUR',
    currencySymbol: '€',
    locale: 'de-DE',
    build: () =>
      disabledPreset('DE', 'Germany', 'EUR', '€', 'de-DE', 'Withholding'),
  },
  {
    code: 'AU',
    name: 'Australia',
    currency: 'AUD',
    currencySymbol: '$',
    locale: 'en-AU',
    build: () =>
      disabledPreset('AU', 'Australia', 'AUD', '$', 'en-AU', 'Withholding'),
  },
  {
    code: 'CA',
    name: 'Canada',
    currency: 'CAD',
    currencySymbol: '$',
    locale: 'en-CA',
    build: () =>
      disabledPreset('CA', 'Canada', 'CAD', '$', 'en-CA', 'Withholding'),
  },
  {
    code: 'SG',
    name: 'Singapore',
    currency: 'SGD',
    currencySymbol: '$',
    locale: 'en-SG',
    build: () =>
      disabledPreset('SG', 'Singapore', 'SGD', '$', 'en-SG', 'Withholding'),
  },
]

export function findCountryPreset(code: string): CountryTaxConfig | null {
  const normalized = code.trim().toUpperCase()
  const preset = COUNTRY_PRESETS.find((entry) => entry.code === normalized)

  return preset ? preset.build() : null
}

export const DEFAULT_TAX_CONFIG: CountryTaxConfig = indiaPreset()
