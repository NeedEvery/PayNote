import type {
  ListResult,
  UtilityBill,
  UtilityBillInput,
  UtilityBillKind,
  UtilityMeter,
  UtilityMeterInput,
  UtilityOverview,
  UtilityPayment,
  UtilityPaymentInput,
  UtilityReading,
  UtilityReadingInput,
  UtilityType,
} from '../db/types.ts'
import {
  UTILITY_BILL_KINDS,
  UTILITY_BILL_STATUSES,
  UTILITY_METER_STATUSES,
  UTILITY_METER_TYPES,
  UTILITY_TYPES,
  billKindLabel,
  billStatusLabel,
  computeBillTotal,
  formatUnits,
  meterStatusLabel,
  meterTypeLabel,
  utilityTypeLabel,
} from '../domain/utilities.ts'
import { getDatabaseClient } from '../services/database.ts'
import type { Customer } from '../db/types.ts'
import type { Property } from '../db/types.ts'
import * as utilityService from '../services/utilities.ts'
import { listCustomers } from '../services/customers.ts'
import { listProperties } from '../services/properties.ts'
import { downloadTextFile, timestampedFilename, toCsv } from '../utils/csv.ts'
import { formatCurrency, formatDate } from '../utils/format.ts'

import {
  UTILITY_ROUTES,
  billKindOptions,
  billSortOptions,
  billStatusOptions,
  dateSortOptions,
  emptyHtml,
  escapeHtml,
  meterStatusOptions,
  meterTypeOptions,
  option,
  optionList,
  sortOptions,
  utilityTypeOptions,
  viewForPath,
  type UtilitiesView,
} from './utilities-shell.ts'

const PAGE_SIZE = 25

type FormKind = 'meter' | 'reading' | 'bill' | 'payment' | null
type Tab = UtilityBillKind

interface Filters {
  search: string
  propertyId: string
  utilityType: string
  status: string
  meterId: string
  billKind: string
  startDate: string
  endDate: string
  sort: string
  offset: number
}

interface UtilityRefs {
  properties: Property[]
  customers: Customer[]
  accounts: Array<{ id: string; name: string }>
  meters: UtilityMeter[]
  readings: UtilityReading[]
  bills: UtilityBill[]
  payments: UtilityPayment[]
  overview: UtilityOverview
}

export interface UtilitiesPageDeps {
  listMeters?: typeof utilityService.listUtilityMeters
  getMeter?: typeof utilityService.getUtilityMeter
  createMeter?: typeof utilityService.createUtilityMeter
  updateMeter?: typeof utilityService.updateUtilityMeter
  deleteMeter?: typeof utilityService.deleteUtilityMeter
  listReadings?: typeof utilityService.listUtilityReadings
  getReading?: typeof utilityService.getUtilityReading
  createReading?: typeof utilityService.createUtilityReading
  updateReading?: typeof utilityService.updateUtilityReading
  deleteReading?: typeof utilityService.deleteUtilityReading
  listBills?: typeof utilityService.listUtilityBills
  getBill?: typeof utilityService.getUtilityBill
  createBill?: typeof utilityService.createUtilityBill
  updateBill?: typeof utilityService.updateUtilityBill
  deleteBill?: typeof utilityService.deleteUtilityBill
  listPayments?: typeof utilityService.listUtilityPayments
  addPayment?: typeof utilityService.addUtilityPayment
  overview?: typeof utilityService.getUtilityOverview
  listProperties?: typeof listProperties
  listCustomers?: typeof listCustomers
  listAccounts?: () => Promise<ListResult<{ id: string; name: string }>>
}

export interface UtilitiesPageController {
  refresh(): Promise<void>
  destroy(): void
}

interface SectionElements {
  section: HTMLElement
  view: UtilitiesView
  notice: HTMLElement
  content: HTMLElement
}

function initialFilters(): Filters {
  return {
    search: '',
    propertyId: '',
    utilityType: '',
    status: '',
    meterId: '',
    billKind: '',
    startDate: '',
    endDate: '',
    sort: '',
    offset: 0,
  }
}

function emptyRefs(): UtilityRefs {
  return {
    properties: [],
    customers: [],
    accounts: [],
    meters: [],
    readings: [],
    bills: [],
    payments: [],
    overview: {
      activeMeters: 0,
      totalConsumption: 0,
      supplierBillsCount: 0,
      supplierBillsTotalPaise: 0,
      supplierPaidPaise: 0,
      supplierOutstandingPaise: 0,
      tenantBillsCount: 0,
      tenantBillsTotalPaise: 0,
      tenantCollectedPaise: 0,
      tenantOutstandingPaise: 0,
      recentReadings: [],
      recentBills: [],
      recentPayments: [],
      consumptionByType: [],
    },
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The utility records could not be loaded.'
}

function text(value: unknown): string | null {
  const result = String(value ?? '').trim()
  return result ? result : null
}

function number(value: unknown): number {
  const result = Number(value)
  return Number.isFinite(result) ? result : 0
}

function paise(value: unknown): number {
  return Math.round(number(value) * 100)
}

function rupees(value: number | null | undefined): string {
  return ((value ?? 0) / 100).toFixed(2)
}

function enumValue<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  const result = String(value ?? '') as T
  return allowed.includes(result) ? result : fallback
}

