import type {
  BackupFile,
  RestoreMode,
  RestoreSummary,
} from '../domain/backup.ts'
import type { ReportSummary } from '../domain/reports.ts'
import type { DbProfile } from './profile.ts'
import type { ReportOptions } from './reports.ts'
import type { SettingRecord } from './types.ts'
import type {
  Customer,
  CustomerDetail,
  CustomerInput,
  CustomerListOptions,
  ListResult,
  Property,
  PropertyDetail,
  PropertyInput,
  PropertyListOptions,
  Receipt,
  ReceiptInput,
  ReceiptListOptions,
  ReceiptPaymentInput,
  ReceiptSummary,
} from './types.ts'

export interface DbErrorPayload {
  name: string
  code: string
  message: string
}

export interface DatabaseInfo {
  schemaVersion: number
  recordCount: number
  databasePath: string
  storageType: string
}

export type DbInitResult = DatabaseInfo
export type DbHealthResult = DatabaseInfo

const DB_METHODS = [
  'init',
  'health',
  'close',
  'customers.list',
  'customers.get',
  'customers.detail',
  'customers.nameTaken',
  'customers.create',
  'customers.update',
  'customers.delete',
  'properties.list',
  'properties.get',
  'properties.detail',
  'properties.create',
  'properties.update',
  'properties.delete',
  'receipts.list',
  'receipts.get',
  'receipts.create',
  'receipts.update',
  'receipts.delete',
  'receipts.addPayment',
  'receipts.deletePayment',
  'transactions.list',
  'transactions.get',
  'transactions.create',
  'transactions.update',
  'transactions.delete',
  'loans.list',
  'loans.get',
  'loans.create',
  'loans.update',
  'loans.delete',
  'loans.addPayment',
  'accounts.list',
  'accounts.get',
  'accounts.create',
  'accounts.update',
  'accounts.delete',
  'accounts.transfer',
  'accounts.reconcile',
  'accounts.transactions',
  'settings.list',
  'settings.set',
  'reports.summary',
  'backup.export',
  'backup.restore',
  'backup.deleteAll',
  'utilities.meters.list',
  'utilities.meters.get',
  'utilities.meters.detail',
  'utilities.meters.create',
  'utilities.meters.update',
  'utilities.meters.delete',
  'utilities.readings.list',
  'utilities.readings.get',
  'utilities.readings.create',
  'utilities.readings.update',
  'utilities.readings.delete',
  'utilities.bills.list',
  'utilities.bills.get',
  'utilities.bills.detail',
  'utilities.bills.create',
  'utilities.bills.update',
  'utilities.bills.delete',
  'utilities.payments.list',
  'utilities.payments.add',
  'utilities.overview',
] as const

export type DbMethod = (typeof DB_METHODS)[number]

