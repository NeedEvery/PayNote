import {
  billingPeriodMonths,
  DEFAULT_BILLING_PERIOD,
  isBillingPeriod,
  isValidBillingMonths,
  MAX_BILLING_MONTHS,
} from './billing-period.ts'
import { computeReceiptTotals, rupeesToPaise } from './money.ts'
import {
  findCategory,
  isPaymentMethod,
  isReceiptCategory,
  type CategoryBillingMode,
} from './receipt-categories.ts'
import {
  isReceiptDirection,
  normalizeReceiptDirection,
  type ReceiptDirection,
} from './receipt-direction.ts'
import { isReceiptStatus, type ReceiptStatus } from './receipt-status.ts'
import type { ReceiptPaymentInput } from '../db/types.ts'
import type { TdsBreakdown } from './tds.ts'
import {
  calculateTax,
  DEFAULT_TAX_CONFIG,
  formatTaxRate,
  isValidTaxRate,
  parseTaxRate,
  selectTaxRule,
  type CountryTaxConfig,
  type TaxCalculation,
  type TaxPayerType,
  type TaxResidency,
} from './tax.ts'

export type ReceiptFormErrors = Record<string, string>

export interface ReceiptItemFormValue {
  description: string
  quantity: string
  rate: string
  discount: string
}

export interface ReceiptFormValues {
  receiptType: string
  direction: string
  customerId: string
  propertyId: string
  receiptDate: string
  paymentPeriod: string
  paymentMethod: string
  paidNow: string
  account: string
  referenceNumber: string
  description: string
  notes: string
  status: string
  amount: string
  billingPeriod: string
  customBillingMonths: string
  details: Record<string, string>
  items: ReceiptItemFormValue[]
}

export interface ReceiptFormInput {
  receiptType: string
  direction: ReceiptDirection
  customerId: string | null
  propertyId: string | null
  receiptDate: string
  paymentPeriod: string | null
  amountPaise: number
  paymentMethod: string
  initialPayment?: ReceiptPaymentInput | null
  referenceNumber: string | null
  description: string | null
  notes: string | null
  status: ReceiptStatus
  details: Array<{ fieldKey: string; fieldValue: string }>
  items: Array<{
    description: string
    quantity: number
    ratePaise: number
    discountPaise: number
  }>
}

export interface ReceiptFormTotals {
  monthlyPaise: number
  billingMode: CategoryBillingMode
  billingMonths: number
  grossPaise: number
  tdsRatePercent: number | null
  tdsPaise: number
  netPaise: number
  tds: TdsBreakdown | null
  tax: TaxCalculation | null
  usesItems: boolean
}

