import { describe, expect, it } from '@guchho/test'

import type { ReportOptions } from '../db/reports.ts'
import {
  emptyReportSummary,
  type ReportBreakdownRow,
  type ReportSummary,
} from '../domain/reports.ts'
import { FakeDocument, FakeElement, FakeWindow } from '../test/fake-dom.ts'

import { createReports } from './reports.ts'

const breakdownKeys = [
  'day',
  'month',
  'year',
  'category',
  'payment',
  'customer',
  'property',
] as const

const chartTypes = [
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

function row(key: string, totalPaise: number, count = 1): ReportBreakdownRow {
  return { key, label: key, count, totalPaise }
}

function summary(overrides: Partial<ReportSummary> = {}): ReportSummary {
  return { ...emptyReportSummary(), ...overrides }
}

function createFixture(loadSummary: (options?: ReportOptions) => Promise<ReportSummary>) {
  const doc = new FakeDocument(new FakeWindow())
  const add = <T extends FakeElement>(element: T): T => {
    doc.add(element)
    return element
  }

  const elements = {
    root: add(new FakeElement({ reports: '' })),
    preset: add(new FakeElement({ reportPreset: '' })),
    from: add(new FakeElement({ reportFrom: '' })),
    to: add(new FakeElement({ reportTo: '' })),
    category: add(new FakeElement({ reportCategory: '' })),
    status: add(new FakeElement({ reportStatus: '' })),
    customer: add(new FakeElement({ reportCustomer: '' })),
    property: add(new FakeElement({ reportProperty: '' })),
    search: add(new FakeElement({ reportSearch: '' })),
    apply: add(new FakeElement({ reportApply: '' })),
    clear: add(new FakeElement({ reportClear: '' })),
    exportCsv: add(new FakeElement({ reportExport: '' })),
    print: add(new FakeElement({ reportPrint: '' })),
    statusLine: add(new FakeElement({ reportStatusLine: '' })),
    error: add(new FakeElement({ reportError: '' })),
    errorMessage: add(new FakeElement({ reportErrorMessage: '' })),
    retry: add(new FakeElement({ reportRetry: '' })),
    total: add(new FakeElement({ reportTotal: '' })),
    count: add(new FakeElement({ reportCount: '' })),
    average: add(new FakeElement({ reportAverage: '' })),
    cancelled: add(new FakeElement({ reportCancelled: '' })),
    income: add(new FakeElement({ reportIncome: '' })),
    expense: add(new FakeElement({ reportExpense: '' })),
    net: add(new FakeElement({ reportNet: '' })),
    receivable: add(new FakeElement({ reportReceivable: '' })),
    payable: add(new FakeElement({ reportPayable: '' })),
    printArea: add(new FakeElement({ printReport: '' })),
    rows: {} as Record<(typeof breakdownKeys)[number], FakeElement>,
    empties: {} as Record<(typeof breakdownKeys)[number], FakeElement>,
    tables: {} as Record<(typeof breakdownKeys)[number], FakeElement>,
    charts: {} as Record<(typeof chartTypes)[number], { card: FakeElement; title: FakeElement; description: FakeElement; legend: FakeElement; chart: FakeElement; empty: FakeElement }>,
  }

  for (const key of breakdownKeys) {
    elements.rows[key] = add(new FakeElement({ reportRows: key }))
    elements.empties[key] = add(new FakeElement({ reportEmpty: key }))
    elements.tables[key] = add(new FakeElement({ reportTable: key }))
  }

  for (const type of chartTypes) {
    const card = add(new FakeElement({ reportChartCard: type }))
    const title = add(new FakeElement({ reportChartTitle: '' }))
    const description = add(new FakeElement({ reportChartDescription: '' }))
    const legend = add(new FakeElement({ reportChartLegend: '' }))
    const chart = add(new FakeElement({ reportChart: '' }))
    const empty = add(new FakeElement({ reportChartEmpty: '' }))
    card.append(title, description, legend, chart, empty)
    elements.charts[type] = { card, title, description, legend, chart, empty }
  }

  Object.assign(elements.root, { closest: () => ({ hidden: true }) })

  const controller = createReports(doc as unknown as Document, {
    summary: loadSummary,
  })

  return { controller, elements }
}

async function settle() {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

describe('reports page', () => {
  it('renders all chart cards with cashflow legend and data', async () => {
    const calls: Array<ReportOptions | undefined> = []
    const { controller, elements } = createFixture(async (options) => {
      calls.push(options)
      return summary({
        receiptCount: 2,
        totalPaise: 200000,
        averagePaise: 100000,
        incomePaise: 150000,
        expensePaise: 50000,
        netPaise: 100000,
        receivablePaise: 25000,
        payablePaise: 10000,
        byMonth: [row('2026-11', 120000), row('2026-12', 80000)],
        byMonthIncome: [row('2026-11', 100000), row('2026-12', 50000)],
        byMonthExpense: [row('2026-11', 20000), row('2026-12', 30000)],
        byCategory: [row('rent', 120000, 2)],
        byIncomeCategory: [row('rent', 150000, 2)],
        byExpenseCategory: [row('maintenance', 50000, 1)],
        byPaymentMethod: [row('cash', 200000, 2)],
        byCustomer: [row('c1', 200000, 2)],
        byProperty: [row('p1', 200000, 2)],
      })
    })

    await controller.refresh()

    expect(calls.at(-1)?.search).toBeNull()
    expect(elements.charts.cashflow.title.textContent).toBe('Income vs expense')
    expect(elements.charts.cashflow.legend.hidden).toBe(false)
    expect(elements.charts.cashflow.legend.children).toHaveLength(2)
    expect(elements.charts.cashflow.chart.children).toHaveLength(2)
    expect(elements.charts.collections.title.textContent).toBe('Collections by month')
    expect(elements.charts['income-category'].title.textContent).toBe('Income by category')
    expect(elements.charts['expense-category'].title.textContent).toBe('Expense by category')
    expect(elements.charts.customer.title.textContent).toBe('Top customers')
    expect(elements.charts.property.title.textContent).toBe('Top properties')
    expect(elements.charts.balance.title.textContent).toBe('Outstanding balances')
    expect(elements.charts.payment.chart.children[0]?.children.length).toBe(1)

    controller.destroy()
  })

  it('passes the search filter and shows empty chart states', async () => {
    const calls: Array<ReportOptions | undefined> = []
    const { controller, elements } = createFixture(async (options) => {
      calls.push(options)
      return summary()
    })

    await controller.refresh()
    expect(elements.charts.cashflow.empty.hidden).toBe(false)
    expect(elements.charts.cashflow.empty.textContent).toBe('No income or expense activity in this range.')
    expect(elements.charts.payment.empty.textContent).toBe('No payment activity.')
    expect(elements.charts.customer.empty.textContent).toBe('No customer activity.')

    elements.search.value = '  rent  '
    elements.apply.dispatch('click')
    await settle()

    expect(calls.at(-1)?.search).toBe('rent')
    controller.destroy()
  })
})
