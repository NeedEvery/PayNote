import type { Database, SqlValue } from '@sqlite.org/sqlite-wasm'
import { writeAuditLog } from './audit.ts'
import { getDatabaseProfile } from './context.ts'
import { createTransaction } from './transactions.ts'
import { DbConflictError, DbNotFoundError, DbValidationError } from './errors.ts'
import { rowNullableText, rowNumber, rowText, toNumber, toNullableNumber } from './rows.ts'
import type { ListResult, UtilityBill, UtilityBillDetail, UtilityBillInput, UtilityBillKind, UtilityBillListOptions, UtilityBillStatus, UtilityMeter, UtilityMeterDetail, UtilityMeterInput, UtilityMeterListOptions, UtilityMeterStatus, UtilityOverview, UtilityPayment, UtilityPaymentInput, UtilityPaymentListOptions, UtilityReading, UtilityReadingInput, UtilityReadingListOptions, UtilityType } from './types.ts'
import { newId, normalizePage, normalizeSearch, normalizeSortDirection, nowIso, optionalDate, optionalEnum, optionalId, optionalNonNegativeNumber, optionalPaise, optionalText, requireDate, requireEnum, requireId, requireNonNegativeInteger, requireNonNegativeNumber, requireText } from './validation.ts'

const UTILITY_TYPES = ['electricity', 'water', 'gas', 'other'] as const
const METER_TYPES = ['main', 'individual', 'sub', 'shared'] as const
const METER_STATUSES = ['active', 'archived'] as const
const BILL_KINDS = ['supplier', 'tenant'] as const
const BILL_STATUSES = ['draft', 'issued', 'partial', 'paid', 'void'] as const

const METER_COLUMNS = `m.id, m.name, m.meter_number, m.utility_type, m.custom_utility_label, m.meter_type,
  m.property_id, p.name AS property_name, m.assigned_customer_id, c.full_name AS assigned_customer_name,
  m.parent_meter_id, pm.name AS parent_meter_name, m.unit, m.initial_reading, m.installation_date,
  m.default_unit_rate_paise, m.status, m.notes, m.created_at, m.updated_at`
const METER_FROM = `FROM utility_meters m
  JOIN properties p ON p.id = m.property_id AND p.profile = m.profile
  LEFT JOIN customers c ON c.id = m.assigned_customer_id AND c.profile = m.profile
  LEFT JOIN utility_meters pm ON pm.id = m.parent_meter_id AND pm.profile = m.profile`

const READING_COLUMNS = `r.id, r.meter_id, m.name AS meter_name, r.property_id, p.name AS property_name,
  m.utility_type, r.reading_date, r.previous_reading, r.current_reading, r.consumption, r.unit,
  r.notes, r.created_at, r.updated_at`
const READING_FROM = `FROM utility_readings r
  JOIN utility_meters m ON m.id = r.meter_id AND m.profile = r.profile
  JOIN properties p ON p.id = r.property_id AND p.profile = r.profile`

const BILL_COLUMNS = `b.id, b.bill_kind, b.reference_number, b.supplier_name, b.customer_id,
  c.full_name AS customer_name, b.property_id, p.name AS property_name, b.meter_id,
  m.name AS meter_name, b.utility_type, b.billing_period_start, b.billing_period_end,
  b.bill_date, b.due_date, b.previous_reading, b.current_reading, b.consumption, b.unit,
  b.unit_rate_paise, b.fixed_charges_paise, b.additional_charges_paise, b.tax_paise,
  b.adjustments_paise, b.total_paise, b.amount_paid_paise,
  (b.total_paise - b.amount_paid_paise) AS outstanding_paise, b.status, b.notes,
  b.created_at, b.updated_at`
const BILL_FROM = `FROM utility_bills b
  JOIN properties p ON p.id = b.property_id AND p.profile = b.profile
  LEFT JOIN customers c ON c.id = b.customer_id AND c.profile = b.profile
  LEFT JOIN utility_meters m ON m.id = b.meter_id AND m.profile = b.profile`

function mapMeter(row: Record<string, SqlValue>): UtilityMeter {
  return {
    id: rowText(row, 'id'),
    name: rowText(row, 'name'),
    meterNumber: rowNullableText(row, 'meter_number'),
    utilityType: rowText(row, 'utility_type') as UtilityType,
    customUtilityLabel: rowNullableText(row, 'custom_utility_label'),
    meterType: rowText(row, 'meter_type') as UtilityMeter['meterType'],
    propertyId: rowText(row, 'property_id'),
    propertyName: rowNullableText(row, 'property_name'),
    assignedCustomerId: rowNullableText(row, 'assigned_customer_id'),
    assignedCustomerName: rowNullableText(row, 'assigned_customer_name'),
    parentMeterId: rowNullableText(row, 'parent_meter_id'),
    parentMeterName: rowNullableText(row, 'parent_meter_name'),
    unit: rowText(row, 'unit') || 'unit',
    initialReading: rowNumber(row, 'initial_reading'),
    installationDate: rowNullableText(row, 'installation_date'),
    defaultUnitRatePaise: toNullableNumber(row['default_unit_rate_paise']),
    status: (rowText(row, 'status') as UtilityMeterStatus) || 'active',
    notes: rowNullableText(row, 'notes'),
    createdAt: rowText(row, 'created_at'),
    updatedAt: rowText(row, 'updated_at'),
  }
}

function mapReading(row: Record<string, SqlValue>): UtilityReading {
  return {
    id: rowText(row, 'id'),
    meterId: rowText(row, 'meter_id'),
    meterName: rowNullableText(row, 'meter_name'),
    propertyId: rowText(row, 'property_id'),
    propertyName: rowNullableText(row, 'property_name'),
    utilityType: rowNullableText(row, 'utility_type') as UtilityType | null,
    readingDate: rowText(row, 'reading_date'),
    previousReading: rowNumber(row, 'previous_reading'),
    currentReading: rowNumber(row, 'current_reading'),
    consumption: rowNumber(row, 'consumption'),
    unit: rowText(row, 'unit'),
    notes: rowNullableText(row, 'notes'),
    createdAt: rowText(row, 'created_at'),
    updatedAt: rowText(row, 'updated_at'),
  }
}

