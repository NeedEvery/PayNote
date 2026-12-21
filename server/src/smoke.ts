import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openServerDb } from './db.ts'
import { ServerStore } from './store.ts'

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paynote-smoke-'))
const opened = openServerDb({ dataDir })
const p = opened.path
const store = new ServerStore(opened.db, p)
const ctx = { userId: 'smoke-user', profile: 'business' } as const
store.init(ctx)
const customer = store.createCustomer(ctx, { fullName: 'Smoke Customer', phone: '123' }) as any
const receipt = store.createReceipt(ctx, { receiptType: 'rent', customerId: customer.id, amountPaise: 5000, paymentMethod: 'cash', receiptDate: '2026-01-02' }) as any
const backup = store.exportBackup(ctx) as any
store.deleteAllData(ctx)
const restored = store.restoreBackup(ctx, backup, 'replace') as any
if (!receipt.receiptNumber || restored.receipts !== 1) {
  throw new Error('Smoke test failed')
}
opened.db.close()
fs.rmSync(dataDir, { recursive: true, force: true })
console.log('server smoke ok')