export interface ReceiptTaxContext {
  propertyType?: string | null
  payerType?: TaxPayerType | null
  payeeResidency?: TaxResidency | null
  panAvailable?: boolean | null
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function parsePositiveAmount(value: string): number {
  const trimmed = value.trim()

  if (trimmed === '') {
    return 0
  }

  const amount = Number(trimmed)

  if (!Number.isFinite(amount) || amount < 0) {
    return Number.NaN
  }

  return rupeesToPaise(amount)
}

export function itemsTotalPaise(items: ReceiptItemFormValue[]): number {
  if (items.length === 0) {
    return 0
  }

  return computeReceiptTotals(
    items.map((item) => ({
      description: item.description,
      quantity: Number(item.quantity) || 0,
      ratePaise: rupeesToPaise(item.rate),
      discountPaise: rupeesToPaise(item.discount),
    })),
  ).totalPaise
}

export function hasItemContent(item: ReceiptItemFormValue): boolean {
  return (
    item.description.trim() !== '' ||
    item.quantity.trim() !== '' ||
    item.rate.trim() !== '' ||
    item.discount.trim() !== ''
  )
}

function manualTaxRate(values: ReceiptFormValues): number | null {
  const raw =
    values.details.taxRate !== undefined
      ? values.details.taxRate
      : values.details.tdsRate

  return parseTaxRate(raw)
}

function taxInput(
  values: ReceiptFormValues,
  grossPaise: number,
  context: ReceiptTaxContext,
) {
  return {
    grossPaise,
    category: values.receiptType.trim(),
    direction: values.direction.trim() || 'received',
    date: values.receiptDate.trim(),
    propertyType: context.propertyType ?? null,
    payerType: context.payerType ?? null,
    payeeResidency: context.payeeResidency ?? null,
    panAvailable: context.panAvailable ?? null,
    ruleId: values.details.taxRuleId?.trim() || null,
    manualRatePercent: manualTaxRate(values),
  }
}

export function computeFormTotals(
  values: ReceiptFormValues,
  taxConfig: CountryTaxConfig = DEFAULT_TAX_CONFIG,
  context: ReceiptTaxContext = {},
): ReceiptFormTotals {
  const category = findCategory(values.receiptType.trim())
  const items = values.items.filter(hasItemContent)
  const usesItems = items.length > 0
  const monthlyPaise = usesItems
    ? itemsTotalPaise(items)
    : parsePositiveAmount(values.amount) || 0
  const billingMode: CategoryBillingMode = usesItems
    ? 'none'
    : (category?.billing ?? 'none')
  const period = isBillingPeriod(values.billingPeriod)
    ? values.billingPeriod
    : DEFAULT_BILLING_PERIOD
  const billingMonths =
    billingMode === 'none'
      ? 1
      : billingPeriodMonths(period, values.customBillingMonths)
  const grossPaise =
    monthlyPaise * (billingMode === 'multiply' ? billingMonths : 1)
  const tax = usesItems
    ? null
    : calculateTax(taxInput(values, grossPaise, context), taxConfig)
  const applies = tax?.applies === true
  const tds: TdsBreakdown | null =
    applies && tax
      ? {
          grossPaise: tax.basePaise,
          ratePercent: tax.ratePercent ?? 0,
          tdsPaise: tax.taxPaise,
          netPaise: tax.netPaise,
        }
      : null

  return {
    monthlyPaise,
    billingMode,
    billingMonths,
    grossPaise,
    tdsRatePercent: tds ? tds.ratePercent : null,
    tdsPaise: tds ? tds.tdsPaise : 0,
    netPaise: tds ? tds.netPaise : grossPaise,
    tds,
    tax,
    usesItems,
  }
}

export function validateReceiptForm(
  values: ReceiptFormValues,
  totalPaise: number,
  taxConfig: CountryTaxConfig = DEFAULT_TAX_CONFIG,
  context: ReceiptTaxContext = {},
): ReceiptFormErrors {
  const errors: ReceiptFormErrors = {}

  if (!values.receiptType.trim()) {
    errors.receiptType = 'Choose a transaction category.'
  } else if (!isReceiptCategory(values.receiptType)) {
    errors.receiptType = 'Choose a valid transaction category.'
  }

  if (!values.receiptDate.trim()) {
    errors.receiptDate = 'Transaction date is required.'
  } else if (!isValidDate(values.receiptDate.trim())) {
    errors.receiptDate = 'Enter a valid date.'
  }

  if (!isReceiptDirection(values.direction)) {
    errors.direction = 'Choose money received or money paid.'
  }

  const paidNow = parsePositiveAmount(values.paidNow)

  if (values.status !== 'draft' && values.status !== 'cancelled') {
    if (!Number.isFinite(paidNow) || paidNow < 0) {
      errors.paidNow = 'Enter a valid payment amount.'
    } else if (totalPaise > 0 && paidNow > totalPaise) {
      errors.paidNow = 'Payment now cannot be more than the transaction amount.'
    }
  }

  checkLength(values.account, 'account', 'Account', 40, errors)

  if (!values.paymentMethod.trim()) {
    errors.paymentMethod = 'Choose a payment method.'
  } else if (!isPaymentMethod(values.paymentMethod)) {
    errors.paymentMethod = 'Choose a valid payment method.'
  }

  if (values.status.trim() !== '' && !isReceiptStatus(values.status)) {
    errors.status = 'Choose a valid status.'
  }

  if (!Number.isInteger(totalPaise) || totalPaise < 0) {
    errors.amount = 'Enter a valid amount.'
  } else if (totalPaise === 0 && values.status !== 'draft') {
    errors.amount = 'Amount must be greater than zero.'
  } else if (totalPaise > Number.MAX_SAFE_INTEGER / 2) {
    errors.amount = 'Amount is too large.'
  }

  checkLength(values.referenceNumber, 'referenceNumber', 'Reference number', 100, errors)
  checkLength(values.description, 'description', 'Description', 2000, errors)
  checkLength(values.notes, 'notes', 'Notes', 2000, errors)

  if (values.customerId.trim().length > 100) {
    errors.customerId = 'Customer selection is invalid.'
  }

  if (values.propertyId.trim().length > 100) {
    errors.propertyId = 'Property selection is invalid.'
  }

  const category = findCategory(values.receiptType)

  for (const field of category?.fields ?? []) {
    const value = values.details[field.key] ?? ''

    if (field.required && value.trim() === '') {
      errors[`detail.${field.key}`] = `${field.label} is required.`
    }

    if (field.type === 'date' && value.trim() !== '' && !isValidDate(value.trim())) {
      errors[`detail.${field.key}`] = `${field.label} must be a valid date.`
    }

    if (field.maxLength && value.trim().length > field.maxLength) {
      errors[`detail.${field.key}`] = `${field.label} must be ${field.maxLength} characters or fewer.`
    }
  }

  const manualRate = manualTaxRate(values)
  const hasItems = values.items.some(hasItemContent)
  const gross = parsePositiveAmount(values.amount)
  const rule = selectTaxRule(
    taxConfig,
    taxInput(values, Number.isFinite(gross) ? gross : 0, context),
  )
  const taxName = rule?.taxName || taxConfig.terminology.taxName

  if (manualRate !== null && rule) {
    if (!isValidTaxRate(manualRate) || manualRate <= 0) {
      errors['detail.tdsRate'] = `${taxName} rate must be greater than 0 and at most 100.`
    } else if (hasItems) {
      errors['detail.tdsRate'] = `${taxName} cannot be combined with line items.`
    } else if (!Number.isFinite(gross) || gross <= 0) {
      errors.amount = `Enter a valid rent amount before applying ${taxName}.`
    }
  }

  const billingMode: CategoryBillingMode = hasItems
    ? 'none'
    : (category?.billing ?? 'none')

  if (billingMode !== 'none') {
    const periodValue =
      values.billingPeriod.trim() === ''
        ? DEFAULT_BILLING_PERIOD
        : values.billingPeriod

    if (!isBillingPeriod(periodValue)) {
      errors.billingPeriod = 'Choose a valid billing period.'
    } else if (
      periodValue === 'custom' &&
      !isValidBillingMonths(values.customBillingMonths)
    ) {
      errors.customBillingMonths = `Enter a whole number of months between 1 and ${MAX_BILLING_MONTHS}.`
    }

    if (billingMode === 'multiply') {
      const monthly = parsePositiveAmount(values.amount)
      const gross =
        monthly * billingPeriodMonths(periodValue, values.customBillingMonths)

      if (Number.isFinite(gross) && gross > Number.MAX_SAFE_INTEGER / 2) {
        errors.amount = 'Amount is too large.'
      }
    }
  }

  let hasAnyItemContent = false

  values.items.forEach((item, index) => {
    const prefix = `item.${index}`
    const hasAny =
      item.description.trim() !== '' ||
      item.quantity.trim() !== '' ||
      item.rate.trim() !== '' ||
      item.discount.trim() !== ''

    if (!hasAny) {
      return
    }

    hasAnyItemContent = true

    if (item.description.trim() === '') {
      errors[`${prefix}.description`] = 'Describe this line item.'
    }

    const quantity = Number(item.quantity)

    if (!Number.isFinite(quantity) || quantity <= 0) {
      errors[`${prefix}.quantity`] = 'Quantity must be greater than zero.'
    }

    const rate = parsePositiveAmount(item.rate)

    if (!Number.isFinite(rate) || rate < 0) {
      errors[`${prefix}.rate`] = 'Rate must be zero or greater.'
    }

    const discount = parsePositiveAmount(item.discount)

    if (!Number.isFinite(discount) || discount < 0) {
      errors[`${prefix}.discount`] = 'Discount must be zero or greater.'
    }

    if (
      Number.isFinite(rate) &&
      Number.isFinite(discount) &&
      Number.isFinite(quantity) &&
      quantity > 0 &&
      discount > Math.round(quantity * rate)
    ) {
      errors[`${prefix}.discount`] = 'Discount cannot exceed the line amount.'
    }
  })

  if (hasAnyItemContent && totalPaise === 0 && values.status !== 'draft') {
    errors.amount = 'Line items must add up to more than zero.'
  }

  return errors
}

export function buildReceiptInput(
  values: ReceiptFormValues,
  totalPaise: number,
  taxConfig: CountryTaxConfig = DEFAULT_TAX_CONFIG,
  context: ReceiptTaxContext = {},
): ReceiptFormInput {
  const category = findCategory(values.receiptType)
  const details: Array<{ fieldKey: string; fieldValue: string }> = []
  const activeKeys = new Set<string>()

  for (const field of category?.fields ?? []) {
    activeKeys.add(field.key)
    const value = values.details[field.key]?.trim() ?? ''

    if (value !== '') {
      details.push({ fieldKey: field.key, fieldValue: value })
    }
  }

  for (const [fieldKey, rawValue] of Object.entries(values.details)) {
    if (activeKeys.has(fieldKey)) {
      continue
    }

    const value = rawValue.trim()

    if (value !== '') {
      details.push({ fieldKey, fieldValue: value })
    }
  }

  if (
    category?.paymentPeriod &&
    values.paymentPeriod.trim() !== '' &&
    !details.some((detail) => detail.fieldKey === 'period')
  ) {
    details.push({ fieldKey: 'period', fieldValue: values.paymentPeriod.trim() })
  }

  const totals = computeFormTotals(values, taxConfig, context)
  let amountPaise = totalPaise

  if (totals.tax?.applies) {
    amountPaise = totals.tax.netPaise
  }

  if (
    totals.billingMode === 'multiply' &&
    (totals.billingMonths > 1 || totals.tax?.applies)
  ) {
    const periodValue = isBillingPeriod(values.billingPeriod)
      ? values.billingPeriod
      : DEFAULT_BILLING_PERIOD
    const billingDetails = [
      {
        fieldKey: 'monthlyRent',
        fieldValue: (totals.monthlyPaise / 100).toFixed(2),
      },
      { fieldKey: 'billingPeriod', fieldValue: periodValue },
      { fieldKey: 'billingMonths', fieldValue: String(totals.billingMonths) },
      {
        fieldKey: 'grossRent',
        fieldValue: (totals.grossPaise / 100).toFixed(2),
      },
    ]

    if (totals.tax?.applies) {
      billingDetails.push({
        fieldKey: 'tdsAmount',
        fieldValue: (totals.tax.taxPaise / 100).toFixed(2),
      })
    }

    for (const detail of billingDetails) {
      if (!details.some((existing) => existing.fieldKey === detail.fieldKey)) {
        details.push(detail)
      }
    }
  } else if (totals.billingMode === 'record') {
    const periodValue = isBillingPeriod(values.billingPeriod)
      ? values.billingPeriod
      : DEFAULT_BILLING_PERIOD
    const billingDetails = [
      { fieldKey: 'billingPeriod', fieldValue: periodValue },
    ]

    if (totals.billingMonths > 1) {
      billingDetails.push({
        fieldKey: 'billingMonths',
        fieldValue: String(totals.billingMonths),
      })
    }

    for (const detail of billingDetails) {
      if (!details.some((existing) => existing.fieldKey === detail.fieldKey)) {
        details.push(detail)
      }
    }
  }

  if (totals.tax?.applies && totals.tax.ruleId) {
    const tax = totals.tax
    const taxDetails: Array<{ fieldKey: string; fieldValue: string }> = [
      { fieldKey: 'taxRuleId', fieldValue: tax.ruleId ?? '' },
      { fieldKey: 'taxRuleVersion', fieldValue: String(tax.ruleVersion ?? 1) },
      { fieldKey: 'taxName', fieldValue: tax.taxName },
      { fieldKey: 'taxMethod', fieldValue: tax.method ?? 'percentage' },
      { fieldKey: 'taxBasis', fieldValue: tax.basis },
      { fieldKey: 'taxBase', fieldValue: (tax.basePaise / 100).toFixed(2) },
      { fieldKey: 'taxAmount', fieldValue: (tax.taxPaise / 100).toFixed(2) },
      { fieldKey: 'taxNet', fieldValue: (tax.netPaise / 100).toFixed(2) },
      { fieldKey: 'taxCurrency', fieldValue: tax.currency },
      { fieldKey: 'taxManual', fieldValue: tax.manualOverride ? 'true' : 'false' },
    ]

    if (tax.ratePercent !== null) {
      taxDetails.push({
        fieldKey: 'taxRate',
        fieldValue: formatTaxRate(tax.ratePercent),
      })
    }

    if (tax.sectionReference) {
      taxDetails.push({
        fieldKey: 'taxSection',
        fieldValue: tax.sectionReference,
      })
    }

    if (tax.thresholdPaise > 0) {
      taxDetails.push({
        fieldKey: 'taxThreshold',
        fieldValue: (tax.thresholdPaise / 100).toFixed(2),
      })
    }

    if (tax.method === 'slab' && tax.breakdown.length > 0) {
      taxDetails.push({
        fieldKey: 'taxBreakdown',
        fieldValue: JSON.stringify(tax.breakdown),
      })
    }

    if (
      tax.ratePercent !== null &&
      !details.some((detail) => detail.fieldKey === 'tdsRate')
    ) {
      taxDetails.push({
        fieldKey: 'tdsRate',
        fieldValue: formatTaxRate(tax.ratePercent),
      })
    }

    if (!details.some((detail) => detail.fieldKey === 'tdsAmount')) {
      taxDetails.push({
        fieldKey: 'tdsAmount',
        fieldValue: (tax.taxPaise / 100).toFixed(2),
      })
    }

    for (const detail of taxDetails) {
      if (!details.some((existing) => existing.fieldKey === detail.fieldKey)) {
        details.push(detail)
      }
    }
  }

  const items = values.items
    .filter(
      (item) =>
        item.description.trim() !== '' ||
        item.quantity.trim() !== '' ||
        item.rate.trim() !== '',
    )
    .map((item) => ({
      description: item.description.trim(),
      quantity: Number(item.quantity) || 0,
      ratePaise: parsePositiveAmount(item.rate) || 0,
      discountPaise: parsePositiveAmount(item.discount) || 0,
    }))

  return {
    receiptType: values.receiptType.trim(),
    direction: normalizeReceiptDirection(values.direction),
    customerId: values.customerId.trim() || null,
    propertyId: category?.property ? values.propertyId.trim() || null : null,
    receiptDate: values.receiptDate.trim(),
    paymentPeriod: category?.paymentPeriod
      ? values.paymentPeriod.trim() || null
      : null,
    amountPaise,
    paymentMethod: values.paymentMethod.trim(),
    initialPayment:
      values.status === 'draft' || values.status === 'cancelled'
        ? null
        : buildInitialPayment(values, amountPaise),
    referenceNumber: values.referenceNumber.trim() || null,
    description: values.description.trim() || null,
    notes: values.notes.trim() || null,
    status: isReceiptStatus(values.status) ? values.status : 'issued',
    details,
    items,
  }
}

function buildInitialPayment(
  values: ReceiptFormValues,
  amountPaise: number,
): ReceiptPaymentInput | null {
  const paidNow = parsePositiveAmount(values.paidNow)

  if (!Number.isFinite(paidNow) || paidNow <= 0) {
    return null
  }

  return {
    amountPaise: Math.min(paidNow, amountPaise),
    paymentDate: values.receiptDate.trim(),
    paymentMethod: values.paymentMethod.trim(),
    account: values.account.trim() || 'cash',
    referenceNumber: values.referenceNumber.trim() || null,
    notes: null,
  }
}

function checkLength(
  value: string,
  field: string,
  label: string,
  maxLength: number,
  errors: ReceiptFormErrors,
): void {
  if (value.trim().length > maxLength) {
    errors[field] = `${label} must be ${maxLength} characters or fewer.`
  }
}

function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) {
    return false
  }

  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}
