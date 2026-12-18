import type { ReportBreakdownRow, ReportSummary } from './reports.ts'

export const REPORT_CHART_TYPES = [
  'cashflow',
  'collections',
  'category',
  'income-category',
  'expense-category',
  'payment',
  'customer',
  'property',
  'balance',
] as const

export type ReportChartType = (typeof REPORT_CHART_TYPES)[number]

export type ReportChartTone = 'income' | 'expense' | 'brand'

export interface ReportChartSeries {
  id: string
  label: string
  tone: ReportChartTone
  values: Record<string, number>
}

export interface ReportChartPoint {
  key: string
  label: string
  values: Record<string, number>
  totalPaise: number
}

export interface ReportGroupedChartModel {
  kind: 'grouped-bars'
  type: 'cashflow' | 'collections' | 'balance'
  title: string
  description: string
  ariaLabel: string
  emptyMessage: string
  series: ReportChartSeries[]
  points: ReportChartPoint[]
  maxPaise: number
}

export interface ReportRankedChartModel {
  kind: 'ranked-bars'
  type: 'category' | 'income-category' | 'expense-category' | 'payment' | 'customer' | 'property' | 'balance'
  title: string
  description: string
  ariaLabel: string
  emptyMessage: string
  rows: ReportBreakdownRow[]
  maxPaise: number
}

export type ReportChartModel =
  | ReportGroupedChartModel
  | ReportRankedChartModel

export function normalizeReportChartType(
  value: string | null | undefined,
): ReportChartType {
  return REPORT_CHART_TYPES.includes(value as ReportChartType)
    ? (value as ReportChartType)
    : 'cashflow'
}

function toValueMap(
  rows: ReportBreakdownRow[],
): Record<string, number> {
  const values: Record<string, number> = {}

  for (const row of rows) {
    values[row.key] = (values[row.key] ?? 0) + row.totalPaise
  }

  return values
}

function buildGroupedModel(
  options: {
    type: 'cashflow' | 'collections'
    title: string
    description: string
    ariaLabel: string
    emptyMessage: string
    series: ReportChartSeries[]
  },
): ReportGroupedChartModel {
  const keys = [
    ...new Set(
      options.series.flatMap((series) => Object.keys(series.values)),
    ),
  ]
    .sort()
    .slice(-12)

  const points = keys.map((key) => {
    const values: Record<string, number> = {}
    let totalPaise = 0

    for (const series of options.series) {
      const amount = series.values[key] ?? 0
      values[series.id] = amount
      totalPaise += amount
    }

    return {
      key,
      label: key,
      values,
      totalPaise,
    }
  })

  return {
    kind: 'grouped-bars',
    type: options.type,
    title: options.title,
    description: options.description,
    ariaLabel: options.ariaLabel,
    emptyMessage: options.emptyMessage,
    series: options.series,
    points,
    maxPaise: Math.max(
      1,
      ...points.flatMap((point) => Object.values(point.values)),
    ),
  }
}

function buildRankedModel(
  rows: ReportBreakdownRow[],
  options: {
    type: ReportRankedChartModel['type']
    title: string
    description: string
    ariaLabel: string
    emptyMessage: string
  },
): ReportRankedChartModel {
  const sorted = [...rows].sort(
    (left, right) =>
      right.totalPaise - left.totalPaise ||
      left.label.localeCompare(right.label),
  )

  return {
    kind: 'ranked-bars',
    type: options.type,
    title: options.title,
    description: options.description,
    ariaLabel: options.ariaLabel,
    emptyMessage: options.emptyMessage,
    rows: sorted,
    maxPaise: Math.max(1, ...sorted.map((row) => row.totalPaise)),
  }
}

function toFixedRows(
  rows: Array<{ key: string; label: string; totalPaise: number }>,
): ReportBreakdownRow[] {
  return rows.map((row) => ({ key: row.key, label: row.label, count: 1, totalPaise: row.totalPaise }))
}

export function getReportChartModel(
  summary: ReportSummary,
  type: ReportChartType = 'cashflow',
): ReportChartModel {
  switch (type) {
    case 'collections':
      return buildGroupedModel({
        type,
        title: 'Collections by month',
        description: 'Transaction face value by month.',
        ariaLabel: 'Monthly collections chart',
        emptyMessage: 'No collections in this range.',
        series: [
          {
            id: 'total',
            label: 'Collections',
            tone: 'brand',
            values: toValueMap(summary.byMonth),
          },
        ],
      })
    case 'category':
      return buildRankedModel(summary.byCategory, {
        type,
        title: 'By category',
        description: 'Transaction totals ranked by category.',
        ariaLabel: 'Transactions by category chart',
        emptyMessage: 'No category activity.',
      })
    case 'income-category':
      return buildRankedModel(summary.byIncomeCategory, {
        type,
        title: 'Income by category',
        description: 'Money received ranked by category.',
        ariaLabel: 'Income by category chart',
        emptyMessage: 'No income category activity.',
      })
    case 'expense-category':
      return buildRankedModel(summary.byExpenseCategory, {
        type,
        title: 'Expense by category',
        description: 'Money paid ranked by category.',
        ariaLabel: 'Expense by category chart',
        emptyMessage: 'No expense category activity.',
      })
    case 'customer':
      return buildRankedModel(summary.byCustomer, {
        type,
        title: 'Top customers',
        description: 'Transaction totals ranked by customer.',
        ariaLabel: 'Transactions by customer chart',
        emptyMessage: 'No customer activity.',
      })
    case 'property':
      return buildRankedModel(summary.byProperty, {
        type,
        title: 'Top properties',
        description: 'Transaction totals ranked by property.',
        ariaLabel: 'Transactions by property chart',
        emptyMessage: 'No property activity.',
      })
    case 'payment':
      return buildRankedModel(summary.byPaymentMethod, {
        type,
        title: 'By payment method',
        description: 'Transaction totals ranked by payment method.',
        ariaLabel: 'Transactions by payment method chart',
        emptyMessage: 'No payment activity.',
      })
    case 'balance':
      return {
        kind: 'ranked-bars',
        type: 'balance',
        title: 'Outstanding balances',
        description: 'Receivable, payable, and net cashflow snapshot.',
        ariaLabel: 'Outstanding balances chart',
        emptyMessage: 'No outstanding balance or net cashflow.',
        rows: toFixedRows([
          { key: 'receivable', label: 'Receivable', totalPaise: summary.receivablePaise },
          { key: 'payable', label: 'Payable', totalPaise: summary.payablePaise },
          { key: 'net', label: 'Net cashflow', totalPaise: Math.max(0, summary.netPaise) },
        ]).filter((row) => row.totalPaise > 0 || row.key !== 'net'),
        maxPaise: Math.max(1, summary.receivablePaise, summary.payablePaise, Math.max(0, summary.netPaise)),
      }
    case 'cashflow':
    default:
      return buildGroupedModel({
        type: 'cashflow',
        title: 'Income vs expense',
        description: 'Monthly income received and expenses paid.',
        ariaLabel: 'Monthly income and expense chart',
        emptyMessage: 'No income or expense activity in this range.',
        series: [
          {
            id: 'income',
            label: 'Income',
            tone: 'income',
            values: toValueMap(summary.byMonthIncome),
          },
          {
            id: 'expense',
            label: 'Expense',
            tone: 'expense',
            values: toValueMap(summary.byMonthExpense),
          },
        ],
      })
  }
}
