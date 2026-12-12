import type { Database, SqlValue } from '@sqlite.org/sqlite-wasm'

import { computeReceiptTotals } from '../domain/money.ts'
import {
  DEFAULT_RECEIPT_NUMBER_FORMAT,
  formatReceiptNumber,
} from '../domain/receipt-number.ts'
import {
  assertTransition,
  type ReceiptStatus,
} from '../domain/receipt-status.ts'

import { writeAuditLog } from './audit.ts'
import { getDatabaseProfile } from './context.ts'
import { syncReceiptIncomeTransaction } from './transactions.ts'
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

const RECEIPT_COLUMNS = `r.id,
  r.receipt_number,
  r.receipt_type,
  r.customer_id,
  c.full_name AS customer_name,
  r.property_id,
  p.name AS property_name,
  p.property_type AS property_type,
  r.receipt_date,
  r.payment_period,
  r.amount_paise,
  r.payment_method,
  r.status,
  r.reference_number,
  r.description,
  r.notes,
  r.created_at,
  r.updated_at`

const RECEIPT_FROM = `FROM receipts r
  LEFT JOIN customers c ON c.id = r.customer_id AND c.profile = r.profile
  LEFT JOIN properties p ON p.id = r.property_id AND p.profile = r.profile`

export function listReceipts(
  db: Database,
  options: ReceiptListOptions = {},
): ListResult<ReceiptSummary> {
  const { limit, offset } = normalizePage(options)
  const search = normalizeSearch(options.search)
  const receiptType = optionalText(options.receiptType, 'Receipt type', 80)
  const customerId = optionalId(options.customerId, 'Customer ID')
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
  const receiptId = requireId(id, 'Receipt ID')
  const row = db.selectObject(
    `SELECT ${RECEIPT_COLUMNS} ${RECEIPT_FROM} WHERE r.id = ? AND r.profile = ?`,
    [receiptId, getDatabaseProfile()],
  )

  if (!row) {
    throw new DbNotFoundError('Receipt not found.')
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

  return {
    ...mapReceiptSummary(row),
    details: details.map(mapReceiptDetail),
    items: items.map(mapReceiptItem),
  }
}

export function createReceipt(db: Database, input: ReceiptInput): Receipt {
  const receipt = normalizeReceipt(input)

  return db.transaction('IMMEDIATE', () => {
    assertReference(db, 'customers', receipt.customerId, 'Customer')
    assertReference(db, 'properties', receipt.propertyId, 'Property')

    const id = newId()
    const now = nowIso()
    const receiptNumber = nextReceiptNumber(db, receipt.receiptDate, now)

    db.exec({
      sql: `INSERT INTO receipts (
        id,
        profile,
        receipt_number,
        receipt_type,
        customer_id,
        property_id,
        receipt_date,
        payment_period,
        amount_paise,
        payment_method,
        status,
        reference_number,
        description,
        notes,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [
        id,
        getDatabaseProfile(),
        receiptNumber,
        receipt.receiptType,
        receipt.customerId,
        receipt.propertyId,
        receipt.receiptDate,
        receipt.paymentPeriod,
        receipt.amountPaise,
        receipt.paymentMethod,
        receipt.status,
        receipt.referenceNumber,
        receipt.description,
        receipt.notes,
        now,
        now,
      ],
    })

    insertDetails(db, id, receipt.details)
    insertItems(db, id, receipt.items)
    writeAuditLog(db, 'create', 'receipt', id, {
      receiptNumber,
      amountPaise: receipt.amountPaise,
    })

    const saved = getReceipt(db, id)
    syncReceiptIncomeTransaction(db, saved as any)
    return saved
  })
}

export function updateReceipt(
  db: Database,
  id: string,
  input: ReceiptInput,
): Receipt {
  const receiptId = requireId(id, 'Receipt ID')

  return db.transaction('IMMEDIATE', () => {
    const existing = getReceipt(db, receiptId)
    const receipt = normalizeReceipt(input, existing.status)

    assertTransition(existing.status, receipt.status)

    assertReference(db, 'customers', receipt.customerId, 'Customer')
    assertReference(db, 'properties', receipt.propertyId, 'Property')

    db.exec({
      sql: `UPDATE receipts
        SET receipt_type = ?,
            customer_id = ?,
            property_id = ?,
            receipt_date = ?,
            payment_period = ?,
            amount_paise = ?,
            payment_method = ?,
            status = ?,
            reference_number = ?,
            description = ?,
            notes = ?,
            updated_at = ?
        WHERE id = ? AND profile = ?`,
      bind: [
        receipt.receiptType,
        receipt.customerId,
        receipt.propertyId,
        receipt.receiptDate,
        receipt.paymentPeriod,
        receipt.amountPaise,
        receipt.paymentMethod,
        receipt.status,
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
    writeAuditLog(db, 'update', 'receipt', receiptId, {
      receiptNumber: existing.receiptNumber,
      amountPaise: receipt.amountPaise,
      status: receipt.status,
    })

    const saved = getReceipt(db, receiptId)
    syncReceiptIncomeTransaction(db, saved as any)
    return saved
  })
}

export function deleteReceipt(db: Database, id: string): void {
  const receiptId = requireId(id, 'Receipt ID')

  db.transaction('IMMEDIATE', () => {
    const receipt = getReceipt(db, receiptId)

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

function normalizeReceipt(
  input: ReceiptInput,
  currentStatus?: ReceiptStatus,
): {
  receiptType: string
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
  details: ReceiptDetail[]
  items: ReceiptItem[]
} {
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
    receiptType: requireText(input.receiptType, 'Receipt type', 80),
    customerId: optionalId(input.customerId, 'Customer ID'),
    propertyId: optionalId(input.propertyId, 'Property ID'),
    receiptDate: requireDate(input.receiptDate, 'Receipt date'),
    paymentPeriod: optionalText(input.paymentPeriod, 'Payment period', 100),
    amountPaise,
    paymentMethod: requireText(input.paymentMethod, 'Payment method', 80),
    referenceNumber: optionalText(input.referenceNumber, 'Reference number', 100),
    description: optionalText(input.description, 'Description', 2000),
    notes: optionalText(input.notes, 'Notes', 2000),
    status,
    details: normalizeDetails(input.details),
    items,
  }
}

function nextReceiptNumber(db: Database, receiptDate: string, now: string): string {
  const year = Number(receiptDate.slice(0, 4))
  const profile = getDatabaseProfile()
  const setting = db.selectValue(
    `SELECT value FROM settings WHERE profile = ? AND key = 'receipt.prefix'`,
    [profile],
  )
  const defaultPrefix =
    typeof setting === 'string' && setting.trim() !== '' ? setting.trim() : 'PN'
  const formatSetting = db.selectValue(
    `SELECT value FROM settings WHERE profile = ? AND key = 'receipt.numberFormat'`,
    [profile],
  )
  const format =
    typeof formatSetting === 'string' && formatSetting.trim() !== ''
      ? formatSetting.trim()
      : DEFAULT_RECEIPT_NUMBER_FORMAT

  db.exec({
    sql: `INSERT INTO receipt_sequences (profile, year, prefix, next_number, updated_at)
      VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(profile, year) DO NOTHING`,
    bind: [profile, year, defaultPrefix, now],
  })

  const sequence = db.selectObject(
    `SELECT prefix, next_number FROM receipt_sequences WHERE profile = ? AND year = ?`,
    [profile, year],
  )
  const prefix = rowText(sequence ?? {}, 'prefix') || defaultPrefix
  const nextNumber = Math.max(1, rowNumber(sequence ?? {}, 'next_number'))
  const receiptNumber = formatReceiptNumber(format, {
    prefix,
    year,
    sequence: nextNumber,
  })

  db.exec({
    sql: `UPDATE receipt_sequences
      SET next_number = ?, updated_at = ?
      WHERE profile = ? AND year = ?`,
    bind: [nextNumber + 1, now, profile, year],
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
    customerId: rowNullableText(row, 'customer_id'),
    customerName: rowNullableText(row, 'customer_name'),
    propertyId: rowNullableText(row, 'property_id'),
    propertyName: rowNullableText(row, 'property_name'),
    propertyType: rowNullableText(row, 'property_type') as ReceiptSummary['propertyType'],
    receiptDate: rowText(row, 'receipt_date'),
    paymentPeriod: rowNullableText(row, 'payment_period'),
    amountPaise: rowNumber(row, 'amount_paise'),
    paymentMethod: rowText(row, 'payment_method'),
    status: normalizeStatus(rowNullableText(row, 'status') ?? 'issued'),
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
