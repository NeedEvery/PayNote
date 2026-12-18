import type {
  BackupFile,
  RestoreMode,
  RestoreSummary,
} from '../domain/backup.ts'
import type { ReportSummary } from '../domain/reports.ts'

import { DATABASE_WORKER_FILE } from './constants.ts'
import type { DataStore, StorageHealth } from './data-store.ts'
import {
  DbClientError,
  DbTimeoutError,
  deserializeError,
} from './errors.ts'
import {
  getActiveProfile,
  type DbProfile,
} from './profile.ts'
import {
  isDbResponse,
  type DbInitResult,
  type DbMethod,
  type DbMethodMap,
} from './protocol.ts'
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

export interface WorkerLike {
  postMessage(message: unknown): void
  onmessage: ((event: MessageEvent<unknown>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null
  terminate(): void
}

export type SqliteHealth = StorageHealth

export interface SqliteClientOptions {
  createWorker?: () => WorkerLike
  timeoutMs?: number
  profile?: DbProfile
  key?: Uint8Array
}

interface PendingRequest {
  resolve(value: unknown): void
  reject(reason: unknown): void
  timer: ReturnType<typeof setTimeout>
}

const DEFAULT_TIMEOUT_MS = 15_000

function defaultCreateWorker(): WorkerLike {
  if (typeof Worker === 'undefined') {
    throw new DbClientError('Web Workers are not available in this browser.')
  }

  const baseUrl =
    typeof document !== 'undefined'
      ? document.baseURI
      : globalThis.location.href
  const worker = new Worker(new URL(DATABASE_WORKER_FILE, baseUrl), {
    type: 'module',
    name: 'paynote-sqlite',
  })

  return worker as unknown as WorkerLike
}

export class SqliteClient implements DataStore {
  private readonly createWorker: () => WorkerLike
  private readonly timeoutMs: number
  private profile: DbProfile
  private key: Uint8Array | null
  private worker: WorkerLike | null = null
  private pending = new Map<number, PendingRequest>()
  private nextId = 1
  private initPromise: Promise<DbInitResult> | null = null
  private initResult: DbInitResult | null = null

  constructor(options: SqliteClientOptions = {}) {
    this.createWorker = options.createWorker ?? defaultCreateWorker
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.profile = options.profile ?? getActiveProfile()
    this.key = options.key ? new Uint8Array(options.key) : null
  }

  setKey(key: Uint8Array | null): void {
    this.key = key ? new Uint8Array(key) : null
  }

  getProfile(): DbProfile {
    return this.profile
  }

  async init(): Promise<DbInitResult> {
    if (this.initResult) {
      return this.initResult
    }

    if (!this.initPromise) {
      this.initPromise = this.send('init', {
        profile: this.profile,
        key: this.key ?? undefined,
      })
        .then(async (result) => {
          this.initResult = result
          await requestPersistentStorage()
          return result
        })
        .catch((error: unknown) => {
          this.initPromise = null
          throw error
        })
    }

    return this.initPromise
  }

  async switchProfile(profile: DbProfile): Promise<DbInitResult> {
    if (profile === this.profile && this.initResult) {
      return this.initResult
    }

    if (this.initPromise) {
      await this.initPromise.catch(() => undefined)
    }

    if (profile === this.profile && this.initResult) {
      return this.initResult
    }

    const previousProfile = this.profile
    const previousInitResult = this.initResult
    this.profile = profile
    this.initPromise = null
    this.initResult = null

    try {
      const result = await this.send('init', {
        profile,
        key: this.key ?? undefined,
      })
      this.initResult = result
      await requestPersistentStorage()
      return result
    } catch (error) {
      this.profile = previousProfile
      this.initResult = previousInitResult
      throw error
    }
  }

  async health(): Promise<SqliteHealth> {
    await this.init()

    const [databaseHealth, storage] = await Promise.all([
      this.request('health'),
      readStorageEstimate(),
    ])

    return {
      ...databaseHealth,
      ...storage,
    }
  }

  listCustomers(
    options?: CustomerListOptions,
  ): Promise<ListResult<Customer>> {
    return this.request('customers.list', options)
  }

  getCustomer(id: string): Promise<Customer> {
    return this.request('customers.get', { id })
  }

  getCustomerDetail(id: string): Promise<CustomerDetail> {
    return this.request('customers.detail', { id })
  }

  isCustomerNameTaken(
    name: string,
    excludeId?: string | null,
  ): Promise<boolean> {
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

  listProperties(
    options?: PropertyListOptions,
  ): Promise<ListResult<Property>> {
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

  listReceipts(
    options?: ReceiptListOptions,
  ): Promise<ListResult<ReceiptSummary>> {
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
    return this.request('settings.list')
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
    return this.request('backup.export')
  }

  restoreBackup(backup: BackupFile, mode: RestoreMode): Promise<RestoreSummary> {
    return this.request('backup.restore', { backup, mode })
  }

  deleteAllData(): Promise<null> {
    return this.request('backup.deleteAll')
  }

  async close(): Promise<void> {
    if (!this.worker) {
      return
    }

    try {
      await this.request('close')
    } catch {
      this.rejectPending(new DbClientError('The database connection was closed.'))
    } finally {
      this.worker?.terminate()
      this.worker = null
      this.key = null
      this.initPromise = null
      this.initResult = null
      this.rejectPending(new DbClientError('The database connection was closed.'))
    }
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) {
      return this.worker
    }

    let worker: WorkerLike

    try {
      worker = this.createWorker()
    } catch (error) {
      throw error instanceof Error
        ? new DbClientError(error.message)
        : new DbClientError('The database worker could not be created.')
    }

    worker.onmessage = (event) => {
      this.handleMessage(event.data)
    }
    worker.onerror = (event) => {
      this.handleCrash(
        new DbClientError(event.message || 'The database worker crashed.'),
      )
    }
    worker.onmessageerror = () => {
      this.handleCrash(
        new DbClientError('The database worker sent an unreadable message.'),
      )
    }

    this.worker = worker
    return worker
  }

  private handleMessage(message: unknown) {
    if (!isDbResponse(message)) {
      return
    }

    const pending = this.pending.get(message.id)

    if (!pending) {
      return
    }

    this.pending.delete(message.id)
    clearTimeout(pending.timer)

    if (message.ok) {
      pending.resolve(message.result)
    } else {
      pending.reject(deserializeError(message.error))
    }
  }

  private handleCrash(error: DbClientError) {
    this.worker?.terminate()
    this.worker = null
    this.initPromise = null
    this.initResult = null
    this.rejectPending(error)
  }

  private rejectPending(error: Error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }

    this.pending.clear()
  }

  private async request<M extends DbMethod>(
    method: M,
    params?: DbMethodMap[M]['params'],
  ): Promise<DbMethodMap[M]['result']> {
    if (method !== 'init' && method !== 'close') {
      await this.init()
    }

    return this.send(method, params)
  }

  private send<M extends DbMethod>(
    method: M,
    params?: DbMethodMap[M]['params'],
  ): Promise<DbMethodMap[M]['result']> {
    const worker = this.ensureWorker()
    const id = this.nextId
    this.nextId += 1

    return new Promise<DbMethodMap[M]['result']>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(
          new DbTimeoutError(
            `The database did not answer the "${method}" request in time.`,
          ),
        )
      }, this.timeoutMs)

      this.pending.set(id, {
        resolve: (value) => {
          resolve(value as DbMethodMap[M]['result'])
        },
        reject,
        timer,
      })

      try {
        worker.postMessage({ id, method, params })
      } catch (error) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(
          error instanceof Error
            ? new DbClientError(error.message)
            : new DbClientError('The database request could not be sent.'),
        )
      }
    })
  }
}

async function readStorageEstimate(): Promise<{
  usageBytes: number
  quotaBytes: number | null
  persistent: boolean
}> {
  let usageBytes = 0
  let quotaBytes: number | null = null
  let persistent = false

  try {
    const estimate = await globalThis.navigator?.storage?.estimate?.()
    usageBytes = typeof estimate?.usage === 'number' ? estimate.usage : 0
    quotaBytes = typeof estimate?.quota === 'number' ? estimate.quota : null
  } catch {
    usageBytes = 0
    quotaBytes = null
  }

  try {
    persistent = (await globalThis.navigator?.storage?.persisted?.()) ?? false
  } catch {
    persistent = false
  }

  return { usageBytes, quotaBytes, persistent }
}

async function requestPersistentStorage() {
  const storage = globalThis.navigator?.storage

  if (!storage?.persisted || !storage.persist) {
    return
  }

  try {
    if (!(await storage.persisted())) {
      await storage.persist()
    }
  } catch {
    return
  }
}
