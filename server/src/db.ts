import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

const DEFAULT_DB_PATH = process.env.PAYNOTE_DB_PATH ?? './data/paynote.sqlite'

export interface ServerDb {
  db: DatabaseSync
  path: string
}

export function openServerDb(dbPath = DEFAULT_DB_PATH): ServerDb {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  migrate(db)
  return { db, path: dbPath }
}

function migrate(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`)

  const row = db.prepare('SELECT MAX(version) as version FROM schema_migrations').get() as
    | { version: number | bigint | null }
    | undefined
  const current = Number(row?.version ?? 0)

  const migrations: Array<{ version: number; name: string; sql: string[] }> = [
    {
      version: 1,
      name: 'initial_schema',
      sql: [
        `CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )`,
        `CREATE TABLE IF NOT EXISTS settings (
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          key TEXT NOT NULL,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (workspace_id, profile, key)
        )`,
        `CREATE TABLE IF NOT EXISTS customers (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          full_name TEXT NOT NULL,
          phone TEXT NOT NULL DEFAULT '',
          email TEXT,
          address TEXT,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS properties (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          name TEXT NOT NULL,
          property_type TEXT NOT NULL,
          property_number TEXT,
          address TEXT,
          description TEXT,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS receipts (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          receipt_number TEXT NOT NULL,
          receipt_type TEXT NOT NULL,
          customer_id TEXT,
          property_id TEXT,
          receipt_date TEXT NOT NULL,
          payment_period TEXT,
          amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
          payment_method TEXT NOT NULL,
          reference_number TEXT,
          description TEXT,
          notes TEXT,
          status TEXT NOT NULL DEFAULT 'issued',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT,
          UNIQUE (workspace_id, profile, receipt_number)
        )`,
        `CREATE TABLE IF NOT EXISTS receipt_details (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          receipt_id TEXT NOT NULL,
          field_key TEXT NOT NULL,
          field_value TEXT NOT NULL,
          UNIQUE (receipt_id, field_key),
          FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
        )`,
        `CREATE TABLE IF NOT EXISTS receipt_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          receipt_id TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          description TEXT NOT NULL,
          quantity REAL NOT NULL,
          rate_paise INTEGER NOT NULL,
          discount_paise INTEGER NOT NULL DEFAULT 0,
          line_total_paise INTEGER NOT NULL,
          FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
        )`,
        `CREATE TABLE IF NOT EXISTS receipt_sequences (
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          year INTEGER NOT NULL,
          prefix TEXT NOT NULL DEFAULT 'PN',
          next_number INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (workspace_id, profile, year)
        )`,
        'CREATE INDEX IF NOT EXISTS idx_receipts_workspace_updated ON receipts(workspace_id, updated_at)',
      ],
    },
    {
      version: 2,
      name: 'per_user_workspace_isolation',
      sql: [
        'CREATE INDEX IF NOT EXISTS idx_customers_workspace_profile_name ON customers(workspace_id, profile, full_name COLLATE NOCASE)',
        'CREATE INDEX IF NOT EXISTS idx_properties_workspace_profile_name ON properties(workspace_id, profile, name COLLATE NOCASE)',
        'CREATE INDEX IF NOT EXISTS idx_receipts_workspace_profile_date ON receipts(workspace_id, profile, receipt_date)',
        'CREATE INDEX IF NOT EXISTS idx_receipts_workspace_customer ON receipts(workspace_id, customer_id)',
        'CREATE INDEX IF NOT EXISTS idx_receipts_workspace_property ON receipts(workspace_id, property_id)',
      ],
    },
    {
      version: 3,
      name: 'admin_users_and_settings',
      sql: [
        "ALTER TABLE users ADD COLUMN name TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'",
        "ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'",
        "ALTER TABLE users ADD COLUMN password_reset_required INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE users ADD COLUMN disabled_at TEXT",
        "ALTER TABLE users ADD COLUMN last_login_at TEXT",
        "ALTER TABLE users ADD COLUMN created_by_user_id TEXT",
        `CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS admin_audit_log (
          id TEXT PRIMARY KEY,
          actor_user_id TEXT,
          action TEXT NOT NULL,
          target_user_id TEXT,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          ip TEXT,
          created_at TEXT NOT NULL,
          FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
          FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE SET NULL
        )`,
        "CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)",
        "CREATE INDEX IF NOT EXISTS idx_users_status ON users(status)",
        "CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at)",
        "CREATE INDEX IF NOT EXISTS idx_audit_created_at ON admin_audit_log(created_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_audit_actor ON admin_audit_log(actor_user_id, created_at DESC)",
      ],
    },
  ]

  for (const migration of migrations) {
    if (migration.version <= current) {
      continue
    }

    db.exec('BEGIN IMMEDIATE')
    try {
      for (const sql of migration.sql) {
        db.exec(sql)
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`,
      ).run(migration.version, migration.name, new Date().toISOString())
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  // The change log / sync scaffolding was never populated. Remove it so the
  // schema reflects the disabled-sync decision. Safe: table is always empty.
  db.exec('DROP TABLE IF EXISTS change_log')

  ensureDefaultAppSettings(db)

  const legacyOwner = db.prepare(
    'SELECT id FROM users ORDER BY created_at ASC LIMIT 1',
  ).get() as { id: string } | undefined

  // Upgrade path: when users already exist, hand pre-isolation data (workspace_id
  // 'default') to the earliest account. Fresh deployments claim on first register.
  if (legacyOwner?.id) {
    db.exec('BEGIN IMMEDIATE')
    try {
      reassignLegacyWorkspace(db, legacyOwner.id)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}

function ensureDefaultAppSettings(db: DatabaseSync): void {
  const now = new Date().toISOString()
  const defaults: Array<[string, string]> = [
    ['public_signup_enabled', 'true'],
  ]
  for (const [key, value] of defaults) {
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO NOTHING`,
    ).run(key, value, now)
  }
}

export function getAppSetting(db: DatabaseSync, key: string): string | null {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined
  return row?.value ?? null
}

export function setAppSetting(db: DatabaseSync, key: string, value: string): void {
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, now)
}

function reassignLegacyWorkspace(db: DatabaseSync, ownerId: string): void {
  const legacy = 'default'
  for (const table of ['customers', 'properties', 'receipts']) {
    db.prepare(`UPDATE ${table} SET workspace_id = ? WHERE workspace_id = ?`).run(ownerId, legacy)
  }
  db.prepare(
    `INSERT OR IGNORE INTO settings (workspace_id, profile, key, value, updated_at)
     SELECT ?, profile, key, value, updated_at FROM settings WHERE workspace_id = ?`,
  ).run(ownerId, legacy)
  db.prepare(`DELETE FROM settings WHERE workspace_id = ?`).run(legacy)
  db.prepare(
    `INSERT OR IGNORE INTO receipt_sequences (workspace_id, profile, year, prefix, next_number, updated_at)
     SELECT ?, profile, year, prefix, next_number, updated_at FROM receipt_sequences WHERE workspace_id = ?`,
  ).run(ownerId, legacy)
  db.prepare(`DELETE FROM receipt_sequences WHERE workspace_id = ?`).run(legacy)
}
