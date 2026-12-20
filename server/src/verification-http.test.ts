import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'

import { setPublicReceiptVerificationEnabled } from './admin.ts'
import { createPaynoteServer } from './index.ts'
import { createVerificationToken } from './verification-token.ts'

interface Fixture {
  db: DatabaseSync
  baseUrl: string
}

async function withServer(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), 'paynote-verify-http-'))
  const created = createPaynoteServer({ dbPath: join(directory, 'test.sqlite') })
  const server: Server = created.server

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')

  try {
    await run({ db: created.db, baseUrl: `http://127.0.0.1:${address.port}` })
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
    created.db.close()
    rmSync(directory, { recursive: true, force: true })
  }
}

function insertReceipt(
  db: DatabaseSync,
  id: string,
  token: string,
  publiclyVisible: number,
  status = 'issued',
  receiptNumber = 'R-100',
): void {
  db.prepare(
    `INSERT INTO receipts
      (id, workspace_id, profile, receipt_number, receipt_type, receipt_date,
       amount_paise, payment_method, reference_number, status,
       verification_token, publicly_visible, created_at, updated_at)
     VALUES (?, 'default', 'business', ?, 'rent.received', '2026-12-01',
             250000, 'bank_transfer', 'PRIVATE-REF', ?, ?, ?, '2026-12-01', '2026-12-01')`,
  ).run(id, receiptNumber, status, token, publiclyVisible)

  db.prepare(
    `INSERT OR IGNORE INTO settings (workspace_id, profile, key, value, updated_at)
     VALUES ('default', 'business', 'receipt.currency', 'USD', '2026-12-01')`,
  ).run()
}

describe('public verification HTTP endpoints', () => {
  it('returns nested config with privacy headers', async () => {
    const previous = process.env.PAYNOTE_PUBLIC_APP_URL
    process.env.PAYNOTE_PUBLIC_APP_URL = 'https://pay.example/app'

    try {
      await withServer(async ({ db, baseUrl }) => {
        setPublicReceiptVerificationEnabled(db, true)
        const res = await fetch(`${baseUrl}/api/verify/config`)

        assert.equal(res.status, 200)
        assert.equal(res.headers.get('cache-control'), 'no-store')
        assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
        assert.deepEqual(await res.json(), {
          ok: true,
          mode: 'selfhosted',
          config: {
            verificationEnabled: true,
            publicAppUrl: 'https://pay.example/app/',
          },
        })
      })
    } finally {
      if (previous === undefined) delete process.env.PAYNOTE_PUBLIC_APP_URL
      else process.env.PAYNOTE_PUBLIC_APP_URL = previous
    }
  })

  it('returns a nested allowlisted receipt without authentication', async () => {
    await withServer(async ({ db, baseUrl }) => {
      const token = createVerificationToken()
      setPublicReceiptVerificationEnabled(db, true)
      insertReceipt(db, 'receipt-1', token, 1)

      const res = await fetch(
        `${baseUrl}/api/verify/receipt?token=${encodeURIComponent(token)}`,
      )
      const body = (await res.json()) as Record<string, any>

      assert.equal(res.status, 200)
      assert.equal(res.headers.get('cache-control'), 'no-store')
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
      assert.equal(body.ok, true)
      assert.equal(body.status, 'verified')
      assert.ok(body.receipt && typeof body.receipt === 'object')
      assert.equal(body.receipt.receiptNumber, 'R-100')
      assert.equal(body.receipt.currency, 'USD')
      assert.equal(body.receipt.selfHosted, true)
      assert.equal('status' in body.receipt, false)
      assert.equal(JSON.stringify(body).includes('PRIVATE-REF'), false)
    })
  })

  it('uses the same not_found response for unknown, hidden, and draft receipts', async () => {
    await withServer(async ({ db, baseUrl }) => {
      setPublicReceiptVerificationEnabled(db, true)
      const unknown = createVerificationToken()
      const hidden = createVerificationToken()
      const draft = createVerificationToken()
      insertReceipt(db, 'receipt-hidden', hidden, 0, 'issued', 'R-HIDDEN')
      insertReceipt(db, 'receipt-draft', draft, 1, 'draft', 'R-DRAFT')

      for (const token of [unknown, hidden, draft]) {
        const res = await fetch(
          `${baseUrl}/api/verify/receipt?token=${encodeURIComponent(token)}`,
        )
        assert.equal(res.status, 404)
        assert.deepEqual(await res.json(), { ok: false, status: 'not_found' })
      }
    })
  })

  it('rate-limits excessive verification attempts', async () => {
    const previous = process.env.PAYNOTE_TRUST_PROXY
    process.env.PAYNOTE_TRUST_PROXY = '1'

    try {
      await withServer(async ({ baseUrl }) => {
        const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`
        let lastStatus = 0

        for (let index = 0; index < 61; index += 1) {
          const res = await fetch(
            `${baseUrl}/api/verify/receipt?token=${createVerificationToken()}`,
            { headers: { 'x-forwarded-for': ip } },
          )
          lastStatus = res.status
          if (res.status === 429) break
        }

        assert.equal(lastStatus, 429)
      })
    } finally {
      if (previous === undefined) delete process.env.PAYNOTE_TRUST_PROXY
      else process.env.PAYNOTE_TRUST_PROXY = previous
    }
  })
})
