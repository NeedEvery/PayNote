import type { Customer, Receipt } from '../db/types.ts'

import {
  billingPeriodLabel,
  DEFAULT_BILLING_PERIOD,
  isBillingPeriod,
} from './billing-period.ts'
import { computeReceiptTotals } from './money.ts'
import {
  categoryPartyLabel,
  detailFieldLabel,
  findCategory,
  paymentMethodLabel,
  receiptReferenceLabel,
} from './receipt-categories.ts'
import {
  RECEIPT_DIRECTION_LABELS,
  type ReceiptDirection,
} from './receipt-direction.ts'
import { RECEIPT_STATUS_LABELS } from './receipt-status.ts'
import type { BusinessProfile } from './settings.ts'
import { amountInWords } from './words.ts'

export interface PrintableRentBilling {
  monthlyPaise: number
  billingPeriod: string
  billingMonths: number
  grossPaise: number
  ratePercent: number | null
  tdsPaise: number
  taxPaise?: number
  taxName?: string
  taxSection?: string
  netPaise: number
}

export interface PrintableReceipt {
  business: BusinessProfile
  receiptNumber: string
  receiptDate: string
  status: string
  direction: ReceiptDirection
  directionLabel: string
  paidPaise: number
  outstandingPaise: number
  payments: Array<{
    paymentDate: string
    amountPaise: number
    paymentMethod: string
    account: string
    referenceNumber: string
  }>
  receiptType?: string
  category: string
  partyLabel?: string
  customerName: string
  customerPhone: string
  customerEmail: string
  customerAddress: string
  propertyName: string
  propertyType: string
  paymentMethod: string
  referenceLabel: string
  referenceNumber: string
  description: string
  notes: string
  details: Array<{ label: string; value: string }>
  items: Array<{
    description: string
    quantity: number
    ratePaise: number
    discountPaise: number
    lineTotalPaise: number
  }>
  subtotalPaise: number
  discountPaise: number
  totalPaise: number
  amountWords: string
  rentBilling?: PrintableRentBilling | null
}

const INTERNAL_DETAIL_KEYS = new Set([
  'monthlyRent',
  'grossRent',
  'tdsAmount',
  'tdsRate',
  'taxRuleId',
  'taxRuleVersion',
  'taxName',
  'taxSection',
  'taxMethod',
  'taxBasis',
  'taxRate',
  'taxAmount',
  'taxBase',
  'taxNet',
  'taxCurrency',
  'taxManual',
  'taxThreshold',
  'taxBreakdown',
])

const BILLING_DETAIL_KEYS = new Set(['billingPeriod', 'billingMonths'])

function isInternalDetailKey(receiptType: string, key: string): boolean {
  if (INTERNAL_DETAIL_KEYS.has(key)) {
    return true
  }

  if (BILLING_DETAIL_KEYS.has(key)) {
    return findCategory(receiptType)?.billing === 'multiply'
  }

  return false
}

