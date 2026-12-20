import type {
  BackupFile,
  RestoreMode,
  RestoreSummary,
} from '../domain/backup.ts'
import type { ReportSummary } from '../domain/reports.ts'

import type { DbProfile } from './profile.ts'
import type { DatabaseInfo, DbInitResult } from './protocol.ts'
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

export interface StorageHealth extends DatabaseInfo {
  usageBytes: number
  quotaBytes: number | null
  persistent: boolean
}

export interface DataStore {
  init(): Promise<DbInitResult>
  close(): Promise<void>
  health(): Promise<StorageHealth>
  getProfile(): DbProfile
  switchProfile(profile: DbProfile): Promise<DbInitResult>
  setKey(key: Uint8Array | null): void

  listCustomers(options?: CustomerListOptions): Promise<ListResult<Customer>>
  getCustomer(id: string): Promise<Customer>
  getCustomerDetail(id: string): Promise<CustomerDetail>
  isCustomerNameTaken(name: string, excludeId?: string | null): Promise<boolean>
  createCustomer(input: CustomerInput): Promise<Customer>
  updateCustomer(id: string, input: CustomerInput): Promise<Customer>
  deleteCustomer(id: string): Promise<void>

  listProperties(options?: PropertyListOptions): Promise<ListResult<Property>>
  getProperty(id: string): Promise<Property>
  getPropertyDetail(id: string): Promise<PropertyDetail>
  createProperty(input: PropertyInput): Promise<Property>
  updateProperty(id: string, input: PropertyInput): Promise<Property>
  deleteProperty(id: string): Promise<void>

  listReceipts(options?: ReceiptListOptions): Promise<ListResult<ReceiptSummary>>
  getReceipt(id: string): Promise<Receipt>
  createReceipt(input: ReceiptInput): Promise<Receipt>
  updateReceipt(id: string, input: ReceiptInput): Promise<Receipt>
  deleteReceipt(id: string): Promise<void>
  addReceiptPayment(id: string, input: ReceiptPaymentInput): Promise<Receipt>
  deleteReceiptPayment(id: string, paymentId: string): Promise<Receipt>

  listTransactions(options?: any): Promise<ListResult<any>>
  getTransaction(id: string): Promise<any>
  createTransaction(input: any): Promise<any>
  updateTransaction(id: string, input: any): Promise<any>
  deleteTransaction(id: string): Promise<void>

  listLoans(options?: any): Promise<ListResult<any>>
  getLoan(id: string): Promise<any>
  createLoan(input: any): Promise<any>
  updateLoan(id: string, input: any): Promise<any>
  deleteLoan(id: string): Promise<void>
  addLoanPayment(loanId: string, input: any): Promise<any>

  listAccounts(options?: any): Promise<ListResult<any>>
  getAccount(id: string): Promise<any>
  createAccount(input: any): Promise<any>
  updateAccount(id: string, input: any): Promise<any>
  deleteAccount(id: string): Promise<void>
  transferBetweenAccounts(input: any): Promise<{ ok: true }>
  reconcileAccount(id: string, input: any): Promise<any>
  listAccountTransactions(id: string, options?: any): Promise<any>

  listSettings(): Promise<SettingRecord[]>
  setSettings(values: Record<string, string>): Promise<SettingRecord[]>
  getReportSummary(options?: ReportOptions): Promise<ReportSummary>

  exportBackup(): Promise<BackupFile>
  restoreBackup(backup: BackupFile, mode: RestoreMode): Promise<RestoreSummary>
  deleteAllData(): Promise<null>
}
