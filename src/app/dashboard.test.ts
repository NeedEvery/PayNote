import { describe, expect, it } from '@guchho/test'

import type { ReceiptListOptions, ReceiptSummary } from '../db/types.ts'
import { emptyReportSummary, type ReportSummary } from '../domain/reports.ts'
import { FakeDocument, FakeElement, FakeWindow } from '../test/fake-dom.ts'
import { formatCurrency } from '../utils/format.ts'

import { createDashboard } from './dashboard.ts'

const receipt: ReceiptSummary = {
  id: 'receipt-1',
  receiptNumber: 'PN-0001',
  receiptType: 'rent',
  direction: 'paid',
  customerId: null,
  customerName: 'Asha',
  propertyId: null,
  propertyName: null,
  receiptDate: '2026-12-13',
  paymentPeriod: null,
  amountPaise: 100000,
  paidPaise: 40000,
  outstandingPaise: 60000,
  paymentMethod: 'cash',
  status: 'partial',
  referenceNumber: null,
  description: null,
  notes: null,
  createdAt: '2026-12-13T00:00:00.000Z',
  updatedAt: '2026-12-13T00:00:00.000Z',
}

function createFixture(options: {
  netPaise?: number
  monthly?: ReportSummary['byMonthIncome']
  monthlyExpense?: ReportSummary['byMonthExpense']
  list?: (
    filters?: ReceiptListOptions,
  ) => { items: ReceiptSummary[]; total: number; limit: number; offset: number }
  summaryCalls?: Array<{ fromDate?: string | null; toDate?: string | null }>
} = {}) {
  const doc = new FakeDocument(new FakeWindow())
  const elements = {
    root: doc.add(new FakeElement({ dashboard: '' })),
    todayTotal: doc.add(new FakeElement({ dashboardTodayTotal: '' })),
    todayCount: doc.add(new FakeElement({ dashboardTodayCount: '' })),
    monthTotal: doc.add(new FakeElement({ dashboardMonthTotal: '' })),
    monthCount: doc.add(new FakeElement({ dashboardMonthCount: '' })),
    yearTotal: doc.add(new FakeElement({ dashboardYearTotal: '' })),
    yearCount: doc.add(new FakeElement({ dashboardYearCount: '' })),
    allTotal: doc.add(new FakeElement({ dashboardAllTotal: '' })),
    allCount: doc.add(new FakeElement({ dashboardAllCount: '' })),
    average: doc.add(new FakeElement({ dashboardAverage: '' })),
    cancelled: doc.add(new FakeElement({ dashboardCancelled: '' })),
    income: doc.add(new FakeElement({ dashboardIncome: '' })),
    expense: doc.add(new FakeElement({ dashboardExpense: '' })),
    net: doc.add(new FakeElement({ dashboardNet: '' })),
    receivable: doc.add(new FakeElement({ dashboardReceivable: '' })),
    payable: doc.add(new FakeElement({ dashboardPayable: '' })),
    recent: doc.add(new FakeElement({ dashboardRecent: '' })),
    recentEmpty: doc.add(new FakeElement({ dashboardRecentEmpty: '' })),
    recentTable: doc.add(new FakeElement({ dashboardRecentTable: '' })),
    error: doc.add(new FakeElement({ dashboardErrorPanel: '' })),
    errorMessage: doc.add(new FakeElement({ dashboardErrorMessage: '' })),
    retry: doc.add(new FakeElement({ dashboardRetry: '' })),
    newReceipt: doc.add(new FakeElement({ dashboardNew: '' })),
    status: doc.add(new FakeElement({ dashboardStatus: '' })),
    financialHint: doc.add(new FakeElement({ dashboardFinancialHint: '' })),
    range: doc.add(new FakeElement({ dashboardRange: '' })),
    preset: doc.add(new FakeElement({ dashboardPreset: '' })),
    from: doc.add(new FakeElement({ dashboardFrom: '' })),
    to: doc.add(new FakeElement({ dashboardTo: '' })),
    apply: doc.add(new FakeElement({ dashboardApply: '' })),
    clear: doc.add(new FakeElement({ dashboardClear: '' })),
    chart: doc.add(new FakeElement({ dashboardChart: '' })),
    chartEmpty: doc.add(new FakeElement({ dashboardChartEmpty: '' })),
    recentSearch: doc.add(new FakeElement({ dashboardRecentSearch: '' })),
    recentDirection: doc.add(new FakeElement({ dashboardRecentDirection: '' })),
    recentStatus: doc.add(new FakeElement({ dashboardRecentStatus: '' })),
    recentClear: doc.add(new FakeElement({ dashboardRecentClear: '' })),
    recentStatusLine: doc.add(new FakeElement({ dashboardRecentListStatus: '' })),
    recentPagination: doc.add(new FakeElement({ dashboardRecentPagination: '' })),
    recentPrevious: doc.add(new FakeElement({ dashboardRecentPrev: '' })),
    recentNext: doc.add(new FakeElement({ dashboardRecentNext: '' })),
    recentPage: doc.add(new FakeElement({ dashboardRecentPage: '' })),
  }
  Object.assign(elements.root, { closest: () => ({ hidden: true }) })

  const netPaise = options.netPaise ?? 150000
  const summary = async (filters?: {
    fromDate?: string | null
    toDate?: string | null
  }): Promise<ReportSummary> => {
    options.summaryCalls?.push(filters ?? {})
    return {
      ...emptyReportSummary(),
      totalPaise: 500000,
      receiptCount: 2,
      averagePaise: 250000,
      cancelledCount: 1,
      incomePaise: 350000,
      expensePaise: 200000,
      netPaise,
      receivablePaise: 75000,
      payablePaise: 25000,
      byMonthIncome: options.monthly ?? [],
      byMonthExpense: options.monthlyExpense ?? [],
    }
  }

  const list = async (filters?: ReceiptListOptions) =>
    options.list
      ? options.list(filters)
      : { items: [receipt], total: 1, limit: 8, offset: 0 }

  const controller = createDashboard(doc as unknown as Document, {
    summary,
    list,
    debounceMs: 0,
  })

  return { controller, elements }
}

