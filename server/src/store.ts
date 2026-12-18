import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { SqliteShim } from './sqlite-shim.ts'

export type Profile = 'business' | 'individual'

export interface StoreContext {
  userId: string
  profile: Profile
}

export function isProfile(value: unknown): value is Profile {
  return value === 'business' || value === 'individual'
}

export interface DbInitResult {
  schemaVersion: number
  recordCount: number
  databasePath: string
  storageType: string
}

function nowIso() {
  return new Date().toISOString()
}

function formatReceiptNumber(template: string, prefix: string, year: number, sequence: number): string {
  const format = template.trim() || '{PREFIX}-{YYYY}-{0000}'
  const yearText = String(year)
  return format
    .replace(/\{PREFIX\}/gi, prefix)
    .replace(/\{YYYY\}/gi, yearText)
    .replace(/\{YY\}/gi, yearText.slice(-2))
    .replace(/\{(0+)\}/g, (_match, padding: string) =>
      String(sequence).padStart(padding.length, '0'),
    )
}

const RECEIPT_STATUSES = ['draft', 'issued', 'partial', 'paid', 'cancelled'] as const
const CONTACT_TYPES = ['customer', 'supplier', 'employee', 'other'] as const

function normalizeReceiptStatus(value: unknown): string {
  const status = String(value ?? '').trim()
  return (RECEIPT_STATUSES as readonly string[]).includes(status) ? status : 'issued'
}

function requireContactType(value: unknown): string {
  const contactType = String(value ?? '').trim()
  if (!(CONTACT_TYPES as readonly string[]).includes(contactType)) {
    throw new Error('Contact type must be customer, supplier, employee, or other.')
  }
  return contactType
}

function optionalContactType(value: unknown): string | null {
  if (value === undefined || value === null || value === '') {
    return null
  }
  return requireContactType(value)
}

function receiptColumns(): string {
  const paid = `COALESCE((SELECT SUM(rp.amount_paise) FROM receipt_payments rp WHERE rp.workspace_id=r.workspace_id AND rp.profile=r.profile AND rp.receipt_id=r.id AND rp.deleted_at IS NULL),0)`
  return `r.id, r.receipt_number as receiptNumber, r.receipt_type as receiptType, r.direction,
          r.customer_id as customerId, c.full_name as customerName,
          r.property_id as propertyId, p.name as propertyName, p.property_type as propertyType, r.receipt_date as receiptDate,
          r.payment_period as paymentPeriod, r.amount_paise as amountPaise,
          ${paid} as paidPaise,
          (r.amount_paise - ${paid}) as outstandingPaise,
          r.payment_method as paymentMethod, r.status,
          r.reference_number as referenceNumber, r.description, r.notes, r.created_at as createdAt, r.updated_at as updatedAt`
}

