import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

import {
  authenticateUser,
  createUser,
  getUserById,
  setUserActiveProfile,
  toPublicUser,
} from './auth.ts'
import { openServerDb } from './db.ts'

describe('server active profile preference', () => {
  it('persists the account profile across sessions and exposes it to the client', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paynote-profile-'))
    const opened = openServerDb({ dataDir })
    const created = createUser(opened.db, {
      email: 'profile@example.com',
      password: 'Password1',
      name: 'Profile User',
    })
    assert.equal(created.activeProfile, 'business')

    const updated = setUserActiveProfile(opened.db, created.id, 'individual')
    assert.equal(updated.activeProfile, 'individual')
    assert.equal(toPublicUser(updated).activeProfile, 'individual')

    const authed = authenticateUser(opened.db, created.email, 'Password1')
    assert.equal(authed?.activeProfile, 'individual')
    opened.db.close()

    const reopened = openServerDb({ dataDir })
    assert.equal(getUserById(reopened.db, created.id)?.activeProfile, 'individual')
    reopened.db.close()
  })

  it('infers an existing individual workspace during the active profile migration', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paynote-profile-migrate-'))
    const opened = openServerDb({ dataDir })
    const created = createUser(opened.db, {
      email: 'legacy@example.com',
      password: 'Password1',
    })
    opened.db.prepare(
      `INSERT INTO receipts
         (id, workspace_id, profile, receipt_number, receipt_type, receipt_date, amount_paise, payment_method, created_at, updated_at)
       VALUES ('rec_profile_1', ?, 'individual', 'LEG-1', 'rent', '2026-01-02', 12300, 'cash', ?, ?)`,
    ).run(created.id, new Date().toISOString(), new Date().toISOString())
    opened.db.exec('DELETE FROM schema_migrations WHERE version = 12')
    opened.db.exec('ALTER TABLE users DROP COLUMN active_profile')
    opened.db.close()

    const reopened = openServerDb({ dataDir })
    assert.equal(getUserById(reopened.db, created.id)?.activeProfile, 'individual')
    reopened.db.close()
  })
})
