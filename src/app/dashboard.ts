import type {
  ListResult,
  ReceiptListOptions,
  ReceiptSummary,
} from '../db/types.ts'
import {
  RECEIPT_DIRECTION_LABELS,
  type ReceiptDirection,
} from '../domain/receipt-direction.ts'
import {
  RECEIPT_STATUS_LABELS,
  type ReceiptStatus,
} from '../domain/receipt-status.ts'
import {
  normalizeFilters,
  rangeForPreset,
  type ReportBreakdownRow,
  type ReportFilters,
  type ReportPreset,
  type ReportSummary,
} from '../domain/reports.ts'
import type { ReceiptLoader } from '../services/receipts.ts'
import * as receiptService from '../services/receipts.ts'
import * as reportService from '../services/reports.ts'
import { formatCurrency, formatDate, formatLabel } from '../utils/format.ts'

import { statusVariant } from './receipts.ts'

const RECENT_PAGE_SIZE = 8
const DEFAULT_DEBOUNCE_MS = 200

export interface DashboardDeps {
  summary?: typeof reportService.getReportSummary
  list?: ReceiptLoader
  debounceMs?: number
}

export interface DashboardController {
  refresh(): Promise<void>
  destroy(): void
}

interface DashboardElements {
  root: HTMLElement
  todayTotal: HTMLElement
  todayCount: HTMLElement
  monthTotal: HTMLElement
  monthCount: HTMLElement
  yearTotal: HTMLElement
  yearCount: HTMLElement
  allTotal: HTMLElement
  allCount: HTMLElement
  average: HTMLElement
  cancelled: HTMLElement
  income: HTMLElement
  expense: HTMLElement
  net: HTMLElement
  receivable: HTMLElement
  payable: HTMLElement
  recent: HTMLTableSectionElement
  recentEmpty: HTMLElement
  recentTable: HTMLElement
  error: HTMLElement
  errorMessage: HTMLElement
  retry: HTMLButtonElement
  newReceipt: HTMLButtonElement | null
  status: HTMLElement
  financialHint: HTMLElement | null
  range: HTMLElement | null
  preset: HTMLSelectElement | null
  from: HTMLInputElement | null
  to: HTMLInputElement | null
  apply: HTMLButtonElement | null
  clear: HTMLButtonElement | null
  chart: HTMLElement | null
  chartEmpty: HTMLElement | null
  recentSearch: HTMLInputElement | null
  recentDirection: HTMLSelectElement | null
  recentStatus: HTMLSelectElement | null
  recentClear: HTMLButtonElement | null
  recentStatusLine: HTMLElement | null
  recentPagination: HTMLElement | null
  recentPrevious: HTMLButtonElement | null
  recentNext: HTMLButtonElement | null
  recentPage: HTMLElement | null
}

interface RecentState {
  search: string
  direction: ReceiptDirection | null
  status: ReceiptStatus | null
  offset: number
}

interface Cashflow {
  income: ReportBreakdownRow[]
  expense: ReportBreakdownRow[]
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The dashboard could not be loaded.'
}

