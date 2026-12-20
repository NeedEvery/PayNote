import type { Database, SqlValue } from '@sqlite.org/sqlite-wasm'

import { computeReceiptTotals } from '../domain/money.ts'
import {
  DEFAULT_RECEIPT_NUMBER_FORMAT,
  formatReceiptNumber,
} from '../domain/receipt-number.ts'
import {
  normalizeReceiptDirection,
  type ReceiptDirection,
} from '../domain/receipt-direction.ts'
import {
  assertTransition,
  deriveReceiptStatus,
  type ReceiptStatus,
} from '../domain/receipt-status.ts'
import { createVerificationToken } from '../domain/verification.ts'

import { writeAuditLog } from './audit.ts'
import { getDatabaseProfile } from './context.ts'
import { DbNotFoundError, DbValidationError } from './errors.ts'
import {
  rowNullableText,
  rowNumber,
  rowText,
  toNumber,
} from './rows.ts'
import type {
  ListResult,
  Receipt,
  ReceiptDetail,
  ReceiptInput,
  ReceiptItem,
  ReceiptListOptions,
  ReceiptPayment,
  ReceiptPaymentInput,
  ReceiptSummary,
} from './types.ts'
import {
  escapeLike,
  newId,
  normalizeDetails,
  normalizeItems,
  normalizePage,
  normalizeSearch,
  normalizeStatus,
  nowIso,
  optionalAmount,
  optionalDate,
  optionalId,
  optionalText,
  requireDate,
  requireId,
  requireNonNegativeInteger,
  requireText,
} from './validation.ts'

const RECEIPT_PAID_PAISE = `COALESCE((
  SELECT SUM(rp.amount_paise) FROM receipt_payments rp
  WHERE rp.receipt_id = r.id
), 0)`

const RECEIPT_COLUMNS = `r.id,
  r.receipt_number,
  r.receipt_type,
  r.direction,
  r.customer_id,
  c.full_name AS customer_name,
  r.property_id,
  p.name AS property_name,
  p.property_type AS property_type,
  r.receipt_date,
  r.payment_period,
  r.amount_paise,
  ${RECEIPT_PAID_PAISE} AS paid_paise,
  (r.amount_paise - ${RECEIPT_PAID_PAISE}) AS outstanding_paise,
  r.payment_method,
  r.status,
  r.verification_token,
  r.publicly_visible,
  r.reference_number,
  r.description,
  r.notes,
  r.created_at,
  r.updated_at`

const RECEIPT_FROM = `FROM receipts r
  LEFT JOIN customers c ON c.id = r.customer_id AND c.profile = r.profile
  LEFT JOIN properties p ON p.id = r.property_id AND p.profile = r.profile`

const PAYMENT_COLUMNS = `id,
  receipt_id,
  amount_paise,
  payment_date,
  payment_method,
  account,
  reference_number,
  notes,
  transaction_id,
  created_at`

