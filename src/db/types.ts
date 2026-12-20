import type { ReceiptStatus } from '../domain/receipt-status.ts'
import type { ReceiptDirection } from '../domain/receipt-direction.ts'
import type { ContactType } from '../domain/contacts.ts'
import type { TransactionKind } from '../domain/transactions.ts'
import type { LoanDirection, LoanStatus } from '../domain/loans.ts'

export const PROPERTY_TYPES = ['house', 'godown', 'shop', 'other'] as const

export type PropertyType = (typeof PROPERTY_TYPES)[number]

export type SortDirection = 'asc' | 'desc'
export type CustomerSortField = 'name' | 'createdAt' | 'updatedAt'
export type ContactSortField = CustomerSortField
export type PropertySortField = 'name' | 'createdAt' | 'updatedAt'

export interface PageOptions {
  limit?: number
  offset?: number
}

export interface ListResult<T> {
  items: T[]
  total: number
  limit: number
  offset: number
}

export interface Contact {
  id: string
  contactType: ContactType
  fullName: string
  phone: string
  email: string | null
  address: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface ContactInput {
  contactType?: ContactType
  fullName: string
  phone?: string | null
  email?: string | null
  address?: string | null
  notes?: string | null
}

export interface ContactListOptions extends PageOptions {
  search?: string | null
  contactType?: ContactType | null
  sortBy?: ContactSortField | null
  sortDirection?: SortDirection | null
}

export type Customer = Contact
export type CustomerInput = ContactInput
export type CustomerListOptions = ContactListOptions

export interface Property {
  id: string
  name: string
  propertyType: PropertyType
  propertyNumber: string | null
  address: string | null
  description: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface PropertyInput {
  name: string
  propertyType: PropertyType
  propertyNumber?: string | null
  address?: string | null
  description?: string | null
  notes?: string | null
}

export interface PropertyListOptions extends PageOptions {
  search?: string | null
  propertyType?: PropertyType | null
  sortBy?: PropertySortField | null
  sortDirection?: SortDirection | null
}

export interface ReceiptDetail {
  fieldKey: string
  fieldValue: string
}

interface ReceiptDetailInput {
  fieldKey: string
  fieldValue: string
}

export interface ReceiptItem {
  description: string
  quantity: number
  ratePaise: number
  discountPaise: number
  lineTotalPaise: number
}

interface ReceiptItemInput {
  description: string
  quantity: number
  ratePaise: number
  discountPaise?: number
}

export interface ReceiptPayment {
  id: string
  receiptId: string
  amountPaise: number
  paymentDate: string
  paymentMethod: string
  account: string
  referenceNumber: string | null
  notes: string | null
  transactionId: string | null
  createdAt: string
}

export interface ReceiptPaymentInput {
  amountPaise: number
  paymentDate?: string | null
  paymentMethod?: string | null
  account?: string | null
  referenceNumber?: string | null
  notes?: string | null
}

export interface ReceiptSummary {
  id: string
  receiptNumber: string
  receiptType: string
  direction: ReceiptDirection
  customerId: string | null
  customerName: string | null
  propertyId: string | null
  propertyName: string | null
  propertyType?: PropertyType | null
  receiptDate: string
  paymentPeriod: string | null
  amountPaise: number
  paidPaise: number
  outstandingPaise: number
  paymentMethod: string
  status: ReceiptStatus
  verificationToken?: string
  publiclyVisible?: boolean
  referenceNumber: string | null
  description: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface Receipt extends ReceiptSummary {
  details: ReceiptDetail[]
  items: ReceiptItem[]
  payments: ReceiptPayment[]
}

export interface ReceiptInput {
  receiptType: string
  direction?: ReceiptDirection
  customerId?: string | null
  propertyId?: string | null
  receiptDate?: string | null
  paymentPeriod?: string | null
  amountPaise: number
  paymentMethod: string
  referenceNumber?: string | null
  description?: string | null
  notes?: string | null
  status?: ReceiptStatus
  publiclyVisible?: boolean
  initialPayment?: ReceiptPaymentInput | null
  details?: ReceiptDetailInput[]
  items?: ReceiptItemInput[]
}

export interface ReceiptListOptions extends PageOptions {
  search?: string | null
  receiptType?: string | null
  direction?: ReceiptDirection | null
  customerId?: string | null
  propertyId?: string | null
  fromDate?: string | null
  toDate?: string | null
  status?: ReceiptStatus | null
  minAmountPaise?: number | null
  maxAmountPaise?: number | null
}

export interface CustomerDetail {
  customer: Customer
  receiptCount: number
  totalPaise: number
  receivedPaise: number
  paidPaise: number
  receivablePaise: number
  payablePaise: number
  recentReceipts: ReceiptSummary[]
}

export interface ContactDetail extends CustomerDetail {
  contact: Contact
}

export interface PropertyCustomerSummary {
  id: string
  fullName: string
  receiptCount: number
  totalPaise: number
}

export interface PropertyDetail {
  property: Property
  receiptCount: number
  totalPaise: number
  customers: PropertyCustomerSummary[]
  recentReceipts: ReceiptSummary[]
}

export interface SettingRecord {
  key: string
  value: string
  updatedAt: string
}

export interface Transaction {
  id: string
  kind: TransactionKind
  category: string
  amountPaise: number
  transactionDate: string
  paymentMethod: string
  contactId: string | null
  contactName: string | null
  propertyId: string | null
  propertyName: string | null
  receiptId: string | null
  receiptNumber: string | null
  loanId: string | null
  description: string | null
  notes: string | null
  status: 'active' | 'void'
  createdAt: string
  updatedAt: string
}

export interface TransactionInput {
  kind: TransactionKind
  category: string
  amountPaise: number
  transactionDate?: string | null
  paymentMethod: string
  contactId?: string | null
  propertyId?: string | null
  receiptId?: string | null
  loanId?: string | null
  description?: string | null
  notes?: string | null
  status?: 'active' | 'void'
}

export interface TransactionListOptions extends PageOptions {
  search?: string | null
  kind?: TransactionKind | null
  category?: string | null
  contactId?: string | null
  propertyId?: string | null
  fromDate?: string | null
  toDate?: string | null
  status?: 'active' | 'void' | null
}

export interface Loan {
  id: string
  direction: LoanDirection
  contactId: string | null
  contactName: string | null
  principalPaise: number
  outstandingPaise: number
  interestRate: number | null
  startDate: string
  dueDate: string | null
  status: LoanStatus
  description: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface LoanInput {
  direction: LoanDirection
  contactId?: string | null
  principalPaise: number
  interestRate?: number | null
  startDate?: string | null
  dueDate?: string | null
  status?: LoanStatus
  description?: string | null
  notes?: string | null
}

export interface LoanListOptions extends PageOptions {
  search?: string | null
  direction?: LoanDirection | null
  status?: LoanStatus | null
  contactId?: string | null
}

export interface LoanPayment {
  id: string
  loanId: string
  amountPaise: number
  paymentDate: string
  paymentMethod: string
  referenceNumber: string | null
  notes: string | null
  createdAt: string
}

export interface LoanPaymentInput {
  amountPaise: number
  paymentDate?: string | null
  paymentMethod: string
  referenceNumber?: string | null
  notes?: string | null
}

export interface LoanDetail {
  loan: Loan
  payments: LoanPayment[]
  totalPaidPaise: number
}
