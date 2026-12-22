import type { Database } from '@sqlite.org/sqlite-wasm'

import type {
  BackupFile,
  BackupSequence,
  BackupSetting,
  RestoreMode,
  RestoreSummary,
} from '../domain/backup.ts'
import { createBackupManifest } from '../domain/backup.ts'
import { computeLineItem } from '../domain/money.ts'
import { isVerificationToken } from '../domain/verification-token.ts'
import { createVerificationToken } from '../domain/verification.ts'
import { toCsv } from '../utils/csv.ts'

import { getDatabaseProfile } from './context.ts'
import { listCustomers } from './customers.ts'
import { DbConflictError, DbValidationError } from './errors.ts'
import { LATEST_SCHEMA_VERSION } from './migrations.ts'
import { DB_PROFILES, type DbProfile } from './profile.ts'
import { listProperties } from './properties.ts'
import { getReceipt, listReceipts } from './receipts.ts'
import { rowNumber, rowText } from './rows.ts'
import { listSettings, setSetting } from './settings.ts'
import type {
  Customer,
  Property,
  Receipt,
  ReceiptItem,
  ReceiptPayment,
  ReceiptSummary,
} from './types.ts'
import { newId, normalizeStatus, nowIso } from './validation.ts'

const PAGE_SIZE = 200

export function exportBackup(db: Database): BackupFile {
  const customers = collectAll(
    (offset) => listCustomers(db, { limit: PAGE_SIZE, offset }).items,
  )
  const properties = collectAll(
    (offset) => listProperties(db, { limit: PAGE_SIZE, offset }).items,
  )
  const receiptSummaries = collectAll(
    (offset) => listReceipts(db, { limit: PAGE_SIZE, offset }).items,
  )
  const receipts = receiptSummaries.map((summary) => getReceipt(db, summary.id))
  const settings = listSettings(db)
  const sequences = listSequences(db)

  const data = {
    customers,
    properties,
    receipts,
    receiptCsv: buildReceiptCsv(receiptSummaries),
    settings: settings.map(
      (setting): BackupSetting => ({
        key: setting.key,
        value: setting.value,
        updatedAt: setting.updatedAt,
      }),
    ),
    sequences,
  }

  return {
    manifest: createBackupManifest(LATEST_SCHEMA_VERSION, data),
    ...data,
  }
}

export function restoreBackup(
  db: Database,
  backup: BackupFile,
  mode: RestoreMode,
): RestoreSummary {
  if (backup.manifest.schemaVersion > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `This backup was created by a newer PayNote version (schema ${backup.manifest.schemaVersion}).`,
    )
  }

  const profile = getDatabaseProfile()

  return db.transaction('IMMEDIATE', () => {
    assertNoCrossProfileRecords(db, backup, profile)

    if (mode === 'replace') {
      db.exec({
        sql: 'DELETE FROM receipt_payments WHERE profile = ?',
        bind: [profile],
      })
      db.exec({
        sql: 'DELETE FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE profile = ?)',
        bind: [profile],
      })
      db.exec({
        sql: 'DELETE FROM receipt_details WHERE receipt_id IN (SELECT id FROM receipts WHERE profile = ?)',
        bind: [profile],
      })
      db.exec({
        sql: 'DELETE FROM transactions WHERE profile = ?',
        bind: [profile],
      })
      db.exec({
        sql: 'DELETE FROM receipt_sequences WHERE profile = ?',
        bind: [profile],
      })
      db.exec({
        sql: 'DELETE FROM receipts WHERE profile = ?',
        bind: [profile],
      })
      db.exec({
        sql: 'DELETE FROM customers WHERE profile = ?',
        bind: [profile],
      })
      db.exec({
        sql: 'DELETE FROM properties WHERE profile = ?',
        bind: [profile],
      })
    }

    for (const customer of backup.customers) {
      insertCustomer(db, customer, mode, profile)
    }

    for (const property of backup.properties) {
      insertProperty(db, property, mode, profile)
    }

    for (const receipt of backup.receipts) {
      insertReceipt(db, receipt, mode, profile)
    }

    for (const setting of backup.settings) {
      db.exec(
        `INSERT INTO settings (profile, key, value, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(profile, key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at`,
        { bind: [profile, setting.key, setting.value, setting.updatedAt] },
      )
    }

    setSetting(db, 'profile.type', profile)

    for (const sequence of backup.sequences) {
      const direction = sequence.direction === 'paid' ? 'paid' : 'received'
      db.exec(
        `INSERT INTO receipt_sequences (profile, year, direction, prefix, next_number, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(profile, year, direction) DO UPDATE SET
           prefix = excluded.prefix,
           next_number = MAX(receipt_sequences.next_number, excluded.next_number),
           updated_at = excluded.updated_at`,
        {
          bind: [
            profile,
            sequence.year,
            direction,
            sequence.prefix,
            sequence.nextNumber,
            sequence.updatedAt,
          ],
        },
      )
    }

    return {
      customers: backup.customers.length,
      properties: backup.properties.length,
      receipts: backup.receipts.length,
      settings: backup.settings.length,
      mode,
    }
  })
}