function mapBill(row: Record<string, SqlValue>): UtilityBill {
  return {
    id: rowText(row, 'id'),
    billKind: rowText(row, 'bill_kind') as UtilityBillKind,
    referenceNumber: rowText(row, 'reference_number'),
    supplierName: rowNullableText(row, 'supplier_name'),
    customerId: rowNullableText(row, 'customer_id'),
    customerName: rowNullableText(row, 'customer_name'),
    propertyId: rowText(row, 'property_id'),
    propertyName: rowNullableText(row, 'property_name'),
    meterId: rowNullableText(row, 'meter_id'),
    meterName: rowNullableText(row, 'meter_name'),
    utilityType: rowText(row, 'utility_type') as UtilityType,
    billingPeriodStart: rowNullableText(row, 'billing_period_start'),
    billingPeriodEnd: rowNullableText(row, 'billing_period_end'),
    billDate: rowText(row, 'bill_date'),
    dueDate: rowNullableText(row, 'due_date'),
    previousReading: toNullableNumber(row['previous_reading']),
    currentReading: toNullableNumber(row['current_reading']),
    consumption: rowNumber(row, 'consumption'),
    unit: rowNullableText(row, 'unit'),
    unitRatePaise: rowNumber(row, 'unit_rate_paise'),
    fixedChargesPaise: rowNumber(row, 'fixed_charges_paise'),
    additionalChargesPaise: rowNumber(row, 'additional_charges_paise'),
    taxPaise: rowNumber(row, 'tax_paise'),
    adjustmentsPaise: rowNumber(row, 'adjustments_paise'),
    totalPaise: rowNumber(row, 'total_paise'),
    amountPaidPaise: rowNumber(row, 'amount_paid_paise'),
    outstandingPaise: rowNumber(row, 'outstanding_paise'),
    status: rowText(row, 'status') as UtilityBillStatus,
    notes: rowNullableText(row, 'notes'),
    createdAt: rowText(row, 'created_at'),
    updatedAt: rowText(row, 'updated_at'),
  }
}

function mapPayment(row: Record<string, SqlValue>): UtilityPayment {
  return {
    id: rowText(row, 'id'),
    billId: rowText(row, 'bill_id'),
    billKind: rowText(row, 'bill_kind') as UtilityBillKind,
    referenceNumber: rowNullableText(row, 'reference_number'),
    partyName: rowNullableText(row, 'supplier_name') ?? rowNullableText(row, 'customer_name'),
    propertyName: rowNullableText(row, 'property_name'),
    amountPaise: rowNumber(row, 'amount_paise'),
    paymentDate: rowText(row, 'payment_date'),
    accountId: rowNullableText(row, 'account_id'),
    accountName: rowNullableText(row, 'account_name'),
    method: rowNullableText(row, 'method'),
    reference: rowNullableText(row, 'reference'),
    notes: rowNullableText(row, 'notes'),
    transactionId: rowNullableText(row, 'transaction_id'),
    createdAt: rowText(row, 'created_at'),
  }
}

function signedPaise(value: unknown, field: string): number {
  const amount = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN
  if (!Number.isSafeInteger(amount)) {
    throw new DbValidationError(`${field} must be a whole number.`)
  }
  return amount
}

function assertPropertyExists(db: Database, id: string, profile: string): void {
  if (!db.selectValue('SELECT 1 FROM properties WHERE id = ? AND profile = ?', [id, profile])) {
    throw new DbValidationError('Selected property was not found.')
  }
}

function assertCustomerExists(db: Database, id: string, profile: string): void {
  if (!db.selectValue('SELECT 1 FROM customers WHERE id = ? AND profile = ?', [id, profile])) {
    throw new DbValidationError('Selected tenant was not found.')
  }
}

function assertAccountExists(db: Database, id: string, profile: string): void {
  if (!db.selectValue('SELECT 1 FROM accounts WHERE id = ? AND profile = ?', [id, profile])) {
    throw new DbValidationError('Selected account was not found.')
  }
}

function assertMeterExists(db: Database, id: string, profile: string): void {
  if (!db.selectValue('SELECT 1 FROM utility_meters WHERE id = ? AND profile = ?', [id, profile])) {
    throw new DbValidationError('Selected meter was not found.')
  }
}

function normalizeMeter(input: UtilityMeterInput) {
  return {
    name: requireText(input.name, 'Meter name', 120),
    meterNumber: optionalText(input.meterNumber, 'Meter number', 80),
    utilityType: requireEnum(input.utilityType, UTILITY_TYPES, 'Utility type'),
    customUtilityLabel: optionalText(input.customUtilityLabel, 'Custom utility label', 80),
    meterType: requireEnum(input.meterType, METER_TYPES, 'Meter type'),
    propertyId: requireId(input.propertyId, 'Property'),
    assignedCustomerId: optionalId(input.assignedCustomerId, 'Assigned tenant'),
    parentMeterId: optionalId(input.parentMeterId, 'Parent meter'),
    unit: requireText(input.unit ?? 'unit', 'Unit', 30),
    initialReading: requireNonNegativeNumber(input.initialReading ?? 0, 'Initial reading'),
    installationDate: optionalDate(input.installationDate, 'Installation date'),
    defaultUnitRatePaise: optionalPaise(input.defaultUnitRatePaise, 'Default unit rate'),
    status: optionalEnum(input.status, METER_STATUSES, 'Status') ?? 'active',
    notes: optionalText(input.notes, 'Notes', 2000),
  }
}

