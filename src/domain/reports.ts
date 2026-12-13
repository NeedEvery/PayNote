import type { ReceiptStatus } from './receipt-status.ts'
import type { TransactionKind } from './transactions.ts'

export type ReportPreset = 'today' | 'week' | 'month' | 'year' | 'all' | 'custom'

export interface ReportFilters {
  fromDate: string | null
  toDate: string | null
  receiptType: string | null
  customerId: string | null
  propertyId: string | null
  status: ReceiptStatus | null
}

export interface ReportBreakdownRow {
  key: string
  label: string
  count: number
  totalPaise: number
}

export interface ReportSummary {
  totalPaise: number
  receiptCount: number
  averagePaise: number
  cancelledCount: number
  byDay: ReportBreakdownRow[]
  byMonth: ReportBreakdownRow[]
  byYear: ReportBreakdownRow[]
  byMonthIncome: ReportBreakdownRow[]
  byMonthExpense: ReportBreakdownRow[]
  byCategory: ReportBreakdownRow[]
  byPaymentMethod: ReportBreakdownRow[]
  byCustomer: ReportBreakdownRow[]
  byProperty: ReportBreakdownRow[]
  // unified financial fields
  incomePaise: number
  expensePaise: number
  netPaise: number
  receivablePaise: number
  payablePaise: number
  byIncomeCategory: ReportBreakdownRow[]
  byExpenseCategory: ReportBreakdownRow[]
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function emptyReportSummary(): ReportSummary {
  return {
    totalPaise: 0,
    receiptCount: 0,
    averagePaise: 0,
    cancelledCount: 0,
    byDay: [],
    byMonth: [],
    byYear: [],
    byMonthIncome: [],
    byMonthExpense: [],
    byCategory: [],
    byPaymentMethod: [],
    byCustomer: [],
    byProperty: [],
    incomePaise: 0,
    expensePaise: 0,
    netPaise: 0,
    receivablePaise: 0,
    payablePaise: 0,
    byIncomeCategory: [],
    byExpenseCategory: [],
  }
}

export function localDateString(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function parseDate(value: string): Date | null {
  if (!DATE_PATTERN.test(value)) {
    return null
  }

  const parsed = new Date(`${value}T00:00:00`)

  if (Number.isNaN(parsed.getTime())) {
    return null
  }

  return localDateString(parsed) === value ? parsed : null
}

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

function endOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0)
}

function startOfYear(date: Date): Date {
  return new Date(date.getFullYear(), 0, 1)
}

function endOfYear(date: Date): Date {
  return new Date(date.getFullYear(), 11, 31)
}

export function startOfWeek(date: Date): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const day = copy.getDay()
  const offset = day === 0 ? 6 : day - 1
  copy.setDate(copy.getDate() - offset)
  return copy
}

export function rangeForPreset(
  preset: ReportPreset,
  now: Date = new Date(),
): { fromDate: string | null; toDate: string | null } {
  switch (preset) {
    case 'today':
      return { fromDate: localDateString(now), toDate: localDateString(now) }
    case 'week':
      return {
        fromDate: localDateString(startOfWeek(now)),
        toDate: localDateString(now),
      }
    case 'month':
      return {
        fromDate: localDateString(startOfMonth(now)),
        toDate: localDateString(endOfMonth(now)),
      }
    case 'year':
      return {
        fromDate: localDateString(startOfYear(now)),
        toDate: localDateString(endOfYear(now)),
      }
    case 'all':
    case 'custom':
    default:
      return { fromDate: null, toDate: null }
  }
}

export function normalizeFilters(
  filters: Partial<ReportFilters>,
): ReportFilters {
  const fromDate = filters.fromDate?.trim() || null
  const toDate = filters.toDate?.trim() || null

  if (fromDate && !parseDate(fromDate)) {
    throw new Error('From date must be a valid date.')
  }

  if (toDate && !parseDate(toDate)) {
    throw new Error('To date must be a valid date.')
  }

  if (fromDate && toDate && fromDate > toDate) {
    throw new Error('From date must be on or before the to date.')
  }

  return {
    fromDate,
    toDate,
    receiptType: filters.receiptType?.trim() || null,
    customerId: filters.customerId?.trim() || null,
    propertyId: filters.propertyId?.trim() || null,
    status: filters.status ?? null,
  }
}