export function buildPrintableReceipt(
  receipt: Receipt,
  business: BusinessProfile,
  customer?: Pick<Customer, 'phone' | 'email' | 'address'> | null,
): PrintableReceipt {
  const category = findCategory(receipt.receiptType)
  const totals = computeReceiptTotals(
    receipt.items.map((item) => ({
      description: item.description,
      quantity: item.quantity,
      ratePaise: item.ratePaise,
      discountPaise: item.discountPaise,
    })),
  )
  const details: Array<{ label: string; value: string }> = []
  const seenDetailLabels = new Set<string>()

  for (const detail of receipt.details) {
    if (isInternalDetailKey(receipt.receiptType, detail.fieldKey)) {
      continue
    }

    const label = detailFieldLabel(receipt.receiptType, detail.fieldKey).trim()
    const rawValue =
      detail.fieldKey === 'billingPeriod'
        ? billingPeriodLabel(detail.fieldValue)
        : detail.fieldValue
    const value = rawValue.trim()
    const key = label.toLowerCase()

    if (!label || !value || seenDetailLabels.has(key)) {
      continue
    }

    seenDetailLabels.add(key)
    details.push({ label, value })
  }

  const paymentPeriod = receipt.paymentPeriod?.trim() ?? ''
  if (paymentPeriod && !seenDetailLabels.has('payment period')) {
    details.push({ label: 'Payment period', value: paymentPeriod })
  }

  return {
    business,
    receiptNumber: receipt.receiptNumber,
    receiptDate: receipt.receiptDate,
    status: RECEIPT_STATUS_LABELS[receipt.status],
    direction: receipt.direction,
    directionLabel: RECEIPT_DIRECTION_LABELS[receipt.direction],
    paidPaise: receipt.paidPaise,
    outstandingPaise: receipt.outstandingPaise,
    payments: receipt.payments.map((payment) => ({
      paymentDate: payment.paymentDate,
      amountPaise: payment.amountPaise,
      paymentMethod: paymentMethodLabel(payment.paymentMethod),
      account: payment.account,
      referenceNumber: payment.referenceNumber ?? '',
    })),
    receiptType: receipt.receiptType,
    category: category?.label ?? receipt.receiptType,
    partyLabel: categoryPartyLabel(category, receipt.direction),
    customerName: receipt.customerName ?? '',
    customerPhone: customer?.phone ?? '',
    customerEmail: customer?.email ?? '',
    customerAddress: customer?.address ?? '',
    propertyName: receipt.propertyName ?? '',
    propertyType: receipt.propertyType ?? '',
    paymentMethod: paymentMethodLabel(receipt.paymentMethod),
    referenceLabel: receiptReferenceLabel(
      receipt.receiptType,
      receipt.paymentMethod,
    ),
    referenceNumber: receipt.referenceNumber ?? '',
    description: receipt.description ?? '',
    notes: receipt.notes ?? '',
    details,
    items: totals.items.map((item) => ({
      description: item.description,
      quantity: item.quantity,
      ratePaise: item.ratePaise,
      discountPaise: item.discountPaise,
      lineTotalPaise: item.lineTotalPaise,
    })),
    subtotalPaise:
      receipt.items.length > 0 ? totals.subtotalPaise : receipt.amountPaise,
    discountPaise: totals.discountPaise,
    totalPaise: receipt.amountPaise,
    amountWords: amountInWords(receipt.amountPaise),
    rentBilling: buildRentBilling(receipt),
  }
}

function buildRentBilling(receipt: Receipt): PrintableRentBilling | null {
  if (receipt.receiptType !== 'rent') {
    return null
  }

  const details = new Map(
    receipt.details.map((detail) => [detail.fieldKey, detail.fieldValue]),
  )
  const hasBilling = details.has('billingMonths') || details.has('monthlyRent')
  const hasTax =
    details.has('tdsRate') ||
    details.has('tdsAmount') ||
    details.has('taxRate') ||
    details.has('taxAmount')

  if (!hasBilling && !hasTax) {
    return null
  }

  const storedPeriod = details.get('billingPeriod') ?? ''
  const billingPeriod = isBillingPeriod(storedPeriod)
    ? storedPeriod
    : DEFAULT_BILLING_PERIOD
  const storedMonths = Number(details.get('billingMonths'))
  const billingMonths =
    Number.isInteger(storedMonths) && storedMonths >= 1 ? storedMonths : 1
  const storedMonthly = Number(details.get('monthlyRent'))
  const storedGross = Number(details.get('grossRent'))
  const grossPaise =
    Number.isFinite(storedGross) && storedGross > 0
      ? Math.round(storedGross * 100)
      : 0
  const monthlyPaise =
    Number.isFinite(storedMonthly) && storedMonthly > 0
      ? Math.round(storedMonthly * 100)
      : grossPaise > 0
        ? Math.round(grossPaise / billingMonths)
        : 0
  const storedRate = Number(details.get('taxRate') ?? details.get('tdsRate'))
  const ratePercent =
    Number.isFinite(storedRate) && storedRate > 0 ? storedRate : null
  const storedTax = Number(details.get('taxAmount') ?? details.get('tdsAmount'))
  const taxPaise =
    Number.isFinite(storedTax) && storedTax > 0
      ? Math.round(storedTax * 100)
      : 0
  const taxName = details.get('taxName')?.trim() || 'TDS'
  const taxSection = details.get('taxSection')?.trim() || ''
  const resolvedGross = grossPaise > 0 ? grossPaise : monthlyPaise * billingMonths

  if (resolvedGross <= 0) {
    return null
  }

  return {
    monthlyPaise,
    billingPeriod: billingPeriodLabel(billingPeriod),
    billingMonths,
    grossPaise: resolvedGross,
    ratePercent,
    tdsPaise: taxPaise,
    taxPaise,
    taxName,
    taxSection,
    netPaise: receipt.amountPaise,
  }
}