export function deleteAllData(db: Database): null {
  return db.transaction('IMMEDIATE', () => {
    db.exec('DELETE FROM utility_payments')
    db.exec('DELETE FROM utility_bills')
    db.exec('DELETE FROM utility_readings')
    db.exec('DELETE FROM utility_meters')
    db.exec('DELETE FROM utility_sequences')
    db.exec('DELETE FROM loan_payments')
    db.exec('DELETE FROM loans')
    db.exec('DELETE FROM receipt_payments')
    db.exec('DELETE FROM receipt_items')
    db.exec('DELETE FROM receipt_details')
    db.exec('DELETE FROM receipts')
    db.exec('DELETE FROM receipt_sequences')
    db.exec('DELETE FROM transactions')
    db.exec('DELETE FROM accounts')
    db.exec('DELETE FROM audit_logs')
    db.exec('DELETE FROM customers')
    db.exec('DELETE FROM properties')
    db.exec('DELETE FROM settings')
    seedDefaultSettings(db)
    return null
  })
}

function seedDefaultSettings(db: Database): void {
  const updatedAt = nowIso()

  for (const profile of DB_PROFILES) {
    db.exec({
      sql: `INSERT INTO settings (profile, key, value, updated_at) VALUES
        (?, 'profile.type', ?, ?),
        (?, 'business.name', '', ?),
        (?, 'receipt.prefix', 'REC', ?),
        (?, 'voucher.prefix', 'PV', ?),
        (?, 'receipt.timezone', 'Asia/Kolkata', ?)`,
      bind: [
        profile,
        profile,
        updatedAt,
        profile,
        updatedAt,
        profile,
        updatedAt,
        profile,
        updatedAt,
        profile,
        updatedAt,
      ],
    })
  }
}

function buildReceiptCsv(receipts: ReceiptSummary[]): string {
  return toCsv(
    [
      'Transaction number',
      'Date',
      'Contact',
      'Property',
      'Category',
      'Amount (INR)',
      'Payment method',
      'Status',
      'Reference',
    ],
    receipts.map((receipt) => [
      receipt.receiptNumber,
      receipt.receiptDate,
      receipt.customerName ?? '',
      receipt.propertyName ?? '',
      receipt.receiptType,
      (receipt.amountPaise / 100).toFixed(2),
      receipt.paymentMethod,
      receipt.status,
      receipt.referenceNumber ?? '',
    ]),
  )
}

function collectAll<T>(load: (offset: number) => T[]): T[] {
  const items: T[] = []
  let offset = 0

  for (;;) {
    const page = load(offset)

    if (page.length === 0) {
      break
    }

    items.push(...page)
    offset += page.length

    if (page.length < PAGE_SIZE) {
      break
    }
  }

  return items
}

function listSequences(db: Database): BackupSequence[] {
  return db
    .selectObjects(
      'SELECT year, direction, prefix, next_number, updated_at FROM receipt_sequences WHERE profile = ? ORDER BY year ASC, direction ASC',
      [getDatabaseProfile()],
    )
    .map((row) => ({
      year: rowNumber(row, 'year'),
      direction: rowText(row, 'direction') === 'paid' ? 'paid' : 'received',
      prefix: rowText(row, 'prefix'),
      nextNumber: rowNumber(row, 'next_number'),
      updatedAt: rowText(row, 'updated_at'),
    }))
}

function assertNoCrossProfileRecords(
  db: Database,
  backup: BackupFile,
  profile: DbProfile,
): void {
  const groups: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['customers', backup.customers.map((customer) => customer.id)],
    ['properties', backup.properties.map((property) => property.id)],
    ['receipts', backup.receipts.map((receipt) => receipt.id)],
  ]

  for (const [table, ids] of groups) {
    for (const id of ids) {
      const owner = db.selectValue(`SELECT profile FROM ${table} WHERE id = ?`, [
        id,
      ])

      if (typeof owner === 'string' && owner !== profile) {
        throw new DbConflictError(
          'This backup contains records from the other workspace. Switch back to that workspace before restoring.',
        )
      }
    }
  }
}

