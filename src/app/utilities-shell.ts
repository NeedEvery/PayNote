import {
  UTILITY_BILL_KINDS,
  UTILITY_BILL_STATUSES,
  UTILITY_METER_STATUSES,
  UTILITY_METER_TYPES,
  UTILITY_TYPES,
  billKindLabel,
  billStatusLabel,
  meterStatusLabel,
  meterTypeLabel,
  utilityTypeLabel,
} from '../domain/utilities.ts'

export const UTILITY_ROUTES = {
  overview: '/utilities',
  meters: '/utilities/meters',
  readings: '/utilities/readings',
  billing: '/utilities/billing',
  payments: '/utilities/payments',
  reports: '/utilities/reports',
} as const

export type UtilitiesView = keyof typeof UTILITY_ROUTES

const ROUTE_TO_VIEW = new Map<string, UtilitiesView>(
  (Object.entries(UTILITY_ROUTES) as Array<[UtilitiesView, string]>).map(([view, path]) => [path, view]),
)

export const UTILITY_VIEWS = Object.keys(UTILITY_ROUTES) as UtilitiesView[]

export function viewForPath(path: string): UtilitiesView | null {
  const normalized = path.replace(/^#/, '').replace(/\/+$/, '') || '/'
  return ROUTE_TO_VIEW.get(normalized) ?? null
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function option(
  value: string,
  label: string,
  selected: string | null | undefined,
): string {
  return `<option value="${escapeHtml(value)}"${String(value) === String(selected ?? '') ? ' selected' : ''}>${escapeHtml(label)}</option>`
}

export function utilityTypeOptions(selected?: string | null): string {
  return UTILITY_TYPES.map((value) => option(value, utilityTypeLabel(value), selected)).join('')
}

export function meterTypeOptions(selected?: string | null): string {
  return UTILITY_METER_TYPES.map((value) => option(value, meterTypeLabel(value), selected)).join('')
}

export function meterStatusOptions(selected?: string | null): string {
  return UTILITY_METER_STATUSES.map((value) => option(value, meterStatusLabel(value), selected)).join('')
}

export function billKindOptions(selected?: string | null): string {
  return UTILITY_BILL_KINDS.map((value) => option(value, billKindLabel(value), selected)).join('')
}

export function billStatusOptions(selected?: string | null): string {
  return UTILITY_BILL_STATUSES.map((value) => option(value, billStatusLabel(value), selected)).join('')
}

export function optionList(
  items: Array<{ id: string; label: string }>,
  selected: string | null | undefined,
  placeholder: string,
): string {
  return option('', placeholder, selected) + items.map((item) => option(item.id, item.label, selected)).join('')
}

export function noticeHtml(message: string): string {
  return message ? `<p class="notice notice-warning" role="alert">${escapeHtml(message)}</p>` : ''
}

export function emptyHtml(title: string, message: string): string {
  return `<div class="utility-empty"><p class="utility-empty-title">${escapeHtml(title)}</p><p>${escapeHtml(message)}</p></div>`
}

export function sortOptions(selected: string): string {
  const values: Array<[string, string]> = [
    ['name:asc', 'Name A–Z'],
    ['name:desc', 'Name Z–A'],
    ['createdAt:desc', 'Newest first'],
    ['createdAt:asc', 'Oldest first'],
  ]
  return values.map(([value, label]) => option(value, label, selected)).join('')
}

export function dateSortOptions(selected: string): string {
  const values: Array<[string, string]> = [
    ['readingDate:desc', 'Newest first'],
    ['readingDate:asc', 'Oldest first'],
    ['createdAt:desc', 'Recently added'],
  ]
  return values.map(([value, label]) => option(value, label, selected)).join('')
}

export function billSortOptions(selected: string): string {
  const values: Array<[string, string]> = [
    ['billDate:desc', 'Newest first'],
    ['billDate:asc', 'Oldest first'],
    ['dueDate:asc', 'Due soonest'],
    ['totalPaise:desc', 'Highest amount'],
  ]
  return values.map(([value, label]) => option(value, label, selected)).join('')
}
