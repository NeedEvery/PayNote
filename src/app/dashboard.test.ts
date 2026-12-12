import { describe, expect, it } from '@guchho/test'

import type { ReceiptSummary } from '../db/types.ts'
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

function createFixture(netPaise = 150000) {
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
  }
  Object.assign(elements.root, { closest: () => ({ hidden: true }) })

  const summary = async (): Promise<ReportSummary> => ({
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
  })

  const list = async () => ({
    items: [receipt],
    total: 1,
    limit: 6,
    offset: 0,
  })

  const controller = createDashboard(doc as unknown as Document, {
    summary,
    list,
  })

  return { controller, elements }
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
    expect(row?.children).toHaveLength(7)
    expect(row?.children[2]?.dataset.label).toBe('Direction')
    expect(row?.children[2]?.textContent).toBe('Money Paid')

    controller.destroy()
  })

  it('marks a negative net balance as danger', async () => {
    const { controller, elements } = createFixture(-50000)

    await controller.refresh()

    expect(elements.net.textContent).toBe(formatCurrency(-50000))
    expect(elements.net.className).toContain('stat-value-danger')

    controller.destroy()
  })
})