function fnv1aHex(value: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function backupChecksum(data: any): string {
  const payload: any = {
    customers: data.customers,
    properties: data.properties,
    receipts: data.receipts,
    receiptCsv: data.receiptCsv,
    settings: data.settings,
    sequences: data.sequences,
  }
  return fnv1aHex(JSON.stringify(payload))
}

const LEGACY_WORKSPACE = 'default'

const UTILITY_TYPES = ['electricity', 'water', 'gas', 'other'] as const
const UTILITY_METER_TYPES = ['main', 'individual', 'sub', 'shared'] as const
const UTILITY_METER_STATUSES = ['active', 'archived'] as const
const UTILITY_BILL_KINDS = ['supplier', 'tenant'] as const
const UTILITY_BILL_STATUSES = ['draft', 'issued', 'partial', 'paid', 'void'] as const

const UTILITY_METER_COLUMNS = `m.id, m.name, m.meter_number, m.utility_type, m.custom_utility_label, m.meter_type,
  m.property_id, p.name AS property_name, m.assigned_customer_id, c.full_name AS assigned_customer_name,
  m.parent_meter_id, pm.name AS parent_meter_name, m.unit, m.initial_reading, m.installation_date,
  m.default_unit_rate_paise, m.status, m.notes, m.created_at, m.updated_at`
const UTILITY_METER_FROM = `FROM utility_meters m
  LEFT JOIN properties p ON p.id=m.property_id AND p.workspace_id=m.workspace_id AND p.profile=m.profile AND p.deleted_at IS NULL
  LEFT JOIN customers c ON c.id=m.assigned_customer_id AND c.workspace_id=m.workspace_id AND c.profile=m.profile AND c.deleted_at IS NULL
  LEFT JOIN utility_meters pm ON pm.id=m.parent_meter_id AND pm.workspace_id=m.workspace_id AND pm.profile=m.profile`

const UTILITY_READING_COLUMNS = `r.id, r.meter_id, m.name AS meter_name, r.property_id, p.name AS property_name,
  m.utility_type, r.reading_date, r.previous_reading, r.current_reading, r.consumption, r.unit,
  r.notes, r.created_at, r.updated_at`
const UTILITY_READING_FROM = `FROM utility_readings r
  JOIN utility_meters m ON m.id=r.meter_id AND m.workspace_id=r.workspace_id AND m.profile=r.profile
  LEFT JOIN properties p ON p.id=r.property_id AND p.workspace_id=r.workspace_id AND p.profile=r.profile`

const UTILITY_BILL_COLUMNS = `b.id, b.bill_kind, b.reference_number, b.supplier_name, b.customer_id,
  c.full_name AS customer_name, b.property_id, p.name AS property_name, b.meter_id, m.name AS meter_name,
  b.utility_type, b.billing_period_start, b.billing_period_end, b.bill_date, b.due_date,
  b.previous_reading, b.current_reading, b.consumption, b.unit, b.unit_rate_paise,
  b.fixed_charges_paise, b.additional_charges_paise, b.tax_paise, b.adjustments_paise,
  b.total_paise, b.amount_paid_paise, (b.total_paise - b.amount_paid_paise) AS outstanding_paise,
  b.status, b.notes, b.created_at, b.updated_at`
const UTILITY_BILL_FROM = `FROM utility_bills b
  LEFT JOIN customers c ON c.id=b.customer_id AND c.workspace_id=b.workspace_id AND c.profile=b.profile AND c.deleted_at IS NULL
  LEFT JOIN properties p ON p.id=b.property_id AND p.workspace_id=b.workspace_id AND p.profile=b.profile AND p.deleted_at IS NULL
  LEFT JOIN utility_meters m ON m.id=b.meter_id AND m.workspace_id=b.workspace_id AND m.profile=b.profile`

const UTILITY_PAYMENT_COLUMNS = `up.id, up.bill_id, b.bill_kind, b.reference_number,
  CASE WHEN b.bill_kind='supplier' THEN b.supplier_name ELSE c.full_name END AS party_name,
  b.property_id, p.name AS property_name, up.amount_paise, up.payment_date,
  up.account_id, a.name AS account_name, up.method, up.reference, up.notes, up.transaction_id, up.created_at`
const UTILITY_PAYMENT_FROM = `FROM utility_payments up
  JOIN utility_bills b ON b.id=up.bill_id AND b.workspace_id=up.workspace_id AND b.profile=up.profile
  LEFT JOIN customers c ON c.id=b.customer_id AND c.workspace_id=b.workspace_id AND c.profile=b.profile AND c.deleted_at IS NULL
  LEFT JOIN properties p ON p.id=b.property_id AND p.workspace_id=b.workspace_id AND p.profile=b.profile AND p.deleted_at IS NULL
  LEFT JOIN accounts a ON a.id=up.account_id AND a.workspace_id=up.workspace_id AND a.profile=up.profile`

export class ServerStore {
  private readonly db: SqliteShim
  private readonly dbPath: string

  constructor(raw: DatabaseSync, dbPath: string) {
    this.db = new SqliteShim(raw)
    this.dbPath = dbPath
  }

  init(ctx: StoreContext): DbInitResult {
    this.ensureSettings(ctx)
    return this.info(ctx)
  }

  health(ctx: StoreContext) {
    return { ...this.info(ctx), usageBytes: 0, quotaBytes: null, persistent: true }
  }

  /** All workspace owners (user ids) in creation order. Used by the backup scheduler. */
  listUserIds(): string[] {
    return (this.db.selectObjects('SELECT id FROM users ORDER BY created_at ASC') as any[])
      .map((row) => String(row.id))
  }

  /**
   * Reassign pre-isolation rows (workspace_id='default') to the given owner.
   * Called at upgrade time (earliest user) and when the first user registers on
   * a deployment that already contains legacy single-workspace data.
   */
  claimLegacyWorkspace(ownerId: string): void {
    if (!ownerId) return
    this.db.transaction('IMMEDIATE', () => {
      for (const table of ['customers', 'properties', 'receipts', 'receipt_payments']) {
        this.db.exec(
          `UPDATE ${table} SET workspace_id=? WHERE workspace_id=?`,
          [ownerId, LEGACY_WORKSPACE],
        )
      }
      this.db.exec(
        `INSERT OR IGNORE INTO settings (workspace_id, profile, key, value, updated_at)
         SELECT ?, profile, key, value, updated_at FROM settings WHERE workspace_id=?`,
        [ownerId, LEGACY_WORKSPACE],
      )
      this.db.exec(`DELETE FROM settings WHERE workspace_id=?`, [LEGACY_WORKSPACE])
      this.db.exec(
        `INSERT OR IGNORE INTO receipt_sequences (workspace_id, profile, year, prefix, next_number, updated_at)
         SELECT ?, profile, year, prefix, next_number, updated_at FROM receipt_sequences WHERE workspace_id=?`,
        [ownerId, LEGACY_WORKSPACE],
      )
      this.db.exec(`DELETE FROM receipt_sequences WHERE workspace_id=?`, [LEGACY_WORKSPACE])
    })
  }

  private ensureSettings(ctx: StoreContext) {
    const now = nowIso()
    const defaults: Array<[string, string]> = [
      ['profile.type', ctx.profile],
      ['business.name', ''],
      ['receipt.prefix', 'REC'],
      ['voucher.prefix', 'PV'],
      ['receipt.timezone', 'Asia/Kolkata'],
    ]
    for (const [key, value] of defaults) {
      this.db.exec(
        `INSERT INTO settings (workspace_id, profile, key, value, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, profile, key) DO NOTHING`,
        { bind: [ctx.userId, ctx.profile, key, value, now] },
      )
    }
  }

  private info(ctx: StoreContext): DbInitResult {
    const count = Number(
      this.db.selectValue(
        `SELECT
          (SELECT COUNT(*) FROM customers WHERE workspace_id=? AND profile=? AND deleted_at IS NULL) +
          (SELECT COUNT(*) FROM properties WHERE workspace_id=? AND profile=? AND deleted_at IS NULL) +
          (SELECT COUNT(*) FROM receipts WHERE workspace_id=? AND profile=? AND deleted_at IS NULL)`,
        [ctx.userId, ctx.profile, ctx.userId, ctx.profile, ctx.userId, ctx.profile],
      ) ?? 0,
    )
    const version = Number(
      this.db.selectValue('SELECT MAX(version) FROM schema_migrations') ?? 0,
    )
    return {
      schemaVersion: version,
      recordCount: count,
      databasePath: this.dbPath,
      storageType: 'SQLite (server)',
    }
  }

  listSettings(ctx: StoreContext) {
    return this.db.selectObjects(
      `SELECT key, value, updated_at as updatedAt FROM settings
       WHERE workspace_id=? AND profile=? ORDER BY key ASC`,
      [ctx.userId, ctx.profile],
    )
  }

  setSettings(ctx: StoreContext, values: Record<string, string>) {
    return this.db.transaction('IMMEDIATE', () => {
      const now = nowIso()
      for (const [key, value] of Object.entries(values)) {
        this.db.exec(
          `INSERT INTO settings (workspace_id, profile, key, value, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, profile, key)
           DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
          { bind: [ctx.userId, ctx.profile, key, String(value), now] },
        )
      }
      for (const [key, direction] of [
        ['receipt.prefix', 'received'],
        ['voucher.prefix', 'paid'],
      ] as const) {
        const value = values[key]
        if (value !== undefined && String(value).trim() !== '') {
          this.db.exec(
            `UPDATE receipt_sequences SET prefix=?, updated_at=? WHERE workspace_id=? AND profile=? AND direction=?`,
            [String(value).trim(), now, ctx.userId, ctx.profile, direction],
          )
        }
      }
      return this.listSettings(ctx)
    })
  }

  listCustomers(ctx: StoreContext, options: any = {}) {
    const limit = Math.min(Math.max(Number(options.limit ?? 50), 1), 200)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const search = typeof options.search === 'string' ? options.search.trim() : ''
    const contactType = optionalContactType(options.contactType)
    const sortColumn =
      options.sortBy === 'createdAt'
        ? 'created_at'
        : options.sortBy === 'updatedAt'
          ? 'updated_at'
          : 'full_name COLLATE NOCASE'
    const sortDirection = options.sortDirection === 'desc' ? 'DESC' : 'ASC'
    const where = ['workspace_id=?', 'profile=?', 'deleted_at IS NULL']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    if (contactType) {
      where.push("COALESCE(contact_type,'customer')=?")
      bind.push(contactType)
    }
    if (search) {
      const p = `%${search}%`
      where.push('(full_name LIKE ? OR phone LIKE ? OR email LIKE ?)')
      bind.push(p, p, p)
    }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = Number(this.db.selectValue(`SELECT COUNT(*) FROM customers ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT id, COALESCE(contact_type,'customer') as contactType, full_name as fullName, phone, email, address, notes, created_at as createdAt, updated_at as updatedAt
       FROM customers ${whereSql}
       ORDER BY ${sortColumn} ${sortDirection}, full_name COLLATE NOCASE ASC
       LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    )
    return { items, total, limit, offset }
  }

  createCustomer(ctx: StoreContext, input: any) {
    const now = nowIso()
    const id = randomUUID()
    const fullName = String(input.fullName ?? '').trim()
    if (!fullName) throw new Error('Customer name is required.')
    const contactType = input.contactType === undefined || input.contactType === null
      ? 'customer'
      : requireContactType(input.contactType)
    return this.db.transaction('IMMEDIATE', () => {
      if (this.isCustomerNameTaken(ctx, fullName)) {
        throw new Error('A customer with this name already exists.')
      }
      this.db.exec(
        `INSERT INTO customers (id, workspace_id, profile, contact_type, full_name, phone, email, address, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        { bind: [id, ctx.userId, ctx.profile, contactType, fullName, String(input.phone ?? ''), input.email ?? null, input.address ?? null, input.notes ?? null, now, now] },
      )
      return this.getCustomer(ctx, id)
    })
  }

  getCustomer(ctx: StoreContext, id: string) {
    const row = this.db.selectObject(
      `SELECT id, COALESCE(contact_type,'customer') as contactType, full_name as fullName, phone, email, address, notes, created_at as createdAt, updated_at as updatedAt
       FROM customers WHERE workspace_id=? AND profile=? AND id=? AND deleted_at IS NULL`,
      [ctx.userId, ctx.profile, id],
    )
    if (!row) throw new Error('Customer not found.')
    return row
  }

  updateCustomer(ctx: StoreContext, id: string, input: any) {
    const now = nowIso()
    const fullName = String(input.fullName ?? '').trim()
    if (!fullName) throw new Error('Customer name is required.')
    return this.db.transaction('IMMEDIATE', () => {
      const existing = this.getCustomer(ctx, id) as any
      if (this.isCustomerNameTaken(ctx, fullName, id)) {
        throw new Error('A customer with this name already exists.')
      }
      const contactType = input.contactType === undefined || input.contactType === null
        ? String(existing.contactType ?? 'customer')
        : requireContactType(input.contactType)
      this.db.exec(
        `UPDATE customers SET contact_type=?, full_name=?, phone=?, email=?, address=?, notes=?, updated_at=?
         WHERE workspace_id=? AND profile=? AND id=?`,
        { bind: [contactType, fullName, String(input.phone ?? ''), input.email ?? null, input.address ?? null, input.notes ?? null, now, ctx.userId, ctx.profile, id] },
      )
      return this.getCustomer(ctx, id)
    })
  }

  deleteCustomer(ctx: StoreContext, id: string) {
    this.getCustomer(ctx, id)
    const used = Number(this.db.selectValue(`SELECT COUNT(*) FROM receipts WHERE workspace_id=? AND profile=? AND customer_id=? AND deleted_at IS NULL`, [ctx.userId, ctx.profile, id]) ?? 0)
    if (used > 0) throw new Error('This customer has transactions and cannot be deleted.')
    this.db.exec(`DELETE FROM customers WHERE workspace_id=? AND profile=? AND id=?`, { bind: [ctx.userId, ctx.profile, id] })
    return null
  }

  getCustomerDetail(ctx: StoreContext, id: string) {
    const customer = this.getCustomer(ctx, id)
    const recentReceipts = this.db.selectObjects(
      `SELECT ${receiptColumns()}
       FROM receipts r
       LEFT JOIN customers c ON c.id=r.customer_id AND c.workspace_id=r.workspace_id AND c.profile=r.profile
       LEFT JOIN properties p ON p.id=r.property_id AND p.workspace_id=r.workspace_id AND p.profile=r.profile
       WHERE r.workspace_id=? AND r.profile=? AND r.customer_id=? AND r.deleted_at IS NULL
       ORDER BY r.receipt_date DESC, r.created_at DESC LIMIT 20`,
      [ctx.userId, ctx.profile, id],
    )
    const totals = this.db.selectObject(
      `SELECT COUNT(*) as receiptCount, COALESCE(SUM(amount_paise),0) as totalPaise
       FROM receipts WHERE workspace_id=? AND profile=? AND customer_id=? AND deleted_at IS NULL`,
      [ctx.userId, ctx.profile, id],
    ) as any
    const payments = this.db.selectObject(
      `SELECT
        COALESCE(SUM(CASE WHEN r.direction = 'received' THEN rp.amount_paise ELSE 0 END), 0) as receivedPaise,
        COALESCE(SUM(CASE WHEN r.direction = 'paid' THEN rp.amount_paise ELSE 0 END), 0) as paidPaise
       FROM receipt_payments rp
       JOIN receipts r ON r.id=rp.receipt_id AND r.workspace_id=rp.workspace_id AND r.profile=rp.profile
       WHERE r.workspace_id=? AND r.profile=? AND r.customer_id=? AND r.deleted_at IS NULL
         AND rp.deleted_at IS NULL AND r.status != 'cancelled'`,
      [ctx.userId, ctx.profile, id],
    ) as any
    const outstanding = this.db.selectObject(
      `SELECT
        COALESCE(SUM(CASE WHEN r.direction = 'received'
          AND COALESCE(paid.paid_paise, 0) < r.amount_paise
          THEN r.amount_paise - COALESCE(paid.paid_paise, 0) ELSE 0 END), 0) as receivablePaise,
        COALESCE(SUM(CASE WHEN r.direction = 'paid'
          AND COALESCE(paid.paid_paise, 0) < r.amount_paise
          THEN r.amount_paise - COALESCE(paid.paid_paise, 0) ELSE 0 END), 0) as payablePaise
       FROM receipts r
       LEFT JOIN (
         SELECT receipt_id, workspace_id, profile, SUM(amount_paise) AS paid_paise
         FROM receipt_payments
         WHERE deleted_at IS NULL
         GROUP BY receipt_id, workspace_id, profile
       ) paid ON paid.receipt_id=r.id AND paid.workspace_id=r.workspace_id AND paid.profile=r.profile
       WHERE r.workspace_id=? AND r.profile=? AND r.customer_id=? AND r.deleted_at IS NULL
         AND r.status IN ('issued', 'partial')`,
      [ctx.userId, ctx.profile, id],
    ) as any
    return {
      customer,
      receiptCount: Number(totals?.receiptCount ?? 0),
      totalPaise: Number(totals?.totalPaise ?? 0),
      receivedPaise: Number(payments?.receivedPaise ?? 0),
      paidPaise: Number(payments?.paidPaise ?? 0),
      receivablePaise: Number(outstanding?.receivablePaise ?? 0),
      payablePaise: Number(outstanding?.payablePaise ?? 0),
      recentReceipts,
    }
  }

  isCustomerNameTaken(ctx: StoreContext, name: string, excludeId?: string | null) {
    const row = excludeId
      ? this.db.selectValue(`SELECT 1 FROM customers WHERE workspace_id=? AND profile=? AND full_name = ? COLLATE NOCASE AND id <> ? AND deleted_at IS NULL`, [ctx.userId, ctx.profile, String(name).trim(), excludeId])
      : this.db.selectValue(`SELECT 1 FROM customers WHERE workspace_id=? AND profile=? AND full_name = ? COLLATE NOCASE AND deleted_at IS NULL`, [ctx.userId, ctx.profile, String(name).trim()])
    return row !== undefined && row !== null
  }

  listProperties(ctx: StoreContext, options: any = {}) {
    const limit = Math.min(Math.max(Number(options.limit ?? 50), 1), 200)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const search = typeof options.search === 'string' ? options.search.trim() : ''
    const where = ['workspace_id=?', 'profile=?', 'deleted_at IS NULL']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    if (search) {
      const p = `%${search}%`
      where.push('(name LIKE ? OR property_number LIKE ? OR address LIKE ?)')
      bind.push(p, p, p)
    }
    if (options.propertyType) { where.push('property_type=?'); bind.push(options.propertyType) }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = Number(this.db.selectValue(`SELECT COUNT(*) FROM properties ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT id, name, property_type as propertyType, property_number as propertyNumber, address, description, notes, created_at as createdAt, updated_at as updatedAt
       FROM properties ${whereSql} ORDER BY name COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    )
    return { items, total, limit, offset }
  }

  createProperty(ctx: StoreContext, input: any) {
    const now = nowIso()
    const id = randomUUID()
    const name = String(input.name ?? '').trim()
    if (!name) throw new Error('Property name is required.')
    const propertyType = String(input.propertyType ?? 'other')
    this.db.exec(
      `INSERT INTO properties (id, workspace_id, profile, name, property_type, property_number, address, description, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      { bind: [id, ctx.userId, ctx.profile, name, propertyType, input.propertyNumber ?? null, input.address ?? null, input.description ?? null, input.notes ?? null, now, now] },
    )
    return this.getProperty(ctx, id)
  }

  getProperty(ctx: StoreContext, id: string) {
    const row = this.db.selectObject(
      `SELECT id, name, property_type as propertyType, property_number as propertyNumber, address, description, notes, created_at as createdAt, updated_at as updatedAt
       FROM properties WHERE workspace_id=? AND profile=? AND id=? AND deleted_at IS NULL`,
      [ctx.userId, ctx.profile, id],
    )
    if (!row) throw new Error('Property not found.')
    return row
  }

  updateProperty(ctx: StoreContext, id: string, input: any) {
    this.getProperty(ctx, id)
    const now = nowIso()
    const name = String(input.name ?? '').trim()
    if (!name) throw new Error('Property name is required.')
    const propertyType = String(input.propertyType ?? 'other')
    this.db.exec(
      `UPDATE properties SET name=?, property_type=?, property_number=?, address=?, description=?, notes=?, updated_at=?
       WHERE workspace_id=? AND profile=? AND id=?`,
      { bind: [name, propertyType, input.propertyNumber ?? null, input.address ?? null, input.description ?? null, input.notes ?? null, now, ctx.userId, ctx.profile, id] },
    )
    return this.getProperty(ctx, id)
  }

  deleteProperty(ctx: StoreContext, id: string) {
    this.getProperty(ctx, id)
    const used = Number(this.db.selectValue(`SELECT COUNT(*) FROM receipts WHERE workspace_id=? AND profile=? AND property_id=? AND deleted_at IS NULL`, [ctx.userId, ctx.profile, id]) ?? 0)
    if (used > 0) throw new Error('This property has transactions and cannot be deleted.')
    this.db.exec(`DELETE FROM properties WHERE workspace_id=? AND profile=? AND id=?`, { bind: [ctx.userId, ctx.profile, id] })
    return null
  }

  getPropertyDetail(ctx: StoreContext, id: string) {
    const property = this.getProperty(ctx, id)
    const totals = this.db.selectObject(
      `SELECT COUNT(*) as receiptCount, COALESCE(SUM(amount_paise),0) as totalPaise
       FROM receipts WHERE workspace_id=? AND profile=? AND property_id=? AND deleted_at IS NULL`,
      [ctx.userId, ctx.profile, id],
    ) as any
    const recentReceipts = this.db.selectObjects(
      `SELECT r.id, r.receipt_number as receiptNumber, r.receipt_type as receiptType, r.customer_id as customerId,
              c.full_name as customerName, r.property_id as propertyId, p.name as propertyName,
              r.receipt_date as receiptDate, r.payment_period as paymentPeriod, r.amount_paise as amountPaise,
              r.payment_method as paymentMethod, r.status, r.reference_number as referenceNumber,
              r.description, r.notes, r.created_at as createdAt, r.updated_at as updatedAt
       FROM receipts r
       LEFT JOIN customers c ON c.id=r.customer_id
       LEFT JOIN properties p ON p.id=r.property_id
       WHERE r.workspace_id=? AND r.profile=? AND r.property_id=? AND r.deleted_at IS NULL
       ORDER BY r.receipt_date DESC LIMIT 20`,
      [ctx.userId, ctx.profile, id],
    )
    const customers = this.db.selectObjects(
      `SELECT c.id, c.full_name as fullName, COUNT(r.id) as receiptCount, COALESCE(SUM(r.amount_paise),0) as totalPaise
       FROM receipts r JOIN customers c ON c.id=r.customer_id
       WHERE r.workspace_id=? AND r.profile=? AND r.property_id=? AND r.deleted_at IS NULL
       GROUP BY c.id, c.full_name ORDER BY receiptCount DESC, c.full_name ASC`,
      [ctx.userId, ctx.profile, id],
    )
    return { property, receiptCount: Number(totals?.receiptCount ?? 0), totalPaise: Number(totals?.totalPaise ?? 0), customers, recentReceipts }
  }


  // -- transactions --
  listTransactions(ctx: StoreContext, options: any = {}) {
    const limit = Math.min(Math.max(Number(options.limit ?? 50), 1), 200)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const where = ['t.workspace_id=?', 't.profile=?', 't.deleted_at IS NULL']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    if (options.kind) { where.push('t.kind=?'); bind.push(String(options.kind)) }
    if (options.status) { where.push('t.status=?'); bind.push(String(options.status)) }
    if (options.contactId) { where.push('t.contact_id=?'); bind.push(String(options.contactId)) }
    if (options.account) { where.push('t.account=?'); bind.push(String(options.account).trim()) }
    if (options.category) { where.push('t.category LIKE ?'); bind.push(`%${String(options.category).trim()}%`) }
    if (options.search) { const p=`%${String(options.search).trim()}%`; where.push('(t.description LIKE ? OR t.notes LIKE ? OR t.category LIKE ? OR t.account LIKE ? OR c.full_name LIKE ? OR r.receipt_number LIKE ?)'); bind.push(p,p,p,p,p,p) }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = Number(this.db.selectValue(`SELECT COUNT(*) FROM transactions t LEFT JOIN customers c ON c.id=t.contact_id LEFT JOIN receipts r ON r.id=t.receipt_id ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT t.id,t.kind,t.category,COALESCE(t.account,'cash') as account,t.counterparty_account as counterpartyAccount,t.amount_paise as amountPaise,t.transaction_date as transactionDate,t.payment_method as paymentMethod,
              t.contact_id as contactId,c.full_name as contactName,t.property_id as propertyId,p.name as propertyName,
              t.receipt_id as receiptId,r.receipt_number as receiptNumber,t.loan_id as loanId,t.description,t.notes,t.status,
              t.created_at as createdAt,t.updated_at as updatedAt
       FROM transactions t LEFT JOIN customers c ON c.id=t.contact_id LEFT JOIN properties p ON p.id=t.property_id LEFT JOIN receipts r ON r.id=t.receipt_id
       ${whereSql} ORDER BY t.transaction_date DESC, t.created_at DESC LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    )
    return { items, total, limit, offset }
  }
  getTransaction(ctx: StoreContext, id: string) {
    const row = this.db.selectObject(
      `SELECT t.id,t.kind,t.category,COALESCE(t.account,'cash') as account,t.counterparty_account as counterpartyAccount,t.amount_paise as amountPaise,t.transaction_date as transactionDate,t.payment_method as paymentMethod,
              t.contact_id as contactId,c.full_name as contactName,t.property_id as propertyId,p.name as propertyName,
              t.receipt_id as receiptId,r.receipt_number as receiptNumber,t.loan_id as loanId,t.description,t.notes,t.status,
              t.created_at as createdAt,t.updated_at as updatedAt
       FROM transactions t LEFT JOIN customers c ON c.id=t.contact_id LEFT JOIN properties p ON p.id=t.property_id LEFT JOIN receipts r ON r.id=t.receipt_id
       WHERE t.workspace_id=? AND t.profile=? AND t.id=? AND t.deleted_at IS NULL`,
      [ctx.userId, ctx.profile, id],
    ) as any
    if (!row) throw new Error('Transaction not found.')
    return row
  }
  createTransaction(ctx: StoreContext, input: any) {
    const kind = String(input?.kind ?? '')
    if (!['income','expense','transfer'].includes(kind)) throw new Error('Transaction type is invalid.')
    const amountPaise = Math.trunc(Number(input?.amountPaise))
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) throw new Error('Amount must be greater than zero.')
    const transactionDate = String(input?.transactionDate ?? '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(transactionDate)) throw new Error('Date is required.')
    const category = String(input?.category ?? '').trim() || 'other'
    const account = String(input?.account ?? 'cash').trim() || 'cash'
    const now = nowIso(); const id = randomUUID()
    this.db.exec(
       `INSERT INTO transactions (id,workspace_id,profile,kind,category,account,counterparty_account,amount_paise,transaction_date,payment_method,contact_id,property_id,receipt_id,loan_id,description,notes,status,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
       { bind:[id,ctx.userId,ctx.profile,kind,category,account,input?.counterpartyAccount ?? null,amountPaise,transactionDate,String(input?.paymentMethod ?? 'cash'),input?.contactId ?? null,input?.propertyId ?? null,null,null,input?.description ?? null,input?.notes ?? null,String(input?.status ?? 'active'),now,now] },
    )
    return this.getTransaction(ctx, id)
  }
  updateTransaction(ctx: StoreContext, id: string, input: any) {
    const existing = this.getTransaction(ctx, id) as any
    if (existing.receiptId) throw new Error('Transaction-linked income cannot be edited here. Edit the transaction instead.')
    const kind = String(input?.kind ?? existing.kind)
    if (!['income','expense','transfer'].includes(kind)) throw new Error('Transaction type is invalid.')
    const amountPaise = Math.trunc(Number(input?.amountPaise))
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) throw new Error('Amount must be greater than zero.')
    const transactionDate = String(input?.transactionDate ?? existing.transactionDate).trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(transactionDate)) throw new Error('Date is required.')
    const category = String(input?.category ?? existing.category).trim() || 'other'
    const account = String(input?.account ?? existing.account ?? 'cash').trim() || 'cash'
    const now = nowIso()
    this.db.exec(
      `UPDATE transactions SET kind=?,category=?,account=?,counterparty_account=?,amount_paise=?,transaction_date=?,payment_method=?,contact_id=?,property_id=?,description=?,notes=?,status=?,updated_at=? WHERE workspace_id=? AND profile=? AND id=?`,
      { bind:[kind,category,account,input?.counterpartyAccount ?? existing.counterpartyAccount ?? null,amountPaise,transactionDate,String(input?.paymentMethod ?? existing.paymentMethod ?? 'cash'),input?.contactId ?? null,input?.propertyId ?? null,input?.description ?? null,input?.notes ?? null,String(input?.status ?? existing.status ?? 'active'),now,ctx.userId,ctx.profile,id] },
    )
    return this.getTransaction(ctx, id)
  }
  deleteTransaction(ctx: StoreContext, id: string) {
    const existing = this.getTransaction(ctx, id) as any
    if (existing.receiptId) throw new Error('Transaction-linked income cannot be deleted here. Delete or cancel the transaction instead.')
    this.db.exec(`DELETE FROM transactions WHERE workspace_id=? AND profile=? AND id=?`, { bind:[ctx.userId,ctx.profile,id] })
    return null
  }

  // -- loans --
  listLoans(ctx: StoreContext, options: any = {}) {
    const limit = Math.min(Math.max(Number(options.limit ?? 50), 1), 200)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const where = ['l.workspace_id=?','l.profile=?','l.deleted_at IS NULL']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    if (options.direction) { where.push('l.direction=?'); bind.push(String(options.direction)) }
    if (options.status) { where.push('l.status=?'); bind.push(String(options.status)) }
    if (options.search) { const p=`%${String(options.search).trim()}%`; where.push('(l.description LIKE ? OR l.notes LIKE ? OR c.full_name LIKE ?)'); bind.push(p,p,p) }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = Number(this.db.selectValue(`SELECT COUNT(*) FROM loans l LEFT JOIN customers c ON c.id=l.contact_id ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT l.id,l.direction,l.contact_id as contactId,c.full_name as contactName,l.principal_paise as principalPaise,
              (l.principal_paise - COALESCE((SELECT SUM(amount_paise) FROM loan_payments lp WHERE lp.loan_id=l.id AND lp.workspace_id=l.workspace_id AND lp.profile=l.profile),0)) as outstandingPaise,
              l.interest_rate as interestRate,l.start_date as startDate,l.due_date as dueDate,l.status,l.description,l.notes,l.created_at as createdAt,l.updated_at as updatedAt
       FROM loans l LEFT JOIN customers c ON c.id=l.contact_id
       ${whereSql} ORDER BY l.start_date DESC, l.created_at DESC LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    )
    return { items, total, limit, offset }
  }
  getLoan(ctx: StoreContext, id: string) {
    const row = this.db.selectObject(
      `SELECT l.id,l.direction,l.contact_id as contactId,c.full_name as contactName,l.principal_paise as principalPaise,
              (l.principal_paise - COALESCE((SELECT SUM(amount_paise) FROM loan_payments lp WHERE lp.loan_id=l.id AND lp.workspace_id=l.workspace_id AND lp.profile=l.profile),0)) as outstandingPaise,
              l.interest_rate as interestRate,l.start_date as startDate,l.due_date as dueDate,l.status,l.description,l.notes,l.created_at as createdAt,l.updated_at as updatedAt
       FROM loans l LEFT JOIN customers c ON c.id=l.contact_id
       WHERE l.workspace_id=? AND l.profile=? AND l.id=? AND l.deleted_at IS NULL`,
      [ctx.userId, ctx.profile, id],
    ) as any
    if (!row) throw new Error('Loan not found.')
    const payments = this.db.selectObjects(
      `SELECT id,loan_id as loanId,amount_paise as amountPaise,payment_date as paymentDate,payment_method as paymentMethod,reference_number as referenceNumber,notes,created_at as createdAt
       FROM loan_payments WHERE workspace_id=? AND profile=? AND loan_id=? ORDER BY payment_date DESC, created_at DESC`,
      [ctx.userId, ctx.profile, id],
    ) as any[]
    return { loan: row, payments, totalPaidPaise: payments.reduce((s:number,p:any)=>s + Number(p.amountPaise||0),0) }
  }
  createLoan(ctx: StoreContext, input: any) {
    const direction = String(input?.direction ?? '')
    if (!['lent','borrowed'].includes(direction)) throw new Error('Loan direction is invalid.')
    const principalPaise = Math.trunc(Number(input?.principalPaise))
    if (!Number.isFinite(principalPaise) || principalPaise <= 0) throw new Error('Principal must be greater than zero.')
    const startDate = String(input?.startDate ?? '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error('Start date is required.')
    const now = nowIso(); const id = randomUUID()
    this.db.exec(
      `INSERT INTO loans (id,workspace_id,profile,direction,contact_id,principal_paise,interest_rate,start_date,due_date,status,description,notes,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      { bind:[id,ctx.userId,ctx.profile,direction,input?.contactId ?? null,principalPaise,input?.interestRate ?? null,startDate,input?.dueDate ?? null,String(input?.status ?? 'active'),input?.description ?? null,input?.notes ?? null,now,now] },
    )
    return this.getLoan(ctx, id)
  }
  updateLoan(ctx: StoreContext, id: string, input: any) {
    const detail = this.getLoan(ctx, id) as any
    const existing = detail.loan
    const direction = String(input?.direction ?? existing.direction)
    if (!['lent','borrowed'].includes(direction)) throw new Error('Loan direction is invalid.')
    const principalPaise = Math.trunc(Number(input?.principalPaise))
    if (!Number.isFinite(principalPaise) || principalPaise <= 0) throw new Error('Principal must be greater than zero.')
    const startDate = String(input?.startDate ?? existing.startDate).trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error('Start date is required.')
    const now = nowIso()
    this.db.exec(
      `UPDATE loans SET direction=?,contact_id=?,principal_paise=?,interest_rate=?,start_date=?,due_date=?,status=?,description=?,notes=?,updated_at=? WHERE workspace_id=? AND profile=? AND id=?`,
      { bind:[direction,input?.contactId ?? null,principalPaise,input?.interestRate ?? null,startDate,input?.dueDate ?? null,String(input?.status ?? existing.status ?? 'active'),input?.description ?? null,input?.notes ?? null,now,ctx.userId,ctx.profile,id] },
    )
    return this.getLoan(ctx, id)
  }
  deleteLoan(ctx: StoreContext, id: string) {
    this.getLoan(ctx, id)
    this.db.exec(`DELETE FROM loan_payments WHERE workspace_id=? AND profile=? AND loan_id=?`, { bind:[ctx.userId,ctx.profile,id] })
    this.db.exec(`DELETE FROM loans WHERE workspace_id=? AND profile=? AND id=?`, { bind:[ctx.userId,ctx.profile,id] })
    return null
  }
  addLoanPayment(ctx: StoreContext, loanId: string, input: any) {
    this.getLoan(ctx, loanId)
    const amountPaise = Math.trunc(Number(input?.amountPaise))
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) throw new Error('Payment amount must be greater than zero.')
    const paymentDate = String(input?.paymentDate ?? '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) throw new Error('Payment date is required.')
    const now = nowIso(); const id = randomUUID()
    this.db.exec(
      `INSERT INTO loan_payments (id,workspace_id,profile,loan_id,amount_paise,payment_date,payment_method,reference_number,notes,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      { bind:[id,ctx.userId,ctx.profile,loanId,amountPaise,paymentDate,String(input?.paymentMethod ?? 'cash'),input?.referenceNumber ?? null,input?.notes ?? null,now] },
    )
    const detail = this.getLoan(ctx, loanId) as any
    if (Number(detail.loan.outstandingPaise) <= 0) {
      this.db.exec(`UPDATE loans SET status='repaid', updated_at=? WHERE workspace_id=? AND profile=? AND id=?`, { bind:[now,ctx.userId,ctx.profile,loanId] })
      return this.getLoan(ctx, loanId)
    }
    return detail
  }
  listReceipts(ctx: StoreContext, options: any = {}) {
    const limit = Math.min(Math.max(Number(options.limit ?? 50), 1), 200)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const search = typeof options.search === 'string' ? options.search.trim() : ''
    const where = ['r.workspace_id=?', 'r.profile=?', 'r.deleted_at IS NULL']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    if (search) {
      const p = `%${search}%`
      where.push('(r.receipt_number LIKE ? OR r.description LIKE ? OR r.notes LIKE ? OR r.reference_number LIKE ?)')
      bind.push(p, p, p, p)
    }
    if (options.customerId) { where.push('r.customer_id=?'); bind.push(options.customerId) }
    if (options.propertyId) { where.push('r.property_id=?'); bind.push(options.propertyId) }
    if (options.receiptType) { where.push('r.receipt_type=?'); bind.push(options.receiptType) }
    if (options.direction) { where.push('r.direction=?'); bind.push(options.direction === 'paid' ? 'paid' : 'received') }
    if (options.status) { where.push('r.status=?'); bind.push(options.status) }
    if (options.fromDate) { where.push('r.receipt_date>=?'); bind.push(options.fromDate) }
    if (options.toDate) { where.push('r.receipt_date<=?'); bind.push(options.toDate) }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = Number(this.db.selectValue(`SELECT COUNT(*) FROM receipts r ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT ${receiptColumns()}
       FROM receipts r
       LEFT JOIN customers c ON c.id=r.customer_id
       LEFT JOIN properties p ON p.id=r.property_id
       ${whereSql}
       ORDER BY r.receipt_date DESC, r.created_at DESC
       LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    )
    return { items, total, limit, offset }
  }

  getReceipt(ctx: StoreContext, id: string) {
    const row = this.db.selectObject(
      `SELECT ${receiptColumns()}
       FROM receipts r
       LEFT JOIN customers c ON c.id=r.customer_id
       LEFT JOIN properties p ON p.id=r.property_id
       WHERE r.workspace_id=? AND r.profile=? AND r.id=? AND r.deleted_at IS NULL`,
      [ctx.userId, ctx.profile, id],
    ) as any
    if (!row) throw new Error('Transaction not found.')
    const details = this.db.selectObjects(`SELECT field_key as fieldKey, field_value as fieldValue FROM receipt_details WHERE receipt_id=? ORDER BY id ASC`, [id])
    const items = this.db.selectObjects(`SELECT description, quantity, rate_paise as ratePaise, discount_paise as discountPaise, line_total_paise as lineTotalPaise FROM receipt_items WHERE receipt_id=? ORDER BY sort_order ASC, id ASC`, [id])
    const payments = this.db.selectObjects(
      `SELECT id, receipt_id as receiptId, amount_paise as amountPaise, payment_date as paymentDate, payment_method as paymentMethod,
              account, reference_number as referenceNumber, notes, transaction_id as transactionId, created_at as createdAt
       FROM receipt_payments
       WHERE workspace_id=? AND profile=? AND receipt_id=? AND deleted_at IS NULL
       ORDER BY payment_date ASC, created_at ASC`,
      [ctx.userId, ctx.profile, id],
    )
    return { ...row, details, items, payments }
  }

  private nextReceiptNumber(
    ctx: StoreContext,
    receiptDate: string,
    now: string,
    direction: 'received' | 'paid',
  ): string {
    const year = Number(String(receiptDate).slice(0, 4)) || new Date().getFullYear()
    const settingKey = direction === 'paid' ? 'voucher.prefix' : 'receipt.prefix'
    const fallbackPrefix = direction === 'paid' ? 'PV' : 'REC'
    const rawPrefix = this.db.selectValue(
      `SELECT value FROM settings WHERE workspace_id=? AND profile=? AND key=?`,
      [ctx.userId, ctx.profile, settingKey],
    )
    const prefix = String(rawPrefix ?? '').trim() || fallbackPrefix
    const rawNumberFormat = this.db.selectValue(
      `SELECT value FROM settings WHERE workspace_id=? AND profile=? AND key='receipt.numberFormat'`,
      [ctx.userId, ctx.profile],
    )
    const numberFormat =
      String(rawNumberFormat ?? '').trim() || '{PREFIX}-{YYYY}-{0000}'
    const row = this.db.selectObject(
      `SELECT next_number as nextNumber FROM receipt_sequences WHERE workspace_id=? AND profile=? AND year=? AND direction=?`,
      [ctx.userId, ctx.profile, year, direction],
    ) as any
    let next = Math.max(1, Number(row?.nextNumber ?? 1))
    let receiptNumber = formatReceiptNumber(numberFormat, prefix, year, next)

    while (
      this.db.selectValue(
        `SELECT 1 FROM receipts WHERE workspace_id=? AND profile=? AND receipt_number=?`,
        [ctx.userId, ctx.profile, receiptNumber],
      )
    ) {
      next += 1
      receiptNumber = formatReceiptNumber(numberFormat, prefix, year, next)
    }

    this.db.exec(
      `INSERT INTO receipt_sequences (workspace_id, profile, year, direction, prefix, next_number, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, profile, year, direction)
       DO UPDATE SET next_number=excluded.next_number, prefix=excluded.prefix, updated_at=excluded.updated_at`,
      { bind: [ctx.userId, ctx.profile, year, direction, prefix, next + 1, now] },
    )
    return receiptNumber
  }

  private replaceReceiptChildren(receiptId: string, input: any) {
    this.db.exec(`DELETE FROM receipt_details WHERE receipt_id=?`, [receiptId])
    this.db.exec(`DELETE FROM receipt_items WHERE receipt_id=?`, [receiptId])
    for (const detail of (Array.isArray(input.details) ? input.details : [])) {
      const key = String(detail?.fieldKey ?? '').trim()
      if (!key) continue
      this.db.exec(`INSERT INTO receipt_details (receipt_id, field_key, field_value) VALUES (?, ?, ?)`, [receiptId, key, String(detail?.fieldValue ?? '')])
    }
    ;(Array.isArray(input.items) ? input.items : []).forEach((item: any, index: number) => {
      const desc = String(item?.description ?? '').trim()
      if (!desc) return
      const qty = Number(item?.quantity ?? 1)
      const rate = Math.max(0, Math.trunc(Number(item?.ratePaise ?? 0)))
      const discount = Math.max(0, Math.trunc(Number(item?.discountPaise ?? 0)))
      const lineTotal = Math.max(0, Math.round(qty * rate - discount))
      this.db.exec(
        `INSERT INTO receipt_items (receipt_id, sort_order, description, quantity, rate_paise, discount_paise, line_total_paise)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [receiptId, index, desc, qty, rate, discount, lineTotal],
      )
    })
  }

  private insertReceiptPayment(ctx: StoreContext, receipt: any, input: any) {
    const now = nowIso()
    const paymentId = randomUUID()
    const transactionId = randomUUID()
    const amountPaise = Math.trunc(Number(input?.amountPaise ?? 0))
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) throw new Error('Payment amount must be greater than zero.')
    const paymentDate = String(input?.paymentDate ?? receipt.receiptDate ?? '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) throw new Error('Payment date is required.')
    const paymentMethod = String(input?.paymentMethod ?? receipt.paymentMethod ?? 'cash').trim() || 'cash'
    const account = String(input?.account ?? 'cash').trim() || 'cash'
    const kind = receipt.direction === 'paid' ? 'expense' : 'income'
    this.db.exec(
      `INSERT INTO transactions (id,workspace_id,profile,kind,category,account,counterparty_account,amount_paise,transaction_date,payment_method,contact_id,property_id,receipt_id,loan_id,description,notes,status,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      { bind: [transactionId, ctx.userId, ctx.profile, kind, receipt.receiptType, account, null, amountPaise, paymentDate, paymentMethod, receipt.customerId ?? null, receipt.propertyId ?? null, receipt.id, null, receipt.description ?? null, input?.notes ?? receipt.notes ?? null, 'active', now, now] },
    )
    this.db.exec(
      `INSERT INTO receipt_payments (id, workspace_id, profile, receipt_id, amount_paise, payment_date, payment_method, account, reference_number, notes, transaction_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      { bind: [paymentId, ctx.userId, ctx.profile, receipt.id, amountPaise, paymentDate, paymentMethod, account, input?.referenceNumber ?? null, input?.notes ?? null, transactionId, now] },
    )
    return paymentId
  }

  private syncReceiptPaymentTransactions(ctx: StoreContext, receiptId: string) {
    const receipt = this.getReceipt(ctx, receiptId) as any
    const status = receipt.status === 'cancelled' ? 'void' : 'active'
    const kind = receipt.direction === 'paid' ? 'expense' : 'income'
    const now = nowIso()
    for (const payment of (receipt.payments ?? [])) {
      if (payment.transactionId) {
        this.db.exec(
          `UPDATE transactions SET kind=?,category=?,account=?,amount_paise=?,transaction_date=?,payment_method=?,contact_id=?,property_id=?,description=?,notes=?,status=?,updated_at=?
           WHERE workspace_id=? AND profile=? AND id=?`,
          { bind: [kind, receipt.receiptType, payment.account || 'cash', Number(payment.amountPaise ?? 0), payment.paymentDate, payment.paymentMethod || 'cash', receipt.customerId ?? null, receipt.propertyId ?? null, receipt.description ?? null, payment.notes ?? receipt.notes ?? null, status, now, ctx.userId, ctx.profile, payment.transactionId] },
        )
        continue
      }
      const transactionId = randomUUID()
      this.db.exec(
        `INSERT INTO transactions (id,workspace_id,profile,kind,category,account,counterparty_account,amount_paise,transaction_date,payment_method,contact_id,property_id,receipt_id,loan_id,description,notes,status,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        { bind: [transactionId, ctx.userId, ctx.profile, kind, receipt.receiptType, payment.account || 'cash', null, Number(payment.amountPaise ?? 0), payment.paymentDate, payment.paymentMethod || 'cash', receipt.customerId ?? null, receipt.propertyId ?? null, receipt.id, null, receipt.description ?? null, payment.notes ?? receipt.notes ?? null, status, now, now] },
      )
      this.db.exec(`UPDATE receipt_payments SET transaction_id=? WHERE id=? AND workspace_id=? AND profile=?`, { bind: [transactionId, payment.id, ctx.userId, ctx.profile] })
    }
  }

  private applyReceiptStatus(ctx: StoreContext, receiptId: string, storedStatus: string) {
    const row = this.db.selectObject(
      `SELECT r.status, r.amount_paise as amountPaise,
              COALESCE((SELECT SUM(rp.amount_paise) FROM receipt_payments rp WHERE rp.workspace_id=r.workspace_id AND rp.profile=r.profile AND rp.receipt_id=r.id AND rp.deleted_at IS NULL),0) as paidPaise
       FROM receipts r WHERE r.workspace_id=? AND r.profile=? AND r.id=?`,
      [ctx.userId, ctx.profile, receiptId],
    ) as any
    if (!row) throw new Error('Transaction not found.')
    let derived = storedStatus
    if (storedStatus !== 'cancelled' && storedStatus !== 'draft') {
      const paid = Number(row.paidPaise ?? 0)
      const amount = Number(row.amountPaise ?? 0)
      derived = paid <= 0 ? 'issued' : paid >= amount ? 'paid' : 'partial'
    }
    this.db.exec(`UPDATE receipts SET status=?, updated_at=? WHERE workspace_id=? AND profile=? AND id=?`, { bind: [derived, nowIso(), ctx.userId, ctx.profile, receiptId] })
    return derived
  }

  createReceipt(ctx: StoreContext, input: any) {
    const now = nowIso()
    const id = randomUUID()
    const receiptDate = String(input.receiptDate ?? '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receiptDate)) throw new Error('Transaction date is required.')
    const receiptType = String(input.receiptType ?? '').trim()
    if (!receiptType) throw new Error('Transaction type is required.')
    const paymentMethod = String(input.paymentMethod ?? '').trim()
    if (!paymentMethod) throw new Error('Payment method is required.')
    const amountPaise = Math.trunc(Number(input.amountPaise))
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) throw new Error('Amount must be greater than zero.')
    const direction = input.direction === 'paid' ? 'paid' : 'received'
    const status = normalizeReceiptStatus(input.status)
    return this.db.transaction('IMMEDIATE', () => {
      const receiptNumber = this.nextReceiptNumber(ctx, receiptDate, now, direction)
      this.db.exec(
        `INSERT INTO receipts (id, workspace_id, profile, receipt_number, receipt_type, direction, customer_id, property_id, receipt_date, payment_period, amount_paise, payment_method, reference_number, description, notes, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        { bind: [id, ctx.userId, ctx.profile, receiptNumber, receiptType, direction, input.customerId ?? null, input.propertyId ?? null, receiptDate, input.paymentPeriod ?? null, amountPaise, paymentMethod, input.referenceNumber ?? null, input.description ?? null, input.notes ?? null, status, now, now] },
      )
      this.replaceReceiptChildren(id, input)
      if (status !== 'cancelled' && status !== 'draft' && amountPaise > 0) {
        const initial = input.initialPayment === undefined
          ? status === 'paid' ? { amountPaise } : null
          : input.initialPayment
        if (initial && Number(initial.amountPaise ?? 0) > 0) {
          const paymentAmount = Math.trunc(Number(initial.amountPaise))
          if (paymentAmount > amountPaise) throw new Error('Payment cannot be more than the transaction amount.')
          const receipt = this.getReceipt(ctx, id) as any
          this.insertReceiptPayment(ctx, receipt, {
            amountPaise: paymentAmount,
            paymentDate: initial.paymentDate ?? receiptDate,
            paymentMethod: initial.paymentMethod ?? paymentMethod,
            account: initial.account ?? 'cash',
            referenceNumber: initial.referenceNumber ?? input.referenceNumber ?? null,
            notes: initial.notes ?? null,
          })
        }
      }
      this.applyReceiptStatus(ctx, id, status)
      return this.getReceipt(ctx, id)
    })
  }

  updateReceipt(ctx: StoreContext, id: string, input: any) {
    const now = nowIso()
    return this.db.transaction('IMMEDIATE', () => {
      const existing = this.getReceipt(ctx, id) as any
      const receiptDate = String(input.receiptDate ?? existing.receiptDate ?? '').trim()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(receiptDate)) throw new Error('Transaction date is required.')
      const receiptType = String(input.receiptType ?? existing.receiptType ?? '').trim()
      if (!receiptType) throw new Error('Transaction type is required.')
      const paymentMethod = String(input.paymentMethod ?? existing.paymentMethod ?? '').trim()
      if (!paymentMethod) throw new Error('Payment method is required.')
      const amountPaise = Math.trunc(Number(input.amountPaise))
      if (!Number.isFinite(amountPaise) || amountPaise <= 0) throw new Error('Amount must be greater than zero.')
      if (amountPaise < Number(existing.paidPaise ?? 0)) throw new Error('Amount cannot be less than the amount already paid on this receipt.')
      const direction = input.direction === undefined ? existing.direction : input.direction === 'paid' ? 'paid' : 'received'
      const status = normalizeReceiptStatus(input.status ?? existing.status)
      this.db.exec(
        `UPDATE receipts SET receipt_type=?, direction=?, customer_id=?, property_id=?, receipt_date=?, payment_period=?, amount_paise=?, payment_method=?, reference_number=?, description=?, notes=?, status=?, updated_at=?
         WHERE workspace_id=? AND profile=? AND id=?`,
        { bind: [receiptType, direction, input.customerId ?? null, input.propertyId ?? null, receiptDate, input.paymentPeriod ?? null, amountPaise, paymentMethod, input.referenceNumber ?? null, input.description ?? null, input.notes ?? null, status, now, ctx.userId, ctx.profile, id] },
      )
      this.replaceReceiptChildren(id, input)
      this.applyReceiptStatus(ctx, id, status)
      this.syncReceiptPaymentTransactions(ctx, id)
      return this.getReceipt(ctx, id)
    })
  }

  addReceiptPayment(ctx: StoreContext, id: string, input: any) {
    return this.db.transaction('IMMEDIATE', () => {
      const receipt = this.getReceipt(ctx, id) as any
      if (receipt.status === 'cancelled') throw new Error('Cancelled transactions cannot receive payments.')
      if (receipt.status === 'draft') throw new Error('Issue the transaction before recording a payment.')
      if (Number(receipt.outstandingPaise ?? 0) <= 0) throw new Error('This transaction is already fully paid.')
      const amountPaise = Math.trunc(Number(input?.amountPaise ?? 0))
      if (!Number.isFinite(amountPaise) || amountPaise <= 0) throw new Error('Payment amount must be greater than zero.')
      if (amountPaise > Number(receipt.outstandingPaise ?? 0)) throw new Error('Payment cannot be more than the outstanding amount.')
      this.insertReceiptPayment(ctx, receipt, input)
      this.applyReceiptStatus(ctx, id, receipt.status)
      return this.getReceipt(ctx, id)
    })
  }

  deleteReceiptPayment(ctx: StoreContext, id: string, paymentId: string) {
    return this.db.transaction('IMMEDIATE', () => {
      const receipt = this.getReceipt(ctx, id) as any
      const payment = this.db.selectObject(
        `SELECT id, transaction_id as transactionId FROM receipt_payments WHERE workspace_id=? AND profile=? AND receipt_id=? AND id=? AND deleted_at IS NULL`,
        [ctx.userId, ctx.profile, id, paymentId],
      ) as any
      if (!payment) throw new Error('Transaction payment not found.')
      if (payment.transactionId) {
        this.db.exec(`DELETE FROM transactions WHERE workspace_id=? AND profile=? AND id=?`, { bind: [ctx.userId, ctx.profile, payment.transactionId] })
      }
      this.db.exec(`DELETE FROM receipt_payments WHERE workspace_id=? AND profile=? AND receipt_id=? AND id=?`, { bind: [ctx.userId, ctx.profile, id, paymentId] })
      this.applyReceiptStatus(ctx, id, receipt.status)
      return this.getReceipt(ctx, id)
    })
  }

  deleteReceipt(ctx: StoreContext, id: string) {
    this.getReceipt(ctx, id)
    this.db.exec(`DELETE FROM transactions WHERE workspace_id=? AND profile=? AND receipt_id=?`, { bind: [ctx.userId, ctx.profile, id] })
    this.db.exec(`DELETE FROM receipt_payments WHERE workspace_id=? AND profile=? AND receipt_id=?`, { bind: [ctx.userId, ctx.profile, id] })
    this.db.exec(`DELETE FROM receipt_details WHERE receipt_id=?`, [id])
    this.db.exec(`DELETE FROM receipt_items WHERE receipt_id=?`, [id])
    this.db.exec(`DELETE FROM receipts WHERE workspace_id=? AND profile=? AND id=?`, { bind: [ctx.userId, ctx.profile, id] })
    return null
  }

  private breakdown(ctx: StoreContext, sql: string, bind: unknown[]) {
    return this.db.selectObjects(sql, bind) as any[]
  }


  // -- accounts --
  private accountSelect() {
    return `SELECT a.id,a.name,a.account_type as accountType,a.opening_balance_paise as openingBalancePaise,
      a.reconciled_balance_paise as reconciledBalancePaise,a.reconciled_at as reconciledAt,a.notes,a.created_at as createdAt,a.updated_at as updatedAt,
      COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.workspace_id=a.workspace_id AND t.profile=a.profile AND t.status='active' AND t.deleted_at IS NULL AND t.kind='income' AND lower(t.account)=lower(a.name)),0) as incomePaise,
      COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.workspace_id=a.workspace_id AND t.profile=a.profile AND t.status='active' AND t.deleted_at IS NULL AND t.kind='expense' AND lower(t.account)=lower(a.name)),0) as expensePaise,
      COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.workspace_id=a.workspace_id AND t.profile=a.profile AND t.status='active' AND t.deleted_at IS NULL AND t.kind='transfer' AND lower(t.account)=lower(a.name)),0) as transferInPaise,
      COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.workspace_id=a.workspace_id AND t.profile=a.profile AND t.status='active' AND t.deleted_at IS NULL AND t.kind='transfer' AND lower(t.counterparty_account)=lower(a.name)),0) as transferOutPaise
      FROM accounts a`
  }
  private mapAccount(row: any) {
    const opening = Number(row?.openingBalancePaise ?? 0)
    const income = Number(row?.incomePaise ?? 0)
    const expense = Number(row?.expensePaise ?? 0)
    const tin = Number(row?.transferInPaise ?? 0)
    const tout = Number(row?.transferOutPaise ?? 0)
    return { ...row, openingBalancePaise: opening, incomePaise: income, expensePaise: expense, transferInPaise: tin, transferOutPaise: tout, currentBalancePaise: opening + income - expense + tin - tout }
  }
  listAccounts(ctx: StoreContext, options: any = {}) {
    const limit = Math.min(Math.max(Number(options.limit ?? 200), 1), 500)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const where = ['a.workspace_id=?','a.profile=?']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    const search = String(options.search ?? '').trim().toLowerCase()
    if (search) { const p = `%${search}%`; where.push("(lower(a.name) LIKE ? OR lower(a.account_type) LIKE ? OR lower(coalesce(a.notes,'')) LIKE ?)"); bind.push(p,p,p) }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = Number(this.db.selectValue(`SELECT COUNT(*) FROM accounts a ${whereSql}`, bind) ?? 0)
    const items = (this.db.selectObjects(`${this.accountSelect()} ${whereSql} ORDER BY a.name COLLATE NOCASE ASC LIMIT ? OFFSET ?`, [...bind, limit, offset]) as any[]).map(r=>this.mapAccount(r))
    return { items, total, limit, offset }
  }
  getAccount(ctx: StoreContext, id: string) {
    const row = this.db.selectObject(`${this.accountSelect()} WHERE a.workspace_id=? AND a.profile=? AND a.id=?`, [ctx.userId, ctx.profile, id]) as any
    if (!row) throw new Error('Account not found.')
    return this.mapAccount(row)
  }
  createAccount(ctx: StoreContext, input: any) {
    const name = String(input?.name ?? '').trim(); if(!name) throw new Error('Account name is required.')
    const type = String(input?.accountType ?? 'cash').trim() || 'cash'
    const opening = Math.trunc(Number(input?.openingBalancePaise ?? 0)) || 0
    const now = nowIso(); const id = randomUUID()
    this.db.exec(`INSERT INTO accounts (id,workspace_id,profile,name,account_type,opening_balance_paise,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`, { bind:[id,ctx.userId,ctx.profile,name,type,opening,input?.notes ?? null,now,now] })
    return this.getAccount(ctx, id)
  }
  updateAccount(ctx: StoreContext, id: string, input: any) {
    const existing = this.getAccount(ctx, id) as any
    const name = String(input?.name ?? existing.name).trim(); if(!name) throw new Error('Account name is required.')
    const type = String(input?.accountType ?? existing.accountType ?? 'cash').trim() || 'cash'
    const opening = Math.trunc(Number(input?.openingBalancePaise ?? existing.openingBalancePaise ?? 0)) || 0
    const now = nowIso()
    if (name.toLowerCase() !== String(existing.name).toLowerCase()) {
      this.db.exec(`UPDATE transactions SET account=? WHERE workspace_id=? AND profile=? AND lower(account)=lower(?)`, { bind:[name,ctx.userId,ctx.profile,existing.name] })
      this.db.exec(`UPDATE transactions SET counterparty_account=? WHERE workspace_id=? AND profile=? AND lower(counterparty_account)=lower(?)`, { bind:[name,ctx.userId,ctx.profile,existing.name] })
    }
    this.db.exec(`UPDATE accounts SET name=?,account_type=?,opening_balance_paise=?,notes=?,updated_at=? WHERE workspace_id=? AND profile=? AND id=?`, { bind:[name,type,opening,input?.notes ?? null,now,ctx.userId,ctx.profile,id] })
    return this.getAccount(ctx, id)
  }
  deleteAccount(ctx: StoreContext, id: string) {
    const existing = this.getAccount(ctx, id) as any
    const ref = Number(this.db.selectValue(`SELECT COUNT(*) FROM transactions WHERE workspace_id=? AND profile=? AND deleted_at IS NULL AND (lower(account)=lower(?) OR lower(coalesce(counterparty_account,''))=lower(?))`, [ctx.userId,ctx.profile,existing.name,existing.name]) ?? 0)
    if (ref > 0) throw new Error('Account has transaction history. Rename it or keep it for records.')
    this.db.exec(`DELETE FROM accounts WHERE workspace_id=? AND profile=? AND id=?`, { bind:[ctx.userId,ctx.profile,id] })
    return null
  }
  transferBetweenAccounts(ctx: StoreContext, input: any) {
    const from = String(input?.fromAccount ?? '').trim(); const to = String(input?.toAccount ?? '').trim()
    if (!from || !to) throw new Error('Both accounts are required.')
    if (from.toLowerCase()===to.toLowerCase()) throw new Error('Choose two different accounts.')
    const amountPaise = Math.trunc(Number(input?.amountPaise)); if(!Number.isFinite(amountPaise) || amountPaise<=0) throw new Error('Amount must be greater than zero.')
    const date = String(input?.transferDate ?? '').trim(); if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Transfer date is required.')
    const fromAcc = this.db.selectObject(`SELECT id FROM accounts WHERE workspace_id=? AND profile=? AND lower(name)=lower(?)`, [ctx.userId,ctx.profile,from])
    const toAcc = this.db.selectObject(`SELECT id FROM accounts WHERE workspace_id=? AND profile=? AND lower(name)=lower(?)`, [ctx.userId,ctx.profile,to])
    if (!fromAcc || !toAcc) throw new Error('Both accounts must exist.')
    const now = nowIso(); const id = randomUUID()
    this.db.exec(`INSERT INTO transactions (id,workspace_id,profile,kind,category,account,counterparty_account,amount_paise,transaction_date,payment_method,contact_id,property_id,receipt_id,loan_id,description,notes,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, { bind:[id,ctx.userId,ctx.profile,'transfer','transfer',to,from,amountPaise,date,'transfer',null,null,null,null,'Transfer from '+from+' to '+to,input?.notes ?? null,'active',now,now] })
    return { ok: true }
  }
  reconcileAccount(ctx: StoreContext, id: string, input: any) {
    const existing = this.getAccount(ctx, id) as any
    const bal = Math.trunc(Number(input?.reconciledBalancePaise ?? 0))
    const at = String(input?.reconciledAt ?? nowIso()).slice(0,19)
    const now = nowIso()
    this.db.exec(`UPDATE accounts SET reconciled_balance_paise=?, reconciled_at=?, updated_at=? WHERE workspace_id=? AND profile=? AND id=?`, { bind:[bal,at,now,ctx.userId,ctx.profile,existing.id] })
    return this.getAccount(ctx, id)
  }
  listAccountTransactions(ctx: StoreContext, id: string, options: any = {}) {
    const account = this.getAccount(ctx, id) as any
    const limit = Math.min(Math.max(Number(options.limit ?? 100), 1), 500)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const total = Number(this.db.selectValue(`SELECT COUNT(*) FROM transactions t WHERE t.workspace_id=? AND t.profile=? AND t.deleted_at IS NULL AND (lower(t.account)=lower(?) OR lower(coalesce(t.counterparty_account,''))=lower(?))`, [ctx.userId,ctx.profile,account.name,account.name]) ?? 0)
    const items = this.db.selectObjects(`SELECT t.id,t.kind,t.category,t.account,t.counterparty_account as counterpartyAccount,t.amount_paise as amountPaise,t.transaction_date as transactionDate,t.payment_method as paymentMethod,t.description,t.notes,t.status FROM transactions t WHERE t.workspace_id=? AND t.profile=? AND t.deleted_at IS NULL AND (lower(t.account)=lower(?) OR lower(coalesce(t.counterparty_account,''))=lower(?)) ORDER BY t.transaction_date DESC, t.created_at DESC LIMIT ? OFFSET ?`, [ctx.userId,ctx.profile,account.name,account.name,limit,offset])
    return { items, total, limit, offset, account }
  }
  getReportSummary(ctx: StoreContext, options: any = {}) {
    const where = ['workspace_id=?','profile=?','deleted_at IS NULL']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    if (options?.fromDate) { where.push('receipt_date>=?'); bind.push(options.fromDate) }
    if (options?.toDate) { where.push('receipt_date<=?'); bind.push(options.toDate) }
    if (options?.receiptType) { where.push('receipt_type=?'); bind.push(options.receiptType) }
    if (options?.customerId) { where.push('customer_id=?'); bind.push(options.customerId) }
    if (options?.propertyId) { where.push('property_id=?'); bind.push(options.propertyId) }
    if (options?.status) { where.push('status=?'); bind.push(options.status) }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const totals = this.db.selectObject(
      `SELECT COUNT(*) as receiptCount,
              COALESCE(SUM(CASE WHEN status!='cancelled' THEN amount_paise ELSE 0 END),0) as totalPaise,
              COALESCE(SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END),0) as cancelledCount
       FROM receipts ${whereSql}`, bind) as any
    const cancelled = Number(totals?.cancelledCount ?? 0)
    const count = Math.max(0, Number(totals?.receiptCount ?? 0) - cancelled)
    const totalPaise = Number(totals?.totalPaise ?? 0)

    const txWhere = ['workspace_id=?','profile=?',"status='active'",'deleted_at IS NULL']
    const txBind: unknown[] = [ctx.userId, ctx.profile]
    if (options?.fromDate) { txWhere.push('transaction_date>=?'); txBind.push(options.fromDate) }
    if (options?.toDate) { txWhere.push('transaction_date<=?'); txBind.push(options.toDate) }
    if (options?.customerId) { txWhere.push('contact_id=?'); txBind.push(options.customerId) }
    if (options?.propertyId) { txWhere.push('property_id=?'); txBind.push(options.propertyId) }
    const txWhereSql = `WHERE ${txWhere.join(' AND ')}`
    const tx = this.db.selectObject(
      `SELECT COALESCE(SUM(CASE WHEN kind='income' THEN amount_paise ELSE 0 END),0) as incomePaise,
              COALESCE(SUM(CASE WHEN kind='expense' THEN amount_paise ELSE 0 END),0) as expensePaise
       FROM transactions ${txWhereSql}`, txBind) as any
    const incomePaise = Number(tx?.incomePaise ?? 0)
    const expensePaise = Number(tx?.expensePaise ?? 0)

    const loan = this.db.selectObject(
      `SELECT COALESCE(SUM(CASE WHEN direction='lent' THEN principal_paise ELSE 0 END),0) as lent,
              COALESCE(SUM(CASE WHEN direction='borrowed' THEN principal_paise ELSE 0 END),0) as borrowed
       FROM loans WHERE workspace_id=? AND profile=? AND status='active' AND deleted_at IS NULL`, [ctx.userId, ctx.profile]) as any
    const paid = this.db.selectObject(
      `SELECT COALESCE(SUM(lp.amount_paise),0) as paid
       FROM loan_payments lp JOIN loans l ON l.id=lp.loan_id WHERE l.workspace_id=? AND l.profile=? AND l.status='active' AND l.deleted_at IS NULL`, [ctx.userId, ctx.profile]) as any
    // simple outstanding approximation: principal - total payments (global) is imperfect but safe; compute per direction below
    const lentRows = this.db.selectObjects(`SELECT l.id,l.principal_paise as p, COALESCE((SELECT SUM(amount_paise) FROM loan_payments WHERE loan_id=l.id),0) as paid FROM loans l WHERE l.workspace_id=? AND l.profile=? AND l.direction='lent' AND l.status='active' AND l.deleted_at IS NULL`, [ctx.userId, ctx.profile]) as any[]
    const borRows = this.db.selectObjects(`SELECT l.id,l.principal_paise as p, COALESCE((SELECT SUM(amount_paise) FROM loan_payments WHERE loan_id=l.id),0) as paid FROM loans l WHERE l.workspace_id=? AND l.profile=? AND l.direction='borrowed' AND l.status='active' AND l.deleted_at IS NULL`, [ctx.userId, ctx.profile]) as any[]
    const receivableFromLoans = lentRows.reduce((s,r)=>s+Math.max(0,Number(r.p)-Number(r.paid)),0)
    const payableFromLoans = borRows.reduce((s,r)=>s+Math.max(0,Number(r.p)-Number(r.paid)),0)

    const receiptOutWhere = ['r.workspace_id=?','r.profile=?','r.deleted_at IS NULL',"r.status IN ('issued','partial')"]
    const receiptOutBind: unknown[] = [ctx.userId, ctx.profile]
    if (options?.fromDate) { receiptOutWhere.push('r.receipt_date>=?'); receiptOutBind.push(options.fromDate) }
    if (options?.toDate) { receiptOutWhere.push('r.receipt_date<=?'); receiptOutBind.push(options.toDate) }
    if (options?.customerId) { receiptOutWhere.push('r.customer_id=?'); receiptOutBind.push(options.customerId) }
    if (options?.propertyId) { receiptOutWhere.push('r.property_id=?'); receiptOutBind.push(options.propertyId) }
    const receiptOut = this.db.selectObject(
      `SELECT
        COALESCE(SUM(CASE WHEN r.direction='received' AND COALESCE(rp.paid,0) < r.amount_paise THEN r.amount_paise - COALESCE(rp.paid,0) ELSE 0 END),0) as receivablePaise,
        COALESCE(SUM(CASE WHEN r.direction='paid' AND COALESCE(rp.paid,0) < r.amount_paise THEN r.amount_paise - COALESCE(rp.paid,0) ELSE 0 END),0) as payablePaise
       FROM receipts r
       LEFT JOIN (
         SELECT receipt_id, SUM(amount_paise) as paid
         FROM receipt_payments
         WHERE workspace_id=? AND profile=? AND deleted_at IS NULL
         GROUP BY receipt_id
       ) rp ON rp.receipt_id=r.id
       WHERE ${receiptOutWhere.join(' AND ')}`,
      [ctx.userId, ctx.profile, ...receiptOutBind],
    ) as any
    const receivablePaise = receivableFromLoans + Number(receiptOut?.receivablePaise ?? 0)
    const payablePaise = payableFromLoans + Number(receiptOut?.payablePaise ?? 0)

    const byIncomeCategory = this.db.selectObjects(`SELECT category as key, category as label, COUNT(*) as count, COALESCE(SUM(amount_paise),0) as totalPaise FROM transactions ${txWhereSql} AND kind='income' GROUP BY category ORDER BY totalPaise DESC`, txBind) as any[]
    const byExpenseCategory = this.db.selectObjects(`SELECT category as key, category as label, COUNT(*) as count, COALESCE(SUM(amount_paise),0) as totalPaise FROM transactions ${txWhereSql} AND kind='expense' GROUP BY category ORDER BY totalPaise DESC`, txBind) as any[]

    const byMonth = this.db.selectObjects(
      `SELECT substr(receipt_date,1,7) as key,
              substr(receipt_date,1,7) as label,
              COUNT(*) as count,
              COALESCE(SUM(amount_paise),0) as totalPaise
       FROM receipts ${whereSql} AND status!='cancelled'
       GROUP BY substr(receipt_date,1,7)
       ORDER BY key ASC`, bind) as any[]

    const txMonthly = this.db.selectObjects(
      `SELECT substr(transaction_date,1,7) as key,
              COALESCE(SUM(CASE WHEN kind='income' THEN amount_paise ELSE 0 END),0) as incomePaise,
              COALESCE(SUM(CASE WHEN kind='income' THEN 1 ELSE 0 END),0) as incomeCount,
              COALESCE(SUM(CASE WHEN kind='expense' THEN amount_paise ELSE 0 END),0) as expensePaise,
              COALESCE(SUM(CASE WHEN kind='expense' THEN 1 ELSE 0 END),0) as expenseCount
       FROM transactions ${txWhereSql}
       GROUP BY substr(transaction_date,1,7)
       ORDER BY key ASC`, txBind) as any[]
    const byMonthIncome = txMonthly
      .filter((row) => Number(row.incomeCount ?? 0) > 0)
      .map((row) => ({ key: String(row.key ?? ''), label: String(row.key ?? ''), count: Number(row.incomeCount ?? 0), totalPaise: Number(row.incomePaise ?? 0) }))
    const byMonthExpense = txMonthly
      .filter((row) => Number(row.expenseCount ?? 0) > 0)
      .map((row) => ({ key: String(row.key ?? ''), label: String(row.key ?? ''), count: Number(row.expenseCount ?? 0), totalPaise: Number(row.expensePaise ?? 0) }))

    return {
      receiptCount: count,
      cancelledCount: cancelled,
      totalPaise,
      averagePaise: count > 0 ? Math.round(totalPaise / count) : 0,
      byDay: [],
      byMonth,
      byYear: [],
      byMonthIncome,
      byMonthExpense,
      byCategory: [],
      byPaymentMethod: [],
      byCustomer: [],
      byProperty: [],
      incomePaise,
      expensePaise,
      netPaise: incomePaise - expensePaise,
      receivablePaise,
      payablePaise,
      byIncomeCategory,
      byExpenseCategory,
    }
  }

  deleteWorkspaceData(userId: string) {
    return this.db.transaction('IMMEDIATE', () => {
      this.db.exec(`DELETE FROM loan_payments WHERE workspace_id=?`, [userId])
      this.db.exec(`DELETE FROM loans WHERE workspace_id=?`, [userId])
      this.db.exec(`DELETE FROM transactions WHERE workspace_id=?`, [userId])
      this.db.exec(`DELETE FROM receipt_payments WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id=?)`, [userId])
      this.db.exec(`DELETE FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id=?)`, [userId])
      this.db.exec(`DELETE FROM receipt_details WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id=?)`, [userId])
      this.db.exec(`DELETE FROM receipts WHERE workspace_id=?`, [userId])
      this.db.exec(`DELETE FROM receipt_sequences WHERE workspace_id=?`, [userId])
      this.db.exec(`DELETE FROM customers WHERE workspace_id=?`, [userId])
      this.db.exec(`DELETE FROM properties WHERE workspace_id=?`, [userId])
      this.db.exec(`DELETE FROM settings WHERE workspace_id=?`, [userId])
      return null
    })
  }

  deleteAllData(ctx: StoreContext) {
    return this.db.transaction('IMMEDIATE', () => {
      this.db.exec(`DELETE FROM loan_payments WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
      this.db.exec(`DELETE FROM loans WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
      this.db.exec(`DELETE FROM transactions WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
      this.db.exec(`DELETE FROM receipt_payments WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id=? AND profile=?)`, [ctx.userId, ctx.profile])
      this.db.exec(`DELETE FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id=? AND profile=?)`, [ctx.userId, ctx.profile])
      this.db.exec(`DELETE FROM receipt_details WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id=? AND profile=?)`, [ctx.userId, ctx.profile])
      this.db.exec(`DELETE FROM receipts WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
      this.db.exec(`DELETE FROM receipt_sequences WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
      this.db.exec(`DELETE FROM customers WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
      this.db.exec(`DELETE FROM properties WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
      this.db.exec(`DELETE FROM settings WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
      this.ensureSettings(ctx)
      return null
    })
  }

  backupDatabaseSnapshot(dir: string): { path: string } {
    fs.mkdirSync(dir, { recursive: true })
    const stamp = nowIso().replace(/[:.]/g, '-')
    const out = path.resolve(dir, `paynote-${stamp}.sqlite`)
    const escaped = out.replace(/'/g, "''")
    this.db.exec(`VACUUM INTO '${escaped}'`)
    return { path: out }
  }

  exportBackup(ctx: StoreContext) {
    const customers = this.db.selectObjects(`SELECT id, COALESCE(contact_type,'customer') as contactType, full_name as fullName, phone, email, address, notes, created_at as createdAt, updated_at as updatedAt FROM customers WHERE workspace_id=? AND profile=? AND deleted_at IS NULL`, [ctx.userId, ctx.profile])
    const properties = this.db.selectObjects(`SELECT id, name, property_type as propertyType, property_number as propertyNumber, address, description, notes, created_at as createdAt, updated_at as updatedAt FROM properties WHERE workspace_id=? AND profile=? AND deleted_at IS NULL`, [ctx.userId, ctx.profile])
    const receipts = this.db.selectObjects(
      `SELECT r.id, r.receipt_number as receiptNumber, r.receipt_type as receiptType, r.direction, r.customer_id as customerId, c.full_name as customerName,
              r.property_id as propertyId, p.name as propertyName, p.property_type as propertyType, r.receipt_date as receiptDate,
              r.payment_period as paymentPeriod, r.amount_paise as amountPaise, r.payment_method as paymentMethod, r.status,
              r.reference_number as referenceNumber, r.description, r.notes, r.created_at as createdAt, r.updated_at as updatedAt
       FROM receipts r
       LEFT JOIN customers c ON c.id=r.customer_id
       LEFT JOIN properties p ON p.id=r.property_id
       WHERE r.workspace_id=? AND r.profile=? AND r.deleted_at IS NULL
       ORDER BY r.receipt_date DESC, r.created_at DESC`,
      [ctx.userId, ctx.profile],
    ) as any[]
    const receiptIds = receipts.map((r) => String(r.id))
    if (receiptIds.length > 0) {
      const placeholders = receiptIds.map(() => '?').join(',')
      const details = this.db.selectObjects(`SELECT receipt_id as receiptId, field_key as fieldKey, field_value as fieldValue FROM receipt_details WHERE receipt_id IN (${placeholders}) ORDER BY id ASC`, receiptIds) as any[]
      const items = this.db.selectObjects(`SELECT receipt_id as receiptId, description, quantity, rate_paise as ratePaise, discount_paise as discountPaise, line_total_paise as lineTotalPaise FROM receipt_items WHERE receipt_id IN (${placeholders}) ORDER BY sort_order ASC, id ASC`, receiptIds) as any[]
      const payments = this.db.selectObjects(`SELECT receipt_id as receiptId, id, amount_paise as amountPaise, payment_date as paymentDate, payment_method as paymentMethod, account, reference_number as referenceNumber, notes, transaction_id as transactionId, created_at as createdAt FROM receipt_payments WHERE workspace_id=? AND profile=? AND receipt_id IN (${placeholders}) AND deleted_at IS NULL ORDER BY payment_date ASC, created_at ASC`, [ctx.userId, ctx.profile, ...receiptIds]) as any[]
      const detailsByReceipt = new Map<string, any[]>()
      for (const d of details) {
        const list = detailsByReceipt.get(d.receiptId) ?? []
        list.push({ fieldKey: d.fieldKey, fieldValue: d.fieldValue })
        detailsByReceipt.set(d.receiptId, list)
      }
      const itemsByReceipt = new Map<string, any[]>()
      for (const i of items) {
        const list = itemsByReceipt.get(i.receiptId) ?? []
        list.push({ description: i.description, quantity: i.quantity, ratePaise: i.ratePaise, discountPaise: i.discountPaise, lineTotalPaise: i.lineTotalPaise })
        itemsByReceipt.set(i.receiptId, list)
      }
      const paymentsByReceipt = new Map<string, any[]>()
      for (const payment of payments) {
        const list = paymentsByReceipt.get(payment.receiptId) ?? []
        list.push({
          id: payment.id,
          amountPaise: payment.amountPaise,
          paymentDate: payment.paymentDate,
          paymentMethod: payment.paymentMethod,
          account: payment.account,
          referenceNumber: payment.referenceNumber,
          notes: payment.notes,
          transactionId: payment.transactionId,
          createdAt: payment.createdAt,
        })
        paymentsByReceipt.set(payment.receiptId, list)
      }
      for (let index = 0; index < receipts.length; index += 1) {
        const receipt = receipts[index] as any
        const receiptId = receiptIds[index]!
        receipt.details = detailsByReceipt.get(receiptId) ?? []
        receipt.items = itemsByReceipt.get(receiptId) ?? []
        receipt.payments = paymentsByReceipt.get(receiptId) ?? []
      }
    }
    const settings = this.listSettings(ctx)
    const sequences = this.db.selectObjects(`SELECT year, direction, prefix, next_number as nextNumber, updated_at as updatedAt FROM receipt_sequences WHERE workspace_id=? AND profile=? ORDER BY year ASC, direction ASC`, [ctx.userId, ctx.profile])
    const data: Record<string, unknown> = { customers, properties, receipts, receiptCsv: '', settings, sequences }
    return {
      manifest: {
        app: 'paynote',
        formatVersion: 1,
        schemaVersion: 10,
        createdAt: nowIso(),
        checksum: backupChecksum(data),
        counts: { customers: customers.length, properties: properties.length, receipts: receipts.length, settings: settings.length },
      },
      ...data,
    }
  }

  private assertNoForeignIds(ctx: StoreContext, customers: any[], properties: any[], receipts: any[]) {
    const check = (table: string, id: string) => {
      const owner = this.db.selectValue(`SELECT workspace_id FROM ${table} WHERE id=?`, [id])
      if (owner !== undefined && owner !== null && String(owner) !== ctx.userId) {
        throw new Error('This backup conflicts with another account\'s records.')
      }
    }
    for (const c of customers) if (c?.id) check('customers', String(c.id))
    for (const p of properties) if (p?.id) check('properties', String(p.id))
    for (const r of receipts) if (r?.id) check('receipts', String(r.id))
  }

  private restoreReceiptPayments(ctx: StoreContext, receipt: any, now: string) {
    const receiptId = String(receipt.id)
    this.db.exec(`DELETE FROM receipt_payments WHERE workspace_id=? AND profile=? AND receipt_id=?`, [ctx.userId, ctx.profile, receiptId])
    const status = normalizeReceiptStatus(receipt.status)
    const amountPaise = Math.max(0, Math.trunc(Number(receipt.amountPaise ?? 0)))
    const source = Array.isArray(receipt.payments) && receipt.payments.length > 0
      ? receipt.payments
      : status !== 'cancelled' && amountPaise > 0
        ? [{
            amountPaise,
            paymentDate: receipt.receiptDate,
            paymentMethod: receipt.paymentMethod,
            account: 'cash',
            referenceNumber: receipt.referenceNumber,
            notes: null,
            createdAt: receipt.createdAt,
          }]
        : []
    if (source.length === 0) return
    const amount = source.reduce((sum: number, p: any) => sum + Math.max(0, Math.trunc(Number(p?.amountPaise ?? 0))), 0)
    if (amount > amountPaise) throw new Error('Backup transaction payments exceed the transaction amount.')
    const kind = receipt.direction === 'paid' ? 'expense' : 'income'
    const transactionStatus = status === 'cancelled' ? 'void' : 'active'
    for (const payment of source) {
      const paymentAmount = Math.max(0, Math.trunc(Number(payment?.amountPaise ?? 0)))
      if (paymentAmount <= 0) continue
      const transactionId = randomUUID()
      this.db.exec(
        `INSERT INTO transactions (id,workspace_id,profile,kind,category,account,counterparty_account,amount_paise,transaction_date,payment_method,contact_id,property_id,receipt_id,loan_id,description,notes,status,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        { bind: [transactionId, ctx.userId, ctx.profile, kind, String(receipt.receiptType ?? ''), String(payment.account ?? 'cash'), null, paymentAmount, String(payment.paymentDate ?? receipt.receiptDate ?? now.slice(0, 10)), String(payment.paymentMethod ?? receipt.paymentMethod ?? 'cash'), receipt.customerId ?? null, receipt.propertyId ?? null, receiptId, null, receipt.description ?? null, payment.notes ?? receipt.notes ?? null, transactionStatus, now, now] },
      )
      this.db.exec(
        `INSERT INTO receipt_payments (id,workspace_id,profile,receipt_id,amount_paise,payment_date,payment_method,account,reference_number,notes,transaction_id,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        { bind: [randomUUID(), ctx.userId, ctx.profile, receiptId, paymentAmount, String(payment.paymentDate ?? receipt.receiptDate ?? now.slice(0, 10)), String(payment.paymentMethod ?? receipt.paymentMethod ?? 'cash'), String(payment.account ?? 'cash'), payment.referenceNumber ?? null, payment.notes ?? null, transactionId, String(payment.createdAt ?? now)] },
      )
    }
  }

  restoreBackup(ctx: StoreContext, backup: any, mode: 'merge' | 'replace') {
    if (!backup || typeof backup !== 'object') throw new Error('Backup file is invalid.')
    if (backup.manifest?.app !== 'paynote') throw new Error('This file is not a PayNote backup.')
    if (backup.manifest?.formatVersion !== 1) throw new Error('Unsupported backup format.')
    const data = {
      customers: Array.isArray(backup.customers) ? backup.customers : [],
      properties: Array.isArray(backup.properties) ? backup.properties : [],
      receipts: Array.isArray(backup.receipts) ? backup.receipts : [],
      receiptCsv: typeof backup.receiptCsv === 'string' ? backup.receiptCsv : '',
      settings: Array.isArray(backup.settings) ? backup.settings : [],
      sequences: Array.isArray(backup.sequences) ? backup.sequences : [],
    }
    if (backup.manifest?.checksum && String(backup.manifest.checksum) !== backupChecksum(data)) {
      throw new Error('This backup file appears damaged or altered (checksum mismatch).')
    }
    const now = nowIso()
    return this.db.transaction('IMMEDIATE', () => {
      this.assertNoForeignIds(ctx, data.customers, data.properties, data.receipts)
      if (mode === 'replace') {
        this.db.exec(`DELETE FROM receipt_payments WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id=? AND profile=?)`, [ctx.userId, ctx.profile])
        this.db.exec(`DELETE FROM receipt_items WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id=? AND profile=?)`, [ctx.userId, ctx.profile])
        this.db.exec(`DELETE FROM receipt_details WHERE receipt_id IN (SELECT id FROM receipts WHERE workspace_id=? AND profile=?)`, [ctx.userId, ctx.profile])
        this.db.exec(`DELETE FROM receipts WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
        this.db.exec(`DELETE FROM receipt_sequences WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
        this.db.exec(`DELETE FROM customers WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
        this.db.exec(`DELETE FROM properties WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
        this.db.exec(`DELETE FROM settings WHERE workspace_id=? AND profile=?`, [ctx.userId, ctx.profile])
          this.ensureSettings(ctx)
      }
      for (const c of data.customers) {
        if (!c?.id || !c?.fullName) continue
        const exists = this.db.selectValue(`SELECT 1 FROM customers WHERE id=? AND workspace_id=?`, [String(c.id), ctx.userId])
        if (exists && mode !== 'merge') continue
        const contactType = c.contactType === undefined || c.contactType === null
          ? 'customer'
          : requireContactType(c.contactType)
        this.db.exec(
          `INSERT INTO customers (id,workspace_id,profile,contact_type,full_name,phone,email,address,notes,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO ${mode === 'merge' ? 'UPDATE SET contact_type=excluded.contact_type,full_name=excluded.full_name,phone=excluded.phone,email=excluded.email,address=excluded.address,notes=excluded.notes,updated_at=excluded.updated_at' : 'NOTHING'}`,
          { bind: [String(c.id), ctx.userId, ctx.profile, contactType, String(c.fullName), String(c.phone ?? ''), c.email ?? null, c.address ?? null, c.notes ?? null, String(c.createdAt ?? now), String(c.updatedAt ?? now)] },
        )
      }
      for (const p of data.properties) {
        if (!p?.id || !p?.name) continue
        this.db.exec(
          `INSERT INTO properties (id,workspace_id,profile,name,property_type,property_number,address,description,notes,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO ${mode === 'merge' ? 'UPDATE SET name=excluded.name,property_type=excluded.property_type,property_number=excluded.property_number,address=excluded.address,description=excluded.description,notes=excluded.notes,updated_at=excluded.updated_at' : 'NOTHING'}`,
          { bind: [String(p.id), ctx.userId, ctx.profile, String(p.name), String(p.propertyType ?? 'other'), p.propertyNumber ?? null, p.address ?? null, p.description ?? null, p.notes ?? null, String(p.createdAt ?? now), String(p.updatedAt ?? now)] },
        )
      }
      for (const r of data.receipts) {
        if (!r?.id || !r?.receiptNumber) continue
        this.db.exec(
          `INSERT INTO receipts (id,workspace_id,profile,receipt_number,receipt_type,direction,customer_id,property_id,receipt_date,payment_period,amount_paise,payment_method,reference_number,description,notes,status,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO ${mode === 'merge' ? 'UPDATE SET receipt_type=excluded.receipt_type,direction=excluded.direction,customer_id=excluded.customer_id,property_id=excluded.property_id,receipt_date=excluded.receipt_date,payment_period=excluded.payment_period,amount_paise=excluded.amount_paise,payment_method=excluded.payment_method,reference_number=excluded.reference_number,description=excluded.description,notes=excluded.notes,status=excluded.status,updated_at=excluded.updated_at' : 'NOTHING'}`,
          { bind: [String(r.id), ctx.userId, ctx.profile, String(r.receiptNumber), String(r.receiptType ?? ''), r.direction === 'paid' ? 'paid' : 'received', r.customerId ?? null, r.propertyId ?? null, String(r.receiptDate ?? now.slice(0,10)), r.paymentPeriod ?? null, Math.max(0, Math.trunc(Number(r.amountPaise ?? 0))), String(r.paymentMethod ?? ''), r.referenceNumber ?? null, r.description ?? null, r.notes ?? null, normalizeReceiptStatus(r.status), String(r.createdAt ?? now), String(r.updatedAt ?? now)] },
        )
        this.replaceReceiptChildren(String(r.id), r)
        this.restoreReceiptPayments(ctx, r, now)
      }
      for (const s of data.settings) {
        if (!s?.key) continue
        this.db.exec(
          `INSERT INTO settings (workspace_id,profile,key,value,updated_at) VALUES (?,?,?,?,?)
           ON CONFLICT(workspace_id,profile,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
          { bind: [ctx.userId, ctx.profile, String(s.key), String(s.value ?? ''), String(s.updatedAt ?? now)] },
        )
      }
      this.ensureSettings(ctx)
      for (const seq of data.sequences) {
        if (seq?.year === undefined || seq?.year === null) continue
        const direction = seq.direction === 'paid' ? 'paid' : 'received'
        this.db.exec(
          `INSERT INTO receipt_sequences (workspace_id,profile,year,direction,prefix,next_number,updated_at)
           VALUES (?,?,?,?,?,?,?)
           ON CONFLICT(workspace_id,profile,year,direction) DO UPDATE SET prefix=excluded.prefix,next_number=MAX(receipt_sequences.next_number,excluded.next_number),updated_at=excluded.updated_at`,
          { bind: [ctx.userId, ctx.profile, Number(seq.year), direction, String(seq.prefix ?? (direction === 'paid' ? 'PV' : 'REC')), Math.max(1, Number(seq.nextNumber ?? 1)), String(seq.updatedAt ?? now)] },
        )
      }
      return { customers: data.customers.length, properties: data.properties.length, receipts: data.receipts.length, settings: data.settings.length, mode }
    })
  }

  private utilityLimit(value: any): number {
    const parsed = Number(value ?? 50)
    return Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), 1), 200) : 50
  }

  private utilityOffset(value: any): number {
    const parsed = Number(value ?? 0)
    return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0
  }

  private utilityRequiredText(value: any, label: string, max: number): string {
    const text = String(value ?? '').trim()
    if (!text) throw new Error(`${label} is required.`)
    if (text.length > max) throw new Error(`${label} is too long.`)
    return text
  }

  private utilityOptionalText(value: any, max: number): string | null {
    if (value === undefined || value === null) return null
    const text = String(value).trim()
    if (!text) return null
    if (text.length > max) throw new Error(`Value is too long (max ${max} characters).`)
    return text
  }

  private utilityEnum(value: any, allowed: readonly string[], label: string): string {
    const text = String(value ?? '').trim()
    if (!(allowed as readonly string[]).includes(text)) throw new Error(`${label} is invalid.`)
    return text
  }

  private utilityDate(value: any, label: string): string {
    const text = String(value ?? '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`${label} is required.`)
    return text
  }

  private utilityOptionalDate(value: any): string | null {
    if (value === undefined || value === null || value === '') return null
    return this.utilityDate(value, 'Date')
  }

  private utilityLike(value: any): string | null {
    const search = String(value ?? '').trim()
    if (!search) return null
    return `%${search.replace(/[\\%_]/g, '\\$&')}%`
  }

  private utilityPaise(value: any, label: string, fallback = 0): number {
    if (value === undefined || value === null || value === '') return fallback
    const amount = Number(value)
    if (!Number.isFinite(amount) || amount < 0) throw new Error(`${label} must be a non-negative amount.`)
    return Math.round(amount)
  }

  private utilityOptionalPaise(value: any, label: string): number | null {
    if (value === undefined || value === null || value === '') return null
    return this.utilityPaise(value, label)
  }

  private utilityReadingValue(value: any, label: string, fallback = 0): number {
    if (value === undefined || value === null || value === '') return fallback
    const reading = Number(value)
    if (!Number.isFinite(reading) || reading < 0) throw new Error(`${label} must be a non-negative number.`)
    return Math.round(reading * 1000) / 1000
  }

  private utilityOptionalReading(value: any, label: string): number | null {
    if (value === undefined || value === null || value === '') return null
    return this.utilityReadingValue(value, label)
  }

  private utilityConsumption(previous: number, current: number): number {
    if (current < previous) throw new Error(`Current reading cannot be less than previous reading (${previous}).`)
    return Math.round((current - previous) * 1000) / 1000
  }

  private utilityValue(input: any, existing: any, key: string): any {
    return input && input[key] !== undefined ? input[key] : existing?.[key]
  }

  private utilityAssertParty(ctx: StoreContext, table: 'properties' | 'customers', id: string, label: string) {
    const row = this.db.selectValue(
      `SELECT 1 FROM ${table} WHERE id=? AND workspace_id=? AND profile=? AND deleted_at IS NULL`,
      [id, ctx.userId, ctx.profile],
    )
    if (row === undefined || row === null) throw new Error(`${label} was not found.`)
  }

  private utilityAssertAccount(ctx: StoreContext, id: string) {
    const row = this.db.selectValue(
      `SELECT 1 FROM accounts WHERE id=? AND workspace_id=? AND profile=?`,
      [id, ctx.userId, ctx.profile],
    )
    if (row === undefined || row === null) throw new Error('Selected account was not found.')
  }

  private utilityMeterRow(ctx: StoreContext, id: string) {
    const row = this.db.selectObject(
      `SELECT id, property_id, unit, initial_reading FROM utility_meters WHERE id=? AND workspace_id=? AND profile=?`,
      [id, ctx.userId, ctx.profile],
    ) as any
    if (!row) throw new Error('Utility meter not found.')
    return row
  }

  private mapUtilityMeter(row: any) {
    return {
      id: String(row.id),
      name: String(row.name ?? ''),
      meterNumber: row.meter_number ?? null,
      utilityType: String(row.utility_type ?? 'other'),
      customUtilityLabel: row.custom_utility_label ?? null,
      meterType: String(row.meter_type ?? 'main'),
      propertyId: String(row.property_id ?? ''),
      propertyName: row.property_name ?? null,
      assignedCustomerId: row.assigned_customer_id ?? null,
      assignedCustomerName: row.assigned_customer_name ?? null,
      parentMeterId: row.parent_meter_id ?? null,
      parentMeterName: row.parent_meter_name ?? null,
      unit: String(row.unit ?? 'unit') || 'unit',
      initialReading: Number(row.initial_reading ?? 0),
      installationDate: row.installation_date ?? null,
      defaultUnitRatePaise: row.default_unit_rate_paise === undefined || row.default_unit_rate_paise === null ? null : Number(row.default_unit_rate_paise),
      status: String(row.status ?? 'active'),
      notes: row.notes ?? null,
      createdAt: String(row.created_at ?? ''),
      updatedAt: String(row.updated_at ?? ''),
    }
  }

  private mapUtilityReading(row: any) {
    return {
      id: String(row.id),
      meterId: String(row.meter_id ?? ''),
      meterName: row.meter_name ?? null,
      propertyId: String(row.property_id ?? ''),
      propertyName: row.property_name ?? null,
      utilityType: row.utility_type === undefined || row.utility_type === null ? null : String(row.utility_type),
      readingDate: String(row.reading_date ?? ''),
      previousReading: Number(row.previous_reading ?? 0),
      currentReading: Number(row.current_reading ?? 0),
      consumption: Number(row.consumption ?? 0),
      unit: String(row.unit ?? 'unit') || 'unit',
      notes: row.notes ?? null,
      createdAt: String(row.created_at ?? ''),
      updatedAt: String(row.updated_at ?? ''),
    }
  }

  private mapUtilityBill(row: any) {
    const total = Number(row.total_paise ?? 0)
    const paid = Number(row.amount_paid_paise ?? 0)
    return {
      id: String(row.id),
      billKind: String(row.bill_kind ?? 'supplier'),
      referenceNumber: String(row.reference_number ?? ''),
      supplierName: row.supplier_name ?? null,
      customerId: row.customer_id ?? null,
      customerName: row.customer_name ?? null,
      propertyId: String(row.property_id ?? ''),
      propertyName: row.property_name ?? null,
      meterId: row.meter_id ?? null,
      meterName: row.meter_name ?? null,
      utilityType: String(row.utility_type ?? 'other'),
      billingPeriodStart: row.billing_period_start ?? null,
      billingPeriodEnd: row.billing_period_end ?? null,
      billDate: String(row.bill_date ?? ''),
      dueDate: row.due_date ?? null,
      previousReading: row.previous_reading === undefined || row.previous_reading === null ? null : Number(row.previous_reading),
      currentReading: row.current_reading === undefined || row.current_reading === null ? null : Number(row.current_reading),
      consumption: Number(row.consumption ?? 0),
      unit: row.unit ?? null,
      unitRatePaise: Number(row.unit_rate_paise ?? 0),
      fixedChargesPaise: Number(row.fixed_charges_paise ?? 0),
      additionalChargesPaise: Number(row.additional_charges_paise ?? 0),
      taxPaise: Number(row.tax_paise ?? 0),
      adjustmentsPaise: Number(row.adjustments_paise ?? 0),
      totalPaise: total,
      amountPaidPaise: paid,
      outstandingPaise: Math.max(0, total - paid),
      status: String(row.status ?? 'draft'),
      notes: row.notes ?? null,
      createdAt: String(row.created_at ?? ''),
      updatedAt: String(row.updated_at ?? ''),
    }
  }

  private mapUtilityPayment(row: any) {
    return {
      id: String(row.id),
      billId: String(row.bill_id ?? ''),
      billKind: String(row.bill_kind ?? 'supplier'),
      referenceNumber: row.reference_number ?? null,
      partyName: row.party_name ?? null,
      propertyName: row.property_name ?? null,
      amountPaise: Number(row.amount_paise ?? 0),
      paymentDate: String(row.payment_date ?? ''),
      accountId: row.account_id ?? null,
      accountName: row.account_name ?? null,
      method: row.method ?? null,
      reference: row.reference ?? null,
      notes: row.notes ?? null,
      transactionId: row.transaction_id ?? null,
      createdAt: String(row.created_at ?? ''),
    }
  }

  listUtilityMeters(ctx: StoreContext, options: any = {}) {
    const limit = this.utilityLimit(options.limit)
    const offset = this.utilityOffset(options.offset)
    const where = ['m.workspace_id=?', 'm.profile=?']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    const like = this.utilityLike(options.search)
    if (like) {
      where.push(`(m.name LIKE ? ESCAPE '\\' OR m.meter_number LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\')`)
      bind.push(like, like, like)
    }
    if (options.propertyId) { where.push('m.property_id=?'); bind.push(options.propertyId) }
    if (options.utilityType) { where.push('m.utility_type=?'); bind.push(this.utilityEnum(options.utilityType, UTILITY_TYPES, 'Utility type')) }
    if (options.status) { where.push('m.status=?'); bind.push(this.utilityEnum(options.status, UTILITY_METER_STATUSES, 'Status')) }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const sortColumn = options.sortBy === 'createdAt' ? 'm.created_at' : options.sortBy === 'updatedAt' ? 'm.updated_at' : 'm.name COLLATE NOCASE'
    const sortDirection = options.sortDirection === 'desc' ? 'DESC' : 'ASC'
    const total = Number(this.db.selectValue(`SELECT COUNT(*) ${UTILITY_METER_FROM} ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT ${UTILITY_METER_COLUMNS} ${UTILITY_METER_FROM} ${whereSql} ORDER BY ${sortColumn} ${sortDirection}, m.name COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    ).map((row) => this.mapUtilityMeter(row))
    return { items, total, limit, offset }
  }

  getUtilityMeter(ctx: StoreContext, id: string) {
    const row = this.db.selectObject(
      `SELECT ${UTILITY_METER_COLUMNS} ${UTILITY_METER_FROM} WHERE m.id=? AND m.workspace_id=? AND m.profile=?`,
      [id, ctx.userId, ctx.profile],
    )
    if (!row) throw new Error('Utility meter not found.')
    return this.mapUtilityMeter(row)
  }

  getUtilityMeterDetail(ctx: StoreContext, id: string) {
    const meter = this.getUtilityMeter(ctx, id) as any
    const readings = this.listUtilityReadings(ctx, { meterId: meter.id, limit: 100, sortBy: 'readingDate', sortDirection: 'desc' }).items
    return { ...meter, readings }
  }

  createUtilityMeter(ctx: StoreContext, input: any) {
    const name = this.utilityRequiredText(input?.name, 'Meter name', 120)
    const meterNumber = this.utilityOptionalText(input?.meterNumber, 80)
    const utilityType = this.utilityEnum(input?.utilityType, UTILITY_TYPES, 'Utility type')
    const customUtilityLabel = this.utilityOptionalText(input?.customUtilityLabel, 80)
    const meterType = this.utilityEnum(input?.meterType, UTILITY_METER_TYPES, 'Meter type')
    const propertyId = this.utilityRequiredText(input?.propertyId, 'Property', 200)
    const assignedCustomerId = this.utilityOptionalText(input?.assignedCustomerId, 200)
    const parentMeterId = this.utilityOptionalText(input?.parentMeterId, 200)
    const unit = String(input?.unit ?? 'unit').trim() || 'unit'
    const initialReading = this.utilityReadingValue(input?.initialReading ?? 0, 'Initial reading')
    const installationDate = this.utilityOptionalDate(input?.installationDate)
    const defaultUnitRatePaise = this.utilityOptionalPaise(input?.defaultUnitRatePaise, 'Default unit rate')
    const status = this.utilityEnum(input?.status ?? 'active', UTILITY_METER_STATUSES, 'Status')
    const notes = this.utilityOptionalText(input?.notes, 2000)
    if (unit.length > 30) throw new Error('Unit is too long.')
    const now = nowIso()
    const id = randomUUID()
    return this.db.transaction('IMMEDIATE', () => {
      this.utilityAssertParty(ctx, 'properties', propertyId, 'Property')
      if (assignedCustomerId) this.utilityAssertParty(ctx, 'customers', assignedCustomerId, 'Assigned tenant')
      if (parentMeterId) this.utilityMeterRow(ctx, parentMeterId)
      this.db.exec(
        `INSERT INTO utility_meters (id,workspace_id,profile,name,meter_number,utility_type,custom_utility_label,meter_type,property_id,assigned_customer_id,parent_meter_id,unit,initial_reading,installation_date,default_unit_rate_paise,status,notes,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        { bind: [id, ctx.userId, ctx.profile, name, meterNumber, utilityType, customUtilityLabel, meterType, propertyId, assignedCustomerId, parentMeterId, unit, initialReading, installationDate, defaultUnitRatePaise, status, notes, now, now] },
      )
      return this.getUtilityMeter(ctx, id)
    })
  }

  updateUtilityMeter(ctx: StoreContext, id: string, input: any) {
    const existing = this.getUtilityMeter(ctx, id) as any
    const name = this.utilityRequiredText(this.utilityValue(input, existing, 'name'), 'Meter name', 120)
    const meterNumber = this.utilityOptionalText(this.utilityValue(input, existing, 'meterNumber'), 80)
    const utilityType = this.utilityEnum(this.utilityValue(input, existing, 'utilityType'), UTILITY_TYPES, 'Utility type')
    const customUtilityLabel = this.utilityOptionalText(this.utilityValue(input, existing, 'customUtilityLabel'), 80)
    const meterType = this.utilityEnum(this.utilityValue(input, existing, 'meterType'), UTILITY_METER_TYPES, 'Meter type')
    const propertyId = this.utilityRequiredText(this.utilityValue(input, existing, 'propertyId'), 'Property', 200)
    const assignedCustomerId = this.utilityOptionalText(this.utilityValue(input, existing, 'assignedCustomerId'), 200)
    const parentMeterId = this.utilityOptionalText(this.utilityValue(input, existing, 'parentMeterId'), 200)
    const unit = String(this.utilityValue(input, existing, 'unit') ?? 'unit').trim() || 'unit'
    const initialReading = this.utilityReadingValue(this.utilityValue(input, existing, 'initialReading') ?? 0, 'Initial reading')
    const installationDate = this.utilityOptionalDate(this.utilityValue(input, existing, 'installationDate'))
    const defaultUnitRatePaise = this.utilityOptionalPaise(this.utilityValue(input, existing, 'defaultUnitRatePaise'), 'Default unit rate')
    const status = this.utilityEnum(this.utilityValue(input, existing, 'status') ?? 'active', UTILITY_METER_STATUSES, 'Status')
    const notes = this.utilityOptionalText(this.utilityValue(input, existing, 'notes'), 2000)
    if (unit.length > 30) throw new Error('Unit is too long.')
    if (parentMeterId === id) throw new Error('A meter cannot be its own parent.')
    return this.db.transaction('IMMEDIATE', () => {
      this.utilityAssertParty(ctx, 'properties', propertyId, 'Property')
      if (assignedCustomerId) this.utilityAssertParty(ctx, 'customers', assignedCustomerId, 'Assigned tenant')
      if (parentMeterId) this.utilityMeterRow(ctx, parentMeterId)
      this.db.exec(
        `UPDATE utility_meters SET name=?,meter_number=?,utility_type=?,custom_utility_label=?,meter_type=?,property_id=?,assigned_customer_id=?,parent_meter_id=?,unit=?,initial_reading=?,installation_date=?,default_unit_rate_paise=?,status=?,notes=?,updated_at=?
         WHERE workspace_id=? AND profile=? AND id=?`,
        { bind: [name, meterNumber, utilityType, customUtilityLabel, meterType, propertyId, assignedCustomerId, parentMeterId, unit, initialReading, installationDate, defaultUnitRatePaise, status, notes, nowIso(), ctx.userId, ctx.profile, id] },
      )
      return this.getUtilityMeter(ctx, id)
    })
  }

  deleteUtilityMeter(ctx: StoreContext, id: string) {
    this.getUtilityMeter(ctx, id)
    const readings = Number(this.db.selectValue(
      `SELECT COUNT(*) FROM utility_readings WHERE workspace_id=? AND profile=? AND meter_id=?`,
      [ctx.userId, ctx.profile, id],
    ) ?? 0)
    const bills = Number(this.db.selectValue(
      `SELECT COUNT(*) FROM utility_bills WHERE workspace_id=? AND profile=? AND meter_id=?`,
      [ctx.userId, ctx.profile, id],
    ) ?? 0)
    if (readings > 0 || bills > 0) throw new Error('This meter has history and cannot be deleted.')
    this.db.exec(`DELETE FROM utility_meters WHERE workspace_id=? AND profile=? AND id=?`, { bind: [ctx.userId, ctx.profile, id] })
    return null
  }

  listUtilityReadings(ctx: StoreContext, options: any = {}) {
    const limit = this.utilityLimit(options.limit)
    const offset = this.utilityOffset(options.offset)
    const where = ['r.workspace_id=?', 'r.profile=?']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    if (options.meterId) { where.push('r.meter_id=?'); bind.push(options.meterId) }
    if (options.propertyId) { where.push('r.property_id=?'); bind.push(options.propertyId) }
    if (options.utilityType) { where.push('m.utility_type=?'); bind.push(this.utilityEnum(options.utilityType, UTILITY_TYPES, 'Utility type')) }
    if (options.startDate) { where.push('r.reading_date>=?'); bind.push(this.utilityDate(options.startDate, 'Start date')) }
    if (options.endDate) { where.push('r.reading_date<=?'); bind.push(this.utilityDate(options.endDate, 'End date')) }
    const like = this.utilityLike(options.search)
    if (like) {
      where.push(`(m.name LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\' OR r.notes LIKE ? ESCAPE '\\')`)
      bind.push(like, like, like)
    }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const sortColumn = options.sortBy === 'createdAt' ? 'r.created_at' : 'r.reading_date'
    const sortDirection = options.sortDirection === 'asc' ? 'ASC' : 'DESC'
    const total = Number(this.db.selectValue(`SELECT COUNT(*) ${UTILITY_READING_FROM} ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT ${UTILITY_READING_COLUMNS} ${UTILITY_READING_FROM} ${whereSql} ORDER BY ${sortColumn} ${sortDirection}, r.created_at DESC LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    ).map((row) => this.mapUtilityReading(row))
    return { items, total, limit, offset }
  }

  getUtilityReading(ctx: StoreContext, id: string) {
    const row = this.db.selectObject(
      `SELECT ${UTILITY_READING_COLUMNS} ${UTILITY_READING_FROM} WHERE r.id=? AND r.workspace_id=? AND r.profile=?`,
      [id, ctx.userId, ctx.profile],
    )
    if (!row) throw new Error('Utility reading not found.')
    return this.mapUtilityReading(row)
  }

  private previousUtilityReading(ctx: StoreContext, meterId: string, beforeDate: string, excludeId?: string): number {
    const meter = this.utilityMeterRow(ctx, meterId)
    const bind: unknown[] = [meterId, ctx.userId, ctx.profile, beforeDate]
    let sql = `SELECT current_reading FROM utility_readings WHERE meter_id=? AND workspace_id=? AND profile=? AND reading_date < ?`
    if (excludeId) { sql += ` AND id<>?`; bind.push(excludeId) }
    sql += ` ORDER BY reading_date DESC, created_at DESC LIMIT 1`
    const row = this.db.selectValue(sql, bind)
    return row === undefined || row === null ? Number(meter.initial_reading ?? 0) : Number(row)
  }

  private recalcUtilityReadings(ctx: StoreContext, meterId: string) {
    const meter = this.utilityMeterRow(ctx, meterId)
    const rows = this.db.selectObjects(
      `SELECT id, reading_date, current_reading FROM utility_readings WHERE meter_id=? AND workspace_id=? AND profile=? ORDER BY reading_date ASC, created_at ASC`,
      [meterId, ctx.userId, ctx.profile],
    ) as any[]
    let previous = Number(meter.initial_reading ?? 0)
    for (const row of rows) {
      const current = this.utilityReadingValue(row.current_reading, 'Current reading')
      const consumption = this.utilityConsumption(previous, current)
      this.db.exec(
        `UPDATE utility_readings SET previous_reading=?, consumption=?, updated_at=? WHERE id=? AND workspace_id=? AND profile=?`,
        { bind: [previous, consumption, nowIso(), row.id, ctx.userId, ctx.profile] },
      )
      previous = current
    }
  }

  private assertUtilityReadingEditable(ctx: StoreContext, meterId: string) {
    const affected = this.db.selectValue(
      `SELECT 1 FROM utility_bills WHERE workspace_id=? AND profile=? AND meter_id=? AND status IN ('issued','partial','paid') LIMIT 1`,
      [ctx.userId, ctx.profile, meterId],
    )
    if (affected !== undefined && affected !== null) {
      throw new Error('Reading history affects issued or paid bills and cannot be changed.')
    }
  }

  createUtilityReading(ctx: StoreContext, input: any) {
    const meterId = this.utilityRequiredText(input?.meterId, 'Meter', 200)
    const readingDate = this.utilityDate(input?.readingDate, 'Reading date')
    const currentReading = this.utilityReadingValue(input?.currentReading, 'Current reading')
    const notes = this.utilityOptionalText(input?.notes, 2000)
    const now = nowIso()
    const id = randomUUID()
    return this.db.transaction('IMMEDIATE', () => {
      const meter = this.utilityMeterRow(ctx, meterId)
      const duplicate = this.db.selectValue(
        `SELECT 1 FROM utility_readings WHERE meter_id=? AND workspace_id=? AND profile=? AND reading_date=?`,
        [meterId, ctx.userId, ctx.profile, readingDate],
      )
      if (duplicate !== undefined && duplicate !== null) throw new Error('A reading already exists for this date. Edit that reading instead.')
      const previous = this.previousUtilityReading(ctx, meterId, readingDate)
      const consumption = this.utilityConsumption(previous, currentReading)
      this.db.exec(
        `INSERT INTO utility_readings (id,workspace_id,profile,meter_id,property_id,reading_date,previous_reading,current_reading,consumption,unit,notes,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        { bind: [id, ctx.userId, ctx.profile, meterId, meter.property_id, readingDate, previous, currentReading, consumption, String(meter.unit ?? 'unit') || 'unit', notes, now, now] },
      )
      this.recalcUtilityReadings(ctx, meterId)
      return this.getUtilityReading(ctx, id)
    })
  }

  updateUtilityReading(ctx: StoreContext, id: string, input: any) {
    const existing = this.getUtilityReading(ctx, id) as any
    const meterId = this.utilityRequiredText(this.utilityValue(input, existing, 'meterId'), 'Meter', 200)
    const readingDate = this.utilityDate(this.utilityValue(input, existing, 'readingDate'), 'Reading date')
    const currentReading = this.utilityReadingValue(this.utilityValue(input, existing, 'currentReading'), 'Current reading')
    const notes = this.utilityOptionalText(this.utilityValue(input, existing, 'notes'), 2000)
    if (meterId !== existing.meterId) throw new Error('Meter cannot be changed for an existing reading.')
    return this.db.transaction('IMMEDIATE', () => {
      this.assertUtilityReadingEditable(ctx, meterId)
      const duplicate = this.db.selectValue(
        `SELECT 1 FROM utility_readings WHERE meter_id=? AND workspace_id=? AND profile=? AND reading_date=? AND id<>?`,
        [meterId, ctx.userId, ctx.profile, readingDate, id],
      )
      if (duplicate !== undefined && duplicate !== null) throw new Error('A reading already exists for this date. Edit that reading instead.')
      const previous = this.previousUtilityReading(ctx, meterId, readingDate, id)
      const consumption = this.utilityConsumption(previous, currentReading)
      this.db.exec(
        `UPDATE utility_readings SET reading_date=?,previous_reading=?,current_reading=?,consumption=?,notes=?,updated_at=? WHERE id=? AND workspace_id=? AND profile=?`,
        { bind: [readingDate, previous, currentReading, consumption, notes, nowIso(), id, ctx.userId, ctx.profile] },
      )
      this.recalcUtilityReadings(ctx, meterId)
      return this.getUtilityReading(ctx, id)
    })
  }

  deleteUtilityReading(ctx: StoreContext, id: string) {
    const existing = this.getUtilityReading(ctx, id) as any
    return this.db.transaction('IMMEDIATE', () => {
      this.assertUtilityReadingEditable(ctx, existing.meterId)
      this.db.exec(`DELETE FROM utility_readings WHERE id=? AND workspace_id=? AND profile=?`, { bind: [id, ctx.userId, ctx.profile] })
      this.recalcUtilityReadings(ctx, existing.meterId)
      return null
    })
  }

  private normalizeUtilityBill(ctx: StoreContext, input: any, existing?: any) {
    const billKind = this.utilityEnum(this.utilityValue(input, existing, 'billKind'), UTILITY_BILL_KINDS, 'Bill kind')
    const supplierName = billKind === 'supplier'
      ? this.utilityRequiredText(this.utilityValue(input, existing, 'supplierName'), 'Supplier name', 120)
      : null
    const customerId = billKind === 'tenant'
      ? this.utilityRequiredText(this.utilityValue(input, existing, 'customerId'), 'Tenant', 200)
      : null
    const propertyId = this.utilityRequiredText(this.utilityValue(input, existing, 'propertyId'), 'Property', 200)
    const meterId = this.utilityOptionalText(this.utilityValue(input, existing, 'meterId'), 200)
    const utilityType = this.utilityEnum(this.utilityValue(input, existing, 'utilityType'), UTILITY_TYPES, 'Utility type')
    const billingPeriodStart = this.utilityOptionalDate(this.utilityValue(input, existing, 'billingPeriodStart'))
    const billingPeriodEnd = this.utilityOptionalDate(this.utilityValue(input, existing, 'billingPeriodEnd'))
    const billDate = this.utilityDate(this.utilityValue(input, existing, 'billDate'), 'Bill date')
    const dueDate = this.utilityOptionalDate(this.utilityValue(input, existing, 'dueDate'))
    const previousReading = this.utilityOptionalReading(this.utilityValue(input, existing, 'previousReading'), 'Previous reading')
    const currentReading = this.utilityOptionalReading(this.utilityValue(input, existing, 'currentReading'), 'Current reading')
    let consumption: number
    if (previousReading !== null && currentReading !== null) {
      consumption = this.utilityConsumption(previousReading, currentReading)
    } else {
      consumption = this.utilityReadingValue(this.utilityValue(input, existing, 'consumption') ?? 0, 'Consumption')
    }
    const unit = this.utilityOptionalText(this.utilityValue(input, existing, 'unit'), 30)
    const unitRatePaise = this.utilityPaise(this.utilityValue(input, existing, 'unitRatePaise'), 'Unit rate')
    const fixedChargesPaise = this.utilityPaise(this.utilityValue(input, existing, 'fixedChargesPaise'), 'Fixed charges')
    const additionalChargesPaise = this.utilityPaise(this.utilityValue(input, existing, 'additionalChargesPaise'), 'Additional charges')
    const taxPaise = this.utilityPaise(this.utilityValue(input, existing, 'taxPaise'), 'Tax')
    const adjustmentsPaise = this.utilityPaise(this.utilityValue(input, existing, 'adjustmentsPaise'), 'Adjustments')
    const computedTotal = Math.max(0, Math.round(consumption * unitRatePaise) + fixedChargesPaise + additionalChargesPaise + taxPaise + adjustmentsPaise)
    const providedTotal = this.utilityValue(input, existing, 'totalPaise')
    const totalPaise = billKind === 'supplier' && providedTotal !== undefined && providedTotal !== null
      ? this.utilityPaise(providedTotal, 'Total')
      : computedTotal
    const status = this.utilityEnum(this.utilityValue(input, existing, 'status') ?? 'draft', UTILITY_BILL_STATUSES, 'Status')
    const notes = this.utilityOptionalText(this.utilityValue(input, existing, 'notes'), 2000)
    this.utilityAssertParty(ctx, 'properties', propertyId, 'Property')
    if (customerId) this.utilityAssertParty(ctx, 'customers', customerId, 'Tenant')
    if (meterId) this.utilityMeterRow(ctx, meterId)
    return {
      billKind, supplierName, customerId, propertyId, meterId, utilityType,
      billingPeriodStart, billingPeriodEnd, billDate, dueDate, previousReading,
      currentReading, consumption, unit, unitRatePaise, fixedChargesPaise,
      additionalChargesPaise, taxPaise, adjustmentsPaise, totalPaise, status, notes,
    }
  }

  private deriveUtilityBillStatus(status: string, totalPaise: number, paidPaise: number): string {
    if (status === 'draft' || status === 'void') return status
    if (paidPaise >= totalPaise) return 'paid'
    if (paidPaise > 0) return 'partial'
    return 'issued'
  }

  private refreshUtilityBill(ctx: StoreContext, id: string, storedStatus?: string) {
    const row = this.db.selectObject(
      `SELECT total_paise, status FROM utility_bills WHERE workspace_id=? AND profile=? AND id=?`,
      [ctx.userId, ctx.profile, id],
    ) as any
    if (!row) throw new Error('Utility bill not found.')
    const paid = Number(this.db.selectValue(
      `SELECT COALESCE(SUM(amount_paise),0) FROM utility_payments WHERE workspace_id=? AND profile=? AND bill_id=?`,
      [ctx.userId, ctx.profile, id],
    ) ?? 0)
    const status = this.deriveUtilityBillStatus(storedStatus ?? String(row.status ?? 'draft'), Number(row.total_paise ?? 0), paid)
    this.db.exec(
      `UPDATE utility_bills SET amount_paid_paise=?, status=?, updated_at=? WHERE workspace_id=? AND profile=? AND id=?`,
      { bind: [paid, status, nowIso(), ctx.userId, ctx.profile, id] },
    )
  }

  private nextUtilityBillReference(ctx: StoreContext, billDate: string, billKind: string): string {
    const yearMonth = billDate.slice(0, 7).replace('-', '')
    const prefix = billKind === 'supplier' ? 'SUP' : 'TEN'
    const key = billDate.slice(0, 7)
    const row = this.db.selectObject(
      `SELECT next_number FROM utility_sequences WHERE workspace_id=? AND profile=? AND year_month=? AND bill_kind=?`,
      [ctx.userId, ctx.profile, key, billKind],
    ) as any
    let next = Math.max(1, Number(row?.next_number ?? 1))
    let reference = `${prefix}-${yearMonth}-${String(next).padStart(4, '0')}`
    while (this.db.selectValue(
      `SELECT 1 FROM utility_bills WHERE workspace_id=? AND profile=? AND reference_number=?`,
      [ctx.userId, ctx.profile, reference],
    )) {
      next += 1
      reference = `${prefix}-${yearMonth}-${String(next).padStart(4, '0')}`
    }
    this.db.exec(
      `INSERT INTO utility_sequences (workspace_id,profile,year_month,bill_kind,next_number)
       VALUES (?,?,?,?,?)
       ON CONFLICT(workspace_id,profile,year_month,bill_kind) DO UPDATE SET next_number=excluded.next_number`,
      { bind: [ctx.userId, ctx.profile, key, billKind, next + 1] },
    )
    return reference
  }

  listUtilityBills(ctx: StoreContext, options: any = {}) {
    const limit = this.utilityLimit(options.limit)
    const offset = this.utilityOffset(options.offset)
    const where = ['b.workspace_id=?', 'b.profile=?']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    if (options.billKind) { where.push('b.bill_kind=?'); bind.push(this.utilityEnum(options.billKind, UTILITY_BILL_KINDS, 'Bill kind')) }
    if (options.propertyId) { where.push('b.property_id=?'); bind.push(options.propertyId) }
    if (options.utilityType) { where.push('b.utility_type=?'); bind.push(this.utilityEnum(options.utilityType, UTILITY_TYPES, 'Utility type')) }
    if (options.status) { where.push('b.status=?'); bind.push(this.utilityEnum(options.status, UTILITY_BILL_STATUSES, 'Status')) }
    if (options.startDate) { where.push('b.bill_date>=?'); bind.push(this.utilityDate(options.startDate, 'Start date')) }
    if (options.endDate) { where.push('b.bill_date<=?'); bind.push(this.utilityDate(options.endDate, 'End date')) }
    const like = this.utilityLike(options.search)
    if (like) {
      where.push(`(b.reference_number LIKE ? ESCAPE '\\' OR b.supplier_name LIKE ? ESCAPE '\\' OR c.full_name LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\')`)
      bind.push(like, like, like, like)
    }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const sortColumn = options.sortBy === 'dueDate' ? 'b.due_date'
      : options.sortBy === 'createdAt' ? 'b.created_at'
        : options.sortBy === 'totalPaise' ? 'b.total_paise' : 'b.bill_date'
    const sortDirection = options.sortDirection === 'asc' ? 'ASC' : 'DESC'
    const total = Number(this.db.selectValue(`SELECT COUNT(*) ${UTILITY_BILL_FROM} ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT ${UTILITY_BILL_COLUMNS} ${UTILITY_BILL_FROM} ${whereSql} ORDER BY ${sortColumn} ${sortDirection}, b.created_at DESC LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    ).map((row) => this.mapUtilityBill(row))
    return { items, total, limit, offset }
  }

  getUtilityBill(ctx: StoreContext, id: string) {
    const row = this.db.selectObject(
      `SELECT ${UTILITY_BILL_COLUMNS} ${UTILITY_BILL_FROM} WHERE b.id=? AND b.workspace_id=? AND b.profile=?`,
      [id, ctx.userId, ctx.profile],
    )
    if (!row) throw new Error('Utility bill not found.')
    return this.mapUtilityBill(row)
  }

  getUtilityBillDetail(ctx: StoreContext, id: string) {
    const bill = this.getUtilityBill(ctx, id) as any
    const payments = this.db.selectObjects(
      `SELECT ${UTILITY_PAYMENT_COLUMNS} ${UTILITY_PAYMENT_FROM} WHERE up.bill_id=? AND up.workspace_id=? AND up.profile=? ORDER BY up.payment_date ASC, up.created_at ASC`,
      [id, ctx.userId, ctx.profile],
    ).map((row) => this.mapUtilityPayment(row))
    return { ...bill, payments }
  }

  createUtilityBill(ctx: StoreContext, input: any) {
    const now = nowIso()
    const id = randomUUID()
    return this.db.transaction('IMMEDIATE', () => {
      const value = this.normalizeUtilityBill(ctx, input)
      const referenceNumber = this.nextUtilityBillReference(ctx, value.billDate, value.billKind)
      this.db.exec(
        `INSERT INTO utility_bills (id,workspace_id,profile,bill_kind,reference_number,supplier_name,customer_id,property_id,meter_id,utility_type,billing_period_start,billing_period_end,bill_date,due_date,previous_reading,current_reading,consumption,unit,unit_rate_paise,fixed_charges_paise,additional_charges_paise,tax_paise,adjustments_paise,total_paise,amount_paid_paise,status,notes,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        { bind: [id, ctx.userId, ctx.profile, value.billKind, referenceNumber, value.supplierName, value.customerId, value.propertyId, value.meterId, value.utilityType, value.billingPeriodStart, value.billingPeriodEnd, value.billDate, value.dueDate, value.previousReading, value.currentReading, value.consumption, value.unit, value.unitRatePaise, value.fixedChargesPaise, value.additionalChargesPaise, value.taxPaise, value.adjustmentsPaise, value.totalPaise, 0, value.status, value.notes, now, now] },
      )
      this.refreshUtilityBill(ctx, id, value.status)
      return this.getUtilityBill(ctx, id)
    })
  }

  updateUtilityBill(ctx: StoreContext, id: string, input: any) {
    return this.db.transaction('IMMEDIATE', () => {
      const existing = this.getUtilityBill(ctx, id) as any
      if (existing.status === 'paid' || existing.status === 'void') {
        throw new Error('Paid or void bills cannot be edited.')
      }
      const value = this.normalizeUtilityBill(ctx, input, existing)
      if (value.totalPaise < Number(existing.amountPaidPaise ?? 0)) {
        throw new Error('Bill total cannot be less than the amount already paid.')
      }
      this.db.exec(
        `UPDATE utility_bills SET bill_kind=?,supplier_name=?,customer_id=?,property_id=?,meter_id=?,utility_type=?,billing_period_start=?,billing_period_end=?,bill_date=?,due_date=?,previous_reading=?,current_reading=?,consumption=?,unit=?,unit_rate_paise=?,fixed_charges_paise=?,additional_charges_paise=?,tax_paise=?,adjustments_paise=?,total_paise=?,notes=?,updated_at=?
         WHERE workspace_id=? AND profile=? AND id=?`,
        { bind: [value.billKind, value.supplierName, value.customerId, value.propertyId, value.meterId, value.utilityType, value.billingPeriodStart, value.billingPeriodEnd, value.billDate, value.dueDate, value.previousReading, value.currentReading, value.consumption, value.unit, value.unitRatePaise, value.fixedChargesPaise, value.additionalChargesPaise, value.taxPaise, value.adjustmentsPaise, value.totalPaise, value.notes, nowIso(), ctx.userId, ctx.profile, id] },
      )
      this.refreshUtilityBill(ctx, id, value.status)
      return this.getUtilityBill(ctx, id)
    })
  }

  deleteUtilityBill(ctx: StoreContext, id: string) {
    return this.db.transaction('IMMEDIATE', () => {
      this.getUtilityBill(ctx, id)
      const payments = Number(this.db.selectValue(
        `SELECT COUNT(*) FROM utility_payments WHERE workspace_id=? AND profile=? AND bill_id=?`,
        [ctx.userId, ctx.profile, id],
      ) ?? 0)
      if (payments > 0) throw new Error('This bill has payments and cannot be deleted.')
      this.db.exec(`DELETE FROM utility_bills WHERE workspace_id=? AND profile=? AND id=?`, { bind: [ctx.userId, ctx.profile, id] })
      return null
    })
  }

  listUtilityPayments(ctx: StoreContext, options: any = {}) {
    const limit = this.utilityLimit(options.limit)
    const offset = this.utilityOffset(options.offset)
    const where = ['up.workspace_id=?', 'up.profile=?']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    if (options.billKind) { where.push('up.bill_kind=?'); bind.push(this.utilityEnum(options.billKind, UTILITY_BILL_KINDS, 'Bill kind')) }
    if (options.propertyId) { where.push('b.property_id=?'); bind.push(options.propertyId) }
    if (options.utilityType) { where.push('b.utility_type=?'); bind.push(this.utilityEnum(options.utilityType, UTILITY_TYPES, 'Utility type')) }
    if (options.startDate) { where.push('up.payment_date>=?'); bind.push(this.utilityDate(options.startDate, 'Start date')) }
    if (options.endDate) { where.push('up.payment_date<=?'); bind.push(this.utilityDate(options.endDate, 'End date')) }
    const like = this.utilityLike(options.search)
    if (like) {
      where.push(`(b.reference_number LIKE ? ESCAPE '\\' OR COALESCE(b.supplier_name,c.full_name) LIKE ? ESCAPE '\\' OR up.reference LIKE ? ESCAPE '\\')`)
      bind.push(like, like, like)
    }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = Number(this.db.selectValue(`SELECT COUNT(*) ${UTILITY_PAYMENT_FROM} ${whereSql}`, bind) ?? 0)
    const items = this.db.selectObjects(
      `SELECT ${UTILITY_PAYMENT_COLUMNS} ${UTILITY_PAYMENT_FROM} ${whereSql} ORDER BY up.payment_date DESC, up.created_at DESC LIMIT ? OFFSET ?`,
      [...bind, limit, offset],
    ).map((row) => this.mapUtilityPayment(row))
    return { items, total, limit, offset }
  }

  addUtilityPayment(ctx: StoreContext, billId: string, input: any) {
    const id = this.utilityRequiredText(billId, 'Bill', 200)
    const amountPaise = this.utilityPaise(input?.amountPaise, 'Payment amount')
    if (amountPaise <= 0) throw new Error('Payment amount must be greater than zero.')
    const paymentDate = this.utilityDate(input?.paymentDate, 'Payment date')
    const accountId = this.utilityOptionalText(input?.accountId, 200)
    const method = this.utilityOptionalText(input?.method, 80)
    const reference = this.utilityOptionalText(input?.reference, 120)
    const notes = this.utilityOptionalText(input?.notes, 2000)
    return this.db.transaction('IMMEDIATE', () => {
      const bill = this.getUtilityBill(ctx, id) as any
      if (bill.status === 'void') throw new Error('Void bills cannot receive payments.')
      if (bill.status === 'draft') throw new Error('Issue the bill before recording a payment.')
      if (bill.outstandingPaise <= 0) throw new Error('This bill is already fully paid.')
      if (amountPaise > bill.outstandingPaise) throw new Error('Payment cannot be more than the outstanding amount.')
      if (accountId) this.utilityAssertAccount(ctx, accountId)
      const accountName = accountId
        ? String((this.db.selectObject(`SELECT name FROM accounts WHERE id=? AND workspace_id=? AND profile=?`, [accountId, ctx.userId, ctx.profile]) as any)?.name ?? 'cash')
        : 'cash'
      const partyName = bill.billKind === 'supplier' ? bill.supplierName ?? 'Utility supplier' : bill.customerName ?? 'Tenant'
      const transaction = this.createTransaction(ctx, {
        kind: bill.billKind === 'supplier' ? 'expense' : 'income',
        category: 'utilities',
        account: accountName || 'cash',
        amountPaise,
        transactionDate: paymentDate,
        paymentMethod: method ?? 'cash',
        contactId: bill.customerId,
        propertyId: bill.propertyId,
        description: `${bill.referenceNumber} · ${partyName}`,
        notes: notes ?? reference,
      }) as any
      this.db.exec(
        `INSERT INTO utility_payments (id,workspace_id,profile,bill_id,bill_kind,amount_paise,payment_date,account_id,method,reference,notes,transaction_id,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        { bind: [randomUUID(), ctx.userId, ctx.profile, id, bill.billKind, amountPaise, paymentDate, accountId, method, reference, notes, transaction.id, nowIso()] },
      )
      this.refreshUtilityBill(ctx, id)
      return this.getUtilityBill(ctx, id)
    })
  }

  getUtilityOverview(ctx: StoreContext, options: any = {}) {
    const activeMeters = this.listUtilityMeters(ctx, {
      status: 'active',
      propertyId: options?.propertyId ?? null,
      utilityType: options?.utilityType ?? null,
    }).total
    const readingWhere = ['r.workspace_id=?', 'r.profile=?']
    const readingBind: unknown[] = [ctx.userId, ctx.profile]
    if (options?.startDate) { readingWhere.push('r.reading_date>=?'); readingBind.push(this.utilityDate(options.startDate, 'Start date')) }
    if (options?.endDate) { readingWhere.push('r.reading_date<=?'); readingBind.push(this.utilityDate(options.endDate, 'End date')) }
    if (options?.propertyId) { readingWhere.push('r.property_id=?'); readingBind.push(options.propertyId) }
    if (options?.utilityType) { readingWhere.push('m.utility_type=?'); readingBind.push(this.utilityEnum(options.utilityType, UTILITY_TYPES, 'Utility type')) }
    const readingSql = `WHERE ${readingWhere.join(' AND ')}`
    const consumptionRow = this.db.selectObject(
      `SELECT COALESCE(SUM(r.consumption),0) AS total ${UTILITY_READING_FROM} ${readingSql}`,
      readingBind,
    ) as any
    const consumptionByType = this.db.selectObjects(
      `SELECT m.utility_type AS utilityType, COALESCE(SUM(r.consumption),0) AS totalConsumption, MAX(r.unit) AS unit
       ${UTILITY_READING_FROM} ${readingSql}
       GROUP BY m.utility_type ORDER BY totalConsumption DESC`,
      readingBind,
    ).map((row: any) => ({
      utilityType: String(row.utilityType ?? 'other'),
      totalConsumption: Number(row.totalConsumption ?? 0),
      unit: String(row.unit ?? 'unit'),
    }))
    const billWhere = ['b.workspace_id=?', 'b.profile=?', "b.status!='void'"]
    const billBind: unknown[] = [ctx.userId, ctx.profile]
    if (options?.startDate) { billWhere.push('b.bill_date>=?'); billBind.push(this.utilityDate(options.startDate, 'Start date')) }
    if (options?.endDate) { billWhere.push('b.bill_date<=?'); billBind.push(this.utilityDate(options.endDate, 'End date')) }
    if (options?.propertyId) { billWhere.push('b.property_id=?'); billBind.push(options.propertyId) }
    if (options?.utilityType) { billWhere.push('b.utility_type=?'); billBind.push(this.utilityEnum(options.utilityType, UTILITY_TYPES, 'Utility type')) }
    const billSql = `WHERE ${billWhere.join(' AND ')}`
    const billAggregate = (billKind: string) => {
      if (options?.billKind && options.billKind !== billKind) {
        return { count: 0, total: 0, paid: 0, outstanding: 0 }
      }
      return this.db.selectObject(
        `SELECT COUNT(*) AS count, COALESCE(SUM(b.total_paise),0) AS total,
                COALESCE(SUM(b.amount_paid_paise),0) AS paid,
                COALESCE(SUM(CASE WHEN b.total_paise>b.amount_paid_paise THEN b.total_paise-b.amount_paid_paise ELSE 0 END),0) AS outstanding
         ${UTILITY_BILL_FROM} ${billSql} AND b.bill_kind=?`,
        [...billBind, billKind],
      ) as any
    }
    const supplier = billAggregate('supplier')
    const tenant = billAggregate('tenant')
    const recentReadings = this.listUtilityReadings(ctx, { ...options, limit: 5, sortBy: 'readingDate', sortDirection: 'desc' }).items
    const recentBills = this.listUtilityBills(ctx, { ...options, limit: 5, sortBy: 'billDate', sortDirection: 'desc' }).items
    const recentPayments = this.listUtilityPayments(ctx, { ...options, limit: 5 }).items
    return {
      activeMeters,
      totalConsumption: Number(consumptionRow?.total ?? 0),
      supplierBillsCount: Number(supplier?.count ?? 0),
      supplierBillsTotalPaise: Number(supplier?.total ?? 0),
      supplierPaidPaise: Number(supplier?.paid ?? 0),
      supplierOutstandingPaise: Number(supplier?.outstanding ?? 0),
      tenantBillsCount: Number(tenant?.count ?? 0),
      tenantBillsTotalPaise: Number(tenant?.total ?? 0),
      tenantCollectedPaise: Number(tenant?.paid ?? 0),
      tenantOutstandingPaise: Number(tenant?.outstanding ?? 0),
      recentReadings,
      recentBills,
      recentPayments,
      consumptionByType,
    }
  }
}

