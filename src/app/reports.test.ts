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

function createFixture(
  loadSummary: (options?: ReportOptions) => Promise<ReportSummary>,
) {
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
    chartType: add(new FakeElement({ reportChartType: '' })),
    chartTitle: add(new FakeElement({ reportChartTitle: '' })),
    chartDescription: add(new FakeElement({ reportChartDescription: '' })),
    chartLegend: add(new FakeElement({ reportChartLegend: '' })),
    chart: add(new FakeElement({ reportChart: '' })),
    chartEmpty: add(new FakeElement({ reportChartEmpty: '' })),
    printArea: add(new FakeElement({ printReport: '' })),
    rows: {} as Record<(typeof breakdownKeys)[number], FakeElement>,
    empties: {} as Record<(typeof breakdownKeys)[number], FakeElement>,
    tables: {} as Record<(typeof breakdownKeys)[number], FakeElement>,
  }

  for (const key of breakdownKeys) {
    elements.rows[key] = add(new FakeElement({ reportRows: key }))
    elements.empties[key] = add(new FakeElement({ reportEmpty: key }))
    elements.tables[key] = add(new FakeElement({ reportTable: key }))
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
  it('renders a grouped cashflow chart with a legend', async () => {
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
        byMonthIncome: [row('2026-11', 100000), row('2026-12', 50000)],
        byMonthExpense: [row('2026-11', 20000), row('2026-12', 30000)],
      })
    })

    await controller.refresh()

    expect(calls.at(-1)?.search).toBeNull()
    expect(elements.chartTitle.textContent).toBe('Income vs expense')
    expect(elements.chartLegend.hidden).toBe(false)
    expect(elements.chartLegend.children).toHaveLength(2)
    expect(elements.chart.className).toContain('chart-grouped')
    expect(elements.chart.children).toHaveLength(2)
    expect(elements.chart.children[0]?.children[0]?.children).toHaveLength(2)
    expect(elements.chartEmpty.hidden).toBe(true)

    controller.destroy()
  })

  it('switches to ranked charts without reloading the report', async () => {
    const { controller, elements } = createFixture(async () =>
      summary({
        receiptCount: 3,
        totalPaise: 150000,
        byCategory: [
          row('rent', 50000, 2),
          row('utilities', 100000, 1),
        ],
      }),
    )

    await controller.refresh()
    elements.chartType.value = 'category'
    elements.chartType.dispatch('change')

    expect(elements.chartTitle.textContent).toBe('By category')
    expect(elements.chartDescription.textContent).toBe(
      'Transaction totals ranked by category.',
    )
    expect(elements.chartLegend.hidden).toBe(true)
    expect(elements.chart.className).toContain('chart-ranked')
    expect(elements.chart.children[0]?.className).toBe('chart-rank-list')
    expect(elements.chart.children[0]?.children).toHaveLength(2)
    expect(elements.chart.children[0]?.children[0]?.children[0]?.textContent).toContain(
      'Utilities',
    )

    controller.destroy()
  })

  it('passes the search filter and shows empty chart states', async () => {
    const calls: Array<ReportOptions | undefined> = []
    const { controller, elements } = createFixture(async (options) => {
      calls.push(options)
      return summary()
    })

    await controller.refresh()
    expect(elements.chartEmpty.hidden).toBe(false)
    expect(elements.chartEmpty.textContent).toBe(
      'No income or expense activity in this range.',
    )

    elements.search.value = '  rent  '
    elements.apply.dispatch('click')
    await settle()

    expect(calls.at(-1)?.search).toBe('rent')

    elements.chartType.value = 'payment'
    elements.chartType.dispatch('change')
    expect(elements.chartEmpty.textContent).toBe('No payment activity.')

    controller.destroy()
  })
})
