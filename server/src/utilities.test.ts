import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

import { createSession, createUser } from './auth.ts'
import { openServerDb } from './db.ts'
import { createPaynoteHandler } from './index.ts'
import { ServerStore, type StoreContext } from './store.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paynote-utilities-'))
const dbPath = path.join(dir, 'test.sqlite')
const opened = openServerDb(dbPath)
const store = new ServerStore(opened.db, dbPath)
const ctx: StoreContext = { userId: 'user-a', profile: 'business' }
const other: StoreContext = { userId: 'user-b', profile: 'business' }

after(() => {
  opened.db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

function createProperty(name: string) {
  return store.createProperty(ctx, { name, propertyType: 'house' }) as any
}

function createCustomer(name: string) {
  return store.createCustomer(ctx, { fullName: name }) as any
}

function createMeter(propertyId: string, name: string) {
  return store.createUtilityMeter(ctx, {
    name,
    meterNumber: `M-${name}`,
    utilityType: 'electricity',
    meterType: 'individual',
    propertyId,
    unit: 'kWh',
    initialReading: 100,
    status: 'active',
  }) as any
}

test('current schema has all utility tables and workspace/profile columns', () => {
  const version = Number((opened.db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as any)?.v ?? 0)
  assert.ok(version >= 10)
  const tables = new Set(
    (opened.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as any[]).map((row) => row.name),
  )
  for (const table of ['utility_meters', 'utility_readings', 'utility_bills', 'utility_payments', 'utility_sequences']) {
    assert.ok(tables.has(table), `missing table ${table}`)
  }
  for (const table of ['utility_meters', 'utility_readings', 'utility_bills', 'utility_payments']) {
    const columns = (opened.db.prepare(`PRAGMA table_info(${table})`).all() as any[]).map((row) => row.name)
    assert.ok(columns.includes('workspace_id') && columns.includes('profile'), `${table} scoping columns`)
  }
  const billColumns = (opened.db.prepare('PRAGMA table_info(utility_bills)').all() as any[]).map((row) => row.name)
  for (const column of ['bill_kind', 'reference_number', 'supplier_name', 'customer_id', 'total_paise', 'amount_paid_paise', 'status']) {
    assert.ok(billColumns.includes(column), `missing bill column ${column}`)
  }
})

test('meters return camelCase shapes, honor filters, and isolate workspaces', () => {
  const property = createProperty('Meter Property')
  const customer = createCustomer('Meter Tenant')
  const meter = store.createUtilityMeter(ctx, {
    name: 'Main Electric',
    meterNumber: 'E-1',
    utilityType: 'electricity',
    customUtilityLabel: null,
    meterType: 'main',
    propertyId: property.id,
    assignedCustomerId: customer.id,
    unit: 'kWh',
    initialReading: 50,
    installationDate: '2026-01-01',
    defaultUnitRatePaise: 1500,
    status: 'active',
    notes: 'note',
  }) as any
  assert.equal(meter.name, 'Main Electric')
  assert.equal(meter.propertyName, 'Meter Property')
  assert.equal(meter.assignedCustomerName, 'Meter Tenant')
  assert.equal(meter.initialReading, 50)
  assert.equal(meter.defaultUnitRatePaise, 1500)
  assert.equal(meter.status, 'active')
  assert.ok(!('meter_number' in meter))
  assert.ok(!('property_id' in meter))
  assert.ok(Object.prototype.hasOwnProperty.call(meter, 'customUtilityLabel'))

  const listed = store.listUtilityMeters(ctx, { search: 'E-1', propertyId: property.id, status: 'active' }) as any
  assert.equal(listed.total, 1)
  assert.equal(listed.items[0].id, meter.id)
  assert.equal(listed.limit, 50)
  assert.equal(listed.offset, 0)

  const detail = store.getUtilityMeterDetail(ctx, meter.id) as any
  assert.equal(detail.id, meter.id)
  assert.deepEqual(detail.readings, [])

  assert.throws(() => store.getUtilityMeter(other, meter.id), /not found/)
  assert.equal((store.listUtilityMeters(other) as any).total, 0)

  const updated = store.updateUtilityMeter(ctx, meter.id, { ...meter, name: 'Renamed Meter', status: 'archived' }) as any
  assert.equal(updated.name, 'Renamed Meter')
  assert.equal(updated.status, 'archived')
  assert.equal((store.listUtilityMeters(ctx, { status: 'active' }) as any).total, 0)
})

test('meter deletion is blocked when readings or bills exist', () => {
  const property = createProperty('Delete Property')
  const empty = createMeter(property.id, 'Empty Meter')
  assert.equal(store.deleteUtilityMeter(ctx, empty.id), null)
  assert.throws(() => store.getUtilityMeter(ctx, empty.id), /not found/)

  const used = createMeter(property.id, 'Used Meter')
  store.createUtilityReading(ctx, { meterId: used.id, readingDate: '2026-02-01', currentReading: 200 })
  assert.throws(() => store.deleteUtilityMeter(ctx, used.id), /history/)
})

test('readings compute consumption, recalculate history, and block negative use', () => {
  const property = createProperty('Reading Property')
  const meter = createMeter(property.id, 'Reading Meter')
  const first = store.createUtilityReading(ctx, { meterId: meter.id, readingDate: '2026-03-01', currentReading: 150 }) as any
  assert.equal(first.previousReading, 100)
  assert.equal(first.currentReading, 150)
  assert.equal(first.consumption, 50)
  assert.equal(first.propertyName, 'Reading Property')
  assert.equal(first.meterName, 'Reading Meter')
  assert.ok(!('reading_date' in first))
  assert.throws(
    () => store.createUtilityReading(ctx, { meterId: meter.id, readingDate: '2026-03-01', currentReading: 160 }),
    /already exists for this date/,
  )

  const second = store.createUtilityReading(ctx, { meterId: meter.id, readingDate: '2026-03-02', currentReading: 220 }) as any
  assert.equal(second.previousReading, 150)
  assert.equal(second.consumption, 70)
  assert.throws(
    () => store.createUtilityReading(ctx, { meterId: meter.id, readingDate: '2026-02-28', currentReading: 10 }),
    /Current reading cannot be less/,
  )

  const edited = store.updateUtilityReading(ctx, first.id, {
    meterId: meter.id,
    readingDate: '2026-03-01',
    currentReading: 130,
  }) as any
  assert.equal(edited.consumption, 30)
  const recalculated = store.getUtilityReading(ctx, second.id) as any
  assert.equal(recalculated.previousReading, 130)
  assert.equal(recalculated.consumption, 90)

  const list = store.listUtilityReadings(ctx, { meterId: meter.id, startDate: '2026-03-01', endDate: '2026-03-31' }) as any
  assert.equal(list.total, 2)
  assert.equal(list.items[0].id, second.id)
})

test('supplier and tenant bills use correct references, inputs, and calculations', () => {
  const property = createProperty('Billing Property')
  const meter = createMeter(property.id, 'Billing Meter')
  const supplier = store.createUtilityBill(ctx, {
    billKind: 'supplier',
    supplierName: 'City Power',
    propertyId: property.id,
    meterId: meter.id,
    utilityType: 'electricity',
    billDate: '2026-04-05',
    previousReading: 100,
    currentReading: 180,
    unit: 'kWh',
    totalPaise: 99900,
    status: 'issued',
  }) as any
  assert.match(supplier.referenceNumber, /^SUP-202604-\d{4}$/)
  assert.equal(supplier.supplierName, 'City Power')
  assert.equal(supplier.customerId, null)
  assert.equal(supplier.consumption, 80)
  assert.equal(supplier.totalPaise, 99900)
  assert.equal(supplier.outstandingPaise, 99900)
  assert.equal(supplier.status, 'issued')
  assert.equal(supplier.propertyName, 'Billing Property')
  assert.equal(supplier.meterName, 'Billing Meter')
  assert.ok(!('bill_kind' in supplier))

  assert.throws(
    () => store.createUtilityBill(ctx, {
      billKind: 'tenant',
      propertyId: property.id,
      utilityType: 'electricity',
      billDate: '2026-04-05',
      unitRatePaise: 2500,
      status: 'issued',
    }),
    /Tenant.*required/,
  )
  assert.throws(
    () => store.createUtilityBill(ctx, {
      billKind: 'supplier',
      propertyId: property.id,
      utilityType: 'electricity',
      billDate: '2026-04-05',
    }),
    /Supplier name.*required/,
  )
  assert.throws(
    () => store.createUtilityBill(ctx, {
      billKind: 'supplier',
      supplierName: 'Bad Reading',
      propertyId: property.id,
      utilityType: 'electricity',
      billDate: '2026-04-05',
      previousReading: 200,
      currentReading: 100,
    }),
    /Current reading cannot be less/,
  )

  const customer = createCustomer('Bill Tenant')
  const tenant = store.createUtilityBill(ctx, {
    billKind: 'tenant',
    customerId: customer.id,
    propertyId: property.id,
    utilityType: 'electricity',
    billDate: '2026-04-06',
    previousReading: 180,
    currentReading: 220,
    unitRatePaise: 2500,
    fixedChargesPaise: 1000,
    status: 'issued',
  }) as any
  assert.match(tenant.referenceNumber, /^TEN-202604-\d{4}$/)
  assert.equal(tenant.customerName, 'Bill Tenant')
  assert.equal(tenant.consumption, 40)
  assert.equal(tenant.totalPaise, 101000)
  assert.equal(tenant.supplierName, null)

  const filtered = store.listUtilityBills(ctx, { billKind: 'tenant', status: 'issued' }) as any
  assert.equal(filtered.total, 1)
  assert.equal(filtered.items[0].id, tenant.id)
  const detail = store.getUtilityBillDetail(ctx, tenant.id) as any
  assert.deepEqual(detail.payments, [])
})

test('payments enforce outstanding limits and lock paid/void bills from editing', () => {
  const property = createProperty('Payment Property')
  const draft = store.createUtilityBill(ctx, {
    billKind: 'supplier',
    supplierName: 'Draft Supplier',
    propertyId: property.id,
    utilityType: 'water',
    billDate: '2026-05-01',
    totalPaise: 10000,
  }) as any
  assert.throws(
    () => store.addUtilityPayment(ctx, draft.id, { amountPaise: 100, paymentDate: '2026-05-02' }),
    /Issue the bill/,
  )

  const bill = store.createUtilityBill(ctx, {
    billKind: 'supplier',
    supplierName: 'Payment Supplier',
    propertyId: property.id,
    utilityType: 'water',
    billDate: '2026-05-01',
    totalPaise: 10000,
    status: 'issued',
  }) as any
  assert.throws(
    () => store.addUtilityPayment(ctx, bill.id, { amountPaise: 10001, paymentDate: '2026-05-02' }),
    /outstanding amount/,
  )
  const partial = store.addUtilityPayment(ctx, bill.id, {
    amountPaise: 4000,
    paymentDate: '2026-05-02',
    method: 'bank',
    reference: 'TXN-1',
  }) as any
  assert.equal(partial.amountPaidPaise, 4000)
  assert.equal(partial.outstandingPaise, 6000)
  assert.equal(partial.status, 'partial')
  const linked = opened.db.prepare(
    'SELECT transaction_id FROM utility_payments WHERE workspace_id=? AND profile=? AND bill_id=? AND amount_paise=?',
  ).get(ctx.userId, ctx.profile, bill.id, 4000) as any
  assert.ok(linked?.transaction_id)
  const transaction = opened.db.prepare(
    'SELECT kind, category, amount_paise, description FROM transactions WHERE id=?',
  ).get(linked.transaction_id) as any
  assert.equal(transaction.kind, 'expense')
  assert.equal(transaction.category, 'utilities')
  assert.equal(transaction.amount_paise, 4000)
  assert.equal(transaction.description, `${bill.referenceNumber} · Payment Supplier`)
  assert.throws(() => store.updateUtilityBill(ctx, bill.id, { ...bill, totalPaise: 3000 }), /less than the amount already paid/)

  const paid = store.addUtilityPayment(ctx, bill.id, { amountPaise: 6000, paymentDate: '2026-05-03' }) as any
  assert.equal(paid.status, 'paid')
  assert.equal(paid.outstandingPaise, 0)
  assert.throws(() => store.updateUtilityBill(ctx, bill.id, { ...bill }), /Paid or void bills cannot be edited/)
  assert.throws(() => store.deleteUtilityBill(ctx, bill.id), /payments/)

  const payments = store.listUtilityPayments(ctx, { billKind: 'supplier', startDate: '2026-05-01' }) as any
  assert.equal(payments.total, 2)
  assert.equal(payments.items[0].partyName, 'Payment Supplier')
  assert.equal(payments.items[0].billKind, 'supplier')
  assert.equal(payments.items[0].referenceNumber, bill.referenceNumber)
  assert.ok(!('payment_date' in payments.items[0]))

  const withDetail = store.getUtilityBillDetail(ctx, bill.id) as any
  assert.equal(withDetail.payments.length, 2)
  assert.equal(withDetail.payments[0].amountPaise, 4000)
})

test('overview returns real aggregates and camelCase sections', () => {
  const overview = store.getUtilityOverview(ctx) as any
  assert.equal(typeof overview.activeMeters, 'number')
  assert.equal(typeof overview.totalConsumption, 'number')
  assert.equal(typeof overview.supplierBillsCount, 'number')
  assert.equal(typeof overview.supplierBillsTotalPaise, 'number')
  assert.equal(typeof overview.supplierPaidPaise, 'number')
  assert.equal(typeof overview.supplierOutstandingPaise, 'number')
  assert.equal(typeof overview.tenantBillsCount, 'number')
  assert.equal(typeof overview.tenantBillsTotalPaise, 'number')
  assert.equal(typeof overview.tenantCollectedPaise, 'number')
  assert.equal(typeof overview.tenantOutstandingPaise, 'number')
  assert.ok(Array.isArray(overview.recentReadings))
  assert.ok(Array.isArray(overview.recentBills))
  assert.ok(Array.isArray(overview.recentPayments))
  assert.ok(Array.isArray(overview.consumptionByType))
  assert.ok(overview.supplierBillsCount >= 2)
  assert.ok(overview.tenantBillsCount >= 1)
  assert.ok(overview.totalConsumption >= 180)
  assert.ok(overview.consumptionByType.some((row: any) => row.utilityType === 'electricity' && row.unit === 'kWh'))
  assert.ok(!('total_consumption' in overview))

  const tenantOnly = store.getUtilityOverview(ctx, { billKind: 'tenant' }) as any
  assert.equal(tenantOnly.supplierBillsCount, 0)
  assert.ok(tenantOnly.tenantBillsCount >= 1)
})

test('/api/db dispatches utility methods with StoreContext', async () => {
  const httpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paynote-utilities-http-'))
  const httpDbPath = path.join(httpDir, 'http.sqlite')
  const opened = openServerDb(httpDbPath)
  const user = createUser(opened.db, {
    email: `util-${path.basename(httpDir)}@example.test`,
    password: 'Utilities!234',
  })
  const session = createSession(opened.db, user.id)
  opened.db.close()

  const api = createPaynoteHandler({ dbPath: httpDbPath })
  const server = createServer(api.handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  const url = `http://127.0.0.1:${address.port}/api/db`

  async function dbRequest(method: string, params: any = {}) {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        connection: 'close',
        cookie: `paynote_session=${session.token}`,
      },
      body: JSON.stringify({ method, params, profile: 'business' }),
    })
    const text = await response.text()
    assert.equal(response.status, 200, text)
    const body = JSON.parse(text) as any
    assert.equal(body.ok, true, text)
    return body.result
  }

  try {
    const property = await dbRequest('properties.create', { name: 'HTTP Property', propertyType: 'house' })
    const created = await dbRequest('utilities.meters.create', {
      name: 'HTTP Meter',
      utilityType: 'water',
      meterType: 'individual',
      propertyId: property.id,
      unit: 'm³',
    })
    assert.equal(created.name, 'HTTP Meter')
    assert.equal(created.utilityType, 'water')
    assert.ok(!('utility_type' in created))

    const listed = await dbRequest('utilities.meters.list', { search: 'HTTP' })
    assert.equal(listed.total, 1)
    assert.equal(listed.items[0].name, 'HTTP Meter')

    const overview = await dbRequest('utilities.overview')
    assert.equal(overview.activeMeters, 1)
    assert.ok(!('active_meters' in overview))
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    api.db.close()
    fs.rmSync(httpDir, { recursive: true, force: true })
  }
})