function assertRestoreReference(
  db: Database,
  table: 'customers' | 'properties',
  id: string | null,
  profile: DbProfile,
): void {
  if (!id) {
    return
  }

  const exists = db.selectValue(
    `SELECT 1 FROM ${table} WHERE id = ? AND profile = ?`,
    [id, profile],
  )

  if (!exists) {
    throw new DbValidationError(
      'This backup contains a transaction that references a record outside this workspace.',
    )
  }
}

function insertCustomer(
  db: Database,
  customer: Customer,
  mode: RestoreMode,
  profile: DbProfile,
): void {
  const conflict = mode === 'merge'
    ? `ON CONFLICT(id) DO UPDATE SET
        contact_type = excluded.contact_type,
        full_name = excluded.full_name,
        phone = excluded.phone,
        email = excluded.email,
        address = excluded.address,
        notes = excluded.notes,
        updated_at = excluded.updated_at
        WHERE profile = excluded.profile`
    : ''

  db.exec(
    `INSERT INTO customers (
      id, profile, contact_type, full_name, phone, email, address, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ${conflict}`,
    {
      bind: [
        customer.id,
        profile,
        customer.contactType ?? 'customer',
        customer.fullName,
        customer.phone ?? '',
        customer.email ?? null,
        customer.address ?? null,
        customer.notes ?? null,
        customer.createdAt,
        customer.updatedAt,
      ],
    },
  )
}

function insertProperty(
  db: Database,
  property: Property,
  mode: RestoreMode,
  profile: DbProfile,
): void {
  const conflict = mode === 'merge'
    ? `ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        property_type = excluded.property_type,
        property_number = excluded.property_number,
        address = excluded.address,
        description = excluded.description,
        notes = excluded.notes,
        updated_at = excluded.updated_at
        WHERE profile = excluded.profile`
    : ''

  db.exec(
    `INSERT INTO properties (
      id, profile, name, property_type, property_number, address, description, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ${conflict}`,
    {
      bind: [
        property.id,
        profile,
        property.name,
        property.propertyType,
        property.propertyNumber ?? null,
        property.address ?? null,
        property.description ?? null,
        property.notes ?? null,
        property.createdAt,
        property.updatedAt,
      ],
    },
  )
}

function restoreVerificationToken(db: Database, receipt: Receipt): string {
  const candidate = isVerificationToken(receipt.verificationToken)
    ? receipt.verificationToken
    : createVerificationToken()
  const owner = db.selectValue(
    'SELECT id FROM receipts WHERE verification_token = ?',
    [candidate],
  )
  if (owner !== undefined && owner !== null && owner !== receipt.id) {
    return createVerificationToken()
  }
  return candidate
}

