import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openServerDb } from './db.ts'
import { encryptIntegrationSecret } from './integration-crypto.ts'
import {
  clearGoogleDriveConfig,
  getGoogleDriveConfigStatus,
  getStoredGoogleDriveConfig,
  resolveGoogleDriveConfig,
  saveGoogleDriveConfig,
  validateGoogleDriveConfigInput,
} from './google-drive-config.ts'

function tmpDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paynote-gdrive-'))
  return { dir, ...openServerDb(path.join(dir, 'test.sqlite')) }
}

test('status reports missing config and key', () => {
  const prev = process.env.PAYNOTE_INTEGRATION_KEY
  delete process.env.PAYNOTE_INTEGRATION_KEY
  const { db } = tmpDb()
  const status = getGoogleDriveConfigStatus(db)
  assert.equal(status.configured, false)
  assert.equal(status.clientSecretConfigured, false)
  assert.equal(status.encryptionKeyConfigured, false)
  assert.ok(status.issues.some((i) => i.includes('PAYNOTE_INTEGRATION_KEY')))
  if (prev) process.env.PAYNOTE_INTEGRATION_KEY = prev
})

test('validate rejects bad redirect and missing secret', () => {
  process.env.PAYNOTE_INTEGRATION_KEY = 'test-key-1234567890'
  const { db } = tmpDb()
  const result = validateGoogleDriveConfigInput(db, { clientId: 'abc.apps.googleusercontent.com', redirectUri: 'javascript:alert(1)', clientSecret: '' })
  assert.equal(result.ok, false)
  assert.ok(result.issues.some((i) => i.toLowerCase().includes('redirect')))
  assert.ok(result.issues.some((i) => i.toLowerCase().includes('secret')))
})

test('save stores encrypted secret and status masks it', () => {
  process.env.PAYNOTE_INTEGRATION_KEY = 'test-key-1234567890'
  const { db } = tmpDb()
  const status = saveGoogleDriveConfig(db, { clientId: '1234567890-abcdef.apps.googleusercontent.com', clientSecret: 'super-secret-value', redirectUri: 'http://localhost:8787/api/integrations/google/callback', scope: 'https://www.googleapis.com/auth/drive.file' }, 'admin1')
  assert.equal(status.configured, true)
  assert.equal(status.clientSecretConfigured, true)
  assert.match(status.clientIdMasked ?? '', /…/)
  assert.equal(status.redirectUri, 'http://localhost:8787/api/integrations/google/callback')
  const stored = getStoredGoogleDriveConfig(db)
  assert.ok(stored)
  assert.notEqual(stored!.clientSecretEncrypted, 'super-secret-value')
  assert.equal(stored!.clientSecretEncrypted.startsWith('pni1.'), true)
  const resolved = resolveGoogleDriveConfig(db)
  assert.equal(resolved.clientSecret, 'super-secret-value')
  assert.equal(resolved.source, 'db')
})

test('save keeps existing secret when blank', () => {
  process.env.PAYNOTE_INTEGRATION_KEY = 'test-key-1234567890'
  const { db } = tmpDb()
  saveGoogleDriveConfig(db, { clientId: 'abc.apps.googleusercontent.com', clientSecret: 'first-secret', redirectUri: 'http://localhost:8787/api/integrations/google/callback' }, 'admin1')
  const status = saveGoogleDriveConfig(db, { clientId: 'abc2.apps.googleusercontent.com', clientSecret: '', redirectUri: 'http://localhost:8787/api/integrations/google/callback' }, 'admin1')
  assert.equal(status.configured, true)
  const resolved = resolveGoogleDriveConfig(db)
  assert.equal(resolved.clientSecret, 'first-secret')
  assert.equal(resolved.clientId, 'abc2.apps.googleusercontent.com')
})

test('clear removes db config but does not touch connections table', () => {
  process.env.PAYNOTE_INTEGRATION_KEY = 'test-key-1234567890'
  const { db } = tmpDb()
  db.prepare(`INSERT INTO users (id,email,password_hash,name,role,status,password_reset_required,created_at,updated_at) VALUES ('u1','u@test.com','x','','user','active',0,datetime('now'),datetime('now'))`).run()
  db.prepare(`INSERT INTO google_drive_connections (workspace_id,provider,scopes,folder_map_json,status,created_at,updated_at) VALUES ('u1','google_drive','','{}','connected',datetime('now'),datetime('now'))`).run()
  saveGoogleDriveConfig(db, { clientId: 'abc.apps.googleusercontent.com', clientSecret: 'secret', redirectUri: 'http://localhost:8787/api/integrations/google/callback' }, 'admin1')
  const cleared = clearGoogleDriveConfig(db)
  assert.equal(cleared.source === 'db', false)
  const conn = db.prepare(`SELECT status FROM google_drive_connections WHERE workspace_id='u1'`).get() as any
  assert.equal(conn.status, 'connected')
})