async function settle() {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

describe('dashboard', () => {
  it('renders financial totals and the recent receipt direction', async () => {
    const { controller, elements } = createFixture()

    await controller.refresh()

    expect(elements.income.textContent).toBe(formatCurrency(350000))
    expect(elements.expense.textContent).toBe(formatCurrency(200000))
    expect(elements.net.textContent).toBe(formatCurrency(150000))
    expect(elements.net.className).toContain('stat-value-success')
    expect(elements.receivable.textContent).toBe(formatCurrency(75000))
    expect(elements.payable.textContent).toBe(formatCurrency(25000))
    expect(elements.status.textContent).toBe('Dashboard up to date.')

    const row = elements.recent.children[0]
    expect(row?.children).toHaveLength(8)
    expect(row?.children[2]?.dataset.label).toBe('Direction')
    expect(row?.children[2]?.textContent).toBe('Money Paid')
    expect(row?.children[7]?.dataset.label).toBe('Actions')

    controller.destroy()
  })

  it('marks a negative net balance as danger', async () => {
    const { controller, elements } = createFixture({ netPaise: -50000 })

    await controller.refresh()

    expect(elements.net.textContent).toBe(formatCurrency(-50000))
    expect(elements.net.className).toContain('stat-value-danger')

    controller.destroy()
  })

  it('renders a grouped monthly cashflow chart', async () => {
    const { controller, elements } = createFixture({
      monthly: [
        { key: '2026-11', label: '2026-11', count: 1, totalPaise: 100000 },
        { key: '2026-12', label: '2026-12', count: 2, totalPaise: 120000 },
      ],
      monthlyExpense: [
        { key: '2026-11', label: '2026-11', count: 1, totalPaise: 40000 },
      ],
    })

    await controller.refresh()

    expect(elements.chart.children).toHaveLength(2)
    expect(elements.chartEmpty.hidden).toBe(true)
    expect(elements.chart.children[0]?.children).toHaveLength(2)

    controller.destroy()
  })

  it('shows an empty chart message when there is no cashflow', async () => {
    const { controller, elements } = createFixture()

    await controller.refresh()

    expect(elements.chart.children).toHaveLength(0)
    expect(elements.chartEmpty.hidden).toBe(false)

    controller.destroy()
  })

  it('paginates and filters the recent activity list', async () => {
    const calls: ReceiptListOptions[] = []
    const { controller, elements } = createFixture({
      list: (filters) => {
        calls.push(filters ?? {})
        const offset = filters?.offset ?? 0
        const remaining = Math.max(0, 20 - offset)

        return {
          items: Array.from({ length: Math.min(8, remaining) }, () => receipt),
          total: 20,
          limit: 8,
          offset,
        }
      },
    })

    await controller.refresh()

    expect(elements.recentPage?.textContent).toBe('Page 1 of 3')
    expect(elements.recentPrevious?.disabled).toBe(true)

    elements.recentNext?.dispatch('click')
    await settle()

    expect(calls.at(-1)?.offset).toBe(8)
    expect(elements.recentPage?.textContent).toBe('Page 2 of 3')

    elements.recentDirection!.value = 'paid'
    elements.recentDirection!.dispatch('change')
    await settle()

    expect(calls.at(-1)?.direction).toBe('paid')
    expect(calls.at(-1)?.offset).toBe(0)

    elements.recentClear?.dispatch('click')
    await settle()

    expect(calls.at(-1)?.direction).toBeNull()
    expect(elements.recentDirection?.value).toBe('')

    controller.destroy()
  })

  it('passes the selected date range to the summary', async () => {
    const summaryCalls: Array<{ fromDate?: string | null; toDate?: string | null }> = []
    const { controller, elements } = createFixture({ summaryCalls })

    await controller.refresh()
    summaryCalls.length = 0

    elements.from!.value = '2026-12-01'
    elements.to!.value = '2026-12-31'
    elements.apply?.dispatch('click')
    await settle()

    const filtered = summaryCalls.find((call) => call.fromDate === '2026-12-01')
    expect(filtered?.toDate).toBe('2026-12-31')
    expect(elements.range?.textContent).toContain('Showing')
    expect(elements.range?.textContent).toContain('Dec 2026')

    controller.destroy()
  })
})
