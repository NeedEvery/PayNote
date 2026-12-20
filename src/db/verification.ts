import type { Database } from '@sqlite.org/sqlite-wasm'

import { createVerificationToken } from '../domain/verification.ts'

export function backfillVerificationTokens(db: Database): void {
  const rows = db.selectObjects(
    'SELECT id FROM receipts WHERE verification_token IS NULL',
  )
  if (rows.length === 0) return

  db.transaction('IMMEDIATE', () => {
    for (const row of rows) {
      const id = typeof row.id === 'string' ? row.id : ''
      if (!id) continue
      db.exec(
        'UPDATE receipts SET verification_token = ? WHERE id = ? AND verification_token IS NULL',
        { bind: [createVerificationToken(), id] },
      )
    }
  })
}