export function summarizeReceipts(
  receipts: Array<{
    receiptDate: string
    amountPaise: number
    receiptType: string
    paymentMethod: string
    customerId: string | null
    customerName: string | null
    propertyId: string | null
    propertyName: string | null
    status: ReceiptStatus
  }>,
): ReportSummary {
  const summary = emptyReportSummary()
  const day = new Map<string, ReportBreakdownRow>()
  const month = new Map<string, ReportBreakdownRow>()
  const year = new Map<string, ReportBreakdownRow>()
  const category = new Map<string, ReportBreakdownRow>()
  const payment = new Map<string, ReportBreakdownRow>()
  const customer = new Map<string, ReportBreakdownRow>()
  const property = new Map<string, ReportBreakdownRow>()

  for (const receipt of receipts) {
    if (receipt.status === 'cancelled') {
      summary.cancelledCount += 1
      continue
    }

    summary.receiptCount += 1
    summary.totalPaise += receipt.amountPaise

    addRow(day, receipt.receiptDate, receipt.receiptDate, receipt.amountPaise)
    const monthKey = receipt.receiptDate.slice(0, 7)
    addRow(month, monthKey, monthKey, receipt.amountPaise)
    const yearKey = receipt.receiptDate.slice(0, 4)
    addRow(year, yearKey, yearKey, receipt.amountPaise)
    addRow(
      category,
      receipt.receiptType,
      receipt.receiptType,
      receipt.amountPaise,
    )
    addRow(
      payment,
      receipt.paymentMethod,
      receipt.paymentMethod,
      receipt.amountPaise,
    )

    if (receipt.customerId) {
      addRow(
        customer,
        receipt.customerId,
        receipt.customerName ?? 'Unnamed customer',
        receipt.amountPaise,
      )
    }

    if (receipt.propertyId) {
      addRow(
        property,
        receipt.propertyId,
        receipt.propertyName ?? 'Unnamed property',
        receipt.amountPaise,
      )
    }
  }

  summary.averagePaise =
    summary.receiptCount === 0
      ? 0
      : Math.round(summary.totalPaise / summary.receiptCount)
  summary.byDay = sortByKey(day)
  summary.byMonth = sortByKey(month)
  summary.byYear = sortByKey(year)
  summary.byCategory = sortByTotal(category)
  summary.byPaymentMethod = sortByTotal(payment)
  summary.byCustomer = sortByTotal(customer)
  summary.byProperty = sortByTotal(property)
  // legacy receipt totals map to income for backward compat in UI until unified DB used
  summary.incomePaise = summary.totalPaise
  summary.netPaise = summary.incomePaise - summary.expensePaise
  summary.byIncomeCategory = summary.byCategory

  return summary
}

export function addRow(
  map: Map<string, ReportBreakdownRow>,
  key: string,
  label: string,
  amountPaise: number,
): void {
  const existing = map.get(key)

  if (existing) {
    existing.count += 1
    existing.totalPaise += amountPaise
    return
  }

  map.set(key, { key, label, count: 1, totalPaise: amountPaise })
}

export function sortByKey(map: Map<string, ReportBreakdownRow>): ReportBreakdownRow[] {
  return [...map.values()].sort((left, right) => left.key.localeCompare(right.key))
}

export function sortByTotal(map: Map<string, ReportBreakdownRow>): ReportBreakdownRow[] {
  return [...map.values()].sort(
    (left, right) => right.totalPaise - left.totalPaise,
  )
}

export interface LedgerRow {
  kind: TransactionKind
  category: string
  amountPaise: number
  transactionDate: string
  status: 'active' | 'void'
}

export function summarizeLedger(rows: LedgerRow[]): Pick<ReportSummary, 'incomePaise' | 'expensePaise' | 'netPaise' | 'byIncomeCategory' | 'byExpenseCategory'> {
  let incomePaise = 0
  let expensePaise = 0
  const inc = new Map<string, ReportBreakdownRow>()
  const exp = new Map<string, ReportBreakdownRow>()
  for (const r of rows) {
    if (r.status !== 'active') continue
    if (r.kind === 'income') {
      incomePaise += r.amountPaise
      addRow(inc, r.category, r.category, r.amountPaise)
    } else if (r.kind === 'expense') {
      expensePaise += r.amountPaise
      addRow(exp, r.category, r.category, r.amountPaise)
    }
  }
  return {
    incomePaise,
    expensePaise,
    netPaise: incomePaise - expensePaise,
    byIncomeCategory: sortByTotal(inc),
    byExpenseCategory: sortByTotal(exp),
  }
}