function todayIso(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function statusBadge(value: string): string {
  const className = value === 'paid' || value === 'active'
    ? 'badge-success'
    : value === 'draft' || value === 'void' || value === 'archived'
      ? 'badge-neutral'
      : value === 'partial'
        ? 'badge-brand'
        : 'badge-danger'
  return `<span class="badge ${className}">${escapeHtml(value)}</span>`
}

function field(label: string, control: string, hint?: string, className = ''): string {
  return `<label class="field${className ? ` ${className}` : ''}"><span class="field-label">${escapeHtml(label)}</span>${control}${hint ? `<span class="field-hint">${escapeHtml(hint)}</span>` : ''}</label>`
}

function input(name: string, value: unknown, type = 'text', extra = ''): string {
  return `<input class="input" type="${escapeHtml(type)}" name="${escapeHtml(name)}" value="${escapeHtml(value ?? '')}" ${extra}>`
}

function textarea(name: string, value: unknown): string {
  return `<textarea class="input" name="${escapeHtml(name)}" rows="2">${escapeHtml(value ?? '')}</textarea>`
}

function meterUtilityLabel(meter: UtilityMeter): string {
  return utilityTypeLabel(meter.utilityType, meter.customUtilityLabel)
}

function billParty(bill: UtilityBill): string {
  return bill.supplierName ?? bill.customerName ?? '—'
}

function billPeriod(bill: UtilityBill): string {
  if (!bill.billingPeriodStart && !bill.billingPeriodEnd) return '—'
  return `${bill.billingPeriodStart ?? '—'} to ${bill.billingPeriodEnd ?? '—'}`
}

function billToInput(bill: UtilityBill, status: UtilityBill['status'] = bill.status): UtilityBillInput {
  return {
    billKind: bill.billKind,
    supplierName: bill.supplierName,
    customerId: bill.customerId,
    propertyId: bill.propertyId,
    meterId: bill.meterId,
    utilityType: bill.utilityType,
    billingPeriodStart: bill.billingPeriodStart,
    billingPeriodEnd: bill.billingPeriodEnd,
    billDate: bill.billDate,
    dueDate: bill.dueDate,
    previousReading: bill.previousReading,
    currentReading: bill.currentReading,
    consumption: bill.consumption,
    unit: bill.unit,
    unitRatePaise: bill.unitRatePaise,
    fixedChargesPaise: bill.fixedChargesPaise,
    additionalChargesPaise: bill.additionalChargesPaise,
    taxPaise: bill.taxPaise,
    adjustmentsPaise: bill.adjustmentsPaise,
    totalPaise: bill.totalPaise,
    status,
    notes: bill.notes,
  }
}

function billPreview(total: number): string {
  return `<div class="utility-detail-row" data-utilities-bill-preview>
    <strong>Bill preview</strong>
    <dl class="info-row">
      <dt>Calculated total</dt>
      <dd data-utilities-preview-total>${escapeHtml(formatCurrency(total))}</dd>
      <dt>Amounts checked</dt>
      <dd>The server validates readings, totals, and outstanding amounts when saving.</dd>
    </dl>
  </div>`
}

function table(headers: string[], rows: string[], emptyTitle: string, emptyMessage: string): string {
  if (!rows.length) return emptyHtml(emptyTitle, emptyMessage)
  return `<div class="table-wrap utility-table" data-mobile-table><table class="table"><thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
}

function summaryCard(label: string, value: string, detail: string): string {
  return `<div class="utility-summary-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(detail)}</small></div>`
}

function sectionHeading(title: string, description: string): string {
  return `<div class="utility-section-heading"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p></div>`
}

function panel(title: string, description: string, content: string): string {
  return `<section class="card utility-panel"><div class="card-header"><div><h2 class="card-title">${escapeHtml(title)}</h2><p class="card-description">${escapeHtml(description)}</p></div></div><div class="card-content">${content}</div></section>`
}

export function createUtilitiesPage(
  doc: Document,
  deps: UtilitiesPageDeps = {},
): UtilitiesPageController {
  const view = doc.defaultView ?? window
  const sections = [...doc.querySelectorAll<HTMLElement>('[data-utilities-page]')]
  if (sections.length === 0) throw new Error('Utilities page markup is incomplete.')

  const elements: SectionElements[] = sections.map((section) => {
    const notice = section.querySelector<HTMLElement>('[data-utilities-notice]')
    const content = section.querySelector<HTMLElement>('[data-utilities-content]')
    if (!notice || !content) throw new Error('Utilities page markup is incomplete.')
    const route = section.closest<HTMLElement>('[data-route]')?.dataset.route ?? ''
    return {
      section,
      view: viewForPath(route) ?? 'overview',
      notice,
      content,
    }
  })

  const loadMeters = deps.listMeters ?? utilityService.listUtilityMeters
  const createMeter = deps.createMeter ?? utilityService.createUtilityMeter
  const updateMeter = deps.updateMeter ?? utilityService.updateUtilityMeter
  const deleteMeter = deps.deleteMeter ?? utilityService.deleteUtilityMeter
  const loadReadings = deps.listReadings ?? utilityService.listUtilityReadings
  const createReading = deps.createReading ?? utilityService.createUtilityReading
  const updateReading = deps.updateReading ?? utilityService.updateUtilityReading
  const deleteReading = deps.deleteReading ?? utilityService.deleteUtilityReading
  const loadBills = deps.listBills ?? utilityService.listUtilityBills
  const createBill = deps.createBill ?? utilityService.createUtilityBill
  const updateBill = deps.updateBill ?? utilityService.updateUtilityBill
  const deleteBill = deps.deleteBill ?? utilityService.deleteUtilityBill
  const loadPayments = deps.listPayments ?? utilityService.listUtilityPayments
  const addPayment = deps.addPayment ?? utilityService.addUtilityPayment
  const loadOverview = deps.overview ?? utilityService.getUtilityOverview
  const loadProperties = deps.listProperties ?? listProperties
  const loadCustomers = deps.listCustomers ?? listCustomers
  const loadAccounts = deps.listAccounts ?? (() => getDatabaseClient().listAccounts({ limit: 200, offset: 0 }))

  const filters = new Map<UtilitiesView, Filters>(
    (Object.keys(UTILITY_ROUTES) as UtilitiesView[]).map((key) => [key, initialFilters()]),
  )
  const forms = new Map<UtilitiesView, { kind: FormKind; id: string | null; values: Record<string, string> }>(
    (Object.keys(UTILITY_ROUTES) as UtilitiesView[]).map((key) => [key, { kind: null, id: null, values: {} }]),
  )
  const tabs = new Map<UtilitiesView, Tab>([
    ['billing', 'supplier'],
    ['payments', 'supplier'],
  ])

  let refs = emptyRefs()
  let activeView: UtilitiesView = 'overview'
  let notice = ''
  let error = ''
  let busy = false
  let destroyed = false
  let requestId = 0
  let suppressDataChanged = false

  function currentView(): UtilitiesView | null {
    return viewForPath(view.location.hash || '')
  }

  function currentFilters(): Filters {
    return filters.get(activeView) ?? initialFilters()
  }

  function currentForm() {
    return forms.get(activeView) ?? { kind: null, id: null, values: {} }
  }

  function setFilters(next: Partial<Filters>): void {
    const value = currentFilters()
    filters.set(activeView, { ...value, ...next, offset: next.offset ?? 0 })
  }

  function setNotice(message: string): void {
    notice = message
    error = ''
  }

  function setError(message: string): void {
    error = message
    notice = ''
  }

  function notifyDataChanged(): void {
    if (suppressDataChanged) return
    suppressDataChanged = true
    view.dispatchEvent(new CustomEvent('paynote:data-changed'))
    setTimeout(() => {
      suppressDataChanged = false
    }, 0)
  }

  async function loadRefs(): Promise<void> {
    const state = currentFilters()
    const [meters, readings, bills, payments, properties, customers, accounts, overview] = await Promise.all([
      loadMeters({ limit: 200, offset: 0, sortBy: 'name', sortDirection: 'asc' }),
      loadReadings({ limit: 200, offset: 0, sortBy: 'readingDate', sortDirection: 'desc' }),
      loadBills({ limit: 200, offset: 0, sortBy: 'billDate', sortDirection: 'desc' }),
      loadPayments({ limit: 200, offset: 0 }),
      loadProperties({ limit: 200, offset: 0, sortBy: 'name', sortDirection: 'asc' }),
      loadCustomers({ limit: 200, offset: 0, sortBy: 'name', sortDirection: 'asc' }),
      loadAccounts(),
      loadOverview({
        startDate: state.startDate || null,
        endDate: state.endDate || null,
        propertyId: state.propertyId || null,
        utilityType: isUtilityType(state.utilityType) ? state.utilityType : null,
        billKind: isBillKind(state.billKind) ? state.billKind : null,
      }),
    ])

    refs = {
      meters: meters.items,
      readings: readings.items,
      bills: bills.items,
      payments: payments.items,
      properties: properties.items,
      customers: customers.items,
      accounts: (accounts.items ?? []).map((account) => ({ id: String(account.id), name: String(account.name) })),
      overview,
    }
  }

  function isUtilityType(value: string): value is UtilityType {
    return (UTILITY_TYPES as readonly string[]).includes(value)
  }

  function isBillKind(value: string): value is UtilityBillKind {
    return UTILITY_BILL_KINDS.includes(value as UtilityBillKind)
  }

  function filterBar(kind: UtilitiesView): string {
    const state = currentFilters()
    const showSearch = kind !== 'overview' && kind !== 'reports'
    const showStatus = kind === 'meters' || kind === 'billing'
    const showMeter = kind === 'readings'
    const showBillKind = kind === 'billing' || kind === 'payments' || kind === 'overview' || kind === 'reports'
    const showDates = kind !== 'meters'
    const sort = kind === 'meters'
      ? sortOptions(state.sort || 'name:asc')
      : kind === 'readings'
        ? dateSortOptions(state.sort || 'readingDate:desc')
        : billSortOptions(state.sort || 'billDate:desc')

    const searchField = showSearch ? field('Search', input('search', state.search, 'text', 'placeholder="Search records"'), undefined, 'field-grow') : ''

    return `<form class="card utility-filter-card" data-utilities-filters novalidate>
      <div class="card-header utility-filter-header">
        <div>
          <h2 class="card-title">Filters</h2>
          <p class="card-description">Refine records by property, utility, billing, and period.</p>
        </div>
      </div>
      <div class="card-content">
        <div class="list-toolbar list-toolbar-wrap utility-filter-grid" role="search" aria-label="Utility filters">
          ${field('Property', `<select class="input" name="propertyId">${optionList(refs.properties.map((item) => ({ id: item.id, label: item.name })), state.propertyId, 'All properties')}</select>`)}
          ${showMeter ? field('Meter', `<select class="input" name="meterId">${optionList(refs.meters.map((item) => ({ id: item.id, label: item.name })), state.meterId, 'All meters')}</select>`) : ''}
          ${field('Utility', `<select class="input" name="utilityType">${option('', 'All utilities', state.utilityType)}${utilityTypeOptions(state.utilityType)}</select>`)}
          ${showBillKind ? field('Billing type', `<select class="input" name="billKind">${option('', 'All billing types', state.billKind)}${billKindOptions(state.billKind)}</select>`) : ''}
          ${showStatus ? field('Status', `<select class="input" name="status">${option('', 'All statuses', state.status)}${kind === 'meters' ? meterStatusOptions(state.status) : billStatusOptions(state.status)}</select>`) : ''}
          ${showDates ? field('From', input('startDate', state.startDate, 'date')) : ''}
          ${showDates ? field('To', input('endDate', state.endDate, 'date')) : ''}
          ${field('Sort', `<select class="input" name="sort">${sort}</select>`)}
          ${searchField}
          <div class="field field-actions utility-filter-actions">
            <button class="button button-small button-primary" type="submit">Apply</button>
            <button class="button button-small button-secondary" type="button" data-utilities-action="filters-clear">Clear</button>
          </div>
        </div>
      </div>
    </form>`
  }

  function pagination(total: number): string {
    const state = currentFilters()
    if (total <= PAGE_SIZE) return ''
    const next = state.offset + PAGE_SIZE
    return `<nav class="pagination" aria-label="Pages">
      <button class="button button-secondary" type="button" data-utilities-action="page-prev" ${state.offset === 0 ? 'disabled' : ''}>Previous</button>
      <span class="pagination-status">${state.offset + 1}–${Math.min(state.offset + PAGE_SIZE, total)} of ${total}</span>
      <button class="button button-secondary" type="button" data-utilities-action="page-next" ${next >= total ? 'disabled' : ''}>Next</button>
    </nav>`
  }

  function page<T>(items: T[]): T[] {
    const state = currentFilters()
    return items.slice(state.offset, state.offset + PAGE_SIZE)
  }

  function meterForm(): string {
    const state = currentForm()
    const values = state.values
    const meter = state.id ? refs.meters.find((item) => item.id === state.id) : undefined
    const utilityType = values.utilityType ?? meter?.utilityType ?? 'electricity'
    const parentOptions = optionList(
      refs.meters.filter((item) => item.id !== state.id).map((item) => ({ id: item.id, label: item.name })),
      values.parentMeterId ?? meter?.parentMeterId,
      'None',
    )
    return `<form class="card form-card" data-utilities-form="meter" novalidate>
      <div class="card-header"><div><h2 class="card-title">${state.id ? 'Edit meter' : 'Add meter'}</h2><p class="card-description">Meter details are used for readings and billing.</p></div></div>
      <div class="form">
        <div class="form-grid">
          ${field('Meter name *', input('name', values.name ?? meter?.name ?? '', 'text', 'maxlength="120" required'))}
          ${field('Meter number', input('meterNumber', values.meterNumber ?? meter?.meterNumber ?? '', 'text', 'maxlength="80"'))}
          ${field('Utility type', `<select class="input" name="utilityType">${utilityTypeOptions(utilityType)}</select>`)}
          ${field('Custom utility label', input('customUtilityLabel', values.customUtilityLabel ?? meter?.customUtilityLabel ?? '', 'text', 'maxlength="80"'))}
          ${field('Meter type', `<select class="input" name="meterType">${meterTypeOptions(values.meterType ?? meter?.meterType ?? 'individual')}</select>`)}
          ${field('Property *', `<select class="input" name="propertyId" required>${optionList(refs.properties.map((item) => ({ id: item.id, label: item.name })), values.propertyId ?? meter?.propertyId, 'Select property')}</select>`)}
          ${field('Assigned tenant', `<select class="input" name="assignedCustomerId">${optionList(refs.customers.map((item) => ({ id: item.id, label: item.fullName })), values.assignedCustomerId ?? meter?.assignedCustomerId, 'None')}</select>`)}
          ${field('Parent meter', `<select class="input" name="parentMeterId">${parentOptions}</select>`)}
          ${field('Unit', input('unit', values.unit ?? meter?.unit ?? 'kWh', 'text', 'maxlength="30"'))}
          ${field('Initial reading', input('initialReading', values.initialReading ?? meter?.initialReading ?? 0, 'number', 'min="0" step="0.001"'))}
          ${field('Installation date', input('installationDate', values.installationDate ?? meter?.installationDate ?? '', 'date'))}
          ${field('Default unit rate (₹)', input('defaultUnitRate', values.defaultUnitRate ?? rupees(meter?.defaultUnitRatePaise), 'number', 'min="0" step="0.01"'))}
          ${field('Status', `<select class="input" name="status">${meterStatusOptions(values.status ?? meter?.status ?? 'active')}</select>`)}
        </div>
        ${field('Notes', textarea('notes', values.notes ?? meter?.notes ?? ''))}
        <div class="form-actions">
          <button class="button button-primary" type="submit">${state.id ? 'Save meter' : 'Add meter'}</button>
          <button class="button button-secondary" type="button" data-utilities-action="form-cancel">Cancel</button>
        </div>
      </div>
    </form>`
  }

  function readingForm(): string {
    const state = currentForm()
    const values = state.values
    const reading = state.id ? refs.readings.find((item) => item.id === state.id) : undefined
    const meterId = values.meterId ?? reading?.meterId ?? currentFilters().meterId
    const meter = refs.meters.find((item) => item.id === meterId)
    const priorReadings = refs.readings
      .filter((item) => item.meterId === meterId && item.id !== state.id)
      .sort((a, b) => b.readingDate.localeCompare(a.readingDate))
    const previous = priorReadings[0]?.currentReading ?? meter?.initialReading ?? 0
    const currentReading = values.currentReading ?? reading?.currentReading ?? ''
    const consumption = Math.max(0, number(currentReading) - number(previous))
    return `<form class="card form-card" data-utilities-form="reading" novalidate>
      <div class="card-header"><div><h2 class="card-title">${state.id ? 'Edit reading' : 'Record reading'}</h2><p class="card-description">Consumption is calculated from the previous reading.</p></div></div>
      <div class="form">
        <div class="form-grid">
          ${field('Meter *', `<select class="input" name="meterId" required ${state.id ? 'disabled' : ''}>${optionList(refs.meters.map((item) => ({ id: item.id, label: item.name })), meterId, 'Select meter')}</select>`)}
          ${field('Reading date *', input('readingDate', values.readingDate ?? reading?.readingDate ?? todayIso(), 'date', 'required'))}
          ${field('Previous reading', `<input class="input" value="${escapeHtml(previous)}" readonly><span class="field-hint">Automatic from meter history</span>`)}
          ${field('Current reading *', input('currentReading', currentReading, 'number', 'min="0" step="0.001" required'))}
          ${field('Consumption', `<input class="input" value="${escapeHtml(formatUnits(consumption, meter?.unit ?? 'unit'))}" readonly>`)}
        </div>
        ${field('Notes', textarea('notes', values.notes ?? reading?.notes ?? ''))}
        <div class="form-actions">
          <button class="button button-primary" type="submit">${state.id ? 'Save reading' : 'Record reading'}</button>
          <button class="button button-secondary" type="button" data-utilities-action="form-cancel">Cancel</button>
        </div>
      </div>
    </form>`
  }

  function billForm(): string {
    const state = currentForm()
    const values = state.values
    const bill = state.id ? refs.bills.find((item) => item.id === state.id) : undefined
    const kind = enumValue(values.billKind ?? bill?.billKind ?? tabs.get('billing') ?? 'supplier', UTILITY_BILL_KINDS, 'supplier')
    const propertyId = values.propertyId ?? bill?.propertyId ?? ''
    const meterId = values.meterId ?? bill?.meterId ?? ''
    const utilityType = values.utilityType ?? bill?.utilityType ?? 'electricity'
    const status = values.status ?? bill?.status ?? 'draft'
    const consumption = number(values.consumption ?? bill?.consumption ?? 0)
    const unitRate = paise(values.unitRate ?? rupees(bill?.unitRatePaise))
    const fixed = paise(values.fixedCharges ?? rupees(bill?.fixedChargesPaise))
    const additional = paise(values.additionalCharges ?? rupees(bill?.additionalChargesPaise))
    const tax = paise(values.tax ?? rupees(bill?.taxPaise))
    const adjustments = paise(values.adjustments ?? rupees(bill?.adjustmentsPaise))
    const total = computeBillTotal({ consumption, unitRatePaise: unitRate, fixedChargesPaise: fixed, additionalChargesPaise: additional, taxPaise: tax, adjustmentsPaise: adjustments })
    const totalValue = values.total ?? (bill ? rupees(bill.totalPaise) : rupees(total))
    const meterOptions = refs.meters.filter((item) => !propertyId || item.propertyId === propertyId)
    return `<form class="card form-card" data-utilities-form="bill" novalidate>
      <div class="card-header"><div><h2 class="card-title">${state.id ? 'Edit bill' : 'Add bill'}</h2><p class="card-description">Amounts are recalculated and validated on the server.</p></div></div>
      <div class="form">
        <div class="form-grid">
          ${field('Billing type', `<select class="input" name="billKind" data-utilities-kind-select>${billKindOptions(kind)}</select>`)}
          ${kind === 'supplier'
            ? field('Supplier *', input('supplierName', values.supplierName ?? bill?.supplierName ?? '', 'text', 'maxlength="120" required'))
            : field('Tenant *', `<select class="input" name="customerId" required>${optionList(refs.customers.map((item) => ({ id: item.id, label: item.fullName })), values.customerId ?? bill?.customerId, 'Select tenant')}</select>`)}
          ${field('Property *', `<select class="input" name="propertyId" data-utilities-property-select required>${optionList(refs.properties.map((item) => ({ id: item.id, label: item.name })), propertyId, 'Select property')}</select>`)}
          ${field('Related meter', `<select class="input" name="meterId" data-utilities-meter-select>${optionList(meterOptions.map((item) => ({ id: item.id, label: item.name })), meterId, 'None')}</select>`)}
          ${field('Utility type', `<select class="input" name="utilityType">${utilityTypeOptions(utilityType)}</select>`)}
          ${field('Unit', input('unit', values.unit ?? bill?.unit ?? '', 'text', 'maxlength="30"'))}
          ${field('Billing period start', input('billingPeriodStart', values.billingPeriodStart ?? bill?.billingPeriodStart ?? '', 'date'))}
          ${field('Billing period end', input('billingPeriodEnd', values.billingPeriodEnd ?? bill?.billingPeriodEnd ?? '', 'date'))}
          ${field('Bill date *', input('billDate', values.billDate ?? bill?.billDate ?? todayIso(), 'date', 'required'))}
          ${field('Due date', input('dueDate', values.dueDate ?? bill?.dueDate ?? '', 'date'))}
          ${field('Previous reading', input('previousReading', values.previousReading ?? bill?.previousReading ?? '', 'number', 'min="0" step="0.001"'))}
          ${field('Current reading', input('currentReading', values.currentReading ?? bill?.currentReading ?? '', 'number', 'min="0" step="0.001"'))}
          ${field('Consumption', input('consumption', values.consumption ?? bill?.consumption ?? 0, 'number', 'min="0" step="0.001"'))}
          ${field('Unit rate (₹)', input('unitRate', values.unitRate ?? rupees(bill?.unitRatePaise), 'number', 'min="0" step="0.01"'))}
          ${field('Fixed charges (₹)', input('fixedCharges', values.fixedCharges ?? rupees(bill?.fixedChargesPaise), 'number', 'min="0" step="0.01"'))}
          ${field('Additional charges (₹)', input('additionalCharges', values.additionalCharges ?? rupees(bill?.additionalChargesPaise), 'number', 'min="0" step="0.01"'))}
          ${field('Tax (₹)', input('tax', values.tax ?? rupees(bill?.taxPaise), 'number', 'min="0" step="0.01"'))}
          ${field('Adjustments (₹)', input('adjustments', values.adjustments ?? rupees(bill?.adjustmentsPaise), 'number', 'step="0.01"'))}
          ${field('Calculated total', `<input class="input" data-utilities-total-preview value="${escapeHtml(formatCurrency(total))}" readonly>`)}
          ${field('Total bill (₹)', input('total', totalValue, 'number', 'min="0" step="0.01"'))}
          ${field('Status', `<select class="input" name="status">${billStatusOptions(status)}</select>`)}
        </div>
        ${billPreview(total)}
        ${field('Notes', textarea('notes', values.notes ?? bill?.notes ?? ''))}
        <div class="form-actions">
          <button class="button button-primary" type="submit">${state.id ? 'Save bill' : 'Add bill'}</button>
          <button class="button button-secondary" type="button" data-utilities-action="form-cancel">Cancel</button>
        </div>
      </div>
    </form>`
  }

  function paymentForm(): string {
    const state = currentForm()
    const values = state.values
    const kind = tabs.get('payments') ?? 'supplier'
    const billId = values.billId ?? refs.bills.find((item) => item.billKind === kind && item.outstandingPaise > 0 && item.status !== 'void')?.id ?? ''
    const bill = refs.bills.find((item) => item.id === billId)
    const amount = values.amount ?? (bill ? rupees(bill.outstandingPaise) : '')
    return `<form class="card form-card" data-utilities-form="payment" novalidate>
      <div class="card-header"><div><h2 class="card-title">Record payment</h2><p class="card-description">A linked income or expense transaction is created automatically.</p></div></div>
      <div class="form">
        <div class="form-grid">
          ${field('Payment type', `<select class="input" name="billKind" data-utilities-kind-select>${billKindOptions(kind)}</select>`)}
          ${field('Related bill *', `<select class="input" name="billId" data-utilities-bill-select required>${optionList(refs.bills.filter((item) => item.billKind === kind && item.status !== 'void').map((item) => ({ id: item.id, label: `${item.referenceNumber} · ${billParty(item)} · ${formatCurrency(item.outstandingPaise)} due` })), billId, 'Select bill')}</select>`)}
          ${field('Amount (₹) *', input('amount', amount, 'number', 'min="0.01" step="0.01" required'))}
          ${field('Payment date *', input('paymentDate', values.paymentDate ?? todayIso(), 'date', 'required'))}
          ${field('Account', `<select class="input" name="accountId">${optionList(refs.accounts.map((item) => ({ id: item.id, label: item.name })), values.accountId, 'Cash')}</select>`)}
          ${field('Method', input('method', values.method ?? 'cash', 'text', 'maxlength="80"'))}
          ${field('Reference', input('reference', values.reference ?? '', 'text', 'maxlength="120"'))}
        </div>
        ${field('Notes', textarea('notes', values.notes ?? ''))}
        <div class="form-actions">
          <button class="button button-primary" type="submit">Record payment</button>
          <button class="button button-secondary" type="button" data-utilities-action="form-cancel">Cancel</button>
        </div>
      </div>
    </form>`
  }

  function filteredMeters(): UtilityMeter[] {
    const state = currentFilters()
    const term = state.search.trim().toLowerCase()
    return refs.meters.filter((meter) => {
      if (state.propertyId && meter.propertyId !== state.propertyId) return false
      if (state.utilityType && meter.utilityType !== state.utilityType) return false
      if (state.status && meter.status !== state.status) return false
      if (term && !`${meter.name} ${meter.meterNumber ?? ''} ${meter.propertyName ?? ''}`.toLowerCase().includes(term)) return false
      return true
    })
  }

  function filteredReadings(): UtilityReading[] {
    const state = currentFilters()
    const term = state.search.trim().toLowerCase()
    return refs.readings.filter((reading) => {
      if (state.propertyId && reading.propertyId !== state.propertyId) return false
      if (state.meterId && reading.meterId !== state.meterId) return false
      if (state.utilityType && reading.utilityType !== state.utilityType) return false
      if (state.startDate && reading.readingDate < state.startDate) return false
      if (state.endDate && reading.readingDate > state.endDate) return false
      if (term && !`${reading.meterName ?? ''} ${reading.notes ?? ''}`.toLowerCase().includes(term)) return false
      return true
    })
  }

  function filteredBills(): UtilityBill[] {
    const state = currentFilters()
    const term = state.search.trim().toLowerCase()
    const kind = tabs.get('billing') ?? 'supplier'
    return refs.bills.filter((bill) => {
      if (bill.billKind !== kind) return false
      if (state.propertyId && bill.propertyId !== state.propertyId) return false
      if (state.utilityType && bill.utilityType !== state.utilityType) return false
      if (state.status && bill.status !== state.status) return false
      if (state.startDate && bill.billDate < state.startDate) return false
      if (state.endDate && bill.billDate > state.endDate) return false
      if (term && !`${bill.referenceNumber} ${billParty(bill)} ${bill.propertyName ?? ''} ${bill.meterName ?? ''}`.toLowerCase().includes(term)) return false
      return true
    })
  }

  function filteredPayments(): UtilityPayment[] {
    const state = currentFilters()
    const term = state.search.trim().toLowerCase()
    const kind = tabs.get('payments') ?? 'supplier'
    return refs.payments.filter((payment) => {
      if (payment.billKind !== kind) return false
      if (state.propertyId && payment.propertyName !== refs.properties.find((item) => item.id === state.propertyId)?.name) return false
      if (state.startDate && payment.paymentDate < state.startDate) return false
      if (state.endDate && payment.paymentDate > state.endDate) return false
      if (term && !`${payment.referenceNumber ?? ''} ${payment.partyName ?? ''} ${payment.reference ?? ''}`.toLowerCase().includes(term)) return false
      return true
    })
  }

  function renderOverview(): string {
    const data = refs.overview
    const supplierOutstanding = data.supplierOutstandingPaise
    const tenantOutstanding = data.tenantOutstandingPaise
    const readings = table(
      ['Meter', 'Property', 'Date', 'Consumption', 'Unit'],
      data.recentReadings.map((item) => `<tr>
        <td class="table-cell-primary" data-label="Meter">${escapeHtml(item.meterName ?? '—')}</td>
        <td data-label="Property">${escapeHtml(item.propertyName ?? '—')}</td>
        <td data-label="Date">${escapeHtml(formatDate(item.readingDate))}</td>
        <td data-label="Consumption">${escapeHtml(item.consumption)}</td>
        <td data-label="Unit">${escapeHtml(item.unit)}</td>
      </tr>`),
      'No readings yet',
      'Record a meter reading to see recent consumption.',
    )
    const bills = table(
      ['Billing type', 'Reference', 'Property', 'Period', 'Amount', 'Status'],
      data.recentBills.map((item) => `<tr>
        <td data-label="Billing type">${escapeHtml(billKindLabel(item.billKind))}</td>
        <td class="mono" data-label="Reference">${escapeHtml(item.referenceNumber)}</td>
        <td data-label="Property">${escapeHtml(item.propertyName ?? '—')}</td>
        <td data-label="Period">${escapeHtml(billPeriod(item))}</td>
        <td data-label="Amount">${escapeHtml(formatCurrency(item.totalPaise))}</td>
        <td data-label="Status">${statusBadge(billStatusLabel(item.status))}</td>
      </tr>`),
      'No bills yet',
      'Supplier and tenant bills will appear here.',
    )
    const payments = table(
      ['Payment type', 'Supplier / tenant', 'Amount', 'Date', 'Account'],
      data.recentPayments.map((item) => `<tr>
        <td data-label="Payment type">${escapeHtml(billKindLabel(item.billKind))}</td>
        <td data-label="Supplier / tenant">${escapeHtml(item.partyName ?? '—')}</td>
        <td data-label="Amount">${escapeHtml(formatCurrency(item.amountPaise))}</td>
        <td data-label="Date">${escapeHtml(formatDate(item.paymentDate))}</td>
        <td data-label="Account">${escapeHtml(item.accountName ?? 'Cash')}</td>
      </tr>`),
      'No payments yet',
      'Recorded supplier payments and tenant collections will appear here.',
    )
    const consumption = table(
      ['Utility', 'Total consumption', 'Unit'],
      data.consumptionByType.map((item) => `<tr>
        <td data-label="Utility">${escapeHtml(utilityTypeLabel(item.utilityType))}</td>
        <td data-label="Total consumption">${escapeHtml(item.totalConsumption)}</td>
        <td data-label="Unit">${escapeHtml(item.unit)}</td>
      </tr>`),
      'No consumption yet',
      'Consumption by utility type will appear here.',
    )

    return `${filterBar('overview')}
      <section class="utility-section">
        ${sectionHeading('At a glance', 'Live totals for the selected property, utility, and date range.')}
        <div class="utility-summary-grid">
          ${summaryCard('Active meters', String(data.activeMeters), 'Across selected properties')}
          ${summaryCard('Total consumption', String(data.totalConsumption), 'Billed units in period')}
          ${summaryCard('Supplier bills', String(data.supplierBillsCount), formatCurrency(data.supplierBillsTotalPaise))}
          ${summaryCard('Supplier payments', formatCurrency(data.supplierPaidPaise), `${formatCurrency(supplierOutstanding)} outstanding`)}
          ${summaryCard('Tenant billing', String(data.tenantBillsCount), formatCurrency(data.tenantBillsTotalPaise))}
          ${summaryCard('Tenant collections', formatCurrency(data.tenantCollectedPaise), `${formatCurrency(tenantOutstanding)} outstanding`)}
          ${summaryCard('Outstanding', formatCurrency(supplierOutstanding + tenantOutstanding), 'Supplier and tenant combined')}
        </div>
      </section>
      <div class="utility-grid-two">
        ${panel('Consumption summary', 'Usage grouped by utility type.', consumption)}
        ${panel('Outstanding summary', 'Amounts still payable and collectible.', `<dl class="info-row"><dt>Unpaid supplier bills</dt><dd>${escapeHtml(formatCurrency(supplierOutstanding))}</dd><dt>Outstanding tenant bills</dt><dd>${escapeHtml(formatCurrency(tenantOutstanding))}</dd><dt>Total outstanding</dt><dd>${escapeHtml(formatCurrency(supplierOutstanding + tenantOutstanding))}</dd></dl>`)}
      </div>
      ${panel('Recent readings', 'Latest meter activity in the selected period.', readings)}
      ${panel('Recent billing activity', 'Supplier and tenant bills raised in the selected period.', bills)}
      ${panel('Recent payments', 'Money recorded against utility bills.', payments)}`
  }

  function renderMeters(): string {
    const state = currentForm()
    const items = filteredMeters()
    const rows = page(items).map((meter) => `<tr>
      <td class="table-cell-primary" data-label="Meter">${escapeHtml(meter.name)}<small>${escapeHtml(meter.meterNumber ?? 'No number')}</small></td>
      <td data-label="Utility">${escapeHtml(meterUtilityLabel(meter))}</td>
      <td data-label="Type">${escapeHtml(meterTypeLabel(meter.meterType))}</td>
      <td data-label="Property">${escapeHtml(meter.propertyName ?? '—')}</td>
      <td data-label="Tenant">${escapeHtml(meter.assignedCustomerName ?? '—')}</td>
      <td data-label="Rate">${meter.defaultUnitRatePaise === null ? '—' : escapeHtml(formatCurrency(meter.defaultUnitRatePaise))}/${escapeHtml(meter.unit)}</td>
      <td data-label="Status">${statusBadge(meterStatusLabel(meter.status))}</td>
      <td class="table-cell-actions" data-label="Actions">
        <button class="button button-small button-secondary" type="button" data-utilities-action="meter-history" data-id="${escapeHtml(meter.id)}">Readings</button>
        <button class="button button-small button-secondary" type="button" data-utilities-action="meter-edit" data-id="${escapeHtml(meter.id)}">Edit</button>
        <button class="button button-small button-secondary" type="button" data-utilities-action="meter-archive" data-id="${escapeHtml(meter.id)}">${meter.status === 'active' ? 'Archive' : 'Activate'}</button>
        <button class="button button-small button-secondary" type="button" data-utilities-action="meter-delete" data-id="${escapeHtml(meter.id)}">Delete</button>
      </td>
    </tr>`)
    return `${state.kind === 'meter' ? meterForm() : ''}${filterBar('meters')}
      ${panel('Meter register', `${items.length} meter${items.length === 1 ? '' : 's'} found across your properties.`, `${table(['Meter', 'Utility', 'Type', 'Property', 'Tenant', 'Default rate', 'Status', ''], rows, 'No meters found', 'Add a meter to start tracking utility consumption.')}${pagination(items.length)}`)}`
  }

  function renderReadings(): string {
    const state = currentForm()
    const items = filteredReadings()
    const rows = page(items).map((reading) => `<tr>
      <td class="table-cell-primary" data-label="Meter">${escapeHtml(reading.meterName ?? '—')}</td>
      <td data-label="Property">${escapeHtml(reading.propertyName ?? '—')}</td>
      <td data-label="Date">${escapeHtml(formatDate(reading.readingDate))}</td>
      <td data-label="Previous">${escapeHtml(reading.previousReading)}</td>
      <td data-label="Current">${escapeHtml(reading.currentReading)}</td>
      <td data-label="Consumption">${escapeHtml(formatUnits(reading.consumption, reading.unit))}</td>
      <td class="table-cell-actions" data-label="Actions">
        <button class="button button-small button-primary" type="button" data-utilities-action="reading-bill" data-id="${escapeHtml(reading.id)}">Bill tenant</button>
        <button class="button button-small button-secondary" type="button" data-utilities-action="reading-edit" data-id="${escapeHtml(reading.id)}">Edit</button>
        <button class="button button-small button-secondary" type="button" data-utilities-action="reading-delete" data-id="${escapeHtml(reading.id)}">Delete</button>
      </td>
    </tr>`)
    return `${state.kind === 'reading' ? readingForm() : ''}${filterBar('readings')}
      ${panel('Reading history', `${items.length} reading${items.length === 1 ? '' : 's'} recorded in the selected period.`, `${table(['Meter', 'Property', 'Date', 'Previous', 'Current', 'Consumption', ''], rows, 'No readings found', 'Record a reading to build utility consumption history.')}${pagination(items.length)}`)}`
  }

  function renderBilling(): string {
    const state = currentForm()
    const kind = tabs.get('billing') ?? 'supplier'
    const items = filteredBills()
    const supplierTotal = refs.bills.filter((item) => item.billKind === 'supplier' && item.status !== 'void').reduce((sum, item) => sum + item.totalPaise, 0)
    const supplierOutstanding = refs.bills.filter((item) => item.billKind === 'supplier' && item.status !== 'void').reduce((sum, item) => sum + item.outstandingPaise, 0)
    const tenantTotal = refs.bills.filter((item) => item.billKind === 'tenant' && item.status !== 'void').reduce((sum, item) => sum + item.totalPaise, 0)
    const tenantOutstanding = refs.bills.filter((item) => item.billKind === 'tenant' && item.status !== 'void').reduce((sum, item) => sum + item.outstandingPaise, 0)
    const rows = page(items).map((bill) => {
      const payments = refs.payments.filter((item) => item.billId === bill.id)
      return `<tr>
        <td class="mono table-cell-primary" data-label="Bill number">${escapeHtml(bill.referenceNumber)}</td>
        <td data-label="Billing type">${escapeHtml(billKindLabel(bill.billKind))}</td>
        <td data-label="Name">${escapeHtml(billParty(bill))}</td>
        <td data-label="Property">${escapeHtml(bill.propertyName ?? '—')}</td>
        <td data-label="Utility">${escapeHtml(utilityTypeLabel(bill.utilityType))}</td>
        <td data-label="Period">${escapeHtml(billPeriod(bill))}</td>
        <td data-label="Amount">${escapeHtml(formatCurrency(bill.totalPaise))}</td>
        <td data-label="Outstanding">${escapeHtml(formatCurrency(bill.outstandingPaise))}</td>
        <td data-label="Status">${statusBadge(billStatusLabel(bill.status))}</td>
        <td class="table-cell-actions" data-label="Actions">
          <button class="button button-small button-secondary" type="button" data-utilities-action="bill-view" data-id="${escapeHtml(bill.id)}">View</button>
          ${bill.status === 'paid' || bill.status === 'void' ? '' : `<button class="button button-small button-secondary" type="button" data-utilities-action="bill-edit" data-id="${escapeHtml(bill.id)}">Edit</button>`}
          ${bill.status === 'draft' ? `<button class="button button-small button-primary" type="button" data-utilities-action="bill-issue" data-id="${escapeHtml(bill.id)}">Issue</button>` : ''}
          ${bill.outstandingPaise > 0 && bill.status !== 'void' ? `<button class="button button-small button-primary" type="button" data-utilities-action="bill-pay" data-id="${escapeHtml(bill.id)}">Pay</button>` : ''}
          <button class="button button-small button-secondary" type="button" data-utilities-action="bill-print" data-id="${escapeHtml(bill.id)}">Print</button>
        </td>
      </tr>${state.kind === 'bill' && state.id === bill.id && payments.length ? `<tr class="utility-detail-row"><td colspan="10"><div class="utility-payment-history"><strong>Payment history</strong>${payments.map((payment) => `<div><span>${escapeHtml(formatDate(payment.paymentDate))}</span><span>${escapeHtml(payment.method ?? 'cash')}</span><span>${escapeHtml(formatCurrency(payment.amountPaise))}</span></div>`).join('')}</div></td></tr>` : ''}`
    })
    return `${state.kind === 'bill' ? billForm() : ''}
      <section class="utility-section">
        ${sectionHeading('Billing position', 'Totals include every active supplier bill and tenant charge.')}
        <div class="utility-summary-grid">
          ${summaryCard('Supplier bills', String(refs.bills.filter((item) => item.billKind === 'supplier').length), formatCurrency(supplierTotal))}
          ${summaryCard('Supplier outstanding', formatCurrency(supplierOutstanding), 'Amount still payable')}
          ${summaryCard('Tenant bills', String(refs.bills.filter((item) => item.billKind === 'tenant').length), formatCurrency(tenantTotal))}
          ${summaryCard('Tenant outstanding', formatCurrency(tenantOutstanding), 'Amount still collectible')}
        </div>
      </section>
      <div class="utility-segmented" role="tablist" aria-label="Billing type">
        ${UTILITY_BILL_KINDS.map((value) => `<button class="utility-segment${value === kind ? ' is-active' : ''}" type="button" role="tab" aria-selected="${value === kind}" data-utilities-tab-kind="${value}">${escapeHtml(billKindLabel(value))}</button>`).join('')}
      </div>
      ${filterBar('billing')}
      ${panel(billKindLabel(kind), `${items.length} bill${items.length === 1 ? '' : 's'} found.`, `${table(['Bill number', 'Billing type', 'Name', 'Property', 'Utility', 'Period', 'Amount', 'Outstanding', 'Status', ''], rows, 'No bills found', `Add a ${billKindLabel(kind).toLowerCase()} to start billing.`)}${pagination(items.length)}`)}`
  }

  function renderPayments(): string {
    const state = currentForm()
    const kind = tabs.get('payments') ?? 'supplier'
    const items = filteredPayments()
    const rows = page(items).map((payment) => `<tr>
      <td class="table-cell-primary" data-label="Payment type">${escapeHtml(billKindLabel(payment.billKind))}</td>
      <td data-label="Supplier / tenant">${escapeHtml(payment.partyName ?? '—')}</td>
      <td class="mono" data-label="Bill">${escapeHtml(payment.referenceNumber ?? '—')}</td>
      <td data-label="Property">${escapeHtml(payment.propertyName ?? '—')}</td>
      <td data-label="Amount">${escapeHtml(formatCurrency(payment.amountPaise))}</td>
      <td data-label="Date">${escapeHtml(formatDate(payment.paymentDate))}</td>
      <td data-label="Account">${escapeHtml(payment.accountName ?? 'Cash')}</td>
      <td data-label="Method">${escapeHtml(payment.method ?? 'cash')}</td>
    </tr>`)
    const supplierPayments = refs.payments.filter((item) => item.billKind === 'supplier').reduce((sum, item) => sum + item.amountPaise, 0)
    const tenantPayments = refs.payments.filter((item) => item.billKind === 'tenant').reduce((sum, item) => sum + item.amountPaise, 0)
    return `${state.kind === 'payment' ? paymentForm() : ''}
      <section class="utility-section">
        ${sectionHeading('Payment position', 'Payments recorded against supplier and tenant utility bills.')}
        <div class="utility-summary-grid">
          ${summaryCard('Supplier payments', formatCurrency(supplierPayments), 'Recorded payments')}
          ${summaryCard('Tenant collections', formatCurrency(tenantPayments), 'Recorded collections')}
          ${summaryCard('Supplier outstanding', formatCurrency(refs.overview.supplierOutstandingPaise), 'Still payable')}
          ${summaryCard('Tenant outstanding', formatCurrency(refs.overview.tenantOutstandingPaise), 'Still collectible')}
        </div>
      </section>
      <div class="utility-segmented" role="tablist" aria-label="Payment type">
        ${UTILITY_BILL_KINDS.map((value) => `<button class="utility-segment${value === kind ? ' is-active' : ''}" type="button" role="tab" aria-selected="${value === kind}" data-utilities-tab-kind="${value}">${escapeHtml(value === 'supplier' ? 'Supplier payments' : 'Tenant collections')}</button>`).join('')}
      </div>
      ${filterBar('payments')}
      ${panel(kind === 'supplier' ? 'Supplier payments' : 'Tenant collections', `${items.length} payment${items.length === 1 ? '' : 's'} found.`, `${table(['Type', 'Supplier / tenant', 'Bill', 'Property', 'Amount', 'Date', 'Account', 'Method'], rows, 'No payments found', 'Record a payment against a utility bill.')}${pagination(items.length)}`)}`
  }

  function renderReports(): string {
    const data = refs.overview
    const consumptionRows = data.consumptionByType.map((item) => `<tr>
      <td data-label="Utility">${escapeHtml(utilityTypeLabel(item.utilityType))}</td>
      <td data-label="Consumption">${escapeHtml(item.totalConsumption)}</td>
      <td data-label="Unit">${escapeHtml(item.unit)}</td>
    </tr>`)
    const meterRows = refs.meters.map((meter) => {
      const total = refs.readings.filter((item) => item.meterId === meter.id).reduce((sum, item) => sum + item.consumption, 0)
      return `<tr><td data-label="Meter">${escapeHtml(meter.name)}</td><td data-label="Property">${escapeHtml(meter.propertyName ?? '—')}</td><td data-label="Utility">${escapeHtml(meterUtilityLabel(meter))}</td><td data-label="Consumption">${escapeHtml(formatUnits(total, meter.unit))}</td></tr>`
    })
    const propertyRows = refs.properties.map((property) => {
      const amount = refs.bills.filter((item) => item.propertyId === property.id && item.status !== 'void').reduce((sum, item) => sum + item.totalPaise, 0)
      const paid = refs.payments.filter((item) => item.propertyName === property.name).reduce((sum, item) => sum + item.amountPaise, 0)
      return `<tr><td data-label="Property">${escapeHtml(property.name)}</td><td data-label="Billed">${escapeHtml(formatCurrency(amount))}</td><td data-label="Paid">${escapeHtml(formatCurrency(paid))}</td><td data-label="Outstanding">${escapeHtml(formatCurrency(Math.max(0, amount - paid)))}</td></tr>`
    })
    return `${filterBar('reports')}
      <section class="utility-section">
        ${sectionHeading('Report totals', 'A consolidated view of usage, billing, and collections.')}
        <div class="utility-summary-grid">
          ${summaryCard('Consumption', String(data.totalConsumption), 'Selected period')}
          ${summaryCard('Supplier bills', formatCurrency(data.supplierBillsTotalPaise), formatCurrency(data.supplierOutstandingPaise) + ' outstanding')}
          ${summaryCard('Tenant bills', formatCurrency(data.tenantBillsTotalPaise), formatCurrency(data.tenantOutstandingPaise) + ' outstanding')}
          ${summaryCard('Collections', formatCurrency(data.tenantCollectedPaise), 'Tenant payments')}
        </div>
      </section>
      <div class="utility-grid-two">
        ${panel('Utility consumption', 'Usage totals grouped by utility type.', table(['Utility', 'Consumption', 'Unit'], consumptionRows, 'No consumption', 'No consumption records match the filters.'))}
        ${panel('Financial summary', 'Billed, paid, and collected amounts side by side.', `<dl class="info-row"><dt>Supplier bills</dt><dd>${escapeHtml(formatCurrency(data.supplierBillsTotalPaise))}</dd><dt>Supplier paid</dt><dd>${escapeHtml(formatCurrency(data.supplierPaidPaise))}</dd><dt>Tenant billed</dt><dd>${escapeHtml(formatCurrency(data.tenantBillsTotalPaise))}</dd><dt>Tenant collected</dt><dd>${escapeHtml(formatCurrency(data.tenantCollectedPaise))}</dd></dl>`)}
      </div>
      ${panel('Meter-wise consumption', 'Consumption contributed by each meter.', table(['Meter', 'Property', 'Utility', 'Consumption'], meterRows, 'No meters', 'No meters match the filters.'))}
      ${panel('Property-wise billing', 'Billed, paid, and outstanding amounts by property.', table(['Property', 'Billed', 'Paid', 'Outstanding'], propertyRows, 'No properties', 'No properties match the filters.'))}`
  }

  function contentFor(target: UtilitiesView): string {
    switch (target) {
      case 'meters': return renderMeters()
      case 'readings': return renderReadings()
      case 'billing': return renderBilling()
      case 'payments': return renderPayments()
      case 'reports': return renderReports()
      default: return renderOverview()
    }
  }

  function render(): void {
    for (const element of elements) {
      const isActive = element.view === activeView
      element.section.querySelectorAll<HTMLElement>('[data-utilities-tab]').forEach((tab) => {
        if (tab.dataset.utilitiesTab === activeView) {
          tab.classList.add('is-active')
          tab.setAttribute('aria-current', 'page')
        } else {
          tab.classList.remove('is-active')
          tab.removeAttribute('aria-current')
        }
      })
      element.notice.hidden = !notice && !error && !busy
      element.notice.className = error ? 'notice notice-warning' : 'notice'
      element.notice.textContent = error || notice || (busy ? 'Loading utility records…' : '')
      if (isActive) {
        element.content.innerHTML = error ? `<div class="card utility-error"><p>${escapeHtml(error)}<br><button class="button button-secondary" type="button" data-utilities-action="retry">Retry</button></p></div>` : contentFor(activeView)
      }
    }
  }

  async function refresh(): Promise<void> {
    if (destroyed) return
    const nextView = currentView()
    if (!nextView) return
    activeView = nextView
    if (!notice && !error) busy = true
    render()
    const request = ++requestId
    try {
      await loadRefs()
      if (destroyed || request !== requestId) return
      busy = false
      render()
    } catch (cause) {
      if (destroyed || request !== requestId) return
      busy = false
      setError(errorMessage(cause))
      render()
    }
  }

  function openForm(kind: FormKind, id: string | null, values: Record<string, string> = {}): void {
    forms.set(activeView, { kind, id, values })
    notice = ''
    error = ''
    render()
    const form = doc.querySelector<HTMLFormElement>(`[data-utilities-form="${kind}"]`)
    form?.querySelector<HTMLInputElement | HTMLSelectElement>('input:not([readonly]), select')?.focus()
  }

  function readForm(form: HTMLFormElement): Record<string, string> {
    const data = new FormData(form)
    const result: Record<string, string> = {}
    for (const [key, value] of data.entries()) {
      result[key] = String(value ?? '')
    }
    return result
  }

  async function saveMeter(form: HTMLFormElement): Promise<void> {
    const values = readForm(form)
    const input: UtilityMeterInput = {
      name: String(values.name ?? '').trim(),
      meterNumber: text(values.meterNumber),
      utilityType: enumValue(values.utilityType, UTILITY_TYPES, 'electricity'),
      customUtilityLabel: text(values.customUtilityLabel),
      meterType: enumValue(values.meterType, UTILITY_METER_TYPES, 'individual'),
      propertyId: String(values.propertyId ?? '').trim(),
      assignedCustomerId: text(values.assignedCustomerId),
      parentMeterId: text(values.parentMeterId),
      unit: String(values.unit ?? 'kWh').trim() || 'kWh',
      initialReading: number(values.initialReading),
      installationDate: text(values.installationDate),
      defaultUnitRatePaise: values.defaultUnitRate ? paise(values.defaultUnitRate) : null,
      status: enumValue(values.status, UTILITY_METER_STATUSES, 'active'),
      notes: text(values.notes),
    }
    const id = currentForm().id
    if (id) await updateMeter(id, input)
    else await createMeter(input)
    forms.set(activeView, { kind: null, id: null, values: {} })
    setNotice(id ? 'Meter updated.' : 'Meter added.')
  }

  async function saveReading(form: HTMLFormElement): Promise<void> {
    const values = readForm(form)
    const input: UtilityReadingInput = {
      meterId: String(values.meterId ?? '').trim(),
      readingDate: String(values.readingDate ?? '').trim(),
      currentReading: number(values.currentReading),
      notes: text(values.notes),
    }
    const id = currentForm().id
    if (id) await updateReading(id, input)
    else await createReading(input)
    forms.set(activeView, { kind: null, id: null, values: {} })
    setNotice(id ? 'Reading updated and later readings recalculated.' : 'Reading recorded.')
  }

  async function saveBill(form: HTMLFormElement): Promise<void> {
    const values = readForm(form)
    const previousReading = values.previousReading === '' ? null : number(values.previousReading)
    const currentReading = values.currentReading === '' ? null : number(values.currentReading)
    const consumption = values.consumption === ''
      ? (previousReading !== null && currentReading !== null ? Math.max(0, currentReading - previousReading) : 0)
      : number(values.consumption)
    const input: UtilityBillInput = {
      billKind: enumValue(values.billKind, UTILITY_BILL_KINDS, 'supplier'),
      supplierName: text(values.supplierName),
      customerId: text(values.customerId),
      propertyId: String(values.propertyId ?? '').trim(),
      meterId: text(values.meterId),
      utilityType: enumValue(values.utilityType, UTILITY_TYPES, 'electricity'),
      billingPeriodStart: text(values.billingPeriodStart),
      billingPeriodEnd: text(values.billingPeriodEnd),
      billDate: String(values.billDate ?? '').trim(),
      dueDate: text(values.dueDate),
      previousReading,
      currentReading,
      consumption,
      unit: text(values.unit),
      unitRatePaise: paise(values.unitRate),
      fixedChargesPaise: paise(values.fixedCharges),
      additionalChargesPaise: paise(values.additionalCharges),
      taxPaise: paise(values.tax),
      adjustmentsPaise: paise(values.adjustments),
      totalPaise: paise(values.total),
      status: enumValue(values.status, UTILITY_BILL_STATUSES, 'draft'),
      notes: text(values.notes),
    }
    const id = currentForm().id
    if (id) await updateBill(id, input)
    else await createBill(input)
    forms.set(activeView, { kind: null, id: null, values: {} })
    setNotice(id ? 'Bill updated.' : 'Bill added.')
  }

  async function issueBill(id: string): Promise<void> {
    const bill = refs.bills.find((item) => item.id === id)
    if (!bill) return
    if (bill.status === 'paid' || bill.status === 'void') throw new Error('This bill cannot be issued.')
    await updateBill(id, billToInput(bill, 'issued'))
  }

  async function savePayment(form: HTMLFormElement): Promise<void> {
    const values = readForm(form)
    const kind = enumValue(values.billKind, UTILITY_BILL_KINDS, 'supplier')
    const billId = String(values.billId ?? '').trim()
    const input: UtilityPaymentInput = {
      amountPaise: paise(values.amount),
      paymentDate: String(values.paymentDate ?? '').trim(),
      accountId: text(values.accountId),
      method: text(values.method) ?? 'cash',
      reference: text(values.reference),
      notes: text(values.notes),
    }
    await addPayment(billId, input)
    tabs.set('payments', kind)
    forms.set(activeView, { kind: null, id: null, values: {} })
    setNotice(kind === 'supplier' ? 'Supplier payment recorded.' : 'Tenant collection recorded.')
  }

  async function handleSubmit(event: Event): Promise<void> {
    const target = event.target
    if (!(target instanceof HTMLFormElement)) return
    event.preventDefault()
    if (target.matches('[data-utilities-filters]')) {
      const values = readForm(target)
      setFilters({
        search: values.search ?? '',
        propertyId: values.propertyId ?? '',
        utilityType: values.utilityType ?? '',
        status: values.status ?? '',
        meterId: values.meterId ?? '',
        billKind: values.billKind ?? '',
        startDate: values.startDate ?? '',
        endDate: values.endDate ?? '',
        sort: values.sort ?? '',
      })
      busy = true
      render()
      try {
        await loadRefs()
        busy = false
        render()
      } catch (cause) {
        busy = false
        setError(errorMessage(cause))
        render()
      }
      return
    }

    const kind = target.dataset.utilitiesForm
    if (!kind) return
    busy = true
    render()
    try {
      if (kind === 'meter') await saveMeter(target)
      if (kind === 'reading') await saveReading(target)
      if (kind === 'bill') await saveBill(target)
      if (kind === 'payment') await savePayment(target)
      busy = false
      await loadRefs()
      render()
      notifyDataChanged()
    } catch (cause) {
      busy = false
      setError(errorMessage(cause))
      render()
    }
  }

  function closestAction(target: EventTarget | null): HTMLElement | null {
    const element = target as HTMLElement | null
    return element && typeof element.closest === 'function'
      ? element.closest<HTMLElement>('[data-utilities-action]')
      : null
  }

  async function handleClick(event: Event): Promise<void> {
    const action = closestAction(event.target)
    if (action) {
      const name = action.dataset.utilitiesAction
      const id = action.dataset.id ?? ''
      if (name === 'filters-clear') {
        filters.set(activeView, initialFilters())
        await refresh()
        return
      }
      if (name === 'page-prev' || name === 'page-next') {
        const state = currentFilters()
        setFilters({ offset: name === 'page-next' ? state.offset + PAGE_SIZE : Math.max(0, state.offset - PAGE_SIZE) })
        render()
        return
      }
      if (name === 'form-cancel') {
        forms.set(activeView, { kind: null, id: null, values: {} })
        render()
        return
      }
      if (name === 'retry') {
        error = ''
        await refresh()
        return
      }
      if (name === 'meter-new') {
        if (activeView !== 'meters') {
          forms.set('meters', { kind: 'meter', id: null, values: {} })
          view.location.hash = UTILITY_ROUTES.meters
          return
        }
        openForm('meter', null)
        return
      }
      if (name === 'meter-edit') {
        const meter = refs.meters.find((item) => item.id === id)
        if (meter) openForm('meter', id, { propertyId: meter.propertyId, utilityType: meter.utilityType })
        return
      }
      if (name === 'meter-archive') {
        const meter = refs.meters.find((item) => item.id === id)
        if (!meter) return
        const input: UtilityMeterInput = {
          name: meter.name,
          meterNumber: meter.meterNumber,
          utilityType: meter.utilityType,
          customUtilityLabel: meter.customUtilityLabel,
          meterType: meter.meterType,
          propertyId: meter.propertyId,
          assignedCustomerId: meter.assignedCustomerId,
          parentMeterId: meter.parentMeterId,
          unit: meter.unit,
          initialReading: meter.initialReading,
          installationDate: meter.installationDate,
          defaultUnitRatePaise: meter.defaultUnitRatePaise,
          status: meter.status === 'active' ? 'archived' : 'active',
          notes: meter.notes,
        }
        try {
          await updateMeter(id, input)
          setNotice(meter.status === 'active' ? 'Meter archived.' : 'Meter activated.')
          await refresh()
          notifyDataChanged()
        } catch (cause) {
          setError(errorMessage(cause))
          render()
        }
        return
      }
      if (name === 'meter-delete') {
        if (!view.confirm('Delete this meter? Meters with readings or bills cannot be deleted.')) return
        try {
          await deleteMeter(id)
          setNotice('Meter deleted.')
          await refresh()
          notifyDataChanged()
        } catch (cause) {
          setError(errorMessage(cause))
          render()
        }
        return
      }
      if (name === 'meter-history') {
        const meterState = filters.get('readings') ?? initialFilters()
        filters.set('readings', { ...meterState, meterId: id, offset: 0 })
        view.location.hash = UTILITY_ROUTES.readings
        return
      }
      if (name === 'reading-new') {
        openForm('reading', null)
        return
      }
      if (name === 'reading-edit') {
        const reading = refs.readings.find((item) => item.id === id)
        if (reading) openForm('reading', id, { meterId: reading.meterId, readingDate: reading.readingDate })
        return
      }
      if (name === 'reading-bill') {
        const reading = refs.readings.find((item) => item.id === id)
        const meter = refs.meters.find((item) => item.id === reading?.meterId)
        if (!reading || !meter) return
        if (!meter.assignedCustomerId) {
          setError('Assign a tenant to this meter before generating a bill.')
          render()
          return
        }
        tabs.set('billing', 'tenant')
        forms.set('billing', {
          kind: 'bill',
          id: null,
          values: {
            billKind: 'tenant',
            customerId: meter.assignedCustomerId,
            propertyId: reading.propertyId,
            meterId: reading.meterId,
            utilityType: reading.utilityType ?? meter.utilityType,
            unit: reading.unit,
            billingPeriodStart: reading.readingDate,
            billingPeriodEnd: reading.readingDate,
            billDate: reading.readingDate,
            previousReading: String(reading.previousReading),
            currentReading: String(reading.currentReading),
            consumption: String(reading.consumption),
            unitRate: rupees(meter.defaultUnitRatePaise),
            status: 'draft',
          },
        })
        view.location.hash = UTILITY_ROUTES.billing
        return
      }
      if (name === 'reading-delete') {
        if (!view.confirm('Delete this reading? Later consumption values will be recalculated.')) return
        try {
          await deleteReading(id)
          setNotice('Reading deleted.')
          await refresh()
          notifyDataChanged()
        } catch (cause) {
          setError(errorMessage(cause))
          render()
        }
        return
      }
      if (name === 'bill-new') {
        openForm('bill', null, { billKind: tabs.get('billing') ?? 'supplier' })
        return
      }
      if (name === 'bill-edit') {
        const bill = refs.bills.find((item) => item.id === id)
        if (bill) openForm('bill', id, { billKind: bill.billKind, propertyId: bill.propertyId })
        return
      }
      if (name === 'bill-issue') {
        try {
          await issueBill(id)
          setNotice('Bill issued.')
          await refresh()
          notifyDataChanged()
        } catch (cause) {
          setError(errorMessage(cause))
          render()
        }
        return
      }
      if (name === 'bill-view') {
        const formState = currentForm()
        openForm('bill', formState.id === id && formState.kind === 'bill' ? null : id, { billKind: refs.bills.find((item) => item.id === id)?.billKind ?? '' })
        return
      }
      if (name === 'bill-pay') {
        const bill = refs.bills.find((item) => item.id === id)
        if (!bill) return
        tabs.set('payments', bill.billKind)
        forms.set('payments', { kind: 'payment', id: null, values: { billKind: bill.billKind, billId: bill.id, amount: rupees(bill.outstandingPaise), paymentDate: todayIso(), method: 'cash' } })
        view.location.hash = UTILITY_ROUTES.payments
        return
      }
      if (name === 'bill-delete') {
        if (!view.confirm('Delete this bill? Bills with payments cannot be deleted.')) return
        try {
          await deleteBill(id)
          setNotice('Bill deleted.')
          await refresh()
          notifyDataChanged()
        } catch (cause) {
          setError(errorMessage(cause))
          render()
        }
        return
      }
      if (name === 'bill-print') {
        const bill = refs.bills.find((item) => item.id === id)
        if (!bill) return
        const printWindow = view.open('', '_blank')
        if (!printWindow) return
        printWindow.document.write(`<title>${escapeHtml(bill.referenceNumber)}</title><h1>${escapeHtml(bill.referenceNumber)}</h1><p>${escapeHtml(billParty(bill))}</p><p>${escapeHtml(bill.propertyName ?? '')}</p><p>${escapeHtml(billPeriod(bill))}</p><table><tr><th>Total</th><td>${escapeHtml(formatCurrency(bill.totalPaise))}</td></tr><tr><th>Paid</th><td>${escapeHtml(formatCurrency(bill.amountPaidPaise))}</td></tr><tr><th>Outstanding</th><td>${escapeHtml(formatCurrency(bill.outstandingPaise))}</td></tr></table>`)
        printWindow.document.close()
        printWindow.print()
        return
      }
      if (name === 'payment-new') {
        openForm('payment', null, { billKind: tabs.get('payments') ?? 'supplier' })
        return
      }
      if (name === 'report-export') {
        const headers = ['Type', 'Reference', 'Party', 'Property', 'Utility', 'Amount', 'Outstanding', 'Status']
        const rows = refs.bills.map((bill) => [billKindLabel(bill.billKind), bill.referenceNumber, billParty(bill), bill.propertyName ?? '', utilityTypeLabel(bill.utilityType), rupees(bill.totalPaise), rupees(bill.outstandingPaise), billStatusLabel(bill.status)])
        downloadTextFile(timestampedFilename('utility-report', 'csv'), toCsv(headers, rows), 'text/csv;charset=utf-8')
        return
      }
      if (name === 'report-print') {
        view.print()
        return
      }
    }

    const tab = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-utilities-tab-kind]') : null
    if (tab?.dataset.utilitiesTabKind) {
      const kind = enumValue(tab.dataset.utilitiesTabKind, UTILITY_BILL_KINDS, 'supplier')
      tabs.set(activeView, kind)
      setFilters({ offset: 0 })
      forms.set(activeView, { kind: null, id: null, values: {} })
      render()
    }
  }

  function handleChange(event: Event): void {
    const target = event.target
    if (!(target instanceof HTMLSelectElement)) return
    if (target.matches('[data-utilities-kind-select]')) {
      const kind = enumValue(target.value, UTILITY_BILL_KINDS, 'supplier')
      tabs.set(activeView, kind)
      const state = currentForm()
      state.values = readForm(target.form!)
      state.values.billKind = kind
      if (kind === 'supplier') delete state.values.customerId
      else delete state.values.supplierName
      render()
      return
    }
    if (target.matches('[data-utilities-property-select]')) {
      const state = currentForm()
      state.values = readForm(target.form!)
      state.values.meterId = ''
      render()
      return
    }
    if (target.matches('[data-utilities-meter-select]')) {
      const meter = refs.meters.find((item) => item.id === target.value)
      if (!meter || !target.form) return
      const state = currentForm()
      state.values = readForm(target.form)
      state.values.propertyId = meter.propertyId
      state.values.utilityType = meter.utilityType
      state.values.unit = meter.unit
      if (!state.values.unitRate && meter.defaultUnitRatePaise !== null) {
        state.values.unitRate = rupees(meter.defaultUnitRatePaise)
      }
      render()
      return
    }
    if (target.matches('[data-utilities-bill-select]')) {
      const bill = refs.bills.find((item) => item.id === target.value)
      if (!bill || !target.form) return
      const state = currentForm()
      state.values = readForm(target.form)
      state.values.amount = rupees(bill.outstandingPaise)
      render()
    }
  }

  function handleInput(event: Event): void {
    const target = event.target
    if (!(target instanceof HTMLInputElement) || !target.form) return
    if (!target.matches('[name="unitRate"], [name="consumption"], [name="fixedCharges"], [name="additionalCharges"], [name="tax"], [name="adjustments"]')) return
    const values = readForm(target.form)
    const state = currentForm()
    state.values = values
    const total = computeBillTotal({
      consumption: number(values.consumption),
      unitRatePaise: paise(values.unitRate),
      fixedChargesPaise: paise(values.fixedCharges),
      additionalChargesPaise: paise(values.additionalCharges),
      taxPaise: paise(values.tax),
      adjustmentsPaise: paise(values.adjustments),
    })
    const formatted = formatCurrency(total)
    const preview = target.form.querySelector<HTMLInputElement>('[data-utilities-total-preview]')
    if (preview) preview.value = formatted
    const previewTotal = target.form.querySelector<HTMLElement>('[data-utilities-preview-total]')
    if (previewTotal) previewTotal.textContent = formatted
  }

  function handleHashChange(): void {
    const next = currentView()
    if (!next) return
    activeView = next
    notice = ''
    error = ''
    render()
    void refresh()
  }

  function handleDataChanged(): void {
    if (currentView()) void refresh()
  }

  doc.addEventListener('submit', handleSubmit)
  doc.addEventListener('click', handleClick)
  doc.addEventListener('change', handleChange)
  doc.addEventListener('input', handleInput)
  view.addEventListener('hashchange', handleHashChange)
  view.addEventListener('paynote:data-changed', handleDataChanged)

  activeView = currentView() ?? 'overview'
  void refresh()

  return {
    refresh,
    destroy() {
      destroyed = true
      doc.removeEventListener('submit', handleSubmit)
      doc.removeEventListener('click', handleClick)
      doc.removeEventListener('change', handleChange)
      doc.removeEventListener('input', handleInput)
      view.removeEventListener('hashchange', handleHashChange)
      view.removeEventListener('paynote:data-changed', handleDataChanged)
    },
  }
}
