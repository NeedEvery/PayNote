import initSqlite, {
  type Database,
  type Sqlite3Static,
} from '@sqlite.org/sqlite-wasm'
import { afterEach, beforeAll, describe, expect, it } from '@guchho/test'

import {
  createCustomer,
  deleteCustomer,
  getCustomer,
  isCustomerNameTaken,
  listCustomers,
  updateCustomer,
} from './customers.ts'
import { getCustomerDetail, getPropertyDetail } from './details.ts'
import {
  DbConflictError,
  DbNotFoundError,
  DbValidationError,
} from './errors.ts'
import { migrateDatabase } from './migrations.ts'
import {
  createProperty,
  deleteProperty,
  listProperties,
  updateProperty,
} from './properties.ts'
import {
  createReceipt,
  deleteReceipt,
  listReceipts,
  updateReceipt,
} from './receipts.ts'

let sqlite3: Sqlite3Static
let db: Database

beforeAll(async () => {
  sqlite3 = await initSqlite()
})

afterEach(() => {
  if (db) {
    db.close()
  }
})

function openDatabase() {
  db = new sqlite3.oo1.DB(':memory:', 'c')
  db.exec('PRAGMA foreign_keys = ON')
  migrateDatabase(db)
}

function captureError(action: () => unknown): unknown {
  try {
    action()
  } catch (error) {
    return error
  }

  throw new Error('Expected the action to fail.')
}

describe('customer repository', () => {
  it('creates, searches, updates, and deletes customers', () => {
    openDatabase()

    const created = createCustomer(db, {
      fullName: 'Asha Rao',
      phone: '9876543210',
      email: 'asha@example.com',
    })

    expect(created.fullName).toBe('Asha Rao')
    expect(created.email).toBe('asha@example.com')
    expect(listCustomers(db, { search: 'asha' }).total).toBe(1)
    expect(captureError(() => getCustomer(db, 'missing'))).toBeInstanceOf(
      DbNotFoundError,
    )

    const updated = updateCustomer(db, created.id, {
      fullName: 'Asha Rao',
      phone: '9000000000',
    })

    expect(updated.phone).toBe('9000000000')
    expect(updated.email).toBeNull()
    expect(
      db.selectValue(`SELECT COUNT(*) FROM audit_logs WHERE entity_type = 'customer'`),
    ).toBe(2)

    deleteCustomer(db, created.id)
    expect(listCustomers(db).total).toBe(0)
  })

  it('sorts customers by name in both directions', () => {
    openDatabase()

    createCustomer(db, { fullName: 'Zara Khan' })
    createCustomer(db, { fullName: 'Asha Rao' })

    expect(
      listCustomers(db, { sortBy: 'name', sortDirection: 'asc' }).items.map(
        (customer) => customer.fullName,
      ),
    ).toEqual(['Asha Rao', 'Zara Khan'])
    expect(
      listCustomers(db, { sortBy: 'name', sortDirection: 'desc' }).items.map(
        (customer) => customer.fullName,
      ),
    ).toEqual(['Zara Khan', 'Asha Rao'])
  })

  it('stores, filters, and validates contact types', () => {
    openDatabase()

    const supplier = createCustomer(db, {
      fullName: 'North Supplies',
      contactType: 'supplier',
    })

    expect(supplier.contactType).toBe('supplier')
    expect(listCustomers(db, { contactType: 'supplier' }).total).toBe(1)
    expect(listCustomers(db, { contactType: 'customer' }).total).toBe(0)

    const updated = updateCustomer(db, supplier.id, {
      fullName: 'North Supplies',
      contactType: 'employee',
    })

    expect(updated.contactType).toBe('employee')

    expect(
      captureError(() =>
        createCustomer(db, {
          fullName: 'Invalid Contact',
          contactType: 'landlord' as never,
        }),
      ),
    ).toBeInstanceOf(DbValidationError)
  })

  it('rejects duplicate customer names case-insensitively', () => {
    openDatabase()

    const customer = createCustomer(db, { fullName: 'Asha Rao' })

    expect(isCustomerNameTaken(db, 'asha rao')).toBe(true)
    expect(isCustomerNameTaken(db, 'ASHA RAO', customer.id)).toBe(false)
    expect(
      captureError(() => createCustomer(db, { fullName: 'Asha Rao' })),
    ).toBeInstanceOf(DbConflictError)

    const other = createCustomer(db, { fullName: 'Zara Khan' })

    expect(
      captureError(() =>
        updateCustomer(db, other.id, { fullName: 'asha rao' }),
      ),
    ).toBeInstanceOf(DbConflictError)
  })

  it('summarizes customer receipts and totals', () => {
    openDatabase()

    const customer = createCustomer(db, { fullName: 'Asha Rao' })
    const property = createProperty(db, {
      name: 'Main Shop',
      propertyType: 'shop',
    })

    createReceipt(db, {
      receiptType: 'rent',
      customerId: customer.id,
      propertyId: property.id,
      receiptDate: '2026-11-01',
      amountPaise: 125000,
      paymentMethod: 'cash',
    })
    createReceipt(db, {
      receiptType: 'deposit',
      customerId: customer.id,
      receiptDate: '2026-11-02',
      amountPaise: 500000,
      paymentMethod: 'upi',
    })

    const detail = getCustomerDetail(db, customer.id)

    expect(detail.receiptCount).toBe(2)
    expect(detail.totalPaise).toBe(625000)
    expect(detail.receivedPaise).toBe(0)
    expect(detail.paidPaise).toBe(0)
    expect(detail.receivablePaise).toBe(625000)
    expect(detail.payablePaise).toBe(0)
    expect(detail.recentReceipts).toHaveLength(2)
    expect(detail.recentReceipts[0]?.receiptDate).toBe('2026-11-02')
  })

  it('summarizes received, paid, and outstanding contact amounts', () => {
    openDatabase()

    const contact = createCustomer(db, {
      fullName: 'North Supplies',
      contactType: 'supplier',
    })

    createReceipt(db, {
      receiptType: 'rent',
      direction: 'received',
      customerId: contact.id,
      amountPaise: 100000,
      paymentMethod: 'cash',
      status: 'issued',
      initialPayment: { amountPaise: 40000 },
    })
    createReceipt(db, {
      receiptType: 'supplies',
      direction: 'paid',
      customerId: contact.id,
      amountPaise: 80000,
      paymentMethod: 'upi',
      status: 'issued',
      initialPayment: { amountPaise: 30000 },
    })
    createReceipt(db, {
      receiptType: 'refund',
      direction: 'paid',
      customerId: contact.id,
      amountPaise: 20000,
      paymentMethod: 'cash',
      status: 'cancelled',
      initialPayment: { amountPaise: 20000 },
    })

    const detail = getCustomerDetail(db, contact.id)

    expect(detail.receivedPaise).toBe(40000)
    expect(detail.paidPaise).toBe(30000)
    expect(detail.receivablePaise).toBe(60000)
    expect(detail.payablePaise).toBe(50000)
  })

  it('rejects deleting a customer that has receipts', () => {
    openDatabase()

    const customer = createCustomer(db, { fullName: 'Ravi Shah' })
    const property = createProperty(db, {
      name: 'Main Shop',
      propertyType: 'shop',
    })

    createReceipt(db, {
      receiptType: 'rent',
      customerId: customer.id,
      propertyId: property.id,
      amountPaise: 450000,
      paymentMethod: 'cash',
    })

    expect(captureError(() => deleteCustomer(db, customer.id))).toBeInstanceOf(
      DbConflictError,
    )
  })
})