function normalizeBill(input: UtilityBillInput) {
  const billKind = requireEnum(input.billKind, BILL_KINDS, 'Bill kind')
  const supplierName = optionalText(input.supplierName, 'Supplier name', 120)
  const customerId = optionalId(input.customerId, 'Tenant')

  if (billKind === 'supplier' && !supplierName) {
    throw new DbValidationError('Supplier name is required for supplier bills.')
  }
  if (billKind === 'tenant' && !customerId) {
    throw new DbValidationError('Tenant is required for tenant bills.')
  }

  const consumption = requireNonNegativeNumber(input.consumption ?? 0, 'Consumption')
  const unitRatePaise = optionalPaise(input.unitRatePaise, 'Unit rate') ?? 0
  const fixedChargesPaise = optionalPaise(input.fixedChargesPaise, 'Fixed charges') ?? 0
  const additionalChargesPaise = optionalPaise(input.additionalChargesPaise, 'Additional charges') ?? 0
  const taxPaise = optionalPaise(input.taxPaise, 'Tax') ?? 0
  const adjustmentsPaise = signedPaise(input.adjustmentsPaise ?? 0, 'Adjustments')
  const totalPaise = input.totalPaise === undefined || input.totalPaise === null
    ? Math.max(0, Math.round(consumption * unitRatePaise) + fixedChargesPaise + additionalChargesPaise + taxPaise + adjustmentsPaise)
    : requireNonNegativeInteger(input.totalPaise, 'Total amount')

  return {
    billKind,
    supplierName: billKind === 'supplier' ? supplierName : null,
    customerId: billKind === 'tenant' ? customerId : null,
    propertyId: requireId(input.propertyId, 'Property'),
    meterId: optionalId(input.meterId, 'Meter'),
    utilityType: requireEnum(input.utilityType, UTILITY_TYPES, 'Utility type'),
    billingPeriodStart: optionalDate(input.billingPeriodStart, 'Billing period start'),
    billingPeriodEnd: optionalDate(input.billingPeriodEnd, 'Billing period end'),
    billDate: requireDate(input.billDate, 'Bill date'),
    dueDate: optionalDate(input.dueDate, 'Due date'),
    previousReading: optionalNonNegativeNumber(input.previousReading, 'Previous reading'),
    currentReading: optionalNonNegativeNumber(input.currentReading, 'Current reading'),
    consumption,
    unit: optionalText(input.unit, 'Unit', 30),
    unitRatePaise,
    fixedChargesPaise,
    additionalChargesPaise,
    taxPaise,
    adjustmentsPaise,
    totalPaise,
    status: optionalEnum(input.status, BILL_STATUSES, 'Status') ?? 'draft',
    notes: optionalText(input.notes, 'Notes', 2000),
  }
}

function nextBillReference(db: Database, profile: string, kind: UtilityBillKind, billDate: string): string {
  const yearMonth = billDate.slice(0, 7).replace('-', '')
  const row = db.selectObject(
    'SELECT next_number FROM utility_sequences WHERE year_month = ? AND bill_kind = ? AND profile = ?',
    [yearMonth, kind, profile],
  )
  const next = row ? rowNumber(row, 'next_number') : 1

  if (row) {
    db.exec({
      sql: 'UPDATE utility_sequences SET next_number = ? WHERE year_month = ? AND bill_kind = ? AND profile = ?',
      bind: [next + 1, yearMonth, kind, profile],
    })
  } else {
    db.exec({
      sql: 'INSERT INTO utility_sequences (year_month, bill_kind, profile, next_number) VALUES (?, ?, ?, ?)',
      bind: [yearMonth, kind, profile, next + 1],
    })
  }

  return `${kind === 'supplier' ? 'SUP' : 'TEN'}-${yearMonth}-${String(next).padStart(4, '0')}`
}

function meterRow(db: Database, meterId: string, profile: string): Record<string, SqlValue> {
  const row = db.selectObject(
    'SELECT id, property_id, unit, initial_reading FROM utility_meters WHERE id = ? AND profile = ?',
    [meterId, profile],
  )
  if (!row) throw new DbNotFoundError('Utility meter not found.')
  return row
}

function previousReadingForMeter(
  db: Database,
  meterId: string,
  profile: string,
  beforeDate: string,
  excludeId?: string,
): number {
  const bind: SqlValue[] = [meterId, profile, beforeDate]
  let sql = 'SELECT current_reading FROM utility_readings WHERE meter_id = ? AND profile = ? AND reading_date < ?'
  if (excludeId) {
    sql += ' AND id <> ?'
    bind.push(excludeId)
  }
  sql += ' ORDER BY reading_date DESC, created_at DESC LIMIT 1'
  const value = db.selectValue(sql, bind)
  return value === undefined || value === null
    ? rowNumber(meterRow(db, meterId, profile), 'initial_reading')
    : toNumber(value)
}

function assertReadingDateAvailable(db: Database, meterId: string, profile: string, readingDate: string, excludeId?: string): void {
  const bind: SqlValue[] = [meterId, profile, readingDate]
  let sql = 'SELECT 1 FROM utility_readings WHERE meter_id = ? AND profile = ? AND reading_date = ?'
  if (excludeId) {
    sql += ' AND id <> ?'
    bind.push(excludeId)
  }
  if (db.selectValue(sql, bind) !== undefined) {
    throw new DbConflictError('A reading already exists for this date. Edit that reading instead.')
  }
}

function assertReadingHistoryEditable(db: Database, meterId: string, profile: string): void {
  const affected = db.selectValue(
    "SELECT 1 FROM utility_bills WHERE meter_id = ? AND profile = ? AND status IN ('issued','partial','paid') LIMIT 1",
    [meterId, profile],
  )
  if (affected !== undefined) {
    throw new DbConflictError('Reading history affects issued or paid bills and cannot be changed.')
  }
}

function recalculateReadings(db: Database, meterId: string, profile: string): void {
  const rows = db.selectObjects(
    'SELECT id, reading_date, current_reading FROM utility_readings WHERE meter_id = ? AND profile = ? ORDER BY reading_date ASC, created_at ASC',
    [meterId, profile],
  ) as Array<Record<string, SqlValue>>
  let previous = rowNumber(meterRow(db, meterId, profile), 'initial_reading')

  for (const row of rows) {
    const current = rowNumber(row, 'current_reading')
    const consumption = Math.round((current - previous) * 1000) / 1000

    if (consumption < 0) {
      throw new DbValidationError(`Reading sequence is invalid near ${rowText(row, 'reading_date')}.`)
    }

    db.exec({
      sql: 'UPDATE utility_readings SET previous_reading = ?, consumption = ?, updated_at = ? WHERE id = ? AND profile = ?',
      bind: [previous, consumption, nowIso(), rowText(row, 'id'), profile],
    })
    previous = current
  }
}