function queryElements(doc: Document): DashboardElements {
  return {
    root: doc.querySelector<HTMLElement>('[data-dashboard]')!,
    todayTotal: doc.querySelector<HTMLElement>('[data-dashboard-today-total]')!,
    todayCount: doc.querySelector<HTMLElement>('[data-dashboard-today-count]')!,
    monthTotal: doc.querySelector<HTMLElement>('[data-dashboard-month-total]')!,
    monthCount: doc.querySelector<HTMLElement>('[data-dashboard-month-count]')!,
    yearTotal: doc.querySelector<HTMLElement>('[data-dashboard-year-total]')!,
    yearCount: doc.querySelector<HTMLElement>('[data-dashboard-year-count]')!,
    allTotal: doc.querySelector<HTMLElement>('[data-dashboard-all-total]')!,
    allCount: doc.querySelector<HTMLElement>('[data-dashboard-all-count]')!,
    average: doc.querySelector<HTMLElement>('[data-dashboard-average]')!,
    cancelled: doc.querySelector<HTMLElement>('[data-dashboard-cancelled]')!,
    income: doc.querySelector<HTMLElement>('[data-dashboard-income]')!,
    expense: doc.querySelector<HTMLElement>('[data-dashboard-expense]')!,
    net: doc.querySelector<HTMLElement>('[data-dashboard-net]')!,
    receivable: doc.querySelector<HTMLElement>('[data-dashboard-receivable]')!,
    payable: doc.querySelector<HTMLElement>('[data-dashboard-payable]')!,
    recent: doc.querySelector<HTMLTableSectionElement>('[data-dashboard-recent]')!,
    recentEmpty: doc.querySelector<HTMLElement>('[data-dashboard-recent-empty]')!,
    recentTable: doc.querySelector<HTMLElement>('[data-dashboard-recent-table]')!,
    error: doc.querySelector<HTMLElement>('[data-dashboard-error-panel]')!,
    errorMessage: doc.querySelector<HTMLElement>('[data-dashboard-error-message]')!,
    retry: doc.querySelector<HTMLButtonElement>('[data-dashboard-retry]')!,
    newReceipt: doc.querySelector<HTMLButtonElement>('[data-dashboard-new]'),
    status: doc.querySelector<HTMLElement>('[data-dashboard-status]')!,
    financialHint: doc.querySelector<HTMLElement>('[data-dashboard-financial-hint]'),
    range: doc.querySelector<HTMLElement>('[data-dashboard-range]'),
    preset: doc.querySelector<HTMLSelectElement>('[data-dashboard-preset]'),
    from: doc.querySelector<HTMLInputElement>('[data-dashboard-from]'),
    to: doc.querySelector<HTMLInputElement>('[data-dashboard-to]'),
    apply: doc.querySelector<HTMLButtonElement>('[data-dashboard-apply]'),
    clear: doc.querySelector<HTMLButtonElement>('[data-dashboard-clear]'),
    chart: doc.querySelector<HTMLElement>('[data-dashboard-chart]'),
    chartEmpty: doc.querySelector<HTMLElement>('[data-dashboard-chart-empty]'),
    recentSearch: doc.querySelector<HTMLInputElement>('[data-dashboard-recent-search]'),
    recentDirection: doc.querySelector<HTMLSelectElement>('[data-dashboard-recent-direction]'),
    recentStatus: doc.querySelector<HTMLSelectElement>('[data-dashboard-recent-status]'),
    recentClear: doc.querySelector<HTMLButtonElement>('[data-dashboard-recent-clear]'),
    recentStatusLine: doc.querySelector<HTMLElement>('[data-dashboard-recent-list-status]'),
    recentPagination: doc.querySelector<HTMLElement>('[data-dashboard-recent-pagination]'),
    recentPrevious: doc.querySelector<HTMLButtonElement>('[data-dashboard-recent-prev]'),
    recentNext: doc.querySelector<HTMLButtonElement>('[data-dashboard-recent-next]'),
    recentPage: doc.querySelector<HTMLElement>('[data-dashboard-recent-page]'),
  }
}

function formatMonthLabel(key: string): string {
  const [year, month] = key.split('-')

  if (!year || !month) {
    return key
  }

  const date = new Date(Number(year), Number(month) - 1, 1)

  if (Number.isNaN(date.getTime())) {
    return key
  }

  return new Intl.DateTimeFormat('en-GB', {
    month: 'short',
    year: '2-digit',
  }).format(date)
}

function describeRange(filters: ReportFilters): string {
  if (filters.fromDate && filters.toDate) {
    return `${formatDate(filters.fromDate)} to ${formatDate(filters.toDate)}`
  }

  if (filters.fromDate) {
    return `from ${formatDate(filters.fromDate)}`
  }

  if (filters.toDate) {
    return `up to ${formatDate(filters.toDate)}`
  }

  return 'all dates'
}