export function listReceipts(
  db: Database,
  options: ReceiptListOptions = {},
): ListResult<ReceiptSummary> {
  const { limit, offset } = normalizePage(options)
  const search = normalizeSearch(options.search)
  const receiptType = optionalText(options.receiptType, 'Transaction type', 80)
  const direction = options.direction
    ? normalizeReceiptDirection(options.direction)
    : null
  const customerId = optionalId(options.customerId, 'Contact ID')
  const propertyId = optionalId(options.propertyId, 'Property ID')
  const fromDate = optionalDate(options.fromDate, 'From date')
  const toDate = optionalDate(options.toDate, 'To date')
  const status = options.status ? normalizeStatus(options.status) : null
  const minAmountPaise = optionalAmount(
    options.minAmountPaise,
    'Minimum amount',
  )
  const maxAmountPaise = optionalAmount(
    options.maxAmountPaise,
    'Maximum amount',
  )
  const conditions: string[] = ['r.profile = ?']
  const bind: SqlValue[] = [getDatabaseProfile()]

  if (search) {
    const pattern = `%${escapeLike(search)}%`
    conditions.push(`(
      r.receipt_number LIKE ? ESCAPE '\\'
      OR r.description LIKE ? ESCAPE '\\'
      OR r.notes LIKE ? ESCAPE '\\'
      OR r.reference_number LIKE ? ESCAPE '\\'
      OR c.full_name LIKE ? ESCAPE '\\'
      OR p.name LIKE ? ESCAPE '\\'
    )`)
    bind.push(pattern, pattern, pattern, pattern, pattern, pattern)
  }

  if (receiptType) {
    conditions.push('r.receipt_type = ?')
    bind.push(receiptType)
  }

  if (direction) {
    conditions.push('r.direction = ?')
    bind.push(direction)
  }

  if (customerId) {
    conditions.push('r.customer_id = ?')
    bind.push(customerId)
  }

  if (propertyId) {
    conditions.push('r.property_id = ?')
    bind.push(propertyId)
  }

  if (fromDate) {
    conditions.push('r.receipt_date >= ?')
    bind.push(fromDate)
  }

  if (toDate) {
    conditions.push('r.receipt_date <= ?')
    bind.push(toDate)
  }

  if (status) {
    conditions.push('r.status = ?')
    bind.push(status)
  }

  if (minAmountPaise !== null) {
    conditions.push('r.amount_paise >= ?')
    bind.push(minAmountPaise)
  }

  if (maxAmountPaise !== null) {
    conditions.push('r.amount_paise <= ?')
    bind.push(maxAmountPaise)
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const total = toNumber(
    db.selectValue(
      `SELECT COUNT(*) ${RECEIPT_FROM} ${where}`,
      bind.length > 0 ? bind : undefined,
    ),
  )
  const rows = db.selectObjects(
    `SELECT ${RECEIPT_COLUMNS}
     ${RECEIPT_FROM}
     ${where}
     ORDER BY r.receipt_date DESC, r.created_at DESC
     LIMIT ? OFFSET ?`,
    [...bind, limit, offset],
  )

  return {
    items: rows.map(mapReceiptSummary),
    total,
    limit,
    offset,
  }
}

export function getReceipt(db: Database, id: string): Receipt {
  const receiptId = requireId(id, 'Transaction ID')
  const row = db.selectObject(
    `SELECT ${RECEIPT_COLUMNS} ${RECEIPT_FROM} WHERE r.id = ? AND r.profile = ?`,
    [receiptId, getDatabaseProfile()],
  )

  if (!row) {
    throw new DbNotFoundError('Transaction not found.')
  }

  const details = db.selectObjects(
    `SELECT field_key, field_value
     FROM receipt_details
     WHERE receipt_id = ?
     ORDER BY id ASC`,
    [receiptId],
  )
  const items = db.selectObjects(
    `SELECT description, quantity, rate_paise, discount_paise, line_total_paise
     FROM receipt_items
     WHERE receipt_id = ?
     ORDER BY sort_order ASC, id ASC`,
    [receiptId],
  )
  const payments = selectPayments(db, receiptId)

  return {
    ...mapReceiptSummary(row),
    details: details.map(mapReceiptDetail),
    items: items.map(mapReceiptItem),
    payments: payments.map(mapReceiptPayment),
  }
}

export function createReceipt(db: Database, input: ReceiptInput): Receipt {
  const receipt = normalizeReceipt(input)

  return db.transaction('IMMEDIATE', () => {
    assertReference(db, 'customers', receipt.customerId, 'Contact')
    assertReference(db, 'properties', receipt.propertyId, 'Property')

    const id = newId()
    const now = nowIso()
    const verificationToken = createVerificationToken()
    const receiptNumber = nextReceiptNumber(
      db,
      receipt.receiptDate,
      now,
      receipt.direction,
    )

    db.exec({
      sql: `INSERT INTO receipts (
        id,
        profile,
        receipt_number,
        receipt_type,
        direction,
        customer_id,
        property_id,
        receipt_date,
        payment_period,
        amount_paise,
        payment_method,
        status,
        verification_token,
        publicly_visible,
        reference_number,
        description,
        notes,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        id,
        getDatabaseProfile(),
        receiptNumber,
        receipt.receiptType,
        receipt.direction,
        receipt.customerId,
        receipt.propertyId,
        receipt.receiptDate,
        receipt.paymentPeriod,
        receipt.amountPaise,
        receipt.paymentMethod,
        receipt.status,
        verificationToken,
        receipt.publiclyVisible ? 1 : 0,
        receipt.referenceNumber,
        receipt.description,
        receipt.notes,
        now,
        now,
      ],
    })

    insertDetails(db, id, receipt.details)
    insertItems(db, id, receipt.items)

    const initialPayment = resolveInitialPayment(receipt)
    if (initialPayment) {
      insertPayment(db, receiptTarget(db, id), initialPayment)
    }

    applyReceiptStatus(db, id, receipt.status)
    writeAuditLog(db, 'create', 'receipt', id, {
      receiptNumber,
      amountPaise: receipt.amountPaise,
      direction: receipt.direction,
    })

    return getReceipt(db, id)
  })
}

export function updateReceipt(
  db: Database,
  id: string,
  input: ReceiptInput,
): Receipt {
  const receiptId = requireId(id, 'Transaction ID')

  return db.transaction('IMMEDIATE', () => {
    const existing = getReceipt(db, receiptId)
    const receipt = normalizeReceipt(input, existing.status)

    assertTransition(existing.status, receipt.status)
    const publiclyVisible =
      input.publiclyVisible === undefined
        ? existing.publiclyVisible
        : input.publiclyVisible === true

    if (receipt.amountPaise < existing.paidPaise) {
      throw new DbValidationError(
        'Amount cannot be less than the amount already paid on this transaction.',
      )
    }

    assertReference(db, 'customers', receipt.customerId, 'Contact')
    assertReference(db, 'properties', receipt.propertyId, 'Property')

    db.exec({
      sql: `UPDATE receipts
        SET receipt_type = ?,
            direction = ?,
            customer_id = ?,
            property_id = ?,
            receipt_date = ?,
            payment_period = ?,
            amount_paise = ?,
            payment_method = ?,
            status = ?,
            publicly_visible = ?,
            reference_number = ?,
            description = ?,
            notes = ?,
            updated_at = ?
        WHERE id = ? AND profile = ?`,
      bind: [
        receipt.receiptType,
        receipt.direction,
        receipt.customerId,
        receipt.propertyId,
        receipt.receiptDate,
        receipt.paymentPeriod,
        receipt.amountPaise,
        receipt.paymentMethod,
        receipt.status,
        publiclyVisible ? 1 : 0,
        receipt.referenceNumber,
        receipt.description,
        receipt.notes,
        nowIso(),
        receiptId,
        getDatabaseProfile(),
      ],
    })

    db.exec({
      sql: 'DELETE FROM receipt_details WHERE receipt_id = ?',
      bind: [receiptId],
    })
    db.exec({
      sql: 'DELETE FROM receipt_items WHERE receipt_id = ?',
      bind: [receiptId],
    })
    insertDetails(db, receiptId, receipt.details)
    insertItems(db, receiptId, receipt.items)

    applyReceiptStatus(db, receiptId, receipt.status)
    syncPaymentTransactions(db, receiptId)
    writeAuditLog(db, 'update', 'receipt', receiptId, {
      receiptNumber: existing.receiptNumber,
      amountPaise: receipt.amountPaise,
      status: receipt.status,
      direction: receipt.direction,
    })

    return getReceipt(db, receiptId)
  })
}

export function deleteReceipt(db: Database, id: string): void {
  const receiptId = requireId(id, 'Transaction ID')

  db.transaction('IMMEDIATE', () => {
    const receipt = getReceipt(db, receiptId)

    db.exec({
      sql: 'DELETE FROM transactions WHERE receipt_id = ? AND profile = ?',
      bind: [receiptId, getDatabaseProfile()],
    })
    db.exec({
      sql: 'DELETE FROM receipt_payments WHERE receipt_id = ? AND profile = ?',
      bind: [receiptId, getDatabaseProfile()],
    })
    db.exec({
      sql: 'DELETE FROM receipt_details WHERE receipt_id = ?',
      bind: [receiptId],
    })
    db.exec({
      sql: 'DELETE FROM receipt_items WHERE receipt_id = ?',
      bind: [receiptId],
    })
    db.exec({
      sql: 'DELETE FROM receipts WHERE id = ? AND profile = ?',
      bind: [receiptId, getDatabaseProfile()],
    })
    writeAuditLog(db, 'delete', 'receipt', receiptId, {
      receiptNumber: receipt.receiptNumber,
      amountPaise: receipt.amountPaise,
    })
  })
}

export function addReceiptPayment(
  db: Database,
  id: string,
  input: ReceiptPaymentInput,
): Receipt {
  const receiptId = requireId(id, 'Transaction ID')

  return db.transaction('IMMEDIATE', () => {
    const receipt = getReceipt(db, receiptId)

    if (receipt.status === 'cancelled') {
      throw new DbValidationError('Cancelled transactions cannot receive payments.')
    }

    if (receipt.status === 'draft') {
      throw new DbValidationError('Issue the transaction before recording a payment.')
    }

    if (receipt.outstandingPaise <= 0) {
      throw new DbValidationError('This transaction is already fully paid.')
    }

    const payment = normalizePaymentInput(input, receipt)
    if (payment.amountPaise > receipt.outstandingPaise) {
      throw new DbValidationError(
        'Payment cannot be more than the outstanding amount.',
      )
    }

    insertPayment(db, receipt, payment)
    applyReceiptStatus(db, receiptId, receipt.status)
    writeAuditLog(db, 'payment', 'receipt', receiptId, {
      receiptNumber: receipt.receiptNumber,
      amountPaise: payment.amountPaise,
      direction: receipt.direction,
    })

    return getReceipt(db, receiptId)
  })
}

export function deleteReceiptPayment(
  db: Database,
  id: string,
  paymentId: string,
): Receipt {
  const receiptId = requireId(id, 'Transaction ID')
  const recordId = requireId(paymentId, 'Payment ID')

  return db.transaction('IMMEDIATE', () => {
    const receipt = getReceipt(db, receiptId)
    const payment = db.selectObject(
      `SELECT ${PAYMENT_COLUMNS} FROM receipt_payments
       WHERE id = ? AND receipt_id = ? AND profile = ?`,
      [recordId, receiptId, getDatabaseProfile()],
    )

    if (!payment) {
      throw new DbNotFoundError('Transaction payment not found.')
    }

    const transactionId = rowNullableText(payment, 'transaction_id')
    if (transactionId) {
      db.exec({
        sql: 'DELETE FROM transactions WHERE id = ? AND profile = ?',
        bind: [transactionId, getDatabaseProfile()],
      })
    }

    db.exec({
      sql: 'DELETE FROM receipt_payments WHERE id = ? AND receipt_id = ? AND profile = ?',
      bind: [recordId, receiptId, getDatabaseProfile()],
    })
    applyReceiptStatus(db, receiptId, receipt.status)
    writeAuditLog(db, 'payment-delete', 'receipt', receiptId, {
      receiptNumber: receipt.receiptNumber,
      paymentId: recordId,
    })

    return getReceipt(db, receiptId)
  })
}

interface NormalizedReceipt {
  receiptType: string
  direction: ReceiptDirection
  customerId: string | null
  propertyId: string | null
  receiptDate: string
  paymentPeriod: string | null
  amountPaise: number
  paymentMethod: string
  referenceNumber: string | null
  description: string | null
  notes: string | null
  status: ReceiptStatus
  publiclyVisible: boolean
  initialPayment: ReceiptPaymentInput | null | undefined
  details: ReceiptDetail[]
  items: ReceiptItem[]
}

interface NormalizedPayment {
  amountPaise: number
  paymentDate: string
  paymentMethod: string
  account: string
  referenceNumber: string | null
  notes: string | null
}

function normalizeReceipt(
  input: ReceiptInput,
  currentStatus?: ReceiptStatus,
): NormalizedReceipt {
  const items = normalizeItems(input.items)
  const amountPaise =
    items.length > 0
      ? computeReceiptTotals(items).totalPaise
      : requireNonNegativeInteger(input.amountPaise, 'Amount')
  const status =
    input.status === undefined || input.status === null
      ? (currentStatus ?? 'issued')
      : normalizeStatus(input.status)

  return {
    receiptType: requireText(input.receiptType, 'Transaction type', 80),
    direction: normalizeReceiptDirection(input.direction),
    customerId: optionalId(input.customerId, 'Contact ID'),
    propertyId: optionalId(input.propertyId, 'Property ID'),
    receiptDate: requireDate(input.receiptDate, 'Transaction date'),
    paymentPeriod: optionalText(input.paymentPeriod, 'Payment period', 100),
    amountPaise,
    paymentMethod: requireText(input.paymentMethod, 'Payment method', 80),
    referenceNumber: optionalText(input.referenceNumber, 'Reference number', 100),
    description: optionalText(input.description, 'Description', 2000),
    notes: optionalText(input.notes, 'Notes', 2000),
    status,
    publiclyVisible: input.publiclyVisible === true,
    initialPayment: normalizeInitialPayment(input.initialPayment),
    details: normalizeDetails(input.details),
    items,
  }
}

function normalizeInitialPayment(
  value: ReceiptPaymentInput | null | undefined,
): ReceiptPaymentInput | null | undefined {
  if (value === undefined || value === null) {
    return value
  }

  return {
    amountPaise: requireNonNegativeInteger(value.amountPaise, 'Payment amount'),
    paymentDate: optionalDate(value.paymentDate, 'Payment date'),
    paymentMethod: optionalText(value.paymentMethod, 'Payment method', 80),
    account: optionalText(value.account, 'Account', 40),
    referenceNumber: optionalText(value.referenceNumber, 'Reference number', 100),
    notes: optionalText(value.notes, 'Payment notes', 2000),
  }
}

function resolveInitialPayment(
  receipt: NormalizedReceipt,
): NormalizedPayment | null {
  if (receipt.status === 'cancelled' || receipt.status === 'draft' || receipt.amountPaise <= 0) {
    return null
  }

  const initial =
    receipt.initialPayment === undefined
      ? receipt.status === 'paid'
        ? { amountPaise: receipt.amountPaise }
        : null
      : receipt.initialPayment

  if (!initial) {
    return null
  }

  const amountPaise = initial.amountPaise

  if (amountPaise <= 0) {
    return null
  }

  if (amountPaise > receipt.amountPaise) {
    throw new DbValidationError(
      'Payment cannot be more than the transaction amount.',
    )
  }

  return {
    amountPaise,
    paymentDate: initial.paymentDate ?? receipt.receiptDate,
    paymentMethod: initial.paymentMethod ?? receipt.paymentMethod,
    account: normalizeAccount(initial.account),
    referenceNumber: initial.referenceNumber ?? receipt.referenceNumber,
    notes: initial.notes ?? null,
  }
}

function normalizePaymentInput(
  input: ReceiptPaymentInput,
  receipt: Receipt,
): NormalizedPayment {
  const amountPaise = requireNonNegativeInteger(
    input.amountPaise,
    'Payment amount',
  )

  if (amountPaise <= 0) {
    throw new DbValidationError('Payment amount must be greater than zero.')
  }

  return {
    amountPaise,
    paymentDate: requireDate(input.paymentDate ?? receipt.receiptDate, 'Payment date'),
    paymentMethod:
      optionalText(input.paymentMethod, 'Payment method', 80) ??
      receipt.paymentMethod,
    account: normalizeAccount(input.account),
    referenceNumber: optionalText(input.referenceNumber, 'Reference number', 100),
    notes: optionalText(input.notes, 'Payment notes', 2000),
  }
}

function normalizeAccount(value: unknown): string {
  return optionalText(value, 'Account', 40) ?? 'cash'
}

function receiptTarget(
  db: Database,
  id: string,
): Pick<
  Receipt,
  | 'id'
  | 'direction'
  | 'receiptType'
  | 'customerId'
  | 'propertyId'
  | 'description'
  | 'notes'
> {
  const receipt = getReceipt(db, id)
  return {
    id: receipt.id,
    direction: receipt.direction,
    receiptType: receipt.receiptType,
    customerId: receipt.customerId,
    propertyId: receipt.propertyId,
    description: receipt.description,
    notes: receipt.notes,
  }
}

function insertPayment(
  db: Database,
  receipt: Pick<
    Receipt,
    | 'id'
    | 'direction'
    | 'receiptType'
    | 'customerId'
    | 'propertyId'
    | 'description'
    | 'notes'
  >,
  payment: NormalizedPayment,
): string {
  const id = newId()
  const now = nowIso()
  const transactionId = newId()
  const kind = receipt.direction === 'paid' ? 'expense' : 'income'

  db.exec({
    sql: `INSERT INTO transactions (
      id, profile, kind, category, account, counterparty_account,
      amount_paise, transaction_date, payment_method, contact_id,
      property_id, receipt_id, loan_id, description, notes, status,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    bind: [
      transactionId,
      getDatabaseProfile(),
      kind,
      receipt.receiptType,
      payment.account,
      null,
      payment.amountPaise,
      payment.paymentDate,
      payment.paymentMethod,
      receipt.customerId,
      receipt.propertyId,
      receipt.id,
      null,
      receipt.description,
      payment.notes ?? receipt.notes,
      'active',
      now,
      now,
    ],
  })

  db.exec({
    sql: `INSERT INTO receipt_payments (
      id, profile, receipt_id, amount_paise, payment_date, payment_method,
      account, reference_number, notes, transaction_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    bind: [
      id,
      getDatabaseProfile(),
      receipt.id,
      payment.amountPaise,
      payment.paymentDate,
      payment.paymentMethod,
      payment.account,
      payment.referenceNumber,
      payment.notes,
      transactionId,
      now,
    ],
  })

  return id
}

function syncPaymentTransactions(db: Database, receiptId: string): void {
  const receipt = getReceipt(db, receiptId)
  const status = receipt.status === 'cancelled' ? 'void' : 'active'
  const kind = receipt.direction === 'paid' ? 'expense' : 'income'
  const now = nowIso()

  for (const payment of receipt.payments) {
    if (payment.transactionId) {
      db.exec({
        sql: `UPDATE transactions
          SET kind = ?, category = ?, account = ?, amount_paise = ?,
              transaction_date = ?, payment_method = ?, contact_id = ?,
              property_id = ?, description = ?, notes = ?, status = ?,
              updated_at = ?
          WHERE id = ? AND profile = ?`,
        bind: [
          kind,
          receipt.receiptType,
          payment.account,
          payment.amountPaise,
          payment.paymentDate,
          payment.paymentMethod,
          receipt.customerId,
          receipt.propertyId,
          receipt.description,
          payment.notes ?? receipt.notes,
          status,
          now,
          payment.transactionId,
          getDatabaseProfile(),
        ],
      })
      continue
    }

    const transactionId = newId()
    db.exec({
      sql: `INSERT INTO transactions (
        id, profile, kind, category, account, counterparty_account,
        amount_paise, transaction_date, payment_method, contact_id,
        property_id, receipt_id, loan_id, description, notes, status,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        transactionId,
        getDatabaseProfile(),
        kind,
        receipt.receiptType,
        payment.account,
        null,
        payment.amountPaise,
        payment.paymentDate,
        payment.paymentMethod,
        receipt.customerId,
        receipt.propertyId,
        receipt.id,
        null,
        receipt.description,
        payment.notes ?? receipt.notes,
        status,
        now,
        now,
      ],
    })
    db.exec({
      sql: 'UPDATE receipt_payments SET transaction_id = ? WHERE id = ? AND profile = ?',
      bind: [transactionId, payment.id, getDatabaseProfile()],
    })
  }
}

function applyReceiptStatus(
  db: Database,
  receiptId: string,
  storedStatus: ReceiptStatus,
): ReceiptStatus {
  const row = db.selectObject(
    `SELECT r.status,
            r.amount_paise,
            ${RECEIPT_PAID_PAISE} AS paid_paise
     FROM receipts r
     WHERE r.id = ? AND r.profile = ?`,
    [receiptId, getDatabaseProfile()],
  )

  if (!row) {
    throw new DbNotFoundError('Transaction not found.')
  }

  const baseStatus =
    storedStatus === 'cancelled' || storedStatus === 'draft'
      ? storedStatus
      : normalizeStatus(rowNullableText(row, 'status') ?? storedStatus)
  const derived = deriveReceiptStatus(
    baseStatus,
    rowNumber(row, 'paid_paise'),
    rowNumber(row, 'amount_paise'),
  )

  db.exec({
    sql: 'UPDATE receipts SET status = ?, updated_at = ? WHERE id = ? AND profile = ?',
    bind: [derived, nowIso(), receiptId, getDatabaseProfile()],
  })

  return derived
}

function selectPayments(
  db: Database,
  receiptId: string,
): Record<string, SqlValue>[] {
  return db.selectObjects(
    `SELECT ${PAYMENT_COLUMNS}
     FROM receipt_payments
     WHERE receipt_id = ? AND profile = ?
     ORDER BY payment_date ASC, created_at ASC`,
    [receiptId, getDatabaseProfile()],
  )
}

function nextReceiptNumber(
  db: Database,
  receiptDate: string,
  now: string,
  direction: ReceiptDirection,
): string {
  const year = Number(receiptDate.slice(0, 4))
  const profile = getDatabaseProfile()
  const settingKey =
    direction === 'paid' ? 'voucher.prefix' : 'receipt.prefix'
  const fallbackPrefix = direction === 'paid' ? 'PV' : 'REC'
  const setting = db.selectValue(
    `SELECT value FROM settings WHERE profile = ? AND key = ?`,
    [profile, settingKey],
  )
  const defaultPrefix =
    typeof setting === 'string' && setting.trim() !== ''
      ? setting.trim()
      : fallbackPrefix
  const formatSetting = db.selectValue(
    `SELECT value FROM settings WHERE profile = ? AND key = 'receipt.numberFormat'`,
    [profile],
  )
  const format =
    typeof formatSetting === 'string' && formatSetting.trim() !== ''
      ? formatSetting.trim()
      : DEFAULT_RECEIPT_NUMBER_FORMAT

  db.exec({
    sql: `INSERT INTO receipt_sequences (profile, year, direction, prefix, next_number, updated_at)
      VALUES (?, ?, ?, ?, 1, ?)
      ON CONFLICT(profile, year, direction) DO NOTHING`,
    bind: [profile, year, direction, defaultPrefix, now],
  })

  const sequence = db.selectObject(
    `SELECT prefix, next_number FROM receipt_sequences
     WHERE profile = ? AND year = ? AND direction = ?`,
    [profile, year, direction],
  )
  const prefix = rowText(sequence ?? {}, 'prefix') || defaultPrefix
  let nextNumber = Math.max(1, rowNumber(sequence ?? {}, 'next_number'))
  let receiptNumber = formatReceiptNumber(format, {
    prefix,
    year,
    sequence: nextNumber,
  })

  while (
    db.selectValue(
      'SELECT 1 FROM receipts WHERE profile = ? AND receipt_number = ?',
      [profile, receiptNumber],
    )
  ) {
    nextNumber += 1
    receiptNumber = formatReceiptNumber(format, {
      prefix,
      year,
      sequence: nextNumber,
    })
  }

  db.exec({
    sql: `UPDATE receipt_sequences
      SET next_number = ?, updated_at = ?
      WHERE profile = ? AND year = ? AND direction = ?`,
    bind: [nextNumber + 1, now, profile, year, direction],
  })

  return receiptNumber
}

function assertReference(
  db: Database,
  table: 'customers' | 'properties',
  id: string | null,
  label: string,
): void {
  if (!id) {
    return
  }

  const exists = db.selectValue(
    `SELECT 1 FROM ${table} WHERE id = ? AND profile = ?`,
    [id, getDatabaseProfile()],
  )

  if (!exists) {
    throw new DbValidationError(`${label} does not exist.`)
  }
}

function insertDetails(
  db: Database,
  receiptId: string,
  details: ReceiptDetail[],
): void {
  for (const detail of details) {
    db.exec({
      sql: `INSERT INTO receipt_details (receipt_id, field_key, field_value)
        VALUES (?, ?, ?)`,
      bind: [receiptId, detail.fieldKey, detail.fieldValue],
    })
  }
}

function insertItems(
  db: Database,
  receiptId: string,
  items: ReceiptItem[],
): void {
  items.forEach((item, index) => {
    db.exec({
      sql: `INSERT INTO receipt_items (
        receipt_id,
        sort_order,
        description,
        quantity,
        rate_paise,
        discount_paise,
        line_total_paise
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        receiptId,
        index,
        item.description,
        item.quantity,
        item.ratePaise,
        item.discountPaise,
        item.lineTotalPaise,
      ],
    })
  })
}

function mapReceiptSummary(row: Record<string, SqlValue>): ReceiptSummary {
  return {
    id: rowText(row, 'id'),
    receiptNumber: rowText(row, 'receipt_number'),
    receiptType: rowText(row, 'receipt_type'),
    direction: normalizeReceiptDirection(rowNullableText(row, 'direction')),
    customerId: rowNullableText(row, 'customer_id'),
    customerName: rowNullableText(row, 'customer_name'),
    propertyId: rowNullableText(row, 'property_id'),
    propertyName: rowNullableText(row, 'property_name'),
    propertyType: rowNullableText(row, 'property_type') as ReceiptSummary['propertyType'],
    receiptDate: rowText(row, 'receipt_date'),
    paymentPeriod: rowNullableText(row, 'payment_period'),
    amountPaise: rowNumber(row, 'amount_paise'),
    paidPaise: rowNumber(row, 'paid_paise'),
    outstandingPaise: Math.max(0, rowNumber(row, 'outstanding_paise')),
    paymentMethod: rowText(row, 'payment_method'),
    status: normalizeStatus(rowNullableText(row, 'status') ?? 'issued'),
    verificationToken: rowText(row, 'verification_token'),
    publiclyVisible: rowNumber(row, 'publicly_visible') === 1,
    referenceNumber: rowNullableText(row, 'reference_number'),
    description: rowNullableText(row, 'description'),
    notes: rowNullableText(row, 'notes'),
    createdAt: rowText(row, 'created_at'),
    updatedAt: rowText(row, 'updated_at'),
  }
}

function mapReceiptDetail(row: Record<string, SqlValue>): ReceiptDetail {
  return {
    fieldKey: rowText(row, 'field_key'),
    fieldValue: rowText(row, 'field_value'),
  }
}

function mapReceiptItem(row: Record<string, SqlValue>): ReceiptItem {
  return {
    description: rowText(row, 'description'),
    quantity: rowNumber(row, 'quantity'),
    ratePaise: rowNumber(row, 'rate_paise'),
    discountPaise: rowNumber(row, 'discount_paise'),
    lineTotalPaise: rowNumber(row, 'line_total_paise'),
  }
}

function mapReceiptPayment(row: Record<string, SqlValue>): ReceiptPayment {
  return {
    id: rowText(row, 'id'),
    receiptId: rowText(row, 'receipt_id'),
    amountPaise: rowNumber(row, 'amount_paise'),
    paymentDate: rowText(row, 'payment_date'),
    paymentMethod: rowText(row, 'payment_method'),
    account: rowText(row, 'account') || 'cash',
    referenceNumber: rowNullableText(row, 'reference_number'),
    notes: rowNullableText(row, 'notes'),
    transactionId: rowNullableText(row, 'transaction_id'),
    createdAt: rowText(row, 'created_at'),
  }
}
