import type { Database, SqlValue } from '@sqlite.org/sqlite-wasm'

import { getDatabaseProfile } from './context.ts'
import { getCustomer } from './customers.ts'
import { getProperty } from './properties.ts'
import { listReceipts } from './receipts.ts'
import { rowNumber, rowText, toNumber } from './rows.ts'
import type {
  CustomerDetail,
  PropertyCustomerSummary,
  PropertyDetail,
} from './types.ts'

const RECENT_RECEIPT_LIMIT = 5

export function getCustomerDetail(db: Database, id: string): CustomerDetail {
  const customer = getCustomer(db, id)
  const profile = getDatabaseProfile()
  const summary =
    db.selectObject(
      `SELECT COUNT(*) AS receipt_count,
              COALESCE(SUM(amount_paise), 0) AS total_paise
       FROM receipts
       WHERE customer_id = ? AND profile = ?`,
      [customer.id, profile],
    ) ?? {}
  const payments =
    db.selectObject(
      `SELECT
        COALESCE(SUM(CASE WHEN r.direction = 'received' THEN rp.amount_paise ELSE 0 END), 0) AS received_paise,
        COALESCE(SUM(CASE WHEN r.direction = 'paid' THEN rp.amount_paise ELSE 0 END), 0) AS paid_paise
       FROM receipt_payments rp
       JOIN receipts r ON r.id = rp.receipt_id AND r.profile = rp.profile
       WHERE r.customer_id = ? AND r.profile = ? AND r.status != 'cancelled'`,
      [customer.id, profile],
    ) ?? {}
  const outstanding =
    db.selectObject(
      `SELECT
        COALESCE(SUM(CASE WHEN r.direction = 'received'
          AND COALESCE(paid.paid_paise, 0) < r.amount_paise
          THEN r.amount_paise - COALESCE(paid.paid_paise, 0) ELSE 0 END), 0) AS receivable_paise,
        COALESCE(SUM(CASE WHEN r.direction = 'paid'
          AND COALESCE(paid.paid_paise, 0) < r.amount_paise
          THEN r.amount_paise - COALESCE(paid.paid_paise, 0) ELSE 0 END), 0) AS payable_paise
       FROM receipts r
       LEFT JOIN (
         SELECT receipt_id, profile, SUM(amount_paise) AS paid_paise
         FROM receipt_payments
         GROUP BY receipt_id, profile
       ) paid ON paid.receipt_id = r.id AND paid.profile = r.profile
       WHERE r.customer_id = ? AND r.profile = ? AND r.status IN ('issued', 'partial')`,
      [customer.id, profile],
    ) ?? {}
  const recent = listReceipts(db, {
    customerId: customer.id,
    limit: RECENT_RECEIPT_LIMIT,
    offset: 0,
  })

  return {
    customer,
    receiptCount: rowNumber(summary, 'receipt_count'),
    totalPaise: rowNumber(summary, 'total_paise'),
    receivedPaise: rowNumber(payments, 'received_paise'),
    paidPaise: rowNumber(payments, 'paid_paise'),
    receivablePaise: rowNumber(outstanding, 'receivable_paise'),
    payablePaise: rowNumber(outstanding, 'payable_paise'),
    recentReceipts: recent.items,
  }
}

export function getPropertyDetail(db: Database, id: string): PropertyDetail {
  const property = getProperty(db, id)
  const summary =
    db.selectObject(
      `SELECT COUNT(*) AS receipt_count,
              COALESCE(SUM(amount_paise), 0) AS total_paise
       FROM receipts
       WHERE property_id = ? AND profile = ?`,
      [property.id, getDatabaseProfile()],
    ) ?? {}
  const customers = db.selectObjects(
    `SELECT c.id AS id,
            c.full_name AS full_name,
            COUNT(r.id) AS receipt_count,
            COALESCE(SUM(r.amount_paise), 0) AS total_paise
     FROM receipts r
     JOIN customers c ON c.id = r.customer_id AND c.profile = r.profile
     WHERE r.property_id = ? AND r.profile = ?
     GROUP BY c.id, c.full_name
     ORDER BY c.full_name COLLATE NOCASE ASC`,
    [property.id, getDatabaseProfile()],
  )
  const recent = listReceipts(db, {
    propertyId: property.id,
    limit: RECENT_RECEIPT_LIMIT,
    offset: 0,
  })

  return {
    property,
    receiptCount: rowNumber(summary, 'receipt_count'),
    totalPaise: rowNumber(summary, 'total_paise'),
    customers: customers.map(mapCustomerSummary),
    recentReceipts: recent.items,
  }
}

function mapCustomerSummary(
  row: Record<string, SqlValue>,
): PropertyCustomerSummary {
  return {
    id: rowText(row, 'id'),
    fullName: rowText(row, 'full_name'),
    receiptCount: toNumber(row.receipt_count),
    totalPaise: toNumber(row.total_paise),
  }
}
