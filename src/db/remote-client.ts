import type {
  BackupFile,
  RestoreMode,
  RestoreSummary,
} from '../domain/backup.ts'
import type { ReportSummary } from '../domain/reports.ts'

import type { DataStore, StorageHealth } from './data-store.ts'
import { DbClientError } from './errors.ts'
import type { DbProfile } from './profile.ts'
import { getActiveProfile } from './profile.ts'
import type { DbInitResult, DbMethod, DbMethodMap } from './protocol.ts'
import type { ReportOptions } from './reports.ts'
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
  SettingRecord,
} from './types.ts'

export interface RemoteClientOptions {
  baseUrl?: string
  profile?: DbProfile
  fetch?: typeof fetch
}

interface RpcResponse {
  ok: boolean
  result?: unknown
  error?: { message?: string; name?: string; code?: string }
}

export class RemoteDataStore implements DataStore {
  private readonly baseUrl: string
  private readonly fetcher: typeof fetch
  private profile: DbProfile

  constructor(options: RemoteClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? ''
    this.fetcher = options.fetch ?? fetch.bind(globalThis)
    this.profile = options.profile ?? getActiveProfile()
  }

  setKey(_key: Uint8Array | null): void {
    // Server-side store does not use a client encryption key.
  }

  getProfile(): DbProfile {
    return this.profile
  }

  async init(): Promise<DbInitResult> {
    return this.request('init', { profile: this.profile })
  }

  async close(): Promise<void> {
    // No persistent client connection.
  }

  async health(): Promise<StorageHealth> {
    const info = await this.request('health', undefined)
    return {
      ...info,
      usageBytes: 0,
      quotaBytes: null,
      persistent: true,
    }
  }

  async switchProfile(profile: DbProfile): Promise<DbInitResult> {
    const result = await this.request('init', { profile })
    this.profile = profile
    return result
  }

  listCustomers(options?: CustomerListOptions): Promise<ListResult<Customer>> {
    return this.request('customers.list', options)
  }
  getCustomer(id: string): Promise<Customer> {
    return this.request('customers.get', { id })
  }
  getCustomerDetail(id: string): Promise<CustomerDetail> {
    return this.request('customers.detail', { id })
  }
  isCustomerNameTaken(name: string, excludeId?: string | null): Promise<boolean> {
    return this.request('customers.nameTaken', { name, excludeId })
  }
  createCustomer(input: CustomerInput): Promise<Customer> {
    return this.request('customers.create', input)
  }
  updateCustomer(id: string, input: CustomerInput): Promise<Customer> {
    return this.request('customers.update', { id, input })
  }
  async deleteCustomer(id: string): Promise<void> {
    await this.request('customers.delete', { id })
  }

  listProperties(options?: PropertyListOptions): Promise<ListResult<Property>> {
    return this.request('properties.list', options)
  }
  getProperty(id: string): Promise<Property> {
    return this.request('properties.get', { id })
  }
  getPropertyDetail(id: string): Promise<PropertyDetail> {
    return this.request('properties.detail', { id })
  }
  createProperty(input: PropertyInput): Promise<Property> {
    return this.request('properties.create', input)
  }
  updateProperty(id: string, input: PropertyInput): Promise<Property> {
    return this.request('properties.update', { id, input })
  }
  async deleteProperty(id: string): Promise<void> {
    await this.request('properties.delete', { id })
  }

  listReceipts(options?: ReceiptListOptions): Promise<ListResult<ReceiptSummary>> {
    return this.request('receipts.list', options)
  }
  getReceipt(id: string): Promise<Receipt> {
    return this.request('receipts.get', { id })
  }
  createReceipt(input: ReceiptInput): Promise<Receipt> {
    return this.request('receipts.create', input)
  }
  updateReceipt(id: string, input: ReceiptInput): Promise<Receipt> {
    return this.request('receipts.update', { id, input })
  }
  async deleteReceipt(id: string): Promise<void> {
    await this.request('receipts.delete', { id })
  }
  addReceiptPayment(id: string, input: ReceiptPaymentInput): Promise<Receipt> {
    return this.request('receipts.addPayment', { id, input })
  }
  deleteReceiptPayment(id: string, paymentId: string): Promise<Receipt> {
    return this.request('receipts.deletePayment', { id, paymentId })
  }