function insertReceipt(
  db: Database,
  receipt: Receipt,
  mode: RestoreMode,
  profile: DbProfile,
): void {
  const verificationToken = restoreVerificationToken(db, receipt)
  const publiclyVisible = receipt.publiclyVisible === true
  const conflict = mode === 'merge'
    ? `ON CONFLICT(id) DO UPDATE SET
        receipt_number = excluded.receipt_number,
        receipt_type = excluded.receipt_type,
        direction = excluded.direction,
        customer_id = excluded.customer_id,
        property_id = excluded.property_id,
        receipt_date = excluded.receipt_date,
        payment_period = excluded.payment_period,
        amount_paise = excluded.amount_paise,
        payment_method = excluded.payment_method,
        status = excluded.status,
        verification_token = excluded.verification_token,
        publicly_visible = excluded.publicly_visible,
        reference_number = excluded.reference_number,
        description = excluded.description,
        notes = excluded.notes,
        updated_at = excluded.updated_at
        WHERE profile = excluded.profile`
    : ''

  assertRestoreReference(db, 'customers', receipt.customerId, profile)
  assertRestoreReference(db, 'properties', receipt.propertyId, profile)

  db.exec(
    `INSERT INTO receipts (
      id, profile, receipt_number, receipt_type, direction, customer_id, property_id, receipt_date,
      payment_period, amount_paise, payment_method, status, verification_token, publicly_visible,
      reference_number, description, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ${conflict}`,
    {
      bind: [
        receipt.id,
        profile,
        receipt.receiptNumber,
        receipt.receiptType,
        receipt.direction === 'paid' ? 'paid' : 'received',
        receipt.customerId ?? null,
        receipt.propertyId ?? null,
        receipt.receiptDate,
        receipt.paymentPeriod ?? null,
        receipt.amountPaise,
        receipt.paymentMethod,
        normalizeStatus(receipt.status),
        verificationToken,
        publiclyVisible ? 1 : 0,
        receipt.referenceNumber ?? null,
        receipt.description ?? null,
        receipt.notes ?? null,
        receipt.createdAt,
        receipt.updatedAt,
      ],
    },
  )

  const storedProfile = db.selectValue(
    'SELECT profile FROM receipts WHERE id = ?',
    [receipt.id],
  )

  if (storedProfile !== profile) {
    throw new DbConflictError(
      'This backup contains records from the other workspace. Switch back to that workspace before restoring.',
    )
  }

  db.exec(
    `DELETE FROM transactions WHERE profile = ? AND (receipt_id = ? OR id IN (SELECT transaction_id FROM receipt_payments WHERE receipt_id = ? AND transaction_id IS NOT NULL))`,
    {
      bind: [profile, receipt.id, receipt.id],
    },
  )
  db.exec('DELETE FROM receipt_details WHERE receipt_id = ?', {
    bind: [receipt.id],
  })
  db.exec('DELETE FROM receipt_items WHERE receipt_id = ?', {
    bind: [receipt.id],
  })
  db.exec('DELETE FROM receipt_payments WHERE receipt_id = ?', {
    bind: [receipt.id],
  })

  for (const detail of receipt.details ?? []) {
    db.exec(
      `INSERT INTO receipt_details (receipt_id, field_key, field_value)
       VALUES (?, ?, ?)`,
      { bind: [receipt.id, detail.fieldKey, detail.fieldValue] },
    )
  }

  const items: ReceiptItem[] = (receipt.items ?? []).map((item) => {
    const computed = computeLineItem({
      description: item.description,
      quantity: item.quantity,
      ratePaise: item.ratePaise,
      discountPaise: item.discountPaise ?? 0,
    })

    return { ...computed, lineTotalPaise: computed.lineTotalPaise }
  })

  items.forEach((item, index) => {
    db.exec(
      `INSERT INTO receipt_items (
        receipt_id, sort_order, description, quantity, rate_paise,
        discount_paise, line_total_paise
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      {
        bind: [
          receipt.id,
          index,
          item.description,
          item.quantity,
          item.ratePaise,
          item.discountPaise,
          item.lineTotalPaise,
        ],
      },
    )
  })

  const payments = restorePayments(receipt)
  const now = nowIso()

  for (const payment of payments) {
    const transactionId = newId()
    const kind = receipt.direction === 'paid' ? 'expense' : 'income'
    const paymentStatus =
      receipt.status === 'cancelled' ? 'void' : 'active'

    db.exec(
      `INSERT INTO transactions (
        id, profile, kind, category, account, counterparty_account,
        amount_paise, transaction_date, payment_method, contact_id,
        property_id, receipt_id, loan_id, description, notes, status,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      {
        bind: [
          transactionId,
          profile,
          kind,
          receipt.receiptType,
          payment.account || 'cash',
          null,
          payment.amountPaise,
          payment.paymentDate || receipt.receiptDate,
          payment.paymentMethod || receipt.paymentMethod,
          receipt.customerId ?? null,
          receipt.propertyId ?? null,
          receipt.id,
          null,
          receipt.description ?? null,
          payment.notes ?? receipt.notes ?? null,
          paymentStatus,
          now,
          now,
        ],
      },
    )

    db.exec(
      `INSERT INTO receipt_payments (
        id, profile, receipt_id, amount_paise, payment_date, payment_method,
        account, reference_number, notes, transaction_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      {
        bind: [
          newId(),
          profile,
          receipt.id,
          payment.amountPaise,
          payment.paymentDate || receipt.receiptDate,
          payment.paymentMethod || receipt.paymentMethod,
          payment.account || 'cash',
          payment.referenceNumber ?? null,
          payment.notes ?? null,
          transactionId,
          payment.createdAt ?? now,
        ],
      },
    )
  }
}

function restorePayments(receipt: Receipt): ReceiptPayment[] {
  if (receipt.status === 'cancelled' || receipt.amountPaise <= 0) {
    return []
  }

  if (Array.isArray(receipt.payments) && receipt.payments.length > 0) {
    return receipt.payments
  }

  return [
    {
      id: '',
      receiptId: receipt.id,
      amountPaise: receipt.amountPaise,
      paymentDate: receipt.receiptDate,
      paymentMethod: receipt.paymentMethod,
      account: 'cash',
      referenceNumber: receipt.referenceNumber ?? null,
      notes: null,
      transactionId: null,
      createdAt: receipt.createdAt,
    },
  ]
}