export interface DbMethodMap {
  init: {
    params: { profile?: DbProfile; key?: Uint8Array } | undefined
    result: DbInitResult
  }
  health: { params: undefined; result: DbHealthResult }
  close: { params: undefined; result: null }
  'customers.list': {
    params: CustomerListOptions | undefined
    result: ListResult<Customer>
  }
  'customers.get': { params: { id: string }; result: Customer }
  'customers.detail': { params: { id: string }; result: CustomerDetail }
  'customers.nameTaken': {
    params: { name: string; excludeId?: string | null }
    result: boolean
  }
  'customers.create': { params: CustomerInput; result: Customer }
  'customers.update': {
    params: { id: string; input: CustomerInput }
    result: Customer
  }
  'customers.delete': { params: { id: string }; result: null }
  'properties.list': {
    params: PropertyListOptions | undefined
    result: ListResult<Property>
  }
  'properties.get': { params: { id: string }; result: Property }
  'properties.detail': { params: { id: string }; result: PropertyDetail }
  'properties.create': { params: PropertyInput; result: Property }
  'properties.update': {
    params: { id: string; input: PropertyInput }
    result: Property
  }
  'properties.delete': { params: { id: string }; result: null }
  'receipts.list': {
    params: ReceiptListOptions | undefined
    result: ListResult<ReceiptSummary>
  }
  'receipts.get': { params: { id: string }; result: Receipt }
  'receipts.create': { params: ReceiptInput; result: Receipt }
  'receipts.update': {
    params: { id: string; input: ReceiptInput }
    result: Receipt
  }
  'receipts.delete': { params: { id: string }; result: null }
  'receipts.addPayment': {
    params: { id: string; input: ReceiptPaymentInput }
    result: Receipt
  }
  'receipts.deletePayment': {
    params: { id: string; paymentId: string }
    result: Receipt
  }
  'transactions.list': { params: any; result: ListResult<any> }
  'transactions.get': { params: { id: string }; result: any }
  'transactions.create': { params: any; result: any }
  'transactions.update': { params: { id: string; input: any }; result: any }
  'transactions.delete': { params: { id: string }; result: null }
  'loans.list': { params: any; result: ListResult<any> }
  'loans.get': { params: { id: string }; result: any }
  'loans.create': { params: any; result: any }
  'loans.update': { params: { id: string; input: any }; result: any }
  'loans.delete': { params: { id: string }; result: null }
  'loans.addPayment': { params: { loanId: string; input: any }; result: any }
  'accounts.list': { params: any; result: ListResult<any> }
  'accounts.get': { params: { id: string }; result: any }
  'accounts.create': { params: any; result: any }
  'accounts.update': { params: { id: string; input: any }; result: any }
  'accounts.delete': { params: { id: string }; result: null }
  'accounts.transfer': { params: any; result: { ok: true } }
  'accounts.reconcile': { params: { id: string; input: any }; result: any }
  'accounts.transactions': { params: { id: string; options?: any }; result: any }
  'settings.list': { params: undefined; result: SettingRecord[] }
  'settings.set': {
    params: { values: Record<string, string> }
    result: SettingRecord[]
  }
  'reports.summary': {
    params: ReportOptions | undefined
    result: ReportSummary
  }
  'backup.export': { params: undefined; result: BackupFile }
  'backup.restore': {
    params: { backup: BackupFile; mode: RestoreMode }
    result: RestoreSummary
  },
  'backup.deleteAll': {
    params: undefined
    result: null
  }
  'utilities.meters.list': { params: import('./types.ts').UtilityMeterListOptions | undefined; result: ListResult<import('./types.ts').UtilityMeter> }
  'utilities.meters.get': { params: { id: string }; result: import('./types.ts').UtilityMeter }
  'utilities.meters.detail': { params: { id: string }; result: import('./types.ts').UtilityMeterDetail }
  'utilities.meters.create': { params: import('./types.ts').UtilityMeterInput; result: import('./types.ts').UtilityMeter }
  'utilities.meters.update': { params: { id: string; input: import('./types.ts').UtilityMeterInput }; result: import('./types.ts').UtilityMeter }
  'utilities.meters.delete': { params: { id: string }; result: null }
  'utilities.readings.list': { params: import('./types.ts').UtilityReadingListOptions | undefined; result: ListResult<import('./types.ts').UtilityReading> }
  'utilities.readings.get': { params: { id: string }; result: import('./types.ts').UtilityReading }
  'utilities.readings.create': { params: import('./types.ts').UtilityReadingInput; result: import('./types.ts').UtilityReading }
  'utilities.readings.update': { params: { id: string; input: import('./types.ts').UtilityReadingInput }; result: import('./types.ts').UtilityReading }
  'utilities.readings.delete': { params: { id: string }; result: null }
  'utilities.bills.list': { params: import('./types.ts').UtilityBillListOptions | undefined; result: ListResult<import('./types.ts').UtilityBill> }
  'utilities.bills.get': { params: { id: string }; result: import('./types.ts').UtilityBill }
  'utilities.bills.detail': { params: { id: string }; result: import('./types.ts').UtilityBillDetail }
  'utilities.bills.create': { params: import('./types.ts').UtilityBillInput; result: import('./types.ts').UtilityBill }
  'utilities.bills.update': { params: { id: string; input: import('./types.ts').UtilityBillInput }; result: import('./types.ts').UtilityBill }
  'utilities.bills.delete': { params: { id: string }; result: null }
  'utilities.payments.list': { params: import('./types.ts').UtilityPaymentListOptions | undefined; result: ListResult<import('./types.ts').UtilityPayment> }
  'utilities.payments.add': { params: { billId: string; input: import('./types.ts').UtilityPaymentInput }; result: import('./types.ts').UtilityBill }
  'utilities.overview': { params: { startDate?: string | null; endDate?: string | null; propertyId?: string | null; utilityType?: import('./types.ts').UtilityType | null; billKind?: import('./types.ts').UtilityBillKind | null } | undefined; result: import('./types.ts').UtilityOverview }
}

export type DbRequest<M extends DbMethod = DbMethod> = {
  [K in M]: {
    id: number
    method: K
    params?: DbMethodMap[K]['params']
  }
}[M]

export type DbResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: DbErrorPayload }

export function isDbRequest(value: unknown): value is DbRequest {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const request = value as Record<string, unknown>
  return (
    Number.isInteger(request.id) &&
    typeof request.method === 'string' &&
    (DB_METHODS as readonly string[]).includes(request.method)
  )
}

export function isDbResponse(value: unknown): value is DbResponse {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const response = value as Record<string, unknown>
  return Number.isInteger(response.id) && typeof response.ok === 'boolean'
}
