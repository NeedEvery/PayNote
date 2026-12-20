import { formatCurrency } from '../utils/format.ts'

export type FinanceKind = 'income' | 'expense'

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export interface FinanceFormInput {
  transactionDate?: string | null
  category?: string | null
  amount?: string | number | null
  account?: string | null
  paymentMethod?: string | null
  contactId?: string | null
  description?: string | null
  notes?: string | null
}

export interface FinanceValidation {
  errors: Partial<Record<'transactionDate' | 'category' | 'amount' | 'account', string>>
  amountPaise: number
}

export function parseAmountPaise(value: unknown): number {
  const raw = value === null || value === undefined || value === '' ? 0 : Number(value)
  const paise = Math.round(raw * 100)
  return Number.isFinite(paise) ? paise : 0
}

export function validateFinanceForm(input: FinanceFormInput): FinanceValidation {
  const errors: FinanceValidation['errors'] = {}

  if (!DATE_PATTERN.test(String(input.transactionDate ?? '').trim())) {
    errors.transactionDate = 'Choose a valid date.'
  }

  if (!String(input.category ?? '').trim()) {
    errors.category = 'Category is required.'
  }

  if (!String(input.account ?? '').trim()) {
    errors.account = 'Select an account.'
  }

  const amountPaise = parseAmountPaise(input.amount)

  if (amountPaise <= 0) {
    errors.amount = 'Amount must be greater than zero.'
  }

  return { errors, amountPaise }
}

export function normalizeFinanceInput(kind: FinanceKind, input: FinanceFormInput) {
  return {
    kind,
    category: String(input.category ?? '').trim() || 'other',
    account: String(input.account ?? '').trim() || 'Cash',
    amountPaise: parseAmountPaise(input.amount),
    transactionDate: String(input.transactionDate ?? '').trim(),
    paymentMethod: String(input.paymentMethod ?? '').trim() || 'cash',
    contactId: String(input.contactId ?? '').trim() || null,
    description: String(input.description ?? '').trim() || null,
    notes: String(input.notes ?? '').trim() || null,
    status: 'active' as const,
  }
}

export interface TransferFormInput {
  fromAccount?: string | null
  toAccount?: string | null
  amount?: string | number | null
  transferDate?: string | null
}

export type TransferErrors = Partial<
  Record<'fromAccount' | 'toAccount' | 'amount' | 'transferDate', string>
>

export function validateTransferForm(input: TransferFormInput): TransferErrors {
  const errors: TransferErrors = {}
  const fromAccount = String(input.fromAccount ?? '').trim()
  const toAccount = String(input.toAccount ?? '').trim()

  if (!fromAccount) {
    errors.fromAccount = 'Choose a source account.'
  }

  if (!toAccount) {
    errors.toAccount = 'Choose a destination account.'
  } else if (fromAccount && fromAccount === toAccount) {
    errors.toAccount = 'Choose a different account.'
  }

  if (parseAmountPaise(input.amount) <= 0) {
    errors.amount = 'Amount must be greater than zero.'
  }

  if (!DATE_PATTERN.test(String(input.transferDate ?? '').trim())) {
    errors.transferDate = 'Choose a valid date.'
  }

  return errors
}

export interface AccountFormInput {
  name?: string | null
  openingBalance?: string | number | null
}

export type AccountErrors = Partial<Record<'name', string>>

export function validateAccountForm(input: AccountFormInput): AccountErrors {
  const errors: AccountErrors = {}

  if (!String(input.name ?? '').trim()) {
    errors.name = 'Account name is required.'
  }

  return errors
}

export interface FinancePreviewInput {
  kind: FinanceKind
  category?: string | null
  account?: string | null
  amount?: string | number | null
  transactionDate?: string | null
}

export function formatFinancePreview(input: FinancePreviewInput): string {
  const parts = [
    input.kind === 'income' ? 'Money in' : 'Money out',
    String(input.category ?? '').trim() || 'Uncategorised',
    String(input.account ?? '').trim() || 'Cash',
    formatCurrency(parseAmountPaise(input.amount)),
  ]
  const date = String(input.transactionDate ?? '').trim()

  if (date) {
    parts.push(date)
  }

  return parts.join(' · ')
}