export function listUtilityMeters(db: Database, options: UtilityMeterListOptions = {}): ListResult<UtilityMeter> {
  const { limit, offset } = normalizePage(options)
  const profile = getDatabaseProfile()
  const search = normalizeSearch(options.search)
  const sortBy = options.sortBy === 'createdAt' || options.sortBy === 'updatedAt' ? options.sortBy : 'name'
  const sortDirection = normalizeSortDirection(options.sortDirection)
  const sortColumn = sortBy === 'createdAt'
    ? 'm.created_at'
    : sortBy === 'updatedAt'
      ? 'm.updated_at'
      : 'm.name COLLATE NOCASE'
  const where: string[] = ['m.profile = ?']
  const bind: SqlValue[] = [profile]

  if (search) {
    const term = search.toLowerCase()
    where.push('(INSTR(LOWER(m.name), ?) > 0 OR INSTR(LOWER(COALESCE(m.meter_number, \'\')), ?) > 0 OR INSTR(LOWER(p.name), ?) > 0)')
    bind.push(term, term, term)
  }
  if (options.propertyId) {
    where.push('m.property_id = ?')
    bind.push(requireId(options.propertyId, 'Property'))
  }
  if (options.utilityType) {
    where.push('m.utility_type = ?')
    bind.push(requireEnum(options.utilityType, UTILITY_TYPES, 'Utility type'))
  }
  if (options.status) {
    where.push('m.status = ?')
    bind.push(requireEnum(options.status, METER_STATUSES, 'Status'))
  }

  const whereSql = `WHERE ${where.join(' AND ')}`
  const total = toNumber(db.selectValue(`SELECT COUNT(*) ${METER_FROM} ${whereSql}`, bind))
  const rows = db.selectObjects(`SELECT ${METER_COLUMNS} ${METER_FROM} ${whereSql} ORDER BY ${sortColumn} ${sortDirection.toUpperCase()}, m.name COLLATE NOCASE ASC LIMIT ? OFFSET ?`, [...bind, limit, offset])
  return { items: rows.map(mapMeter), total, limit, offset }
}

export function getUtilityMeter(db: Database, id: string): UtilityMeter {
  const row = db.selectObject(`SELECT ${METER_COLUMNS} ${METER_FROM} WHERE m.id = ? AND m.profile = ?`, [requireId(id, 'Meter ID'), getDatabaseProfile()])
  if (!row) throw new DbNotFoundError('Utility meter not found.')
  return mapMeter(row)
}

export function getUtilityMeterDetail(db: Database, id: string): UtilityMeterDetail {
  const meter = getUtilityMeter(db, id)
  const readings = listUtilityReadings(db, {
    meterId: meter.id,
    limit: 100,
    offset: 0,
    sortBy: 'readingDate',
    sortDirection: 'desc',
  })
  return { ...meter, readings: readings.items }
}