  listTransactions(options?: any): Promise<ListResult<any>> { return this.request('transactions.list', options) }
  getTransaction(id: string): Promise<any> { return this.request('transactions.get', { id }) }
  createTransaction(input: any): Promise<any> { return this.request('transactions.create', input) }
  updateTransaction(id: string, input: any): Promise<any> { return this.request('transactions.update', { id, input }) }
  async deleteTransaction(id: string): Promise<void> { await this.request('transactions.delete', { id }) }
  listLoans(options?: any): Promise<ListResult<any>> { return this.request('loans.list', options) }
  getLoan(id: string): Promise<any> { return this.request('loans.get', { id }) }
  createLoan(input: any): Promise<any> { return this.request('loans.create', input) }
  updateLoan(id: string, input: any): Promise<any> { return this.request('loans.update', { id, input }) }
  async deleteLoan(id: string): Promise<void> { await this.request('loans.delete', { id }) }
  addLoanPayment(loanId: string, input: any): Promise<any> { return this.request('loans.addPayment', { loanId, input }) }

  listAccounts(options?: any): Promise<ListResult<any>> { return this.request('accounts.list', options) }
  getAccount(id: string): Promise<any> { return this.request('accounts.get', { id }) }
  createAccount(input: any): Promise<any> { return this.request('accounts.create', input) }
  updateAccount(id: string, input: any): Promise<any> { return this.request('accounts.update', { id, input }) }
  async deleteAccount(id: string): Promise<void> { await this.request('accounts.delete', { id }) }
  transferBetweenAccounts(input: any): Promise<{ ok: true }> { return this.request('accounts.transfer', input) }
  reconcileAccount(id: string, input: any): Promise<any> { return this.request('accounts.reconcile', { id, input }) }
  listAccountTransactions(id: string, options?: any): Promise<any> { return this.request('accounts.transactions', { id, options }) }

  listSettings(): Promise<SettingRecord[]> {
    return this.request('settings.list', undefined)
  }
  setSettings(values: Record<string, string>): Promise<SettingRecord[]> {
    return this.request('settings.set', { values })
  }
  getReportSummary(options?: ReportOptions): Promise<ReportSummary> {
    return this.request('reports.summary', options)
  }

  listUtilityMeters(options?: any) { return this.request('utilities.meters.list', options) as any }
  getUtilityMeter(id: string) { return this.request('utilities.meters.get', { id }) as any }
  getUtilityMeterDetail(id: string) { return this.request('utilities.meters.detail', { id }) as any }
  createUtilityMeter(input: any) { return this.request('utilities.meters.create', input) as any }
  updateUtilityMeter(id: string, input: any) { return this.request('utilities.meters.update', { id, input }) as any }
  async deleteUtilityMeter(id: string) { await this.request('utilities.meters.delete', { id }) }
  listUtilityReadings(options?: any) { return this.request('utilities.readings.list', options) as any }
  getUtilityReading(id: string) { return this.request('utilities.readings.get', { id }) as any }
  createUtilityReading(input: any) { return this.request('utilities.readings.create', input) as any }
  updateUtilityReading(id: string, input: any) { return this.request('utilities.readings.update', { id, input }) as any }
  async deleteUtilityReading(id: string) { await this.request('utilities.readings.delete', { id }) }
  listUtilityBills(options?: any) { return this.request('utilities.bills.list', options) as any }
  getUtilityBill(id: string) { return this.request('utilities.bills.get', { id }) as any }
  getUtilityBillDetail(id: string) { return this.request('utilities.bills.detail', { id }) as any }
  createUtilityBill(input: any) { return this.request('utilities.bills.create', input) as any }
  updateUtilityBill(id: string, input: any) { return this.request('utilities.bills.update', { id, input }) as any }
  async deleteUtilityBill(id: string) { await this.request('utilities.bills.delete', { id }) }
  listUtilityPayments(options?: any) { return this.request('utilities.payments.list', options) as any }
  addUtilityPayment(billId: string, input: any) { return this.request('utilities.payments.add', { billId, input }) as any }
  getUtilityOverview(options?: any) { return this.request('utilities.overview', options) as any }
  exportBackup(): Promise<BackupFile> {
    return this.request('backup.export', undefined)
  }
  restoreBackup(backup: BackupFile, mode: RestoreMode): Promise<RestoreSummary> {
    return this.request('backup.restore', { backup, mode })
  }
  deleteAllData(): Promise<null> {
    return this.request('backup.deleteAll', undefined)
  }

  private async request<M extends DbMethod>(
    method: M,
    params: DbMethodMap[M]['params'],
  ): Promise<DbMethodMap[M]['result']> {
    const response = await this.fetcher(`${this.baseUrl}/api/db`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method, params, profile: this.profile }),
    })

    let payload: RpcResponse

    try {
      payload = (await response.json()) as RpcResponse
    } catch {
      throw new DbClientError(`Server request failed (${response.status}).`)
    }

    if (!response.ok || !payload.ok) {
      const err = payload.error
      const message = typeof err === 'string'
        ? err
        : err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string'
          ? (err as { message: string }).message
          : `Server request failed (${response.status}).`
      throw new DbClientError(message)
    }

    return payload.result as DbMethodMap[M]['result']
  }
}
