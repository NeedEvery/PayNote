import {
  RECEIPT_AMOUNT_LABELS,
  RECEIPT_CONTACT_LABELS,
  type ReceiptDirection,
} from './receipt-direction.ts'

type CategoryFieldType = 'text' | 'date' | 'number' | 'textarea'

export interface CategoryField {
  key: string
  label: string
  type: CategoryFieldType
  required?: boolean
  placeholder?: string
  maxLength?: number
}

export type CategoryBillingMode = 'multiply' | 'record' | 'none'

export interface ReceiptCategory {
  value: string
  label: string
  description: string
  fields: readonly CategoryField[]
  partyLabels: Record<ReceiptDirection, string>
  property: boolean
  paymentPeriod: boolean
  billing: CategoryBillingMode
  referenceLabel?: string
  amountLabel?: Partial<Record<ReceiptDirection, string>>
}

const PAYMENT_METHODS = [
  'cash',
  'upi',
  'bank-transfer',
  'cheque',
  'card',
  'other',
] as const

export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  upi: 'UPI',
  'bank-transfer': 'Bank transfer',
  cheque: 'Cheque',
  card: 'Card',
  other: 'Other',
}

const DEFAULT_PARTY_LABELS: Record<ReceiptDirection, string> =
  RECEIPT_CONTACT_LABELS

const DETAIL_FIELD_LABELS: Record<string, string> = {
  monthlyRent: 'Monthly rent',
  billingPeriod: 'Billing period',
  billingMonths: 'Billing months',
  grossRent: 'Total rent',
  tdsAmount: 'Withholding tax deducted',
  tdsRate: 'Withholding tax rate',
  taxRuleId: 'Tax rule',
  taxRuleVersion: 'Tax rule version',
  taxName: 'Tax name',
  taxSection: 'Tax section',
  taxMethod: 'Tax method',
  taxBasis: 'Tax basis',
  taxRate: 'Tax rate',
  taxAmount: 'Tax amount',
  taxBase: 'Tax base',
  taxNet: 'Net payable',
  taxCurrency: 'Tax currency',
  taxManual: 'Manual tax override',
  taxThreshold: 'Tax threshold',
  taxBreakdown: 'Tax breakdown',
  period: 'Payment period',
  tenant: 'Tenant name',
  vendor: 'Vendor or supplier',
  buyer: 'Buyer name',
  employee: 'Employee name',
  servicePeriod: 'Service period',
  dealReference: 'Deal or agreement reference',
  reference: 'Reference',
}