describe('property repository', () => {
  it('filters properties by type and searches by address', () => {
    openDatabase()

    createProperty(db, {
      name: 'Main Shop',
      propertyType: 'shop',
      address: 'Market Road',
    })
    createProperty(db, {
      name: 'North Godown',
      propertyType: 'godown',
      propertyNumber: 'G-2',
    })

    expect(listProperties(db, { propertyType: 'shop' }).total).toBe(1)
    expect(listProperties(db, { search: 'market' }).total).toBe(1)

    const godown = listProperties(db, { propertyType: 'godown' }).items[0]

    if (!godown) {
      throw new Error('Expected the seeded godown property.')
    }

    const updated = updateProperty(db, godown.id, {
      name: 'North Godown',
      propertyType: 'godown',
      notes: 'Monsoon access only',
    })

    expect(updated.notes).toBe('Monsoon access only')
  })

  it('sorts properties by name and summarises linked customers', () => {
    openDatabase()

    const shop = createProperty(db, {
      name: 'Zara Shop',
      propertyType: 'shop',
    })
    createProperty(db, {
      name: 'Asha House',
      propertyType: 'house',
    })

    expect(
      listProperties(db, { sortBy: 'name', sortDirection: 'asc' }).items.map(
        (property) => property.name,
      ),
    ).toEqual(['Asha House', 'Zara Shop'])
    expect(
      listProperties(db, { sortBy: 'name', sortDirection: 'desc' }).items.map(
        (property) => property.name,
      ),
    ).toEqual(['Zara Shop', 'Asha House'])

    const asha = createCustomer(db, { fullName: 'Asha Rao' })
    const ravi = createCustomer(db, { fullName: 'Ravi Shah' })

    createReceipt(db, {
      receiptType: 'rent',
      customerId: asha.id,
      propertyId: shop.id,
      amountPaise: 200000,
      paymentMethod: 'cash',
    })
    createReceipt(db, {
      receiptType: 'rent',
      customerId: ravi.id,
      propertyId: shop.id,
      amountPaise: 100000,
      paymentMethod: 'upi',
    })

    const detail = getPropertyDetail(db, shop.id)

    expect(detail.receiptCount).toBe(2)
    expect(detail.totalPaise).toBe(300000)
    expect(detail.customers.map((customer) => customer.fullName)).toEqual([
      'Asha Rao',
      'Ravi Shah',
    ])
    expect(detail.customers[0]?.totalPaise).toBe(200000)
    expect(detail.recentReceipts).toHaveLength(2)
  })

  it('rejects deleting a property that has receipts', () => {
    openDatabase()

    const property = createProperty(db, {
      name: 'Main Shop',
      propertyType: 'shop',
    })

    createReceipt(db, {
      receiptType: 'rent',
      propertyId: property.id,
      amountPaise: 450000,
      paymentMethod: 'cash',
    })

    expect(captureError(() => deleteProperty(db, property.id))).toBeInstanceOf(
      DbConflictError,
    )
  })
})