export function createUtilityMeter(db: Database, input: UtilityMeterInput): UtilityMeter {
  const value = normalizeMeter(input)

  return db.transaction('IMMEDIATE', () => {
    const profile = getDatabaseProfile()
    assertPropertyExists(db, value.propertyId, profile)
    if (value.assignedCustomerId) assertCustomerExists(db, value.assignedCustomerId, profile)
    if (value.parentMeterId) assertMeterExists(db, value.parentMeterId, profile)

    const id = newId()
    const timestamp = nowIso()
    db.exec({
      sql: `INSERT INTO utility_meters (
        id, profile, name, meter_number, utility_type, custom_utility_label, meter_type,
        property_id, assigned_customer_id, parent_meter_id, unit, initial_reading,
        installation_date, default_unit_rate_paise, status, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [id, profile, value.name, value.meterNumber, value.utilityType, value.customUtilityLabel, value.meterType, value.propertyId, value.assignedCustomerId, value.parentMeterId, value.unit, value.initialReading, value.installationDate, value.defaultUnitRatePaise, value.status, value.notes, timestamp, timestamp],
    })
    writeAuditLog(db, 'create', 'utility_meter', id, { name: value.name })
    return getUtilityMeter(db, id)
  })
}

export function updateUtilityMeter(db: Database, id: string, input: UtilityMeterInput): UtilityMeter {
  const meterId = requireId(id, 'Meter ID')
  const value = normalizeMeter(input)

  return db.transaction('IMMEDIATE', () => {
    const profile = getDatabaseProfile()
    getUtilityMeter(db, meterId)
    assertPropertyExists(db, value.propertyId, profile)
    if (value.assignedCustomerId) assertCustomerExists(db, value.assignedCustomerId, profile)
    if (value.parentMeterId) {
      if (value.parentMeterId === meterId) throw new DbValidationError('A meter cannot be its own parent.')
      assertMeterExists(db, value.parentMeterId, profile)
    }

    db.exec({
      sql: `UPDATE utility_meters SET name = ?, meter_number = ?, utility_type = ?, custom_utility_label = ?,
        meter_type = ?, property_id = ?, assigned_customer_id = ?, parent_meter_id = ?, unit = ?,
        initial_reading = ?, installation_date = ?, default_unit_rate_paise = ?, status = ?, notes = ?,
        updated_at = ? WHERE id = ? AND profile = ?`,
      bind: [value.name, value.meterNumber, value.utilityType, value.customUtilityLabel, value.meterType, value.propertyId, value.assignedCustomerId, value.parentMeterId, value.unit, value.initialReading, value.installationDate, value.defaultUnitRatePaise, value.status, value.notes, nowIso(), meterId, profile],
    })
    writeAuditLog(db, 'update', 'utility_meter', meterId, { name: value.name })
    return getUtilityMeter(db, meterId)
  })
}

export function deleteUtilityMeter(db: Database, id: string): void {
  const meterId = requireId(id, 'Meter ID')

  db.transaction('IMMEDIATE', () => {
    const profile = getDatabaseProfile()
    getUtilityMeter(db, meterId)
    const readingCount = toNumber(db.selectValue('SELECT COUNT(*) FROM utility_readings WHERE meter_id = ? AND profile = ?', [meterId, profile]))
    const billCount = toNumber(db.selectValue('SELECT COUNT(*) FROM utility_bills WHERE meter_id = ? AND profile = ?', [meterId, profile]))
    if (readingCount > 0 || billCount > 0) {
      throw new DbConflictError('This meter has history and cannot be deleted. Archive it instead.')
    }
    db.exec({ sql: 'DELETE FROM utility_meters WHERE id = ? AND profile = ?', bind: [meterId, profile] })
    writeAuditLog(db, 'delete', 'utility_meter', meterId, undefined)
  })
}

export function listUtilityReadings(db: Database, options: UtilityReadingListOptions = {}): ListResult<UtilityReading> {
  const { limit, offset } = normalizePage(options)
  const profile = getDatabaseProfile()
  const search = normalizeSearch(options.search)
  const sortBy = options.sortBy === 'createdAt' ? 'r.created_at' : 'r.reading_date'
  const sortDirection = normalizeSortDirection(options.sortDirection ?? 'desc')
  const where: string[] = ['r.profile = ?']
  const bind: SqlValue[] = [profile]

  if (options.meterId) {
    where.push('r.meter_id = ?')
    bind.push(requireId(options.meterId, 'Meter'))
  }
  if (options.propertyId) {
    where.push('r.property_id = ?')
    bind.push(requireId(options.propertyId, 'Property'))
  }
  if (options.utilityType) {
    where.push('m.utility_type = ?')
    bind.push(requireEnum(options.utilityType, UTILITY_TYPES, 'Utility type'))
  }
  if (options.startDate) {
    where.push('r.reading_date >= ?')
    bind.push(requireDate(options.startDate, 'Start date'))
  }
  if (options.endDate) {
    where.push('r.reading_date <= ?')
    bind.push(requireDate(options.endDate, 'End date'))
  }
  if (search) {
    const term = search.toLowerCase()
    where.push('(INSTR(LOWER(m.name), ?) > 0 OR INSTR(LOWER(COALESCE(r.notes, \'\')), ?) > 0)')
    bind.push(term, term)
  }

  const whereSql = `WHERE ${where.join(' AND ')}`
  const total = toNumber(db.selectValue(`SELECT COUNT(*) ${READING_FROM} ${whereSql}`, bind))
  const rows = db.selectObjects(`SELECT ${READING_COLUMNS} ${READING_FROM} ${whereSql} ORDER BY ${sortBy} ${sortDirection.toUpperCase()}, r.created_at DESC LIMIT ? OFFSET ?`, [...bind, limit, offset])
  return { items: rows.map(mapReading), total, limit, offset }
}

export function getUtilityReading(db: Database, id: string): UtilityReading {
  const row = db.selectObject(`SELECT ${READING_COLUMNS} ${READING_FROM} WHERE r.id = ? AND r.profile = ?`, [requireId(id, 'Reading ID'), getDatabaseProfile()])
  if (!row) throw new DbNotFoundError('Utility reading not found.')
  return mapReading(row)
}

export function createUtilityReading(db: Database, input: UtilityReadingInput): UtilityReading {
  const meterId = requireId(input.meterId, 'Meter')
  const readingDate = requireDate(input.readingDate, 'Reading date')
  const currentReading = requireNonNegativeNumber(input.currentReading, 'Current reading')
  const notes = optionalText(input.notes, 'Notes', 2000)

  return db.transaction('IMMEDIATE', () => {
    const profile = getDatabaseProfile()
    const meter = meterRow(db, meterId, profile)
    assertReadingDateAvailable(db, meterId, profile, readingDate)
    const previous = previousReadingForMeter(db, meterId, profile, readingDate)
    const consumption = Math.round((currentReading - previous) * 1000) / 1000
    if (consumption < 0) {
      throw new DbValidationError(`Current reading cannot be less than previous reading (${previous}).`)
    }

    const id = newId()
    const timestamp = nowIso()
    db.exec({
      sql: `INSERT INTO utility_readings (
        id, profile, meter_id, property_id, reading_date, previous_reading, current_reading,
        consumption, unit, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [id, profile, meterId, rowText(meter, 'property_id'), readingDate, previous, currentReading, consumption, rowText(meter, 'unit') || 'unit', notes, timestamp, timestamp],
    })
    recalculateReadings(db, meterId, profile)
    writeAuditLog(db, 'create', 'utility_reading', id, { meterId })
    return getUtilityReading(db, id)
  })
}

export function updateUtilityReading(db: Database, id: string, input: UtilityReadingInput): UtilityReading {
  const readingId = requireId(id, 'Reading ID')
  const meterId = requireId(input.meterId, 'Meter')
  const readingDate = requireDate(input.readingDate, 'Reading date')
  const currentReading = requireNonNegativeNumber(input.currentReading, 'Current reading')
  const notes = optionalText(input.notes, 'Notes', 2000)

  return db.transaction('IMMEDIATE', () => {
    const profile = getDatabaseProfile()
    const existing = getUtilityReading(db, readingId)
    if (existing.meterId !== meterId) throw new DbValidationError('Meter cannot be changed for an existing reading.')
    meterRow(db, meterId, profile)
    assertReadingDateAvailable(db, meterId, profile, readingDate, readingId)
    assertReadingHistoryEditable(db, meterId, profile)

    const previous = previousReadingForMeter(db, meterId, profile, readingDate, readingId)
    const consumption = Math.round((currentReading - previous) * 1000) / 1000
    if (consumption < 0) {
      throw new DbValidationError(`Current reading cannot be less than previous reading (${previous}).`)
    }

    db.exec({
      sql: `UPDATE utility_readings SET reading_date = ?, previous_reading = ?, current_reading = ?,
        consumption = ?, notes = ?, updated_at = ? WHERE id = ? AND profile = ?`,
      bind: [readingDate, previous, currentReading, consumption, notes, nowIso(), readingId, profile],
    })
    recalculateReadings(db, meterId, profile)
    writeAuditLog(db, 'update', 'utility_reading', readingId, { meterId })
    return getUtilityReading(db, readingId)
  })
}

export function deleteUtilityReading(db: Database, id: string): void {
  const readingId = requireId(id, 'Reading ID')

  db.transaction('IMMEDIATE', () => {
    const profile = getDatabaseProfile()
    const existing = getUtilityReading(db, readingId)
    assertReadingHistoryEditable(db, existing.meterId, profile)
    db.exec({ sql: 'DELETE FROM utility_readings WHERE id = ? AND profile = ?', bind: [readingId, profile] })
    recalculateReadings(db, existing.meterId, profile)
    writeAuditLog(db, 'delete', 'utility_reading', readingId, undefined)
  })
}

export function listUtilityBills(db: Database, options: UtilityBillListOptions = {}): ListResult<UtilityBill> {
  const { limit, offset } = normalizePage(options)
  const profile = getDatabaseProfile()
  const search = normalizeSearch(options.search)
  const sortBy = options.sortBy === 'dueDate'
    ? 'b.due_date'
    : options.sortBy === 'createdAt'
      ? 'b.created_at'
      : options.sortBy === 'totalPaise'
        ? 'b.total_paise'
        : 'b.bill_date'
  const sortDirection = normalizeSortDirection(options.sortDirection ?? 'desc')
  const where: string[] = ['b.profile = ?']
  const bind: SqlValue[] = [profile]

  if (options.billKind) {
    where.push('b.bill_kind = ?')
    bind.push(requireEnum(options.billKind, BILL_KINDS, 'Bill kind'))
  }
  if (options.propertyId) {
    where.push('b.property_id = ?')
    bind.push(requireId(options.propertyId, 'Property'))
  }
  if (options.utilityType) {
    where.push('b.utility_type = ?')
    bind.push(requireEnum(options.utilityType, UTILITY_TYPES, 'Utility type'))
  }
  if (options.status) {
    where.push('b.status = ?')
    bind.push(requireEnum(options.status, BILL_STATUSES, 'Status'))
  }
  if (options.startDate) {
    where.push('b.bill_date >= ?')
    bind.push(requireDate(options.startDate, 'Start date'))
  }
  if (options.endDate) {
    where.push('b.bill_date <= ?')
    bind.push(requireDate(options.endDate, 'End date'))
  }
  if (search) {
    const term = search.toLowerCase()
    where.push(`(INSTR(LOWER(b.reference_number), ?) > 0 OR INSTR(LOWER(COALESCE(b.supplier_name, '')), ?) > 0 OR INSTR(LOWER(COALESCE(c.full_name, '')), ?) > 0 OR INSTR(LOWER(p.name), ?) > 0 OR INSTR(LOWER(COALESCE(m.name, '')), ?) > 0)`)
    bind.push(term, term, term, term, term)
  }

  const whereSql = `WHERE ${where.join(' AND ')}`
  const total = toNumber(db.selectValue(`SELECT COUNT(*) ${BILL_FROM} ${whereSql}`, bind))
  const rows = db.selectObjects(`SELECT ${BILL_COLUMNS} ${BILL_FROM} ${whereSql} ORDER BY ${sortBy} ${sortDirection.toUpperCase()}, b.created_at DESC LIMIT ? OFFSET ?`, [...bind, limit, offset])
  return { items: rows.map(mapBill), total, limit, offset }
}

export function getUtilityBill(db: Database, id: string): UtilityBill {
  const row = db.selectObject(`SELECT ${BILL_COLUMNS} ${BILL_FROM} WHERE b.id = ? AND b.profile = ?`, [requireId(id, 'Bill ID'), getDatabaseProfile()])
  if (!row) throw new DbNotFoundError('Utility bill not found.')
  return mapBill(row)
}

export function getUtilityBillDetail(db: Database, id: string): UtilityBillDetail {
  const bill = getUtilityBill(db, id)
  const rows = db.selectObjects(`SELECT p.*, b.reference_number, b.supplier_name, c.full_name AS customer_name, pr.name AS property_name, a.name AS account_name
    FROM utility_payments p
    JOIN utility_bills b ON b.id = p.bill_id AND b.profile = p.profile
    JOIN properties pr ON pr.id = b.property_id AND pr.profile = b.profile
    LEFT JOIN customers c ON c.id = b.customer_id AND c.profile = b.profile
    LEFT JOIN accounts a ON a.id = p.account_id AND a.profile = p.profile
    WHERE p.bill_id = ? AND p.profile = ?
    ORDER BY p.payment_date DESC, p.created_at DESC`, [bill.id, getDatabaseProfile()])
  return { ...bill, payments: rows.map(mapPayment) }
}

export function createUtilityBill(db: Database, input: UtilityBillInput): UtilityBill {
  const value = normalizeBill(input)

  return db.transaction('IMMEDIATE', () => {
    const profile = getDatabaseProfile()
    assertPropertyExists(db, value.propertyId, profile)
    if (value.customerId) assertCustomerExists(db, value.customerId, profile)
    if (value.meterId) assertMeterExists(db, value.meterId, profile)

    const id = newId()
    const timestamp = nowIso()
    const referenceNumber = nextBillReference(db, profile, value.billKind, value.billDate)
    db.exec({
      sql: `INSERT INTO utility_bills (
        id, profile, bill_kind, reference_number, supplier_name, customer_id, property_id,
        meter_id, utility_type, billing_period_start, billing_period_end, bill_date, due_date,
        previous_reading, current_reading, consumption, unit, unit_rate_paise,
        fixed_charges_paise, additional_charges_paise, tax_paise, adjustments_paise,
        total_paise, amount_paid_paise, status, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [id, profile, value.billKind, referenceNumber, value.supplierName, value.customerId, value.propertyId, value.meterId, value.utilityType, value.billingPeriodStart, value.billingPeriodEnd, value.billDate, value.dueDate, value.previousReading, value.currentReading, value.consumption, value.unit, value.unitRatePaise, value.fixedChargesPaise, value.additionalChargesPaise, value.taxPaise, value.adjustmentsPaise, value.totalPaise, 0, value.status, value.notes, timestamp, timestamp],
    })
    writeAuditLog(db, 'create', 'utility_bill', id, { referenceNumber })
    return getUtilityBill(db, id)
  })
}

export function updateUtilityBill(db: Database, id: string, input: UtilityBillInput): UtilityBill {
  const billId = requireId(id, 'Bill ID')
  const value = normalizeBill(input)

  return db.transaction('IMMEDIATE', () => {
    const profile = getDatabaseProfile()
    const existing = getUtilityBill(db, billId)
    if (existing.status === 'paid' || existing.status === 'void') {
      throw new DbConflictError('Paid or void bills cannot be edited.')
    }
    if (value.totalPaise < existing.amountPaidPaise) {
      throw new DbValidationError('Total cannot be less than the amount already paid.')
    }
    assertPropertyExists(db, value.propertyId, profile)
    if (value.customerId) assertCustomerExists(db, value.customerId, profile)
    if (value.meterId) assertMeterExists(db, value.meterId, profile)

    let status: UtilityBillStatus = value.status
    if (status === 'void') {
      status = 'void'
    } else if (existing.amountPaidPaise >= value.totalPaise && value.totalPaise > 0) {
      status = 'paid'
    } else if (existing.amountPaidPaise > 0) {
      status = 'partial'
    } else if (status === 'paid') {
      status = 'issued'
    }

    db.exec({
      sql: `UPDATE utility_bills SET supplier_name = ?, customer_id = ?, property_id = ?, meter_id = ?,
        utility_type = ?, billing_period_start = ?, billing_period_end = ?, bill_date = ?, due_date = ?,
        previous_reading = ?, current_reading = ?, consumption = ?, unit = ?, unit_rate_paise = ?,
        fixed_charges_paise = ?, additional_charges_paise = ?, tax_paise = ?, adjustments_paise = ?,
        total_paise = ?, status = ?, notes = ?, updated_at = ? WHERE id = ? AND profile = ?`,
      bind: [value.supplierName, value.customerId, value.propertyId, value.meterId, value.utilityType, value.billingPeriodStart, value.billingPeriodEnd, value.billDate, value.dueDate, value.previousReading, value.currentReading, value.consumption, value.unit, value.unitRatePaise, value.fixedChargesPaise, value.additionalChargesPaise, value.taxPaise, value.adjustmentsPaise, value.totalPaise, status, value.notes, nowIso(), billId, profile],
    })
    writeAuditLog(db, 'update', 'utility_bill', billId, undefined)
    return getUtilityBill(db, billId)
  })
}

export function deleteUtilityBill(db: Database, id: string): void {
  const billId = requireId(id, 'Bill ID')

  db.transaction('IMMEDIATE', () => {
    const profile = getDatabaseProfile()
    const existing = getUtilityBill(db, billId)
    if (existing.amountPaidPaise > 0) {
      throw new DbConflictError('Bills with payments cannot be deleted.')
    }
    db.exec({ sql: 'DELETE FROM utility_payments WHERE bill_id = ? AND profile = ?', bind: [billId, profile] })
    db.exec({ sql: 'DELETE FROM utility_bills WHERE id = ? AND profile = ?', bind: [billId, profile] })
    writeAuditLog(db, 'delete', 'utility_bill', billId, undefined)
  })
}

export function listUtilityPayments(db: Database, options: UtilityPaymentListOptions = {}): ListResult<UtilityPayment> {
  const { limit, offset } = normalizePage(options)
  const profile = getDatabaseProfile()
  const search = normalizeSearch(options.search)
  const where: string[] = ['p.profile = ?']
  const bind: SqlValue[] = [profile]

  if (options.billKind) {
    where.push('p.bill_kind = ?')
    bind.push(requireEnum(options.billKind, BILL_KINDS, 'Bill kind'))
  }
  if (options.propertyId) {
    where.push('b.property_id = ?')
    bind.push(requireId(options.propertyId, 'Property'))
  }
  if (options.utilityType) {
    where.push('b.utility_type = ?')
    bind.push(requireEnum(options.utilityType, UTILITY_TYPES, 'Utility type'))
  }
  if (options.startDate) {
    where.push('p.payment_date >= ?')
    bind.push(requireDate(options.startDate, 'Start date'))
  }
  if (options.endDate) {
    where.push('p.payment_date <= ?')
    bind.push(requireDate(options.endDate, 'End date'))
  }
  if (search) {
    const term = search.toLowerCase()
    where.push(`(INSTR(LOWER(b.reference_number), ?) > 0 OR INSTR(LOWER(COALESCE(b.supplier_name, '')), ?) > 0 OR INSTR(LOWER(COALESCE(c.full_name, '')), ?) > 0 OR INSTR(LOWER(pr.name), ?) > 0)`)
    bind.push(term, term, term, term)
  }

  const from = `FROM utility_payments p
    JOIN utility_bills b ON b.id = p.bill_id AND b.profile = p.profile
    JOIN properties pr ON pr.id = b.property_id AND pr.profile = b.profile
    LEFT JOIN customers c ON c.id = b.customer_id AND c.profile = b.profile
    LEFT JOIN accounts a ON a.id = p.account_id AND a.profile = p.profile`
  const whereSql = `WHERE ${where.join(' AND ')}`
  const total = toNumber(db.selectValue(`SELECT COUNT(*) ${from} ${whereSql}`, bind))
  const rows = db.selectObjects(`SELECT p.id, p.bill_id, p.bill_kind, p.amount_paise, p.payment_date,
    p.account_id, a.name AS account_name, p.method, p.reference, p.notes, p.transaction_id, p.created_at,
    b.reference_number, b.supplier_name, c.full_name AS customer_name, pr.name AS property_name
    ${from} ${whereSql} ORDER BY p.payment_date DESC, p.created_at DESC LIMIT ? OFFSET ?`, [...bind, limit, offset])
  return { items: rows.map(mapPayment), total, limit, offset }
}

export function addUtilityPayment(db: Database, billId: string, input: UtilityPaymentInput): UtilityBill {
  const id = requireId(billId, 'Bill ID')
  const amountPaise = requireNonNegativeInteger(input.amountPaise, 'Payment amount')
  const paymentDate = requireDate(input.paymentDate, 'Payment date')
  const accountId = optionalId(input.accountId, 'Account')
  const method = optionalText(input.method, 'Method', 80)
  const reference = optionalText(input.reference, 'Reference', 120)
  const notes = optionalText(input.notes, 'Notes', 2000)

  if (amountPaise <= 0) throw new DbValidationError('Payment amount must be greater than zero.')

  return db.transaction('IMMEDIATE', () => {
    const profile = getDatabaseProfile()
    const bill = getUtilityBill(db, id)
    if (bill.status === 'void') throw new DbConflictError('Cannot record a payment for a void bill.')
    if (bill.status === 'draft') throw new DbValidationError('Issue the bill before recording a payment.')

    const outstanding = bill.totalPaise - bill.amountPaidPaise
    if (amountPaise > outstanding) throw new DbValidationError('Payment amount cannot exceed the outstanding amount.')
    if (accountId) assertAccountExists(db, accountId, profile)

    const paymentId = newId()
    const timestamp = nowIso()
    const accountRow = accountId
      ? db.selectObject('SELECT name FROM accounts WHERE id = ? AND profile = ?', [accountId, profile])
      : undefined
    const accountName = accountRow ? rowText(accountRow, 'name') || 'cash' : 'cash'
    const partyName = bill.billKind === 'supplier'
      ? bill.supplierName ?? 'Utility supplier'
      : bill.customerName ?? 'Tenant'
    const transaction = createTransaction(db, {
      kind: bill.billKind === 'supplier' ? 'expense' : 'income',
      category: 'utilities',
      account: accountName,
      amountPaise,
      transactionDate: paymentDate,
      paymentMethod: method ?? 'cash',
      contactId: bill.customerId,
      propertyId: bill.propertyId,
      description: `${bill.referenceNumber} · ${partyName}`,
      notes: notes ?? reference,
    })
    db.exec({
      sql: `INSERT INTO utility_payments (
        id, profile, bill_id, bill_kind, amount_paise, payment_date, account_id,
        method, reference, notes, transaction_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      bind: [paymentId, profile, id, bill.billKind, amountPaise, paymentDate, accountId, method, reference, notes, transaction.id, timestamp],
    })

    const paidPaise = bill.amountPaidPaise + amountPaise
    const status: UtilityBillStatus = paidPaise >= bill.totalPaise ? 'paid' : 'partial'
    db.exec({
      sql: 'UPDATE utility_bills SET amount_paid_paise = ?, status = ?, updated_at = ? WHERE id = ? AND profile = ?',
      bind: [paidPaise, status, timestamp, id, profile],
    })
    writeAuditLog(db, 'payment', 'utility_payment', paymentId, { billId: id })
    return getUtilityBill(db, id)
  })
}

export function getUtilityOverview(
  db: Database,
  options: { startDate?: string | null; endDate?: string | null; propertyId?: string | null; utilityType?: UtilityType | null; billKind?: UtilityBillKind | null } = {},
): UtilityOverview {
  const profile = getDatabaseProfile()
  const billWhere: string[] = ['profile = ?', "status <> 'void'"]
  const billBind: SqlValue[] = [profile]

  if (options.startDate) {
    billWhere.push('bill_date >= ?')
    billBind.push(options.startDate)
  }
  if (options.endDate) {
    billWhere.push('bill_date <= ?')
    billBind.push(options.endDate)
  }
  if (options.propertyId) {
    billWhere.push('property_id = ?')
    billBind.push(options.propertyId)
  }
  if (options.utilityType) {
    billWhere.push('utility_type = ?')
    billBind.push(options.utilityType)
  }
  if (options.billKind) {
    billWhere.push('bill_kind = ?')
    billBind.push(options.billKind)
  }

  const whereSql = `WHERE ${billWhere.join(' AND ')}`
  const rows = db.selectObjects(`SELECT bill_kind, COUNT(*) AS row_count,
    COALESCE(SUM(total_paise), 0) AS total_paise, COALESCE(SUM(amount_paid_paise), 0) AS paid_paise,
    COALESCE(SUM(total_paise - amount_paid_paise), 0) AS outstanding_paise,
    COALESCE(SUM(consumption), 0) AS consumption
    FROM utility_bills ${whereSql} GROUP BY bill_kind`, billBind) as Array<Record<string, SqlValue>>
  const byKind = new Map(rows.map((row) => [rowText(row, 'bill_kind'), row]))
  const supplier = byKind.get('supplier')
  const tenant = byKind.get('tenant')

  const meterWhere = ['profile = ?', "status = 'active'"]
  const meterBind: SqlValue[] = [profile]
  if (options.propertyId) {
    meterWhere.push('property_id = ?')
    meterBind.push(options.propertyId)
  }
  if (options.utilityType) {
    meterWhere.push('utility_type = ?')
    meterBind.push(options.utilityType)
  }
  const activeMeters = toNumber(db.selectValue(`SELECT COUNT(*) FROM utility_meters WHERE ${meterWhere.join(' AND ')}`, meterBind))

  const typeRows = db.selectObjects(`SELECT utility_type, COALESCE(SUM(consumption), 0) AS total,
    COALESCE(MAX(unit), 'unit') AS unit FROM utility_bills ${whereSql} GROUP BY utility_type`, billBind) as Array<Record<string, SqlValue>>

  return {
    activeMeters,
    totalConsumption: (supplier ? rowNumber(supplier, 'consumption') : 0) + (tenant ? rowNumber(tenant, 'consumption') : 0),
    supplierBillsCount: supplier ? rowNumber(supplier, 'row_count') : 0,
    supplierBillsTotalPaise: supplier ? rowNumber(supplier, 'total_paise') : 0,
    supplierPaidPaise: supplier ? rowNumber(supplier, 'paid_paise') : 0,
    supplierOutstandingPaise: supplier ? rowNumber(supplier, 'outstanding_paise') : 0,
    tenantBillsCount: tenant ? rowNumber(tenant, 'row_count') : 0,
    tenantBillsTotalPaise: tenant ? rowNumber(tenant, 'total_paise') : 0,
    tenantCollectedPaise: tenant ? rowNumber(tenant, 'paid_paise') : 0,
    tenantOutstandingPaise: tenant ? rowNumber(tenant, 'outstanding_paise') : 0,
    recentReadings: listUtilityReadings(db, {
      limit: 5,
      offset: 0,
      propertyId: options.propertyId ?? undefined,
      utilityType: options.utilityType ?? undefined,
      startDate: options.startDate ?? undefined,
      endDate: options.endDate ?? undefined,
      sortBy: 'readingDate',
      sortDirection: 'desc',
    }).items,
    recentBills: listUtilityBills(db, {
      limit: 5,
      offset: 0,
      propertyId: options.propertyId ?? undefined,
      utilityType: options.utilityType ?? undefined,
      billKind: options.billKind ?? undefined,
      startDate: options.startDate ?? undefined,
      endDate: options.endDate ?? undefined,
      sortBy: 'billDate',
      sortDirection: 'desc',
    }).items,
    recentPayments: listUtilityPayments(db, {
      limit: 5,
      offset: 0,
      propertyId: options.propertyId ?? undefined,
      utilityType: options.utilityType ?? undefined,
      billKind: options.billKind ?? undefined,
      startDate: options.startDate ?? undefined,
      endDate: options.endDate ?? undefined,
    }).items,
    consumptionByType: typeRows.map((row) => ({
      utilityType: rowText(row, 'utility_type') as UtilityType,
      totalConsumption: rowNumber(row, 'total'),
      unit: rowText(row, 'unit') || 'unit',
    })),
  }
}