function summarizeCashflow(items: ReceiptSummary[]): Cashflow {
  const income = new Map<string, ReportBreakdownRow>()
  const expense = new Map<string, ReportBreakdownRow>()

  for (const receipt of items) {
    if (receipt.status === 'cancelled') {
      continue
    }

    const amount = receipt.paidPaise > 0 ? receipt.paidPaise : 0

    if (amount <= 0) {
      continue
    }

    const key = receipt.receiptDate.slice(0, 7)
    const bucket = receipt.direction === 'received' ? income : expense
    const existing = bucket.get(key)

    if (existing) {
      existing.count += 1
      existing.totalPaise += amount
    } else {
      bucket.set(key, { key, label: key, count: 1, totalPaise: amount })
    }
  }

  const sort = (map: Map<string, ReportBreakdownRow>) =>
    [...map.values()].sort((left, right) => left.key.localeCompare(right.key))

  return { income: sort(income), expense: sort(expense) }
}

export function createDashboard(
  doc: Document,
  deps: DashboardDeps = {},
): DashboardController {
  const elements = queryElements(doc)
  const summary = deps.summary ?? reportService.getReportSummary
  const list = deps.list ?? receiptService.listReceipts
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS
  const view = doc.defaultView
  let filters: ReportFilters = normalizeFilters({})
  let recent: RecentState = { search: '', direction: null, status: null, offset: 0 }
  let summaryRequestId = 0
  let recentRequestId = 0
  let destroyed = false
  let searchTimer: ReturnType<typeof setTimeout> | undefined

  function setStat(
    total: HTMLElement,
    count: HTMLElement,
    value: ReportSummary,
  ) {
    total.textContent = formatCurrency(value.totalPaise)
    count.textContent = `${value.receiptCount} transaction${value.receiptCount === 1 ? '' : 's'}`
  }

  function netClass(paise: number): string {
    if (paise > 0) {
      return 'stat-value stat-value-success'
    }

    if (paise < 0) {
      return 'stat-value stat-value-danger'
    }

    return 'stat-value'
  }

  function navigate(hash: string) {
    if (view) {
      view.location.hash = hash
    }
  }

  function openReceipt(id: string) {
    if (view) {
      view.location.hash = '#/transactions'

      if (typeof view.dispatchEvent === 'function') {
        view.dispatchEvent(
          new CustomEvent('paynote:open-receipt', { detail: id }),
        )
      }
    }
  }

  function renderRecent(items: ReceiptSummary[], total: number) {
    elements.recent.replaceChildren()

    if (items.length === 0) {
      elements.recentTable.hidden = true
      elements.recentEmpty.hidden = false
    } else {
      elements.recentTable.hidden = false
      elements.recentEmpty.hidden = true
    }

    for (const receipt of items) {
      const row = doc.createElement('tr')

      const number = doc.createElement('td')
      number.className = 'table-cell-primary'
      number.dataset.label = 'Number'
      number.textContent = receipt.receiptNumber

      const date = doc.createElement('td')
      date.className = 'table-cell-muted'
      date.dataset.label = 'Date'
      date.textContent = formatDate(receipt.receiptDate)

      const direction = doc.createElement('td')
      direction.className = `table-cell-muted dashboard-direction-${receipt.direction}`
      direction.dataset.label = 'Direction'
      direction.textContent = RECEIPT_DIRECTION_LABELS[receipt.direction]

      const customer = doc.createElement('td')
      customer.className = 'table-cell-muted'
      customer.dataset.label = 'Contact'
      customer.textContent = receipt.customerName ?? '—'

      const type = doc.createElement('td')
      type.className = 'table-cell-muted'
      type.dataset.label = 'Category'
      type.textContent = formatLabel(receipt.receiptType)

      const amount = doc.createElement('td')
      amount.dataset.label = 'Amount'
      amount.textContent = formatCurrency(receipt.amountPaise)

      const status = doc.createElement('td')
      status.dataset.label = 'Status'
      const badge = doc.createElement('span')
      badge.className = `badge badge-${statusVariant(receipt.status)}`
      badge.textContent = RECEIPT_STATUS_LABELS[receipt.status]
      status.append(badge)

      const actions = doc.createElement('td')
      actions.className = 'table-cell-actions'
      actions.dataset.label = 'Actions'
      const open = doc.createElement('button')
      open.type = 'button'
      open.className = 'button button-small button-secondary'
      open.textContent = 'Open'
      open.addEventListener('click', () => openReceipt(receipt.id))
      actions.append(open)

      row.append(number, date, direction, customer, type, amount, status, actions)
      elements.recent.append(row)
    }

    const totalPages = Math.max(1, Math.ceil(total / RECENT_PAGE_SIZE))
    const currentPage = Math.min(
      Math.floor(recent.offset / RECENT_PAGE_SIZE) + 1,
      totalPages,
    )

    if (elements.recentPagination) {
      elements.recentPagination.hidden = total <= RECENT_PAGE_SIZE
    }

    if (elements.recentPrevious) {
      elements.recentPrevious.disabled = currentPage <= 1
    }

    if (elements.recentNext) {
      elements.recentNext.disabled = currentPage >= totalPages
    }

    if (elements.recentPage) {
      elements.recentPage.textContent = `Page ${currentPage} of ${totalPages}`
    }

    if (elements.recentStatusLine) {
      if (total === 0) {
        elements.recentStatusLine.textContent = hasRecentFilters()
          ? 'No transactions match the current filters.'
          : 'No transactions yet.'
      } else {
        const start = recent.offset + 1
        const end = recent.offset + items.length
        elements.recentStatusLine.textContent =
          `Showing ${start}-${end} of ${total} transaction${total === 1 ? '' : 's'}.`
      }
    }
  }

  function renderChart(cashflow: Cashflow) {
    const chart = elements.chart

    if (!chart) {
      return
    }

    chart.replaceChildren()
    const income = new Map(
      cashflow.income.map((row) => [row.key, row.totalPaise]),
    )
    const expense = new Map(
      cashflow.expense.map((row) => [row.key, row.totalPaise]),
    )
    const keys = [...new Set([...income.keys(), ...expense.keys()])]
      .sort()
      .slice(-12)

    if (elements.chartEmpty) {
      elements.chartEmpty.hidden = keys.length > 0
    }

    if (keys.length === 0) {
      return
    }

    const max = Math.max(
      1,
      ...keys.flatMap((key) => [income.get(key) ?? 0, expense.get(key) ?? 0]),
    )

    for (const key of keys) {
      const incomePaise = income.get(key) ?? 0
      const expensePaise = expense.get(key) ?? 0
      const column = doc.createElement('div')
      column.className = 'chart-row dashboard-chart-col'
      column.setAttribute(
        'aria-label',
        `${formatMonthLabel(key)}: income ${formatCurrency(incomePaise)}, expense ${formatCurrency(expensePaise)}`,
      )

      const bars = doc.createElement('div')
      bars.className = 'chart-bars dashboard-chart-bars'

      for (const [kind, amount] of [
        ['income', incomePaise],
        ['expense', expensePaise],
      ] as const) {
        const bar = doc.createElement('span')
        bar.className = `chart-series-bar chart-series-${kind} dashboard-chart-bar dashboard-chart-bar-${kind}`
        bar.setAttribute('title', `${formatMonthLabel(key)} ${kind}: ${formatCurrency(amount)}`)
        const fill = doc.createElement('span')
        fill.className = 'chart-series-fill dashboard-chart-bar-fill'
        const percent = Math.max(
          amount > 0 ? 4 : 0,
          Math.round((amount / max) * 100),
        )

        if (fill.style) {
          fill.style.height = `${percent}%`
        }

        bar.append(fill)
        bars.append(bar)
      }

      const label = doc.createElement('span')
      label.className = 'chart-label dashboard-chart-label'
      label.textContent = formatMonthLabel(key)

      column.append(bars, label)
      chart.append(column)
    }
  }

  function renderSummary(value: ReportSummary, cashflow: Cashflow) {
    elements.income.textContent = formatCurrency(value.incomePaise)
    elements.expense.textContent = formatCurrency(value.expensePaise)
    elements.net.textContent = formatCurrency(value.netPaise)
    elements.net.className = netClass(value.netPaise)
    elements.receivable.textContent = formatCurrency(value.receivablePaise)
    elements.payable.textContent = formatCurrency(value.payablePaise)

    if (elements.financialHint) {
      elements.financialHint.textContent =
        `Payments received and made, plus open balances for ${describeRange(filters)}.`
    }

    if (elements.range) {
      elements.range.textContent = `Showing ${describeRange(filters)}.`
    }

    renderChart(cashflow)
  }

  async function resolveCashflow(value: ReportSummary): Promise<Cashflow> {
    if (value.byMonthIncome !== undefined || value.byMonthExpense !== undefined) {
      return {
        income: value.byMonthIncome ?? [],
        expense: value.byMonthExpense ?? [],
      }
    }

    try {
      const result = await list({
        fromDate: filters.fromDate,
        toDate: filters.toDate,
        limit: 500,
        offset: 0,
      })

      return summarizeCashflow(result.items)
    } catch {
      return { income: [], expense: [] }
    }
  }

  async function refreshSummary(): Promise<void> {
    const current = ++summaryRequestId
    elements.error.hidden = true
    elements.status.textContent = 'Loading dashboard…'
    elements.root.setAttribute('aria-busy', 'true')

    try {
      const [rangeSummary, today, month, year, all] = await Promise.all([
        summary(filters),
        summary(rangeForPreset('today')),
        summary(rangeForPreset('month')),
        summary(rangeForPreset('year')),
        summary(),
      ])

      if (destroyed || current !== summaryRequestId) {
        return
      }

      const cashflow = await resolveCashflow(rangeSummary)

      if (destroyed || current !== summaryRequestId) {
        return
      }

      renderSummary(rangeSummary, cashflow)
      setStat(elements.todayTotal, elements.todayCount, today)
      setStat(elements.monthTotal, elements.monthCount, month)
      setStat(elements.yearTotal, elements.yearCount, year)
      setStat(elements.allTotal, elements.allCount, all)
      elements.average.textContent = formatCurrency(rangeSummary.averagePaise)
      elements.cancelled.textContent = String(rangeSummary.cancelledCount)
      elements.status.textContent = rangeSummary.receiptCount === 0
        ? 'No active transactions yet. Create your first transaction to populate the dashboard.'
        : 'Dashboard up to date.'
    } catch (error) {
      if (destroyed || current !== summaryRequestId) {
        return
      }

      elements.error.hidden = false
      elements.errorMessage.textContent = errorMessage(error)
      elements.status.textContent = 'Dashboard could not be loaded.'
    } finally {
      if (!destroyed && current === summaryRequestId) {
        elements.root.removeAttribute('aria-busy')
      }
    }
  }

  function hasRecentFilters(): boolean {
    return Boolean(recent.search || recent.direction || recent.status)
  }

  function recentOptions(): ReceiptListOptions {
    return {
      search: recent.search || null,
      direction: recent.direction,
      status: recent.status,
      limit: RECENT_PAGE_SIZE,
      offset: recent.offset,
    }
  }

  async function refreshRecent(): Promise<void> {
    const current = ++recentRequestId

    try {
      const result: ListResult<ReceiptSummary> = await list(recentOptions())

      if (destroyed || current !== recentRequestId) {
        return
      }

      if (result.items.length === 0 && result.total > 0 && recent.offset > 0) {
        recent.offset = Math.max(
          0,
          Math.floor((result.total - 1) / RECENT_PAGE_SIZE) * RECENT_PAGE_SIZE,
        )
        await refreshRecent()
        return
      }

      renderRecent(result.items, result.total)
    } catch (error) {
      if (destroyed || current !== recentRequestId) {
        return
      }

      elements.recent.replaceChildren()
      elements.recentTable.hidden = true
      elements.recentEmpty.hidden = true
      if (elements.recentPagination) {
        elements.recentPagination.hidden = true
      }
      if (elements.recentStatusLine) {
        elements.recentStatusLine.textContent =
          error instanceof Error ? error.message : 'Recent activity could not be loaded.'
      }
    }
  }

  async function refresh(): Promise<void> {
    await Promise.all([refreshSummary(), refreshRecent()])
  }

  function readFilters(): ReportFilters {
    return normalizeFilters({
      fromDate: elements.from?.value || null,
      toDate: elements.to?.value || null,
    })
  }

  function applyPreset(preset: ReportPreset) {
    if (preset === 'custom') {
      return
    }

    const range = rangeForPreset(preset)

    if (elements.from) {
      elements.from.value = range.fromDate ?? ''
    }

    if (elements.to) {
      elements.to.value = range.toDate ?? ''
    }
  }

  function handlePresetChange() {
    const preset = (elements.preset?.value ?? 'all') as ReportPreset
    applyPreset(preset)
    void updateFilters()
  }

  function handleDateChange() {
    if (elements.preset) {
      elements.preset.value = 'custom'
    }
    void updateFilters()
  }

  function handleApply() {
    if (elements.preset) {
      elements.preset.value = 'custom'
    }
    void updateFilters()
  }

  function handleClear() {
    if (elements.preset) {
      elements.preset.value = 'all'
    }
    if (elements.from) {
      elements.from.value = ''
    }
    if (elements.to) {
      elements.to.value = ''
    }
    void updateFilters()
  }

  async function updateFilters() {
    try {
      filters = readFilters()
    } catch (error) {
      elements.error.hidden = false
      elements.errorMessage.textContent = errorMessage(error)
      elements.status.textContent = 'Dashboard could not be loaded.'
      return
    }

    await refreshSummary()
  }

  function resetRecentFilters() {
    recent = { search: '', direction: null, status: null, offset: 0 }
    if (elements.recentSearch) {
      elements.recentSearch.value = ''
    }
    if (elements.recentDirection) {
      elements.recentDirection.value = ''
    }
    if (elements.recentStatus) {
      elements.recentStatus.value = ''
    }
  }

  function handleRecentSearch() {
    recent.search = elements.recentSearch?.value.trim() ?? ''
    recent.offset = 0

    if (searchTimer !== undefined) {
      clearTimeout(searchTimer)
    }

    searchTimer = setTimeout(() => {
      searchTimer = undefined
      void refreshRecent()
    }, debounceMs)
  }

  function handleRecentFilterChange() {
    const direction = elements.recentDirection?.value
    recent.direction =
      direction === 'received' || direction === 'paid' ? direction : null
    const status = elements.recentStatus?.value
    recent.status = status ? (status as ReceiptStatus) : null
    recent.offset = 0
    void refreshRecent()
  }

  function handleRecentClear() {
    resetRecentFilters()
    void refreshRecent()
  }

  function handleRecentPrevious() {
    recent.offset = Math.max(0, recent.offset - RECENT_PAGE_SIZE)
    void refreshRecent()
  }

  function handleRecentNext() {
    recent.offset += RECENT_PAGE_SIZE
    void refreshRecent()
  }

  elements.retry.addEventListener('click', () => {
    void refresh()
  })
  elements.newReceipt?.addEventListener('click', () => {
    navigate('#/transactions/new')
  })

  elements.preset?.addEventListener('change', handlePresetChange)
  elements.from?.addEventListener('change', handleDateChange)
  elements.to?.addEventListener('change', handleDateChange)
  elements.apply?.addEventListener('click', handleApply)
  elements.clear?.addEventListener('click', handleClear)

  elements.recentSearch?.addEventListener('input', handleRecentSearch)
  elements.recentDirection?.addEventListener('change', handleRecentFilterChange)
  elements.recentStatus?.addEventListener('change', handleRecentFilterChange)
  elements.recentClear?.addEventListener('click', handleRecentClear)
  elements.recentPrevious?.addEventListener('click', handleRecentPrevious)
  elements.recentNext?.addEventListener('click', handleRecentNext)

  function onRouteChange() {
    const path = (view?.location.hash ?? '').replace(/^#/, '').split('?')[0]

    if (path === '/' || path === '') {
      void refresh()
    }
  }

  function onProfileChanged() {
    void refresh()
  }

  view?.addEventListener('hashchange', onRouteChange)
  view?.addEventListener('paynote:data-changed', onRouteChange)
  view?.addEventListener('paynote:profile-changed', onProfileChanged)

  const page = elements.root.closest<HTMLElement>('[data-route]')

  if (page?.hidden !== true) {
    applyPreset('all')
    void refresh()
  }

  return {
    refresh,
    destroy() {
      destroyed = true
      summaryRequestId += 1
      recentRequestId += 1

      if (searchTimer !== undefined) {
        clearTimeout(searchTimer)
        searchTimer = undefined
      }

      view?.removeEventListener('hashchange', onRouteChange)
      view?.removeEventListener('paynote:data-changed', onRouteChange)
      view?.removeEventListener('paynote:profile-changed', onProfileChanged)
    },
  }
}
