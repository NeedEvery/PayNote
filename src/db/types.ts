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

// Utilities
export type UtilityType = 'electricity' | 'water' | 'gas' | 'other'
export type UtilityMeterType = 'main' | 'individual' | 'sub' | 'shared'
export type UtilityMeterStatus = 'active' | 'archived'
export type UtilityBillKind = 'supplier' | 'tenant'
export type UtilityBillStatus = 'draft' | 'issued' | 'partial' | 'paid' | 'void'

export interface UtilityMeter {
  id: string
  name: string
  meterNumber: string | null
  utilityType: UtilityType
  customUtilityLabel: string | null
  meterType: UtilityMeterType
  propertyId: string
  propertyName?: string | null
  assignedCustomerId: string | null
  assignedCustomerName?: string | null
  parentMeterId: string | null
  parentMeterName?: string | null
  unit: string
  initialReading: number
  installationDate: string | null
  defaultUnitRatePaise: number | null
  status: UtilityMeterStatus
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface UtilityMeterInput {
  name: string
  meterNumber?: string | null
  utilityType: UtilityType
  customUtilityLabel?: string | null
  meterType: UtilityMeterType
  propertyId: string
  assignedCustomerId?: string | null
  parentMeterId?: string | null
  unit: string
  initialReading: number
  installationDate?: string | null
  defaultUnitRatePaise?: number | null
  status?: UtilityMeterStatus
  notes?: string | null
}

export interface UtilityMeterListOptions extends PageOptions {
  search?: string | null
  propertyId?: string | null
  utilityType?: UtilityType | null
  status?: UtilityMeterStatus | null
  sortBy?: 'name' | 'createdAt' | 'updatedAt'
  sortDirection?: SortDirection
}

export interface UtilityMeterDetail extends UtilityMeter {
  readings: UtilityReading[]
}

export interface UtilityReading {
  id: string
  meterId: string
  meterName?: string | null
  propertyId: string
  propertyName?: string | null
  utilityType?: UtilityType | null
  readingDate: string
  previousReading: number
  currentReading: number
  consumption: number
  unit: string
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface UtilityReadingInput {
  meterId: string
  readingDate: string
  currentReading: number
  notes?: string | null
}

export interface UtilityReadingListOptions extends PageOptions {
  meterId?: string | null
  propertyId?: string | null
  utilityType?: UtilityType | null
  search?: string | null
  startDate?: string | null
  endDate?: string | null
  sortBy?: 'readingDate' | 'createdAt'
  sortDirection?: SortDirection
}

export interface UtilityBill {
  id: string
  billKind: UtilityBillKind
  referenceNumber: string
  supplierName: string | null
  customerId: string | null
  customerName?: string | null
  propertyId: string
  propertyName?: string | null
  meterId: string | null
  meterName?: string | null
  utilityType: UtilityType
  billingPeriodStart: string | null
  billingPeriodEnd: string | null
  billDate: string
  dueDate: string | null
  previousReading: number | null
  currentReading: number | null
  consumption: number
  unit: string | null
  unitRatePaise: number
  fixedChargesPaise: number
  additionalChargesPaise: number
  taxPaise: number
  adjustmentsPaise: number
  totalPaise: number
  amountPaidPaise: number
  outstandingPaise: number
  status: UtilityBillStatus
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface UtilityBillInput {
  billKind: UtilityBillKind
  supplierName?: string | null
  customerId?: string | null
  propertyId: string
  meterId?: string | null
  utilityType: UtilityType
  billingPeriodStart?: string | null
  billingPeriodEnd?: string | null
  billDate: string
  dueDate?: string | null
  previousReading?: number | null
  currentReading?: number | null
  consumption?: number
  unit?: string | null
  unitRatePaise?: number
  fixedChargesPaise?: number
  additionalChargesPaise?: number
  taxPaise?: number
  adjustmentsPaise?: number
  totalPaise?: number
  status?: UtilityBillStatus
  notes?: string | null
}

export interface UtilityBillListOptions extends PageOptions {
  billKind?: UtilityBillKind | null
  propertyId?: string | null
  utilityType?: UtilityType | null
  status?: UtilityBillStatus | null
  search?: string | null
  startDate?: string | null
  endDate?: string | null
  sortBy?: 'billDate' | 'dueDate' | 'createdAt' | 'totalPaise'
  sortDirection?: SortDirection
}

export interface UtilityBillDetail extends UtilityBill {
  payments: UtilityPayment[]
}

export interface UtilityPayment {
  id: string
  billId: string
  billKind: UtilityBillKind
  referenceNumber?: string | null
  partyName?: string | null
  propertyName?: string | null
  amountPaise: number
  paymentDate: string
  accountId: string | null
  accountName?: string | null
  method: string | null
  reference: string | null
  notes: string | null
  transactionId: string | null
  createdAt: string
}

export interface UtilityPaymentInput {
  amountPaise: number
  paymentDate: string
  accountId?: string | null
  method?: string | null
  reference?: string | null
  notes?: string | null
}

export interface UtilityPaymentListOptions extends PageOptions {
  billKind?: UtilityBillKind | null
  propertyId?: string | null
  utilityType?: UtilityType | null
  search?: string | null
  startDate?: string | null
  endDate?: string | null
}

export interface UtilityOverview {
  activeMeters: number
  totalConsumption: number
  supplierBillsCount: number
  supplierBillsTotalPaise: number
  supplierPaidPaise: number
  supplierOutstandingPaise: number
  tenantBillsCount: number
  tenantBillsTotalPaise: number
  tenantCollectedPaise: number
  tenantOutstandingPaise: number
  recentReadings: UtilityReading[]
  recentBills: UtilityBill[]
  recentPayments: UtilityPayment[]
  consumptionByType: Array<{ utilityType: UtilityType; totalConsumption: number; unit: string }>
}