describe('receipt repository', () => {
  it('generates numbers, stores details, filters, and keeps numbers on update', () => {
    openDatabase()

    const customer = createCustomer(db, { fullName: 'Asha Rao' })
    const property = createProperty(db, {
      name: 'Main Shop',
      propertyType: 'shop',
    })

    const first = createReceipt(db, {
      receiptType: 'rent',
      customerId: customer.id,
      propertyId: property.id,
      receiptDate: '2026-11-03',
      amountPaise: 125000,
      paymentMethod: 'cash',
      details: [{ fieldKey: 'Month', fieldValue: 'November' }],
    })
    const second = createReceipt(db, {
      receiptType: 'deposit',
      customerId: customer.id,
      receiptDate: '2026-11-04',
      amountPaise: 500000,
      paymentMethod: 'upi',
      referenceNumber: 'UPI-123',
    })

    expect(first.receiptNumber).toBe('REC-2026-0001')
    expect(second.receiptNumber).toBe('REC-2026-0002')
    expect(first.details).toEqual([{ fieldKey: 'Month', fieldValue: 'November' }])
    expect(listReceipts(db, { search: 'asha' }).total).toBe(2)
    expect(listReceipts(db, { receiptType: 'deposit' }).total).toBe(1)
    expect(
      listReceipts(db, { fromDate: '2026-11-04', toDate: '2026-11-04' }).total,
    ).toBe(1)

    const updated = updateReceipt(db, first.id, {
      receiptType: 'rent',
      customerId: customer.id,
      propertyId: property.id,
      receiptDate: '2026-11-05',
      amountPaise: 130000,
      paymentMethod: 'bank',
      details: [{ fieldKey: 'Month', fieldValue: 'November 2026' }],
    })

    expect(updated.receiptNumber).toBe('REC-2026-0001')
    expect(updated.details[0]?.fieldValue).toBe('November 2026')
    expect(listReceipts(db, { customerId: customer.id }).total).toBe(2)

    deleteReceipt(db, second.id)
    expect(listReceipts(db).total).toBe(1)
  })

  it('rejects invalid amounts, missing references, and missing receipts', () => {
    openDatabase()

    const customer = createCustomer(db, { fullName: 'Asha Rao' })

    expect(
      captureError(() =>
        createReceipt(db, {
          receiptType: 'rent',
          amountPaise: -1,
          paymentMethod: 'cash',
        }),
      ),
    ).toBeInstanceOf(DbValidationError)

    expect(
      captureError(() =>
        createReceipt(db, {
          receiptType: 'rent',
          customerId: 'missing',
          amountPaise: 100,
          paymentMethod: 'cash',
        }),
      ),
    ).toBeInstanceOf(DbValidationError)

    expect(
      captureError(() =>
        updateReceipt(db, 'missing', {
          receiptType: 'rent',
          customerId: customer.id,
          amountPaise: 100,
          paymentMethod: 'cash',
        }),
      ),
    ).toBeInstanceOf(DbNotFoundError)
  })
})
