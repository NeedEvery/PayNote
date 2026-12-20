import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'

import { openServerDb } from './db.ts'
import { setPublicReceiptVerificationEnabled } from './admin.ts'
import { createVerificationToken } from './verification-token.ts'
import { verifyReceiptToken } from './verification.ts'

function withDb(run: (db: DatabaseSync) => void): void {
  const directory = mkdtempSync(join(tmpdir(), 'paynote-verify-'))
  const { db } = openServerDb(join(directory, 'test.sqlite'))

  try {
    run(db)
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
}

function insertReceipt(
  db: DatabaseSync,
  token: string,
  publiclyVisible: number,
  status = 'issued',
): void {
  db.prepare(
    `INSERT INTO receipts
      (id, workspace_id, profile, receipt_number, receipt_type, receipt_date,
       amount_paise, payment_method, reference_number, status,
       verification_token, publicly_visible, created_at, updated_at)
     VALUES (?, 'default', 'business', 'R-100', 'rent.received', '2026-12-01',
             250000, 'bank_transfer', 'PRIVATE-REF', ?, ?, ?, '2026-12-01', '2026-12-01')`,
  ).run('receipt-1', status, token, publiclyVisible)

  db.prepare(
    `INSERT INTO settings (workspace_id, profile, key, value, updated_at)
     VALUES ('default', 'business', 'receipt.currency', 'USD', '2026-12-01')`,
  ).run()
}

describe('public receipt verification', () => {
  it('stays disabled until the admin enables it and the receipt opts in', () => {
    withDb((db) => {
      const token = createVerificationToken()
      insertReceipt(db, token, 0)

      assert.deepEqual(verifyReceiptToken(db, token), { status: 'not_found' })

      setPublicReceiptVerificationEnabled(db, true)
      assert.deepEqual(verifyReceiptToken(db, token), { status: 'not_found' })

      db.prepare('UPDATE receipts SET publicly_visible = 1 WHERE id = ?').run('receipt-1')
      const result = verifyReceiptToken(db, token)
      assert.equal(result.status, 'verified')
      assert.equal(JSON.stringify(result).includes('PRIVATE-REF'), false)
    })
  })

  it('returns cancelled status and safe display fields', () => {
    withDb((db) => {
      const token = createVerificationToken()
      setPublicReceiptVerificationEnabled(db, true)
      insertReceipt(db, token, 1, 'cancelled')

      assert.deepEqual(verifyReceiptToken(db, token), {
        status: 'cancelled',
        receiptNumber: 'R-100',
        transactionType: 'rent.received',
        amountPaise: 250000,
        currency: 'USD',
        paymentStatus: 'Unpaid',
        paymentPeriod: null,
        issueDate: '2026-12-01',
        selfHosted: true,
      })
    })
  })

  it('does not expose draft receipts', () => {
    withDb((db) => {
      const token = createVerificationToken()
      setPublicReceiptVerificationEnabled(db, true)
      insertReceipt(db, token, 1, 'draft')

      assert.deepEqual(verifyReceiptToken(db, token), { status: 'not_found' })
    })
  })
})
