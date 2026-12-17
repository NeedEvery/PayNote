import { describe, expect, it } from '@guchho/test'

import {
  getReportChartModel,
  normalizeReportChartType,
  type ReportChartType,
} from './report-charts.ts'
import {
  emptyReportSummary,
  type ReportBreakdownRow,
  type ReportSummary,
} from './reports.ts'

function row(
  key: string,
  totalPaise: number,
  count = 1,
): ReportBreakdownRow {
  return { key, label: key, count, totalPaise }
}

function summary(overrides: Partial<ReportSummary> = {}): ReportSummary {
  return { ...emptyReportSummary(), ...overrides }
}

describe('report charts', () => {
  it('normalizes chart type values', () => {
    expect(normalizeReportChartType('category')).toBe('category')
    expect(normalizeReportChartType('payment')).toBe('payment')
    expect(normalizeReportChartType('unknown')).toBe('cashflow')
    expect(normalizeReportChartType(null)).toBe('cashflow')
  })

  it('builds a grouped cashflow model from income and expense months', () => {
    const model = getReportChartModel(
      summary({
        byMonthIncome: [row('2026-11', 100000), row('2026-12', 0)],
        byMonthExpense: [row('2026-11', 40000), row('2026-12', 25000)],
      }),
      'cashflow',
    )

    expect(model.kind).toBe('grouped-bars')
    expect(model.type).toBe('cashflow')
    if (model.kind !== 'grouped-bars') {
      throw new Error('Expected grouped chart model.')
    }
    expect(model.series.map((series) => series.id)).toEqual([
      'income',
      'expense',
    ])
    expect(model.points).toEqual([
      {
        key: '2026-11',
        label: '2026-11',
        values: { income: 100000, expense: 40000 },
        totalPaise: 140000,
      },
      {
        key: '2026-12',
        label: '2026-12',
        values: { income: 0, expense: 25000 },
        totalPaise: 25000,
      },
    ])
    expect(model.maxPaise).toBe(100000)
  })

  it('keeps only the latest twelve months and marks empty data', () => {
    const byMonth = Array.from({ length: 14 }, (_, index) => {
      const date = new Date(2025, 10 + index, 1)
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
      return row(key, (index + 1) * 100)
    })

    const model = getReportChartModel(summary({ byMonth }), 'collections')

    expect(model.kind).toBe('grouped-bars')
    if (model.kind !== 'grouped-bars') {
      throw new Error('Expected grouped chart model.')
    }
    expect(model.points).toHaveLength(12)
    expect(model.points[0]?.key).toBe('2026-01')
    expect(model.points.at(-1)?.key).toBe('2026-12')

    const empty = getReportChartModel(summary(), 'collections')
    expect(empty.kind).toBe('grouped-bars')
    if (empty.kind !== 'grouped-bars') {
      throw new Error('Expected grouped chart model.')
    }
    expect(empty.points).toEqual([])
    expect(empty.maxPaise).toBe(1)
  })

  it('builds ranked category and payment models sorted by total', () => {
    const base = summary({
      byCategory: [
        row('rent', 50000, 2),
        row('utilities', 80000, 1),
        row('maintenance', 20000, 3),
      ],
      byPaymentMethod: [
        row('cash', 30000, 2),
        row('upi', 90000, 5),
      ],
    })

    const category = getReportChartModel(base, 'category')
    expect(category.kind).toBe('ranked-bars')
    expect(category.type).toBe('category')
    if (category.kind === 'ranked-bars') {
      expect(category.rows.map((item) => item.key)).toEqual([
        'utilities',
        'rent',
        'maintenance',
      ])
      expect(category.maxPaise).toBe(80000)
    }

    const payment = getReportChartModel(base, 'payment')
    expect(payment.kind).toBe('ranked-bars')
    if (payment.kind === 'ranked-bars') {
      expect(payment.rows.map((item) => item.key)).toEqual(['upi', 'cash'])
      expect(payment.maxPaise).toBe(90000)
    }
  })

  it('returns every supported chart type with its metadata', () => {
    const types: ReportChartType[] = [
      'cashflow',
      'collections',
      'category',
      'payment',
    ]

    for (const type of types) {
      const model = getReportChartModel(summary(), type)
      expect(model.type).toBe(type)
      expect(model.title.length).toBeGreaterThan(0)
      expect(model.description.length).toBeGreaterThan(0)
      expect(model.ariaLabel.length).toBeGreaterThan(0)
      expect(model.emptyMessage.length).toBeGreaterThan(0)
    }
  })
})