export const RECEIPT_CATEGORIES: readonly ReceiptCategory[] = [
  {
    value: 'rent',
    label: 'Rent',
    description: 'Recurring rent collected against a property.',
    partyLabels: {
      received: 'Tenant',
      paid: 'Landlord',
    },
    property: true,
    paymentPeriod: true,
    billing: 'multiply',
    fields: [
      {
        key: 'dueDate',
        label: 'Due date',
        type: 'date',
      },
    ],
  },
  {
    value: 'deposit',
    label: 'Deposit',
    description: 'Security or advance deposit received.',
    partyLabels: {
      received: 'Tenant',
      paid: 'Landlord',
    },
    property: true,
    paymentPeriod: true,
    billing: 'none',
    fields: [
      {
        key: 'depositType',
        label: 'Deposit type',
        type: 'text',
        placeholder: 'Security, advance, booking…',
        maxLength: 100,
      },
      {
        key: 'refundable',
        label: 'Refundable',
        type: 'text',
        placeholder: 'Yes or no',
        maxLength: 20,
      },
      {
        key: 'dueDate',
        label: 'Due date',
        type: 'date',
      },
    ],
  },
  {
    value: 'maintenance',
    label: 'Maintenance',
    description: 'Maintenance or repair charges.',
    partyLabels: {
      received: 'Payer',
      paid: 'Service provider',
    },
    property: true,
    paymentPeriod: true,
    billing: 'none',
    referenceLabel: 'Work order reference',
    fields: [
      {
        key: 'workDescription',
        label: 'Work description',
        type: 'textarea',
        maxLength: 500,
      },
    ],
  },
  {
    value: 'utilities',
    label: 'Utilities',
    description: 'Electricity, water, gas, and other utility payments.',
    partyLabels: {
      received: 'Customer',
      paid: 'Utility provider',
    },
    property: false,
    paymentPeriod: false,
    billing: 'record',
    fields: [
      {
        key: 'utilityType',
        label: 'Utility',
        type: 'text',
        placeholder: 'Electricity, water, gas…',
        maxLength: 100,
      },
      {
        key: 'meterNumber',
        label: 'Meter or account number',
        type: 'text',
        maxLength: 100,
      },
      {
        key: 'dueDate',
        label: 'Due date',
        type: 'date',
      },
    ],
  },
  {
    value: 'purchase',
    label: 'Purchase',
    description: 'Goods or materials purchased.',
    partyLabels: {
      received: 'Seller',
      paid: 'Supplier',
    },
    property: false,
    paymentPeriod: false,
    billing: 'none',
    fields: [
      {
        key: 'invoiceNumber',
        label: 'Invoice number',
        type: 'text',
        maxLength: 100,
      },
    ],
  },
  {
    value: 'sale',
    label: 'Sale',
    description: 'Goods or materials sold.',
    partyLabels: {
      received: 'Customer',
      paid: 'Buyer',
    },
    property: false,
    paymentPeriod: false,
    billing: 'none',
    fields: [
      {
        key: 'invoiceNumber',
        label: 'Invoice number',
        type: 'text',
        maxLength: 100,
      },
    ],
  },
  {
    value: 'service',
    label: 'Service',
    description: 'Professional or contract service charges.',
    partyLabels: {
      received: 'Client',
      paid: 'Service provider',
    },
    property: false,
    paymentPeriod: true,
    billing: 'none',
    fields: [
      {
        key: 'serviceDescription',
        label: 'Service description',
        type: 'textarea',
        maxLength: 500,
      },
    ],
  },
  {
    value: 'salary',
    label: 'Salary',
    description: 'Salary or wages paid.',
    partyLabels: {
      received: 'Employee',
      paid: 'Employee',
    },
    property: false,
    paymentPeriod: true,
    billing: 'none',
    fields: [
      {
        key: 'daysWorked',
        label: 'Days worked',
        type: 'number',
      },
    ],
  },
  {
    value: 'commission',
    label: 'Commission',
    description: 'Brokerage or commission payments.',
    partyLabels: {
      received: 'Client',
      paid: 'Agent',
    },
    property: false,
    paymentPeriod: false,
    billing: 'none',
    referenceLabel: 'Deal reference',
    fields: [
      {
        key: 'commissionRate',
        label: 'Commission rate (%)',
        type: 'number',
      },
    ],
  },
  {
    value: 'loan',
    label: 'Loan',
    description: 'Loan repayment or interest.',
    partyLabels: {
      received: 'Borrower',
      paid: 'Lender',
    },
    property: false,
    paymentPeriod: false,
    billing: 'none',
    referenceLabel: 'Loan reference',
    fields: [
      {
        key: 'loanAccount',
        label: 'Loan account number',
        type: 'text',
        maxLength: 100,
      },
      {
        key: 'installment',
        label: 'Installment number',
        type: 'number',
      },
      {
        key: 'principalPaise',
        label: 'Principal component (₹)',
        type: 'number',
      },
      {
        key: 'dueDate',
        label: 'Due date',
        type: 'date',
      },
    ],
  },
  {
    value: 'donation',
    label: 'Donation',
    description: 'Donations and contributions received.',
    partyLabels: {
      received: 'Donor',
      paid: 'Recipient',
    },
    property: false,
    paymentPeriod: false,
    billing: 'none',
    fields: [
      {
        key: 'purpose',
        label: 'Purpose',
        type: 'text',
        maxLength: 200,
      },
      {
        key: 'receipt80g',
        label: '80G eligible',
        type: 'text',
        placeholder: 'Yes or no',
        maxLength: 20,
      },
    ],
  },
  {
    value: 'other',
    label: 'Other',
    description: 'Any other transaction type.',
    partyLabels: DEFAULT_PARTY_LABELS,
    property: false,
    paymentPeriod: false,
    billing: 'none',
    referenceLabel: 'Reference number',
    fields: [],
  },
] as const

export function findCategory(value: string): ReceiptCategory | undefined {
  return RECEIPT_CATEGORIES.find((category) => category.value === value)
}

export function isReceiptCategory(value: string): boolean {
  return findCategory(value) !== undefined
}

export function isPaymentMethod(value: string): value is PaymentMethod {
  return (PAYMENT_METHODS as readonly string[]).includes(value)
}

export function paymentMethodLabel(value: string): string {
  return isPaymentMethod(value) ? PAYMENT_METHOD_LABELS[value] : value
}

const ONLINE_PAYMENT_METHODS: readonly PaymentMethod[] = [
  'upi',
  'bank-transfer',
  'card',
]

export function paymentReferenceLabel(value: string): string {
  return isPaymentMethod(value) && ONLINE_PAYMENT_METHODS.includes(value)
    ? 'Transaction number'
    : 'Reference number'
}

export function categoryPartyLabel(
  category: ReceiptCategory | undefined,
  direction: ReceiptDirection,
): string {
  return category?.partyLabels[direction] ?? DEFAULT_PARTY_LABELS[direction]
}

export function categoryAmountLabel(
  category: ReceiptCategory | undefined,
  direction: ReceiptDirection,
): string {
  return category?.amountLabel?.[direction] ?? RECEIPT_AMOUNT_LABELS[direction]
}

export function categoryReferenceLabel(
  category: ReceiptCategory | undefined,
  paymentMethod: string,
): string {
  return category?.referenceLabel ?? paymentReferenceLabel(paymentMethod)
}

export function receiptReferenceLabel(
  receiptType: string,
  paymentMethod: string,
): string {
  return categoryReferenceLabel(findCategory(receiptType), paymentMethod)
}

export function categoryDetailKeys(
  category: ReceiptCategory | undefined,
): Set<string> {
  return new Set((category?.fields ?? []).map((field) => field.key))
}

export function detailFieldLabel(
  receiptType: string,
  key: string,
): string {
  const category = findCategory(receiptType)
  return (
    category?.fields.find((field) => field.key === key)?.label ??
    DETAIL_FIELD_LABELS[key] ??
    humanize(key)
  )
}

function humanize(value: string): string {
  const spaced = value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()

  return spaced === ''
    ? value
    : spaced.charAt(0).toUpperCase() + spaced.slice(1)
}
