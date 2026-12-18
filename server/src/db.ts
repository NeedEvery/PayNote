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
    {
      version: 4,
      name: 'contacts_transactions_loans',
      sql: [
        `ALTER TABLE customers ADD COLUMN contact_type TEXT NOT NULL DEFAULT 'customer'`,
        `CREATE TABLE IF NOT EXISTS transactions (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          kind TEXT NOT NULL CHECK (kind IN ('income','expense','transfer')),
          category TEXT NOT NULL DEFAULT 'other',
          amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
          transaction_date TEXT NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'cash',
          contact_id TEXT,
          property_id TEXT,
          receipt_id TEXT,
          loan_id TEXT,
          description TEXT,
          notes TEXT,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','void')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT,
          FOREIGN KEY (contact_id) REFERENCES customers(id) ON DELETE SET NULL,
          FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE SET NULL,
          FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE SET NULL
        )`,
        `INSERT INTO transactions (id,workspace_id,profile,kind,category,amount_paise,transaction_date,payment_method,contact_id,property_id,receipt_id,loan_id,description,notes,status,created_at,updated_at,deleted_at)
         SELECT lower(hex(randomblob(16))), workspace_id, profile, 'income', receipt_type, amount_paise, receipt_date, payment_method, customer_id, property_id, id, NULL, description, notes,
                CASE WHEN status='cancelled' THEN 'void' ELSE 'active' END, created_at, updated_at, deleted_at
         FROM receipts r WHERE NOT EXISTS (SELECT 1 FROM transactions t WHERE t.receipt_id = r.id)`,
        `CREATE TABLE IF NOT EXISTS loans (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          direction TEXT NOT NULL CHECK (direction IN ('lent','borrowed')),
          contact_id TEXT,
          principal_paise INTEGER NOT NULL DEFAULT 0,
          interest_rate REAL,
          start_date TEXT NOT NULL,
          due_date TEXT,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','repaid','defaulted')),
          description TEXT,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT,
          FOREIGN KEY (contact_id) REFERENCES customers(id) ON DELETE SET NULL
        )`,
        `CREATE TABLE IF NOT EXISTS loan_payments (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          loan_id TEXT NOT NULL,
          amount_paise INTEGER NOT NULL DEFAULT 0,
          payment_date TEXT NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'cash',
          reference_number TEXT,
          notes TEXT,
          created_at TEXT NOT NULL
        )`,
        'CREATE INDEX IF NOT EXISTS idx_customers_contact_type ON customers(contact_type)',
        'CREATE INDEX IF NOT EXISTS idx_transactions_workspace_profile_date ON transactions(workspace_id, profile, transaction_date)',
        'CREATE INDEX IF NOT EXISTS idx_transactions_receipt ON transactions(receipt_id)',
        'CREATE INDEX IF NOT EXISTS idx_loans_workspace_profile ON loans(workspace_id, profile, start_date)',
        'CREATE INDEX IF NOT EXISTS idx_loan_payments_loan ON loan_payments(loan_id)',
      ],
    },
    {
      version: 5,
      name: 'transaction_accounts',
      sql: [
        "ALTER TABLE transactions ADD COLUMN account TEXT NOT NULL DEFAULT 'cash'",
        'CREATE INDEX IF NOT EXISTS idx_transactions_workspace_profile_account ON transactions(workspace_id, profile, account)',
      ],
    },
    {
      version: 6,
      name: 'accounts',
      sql: [
        `CREATE TABLE IF NOT EXISTS accounts (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          name TEXT NOT NULL,
          account_type TEXT NOT NULL DEFAULT 'cash' CHECK (account_type IN ('cash','bank','savings','wallet','other')),
          opening_balance_paise INTEGER NOT NULL DEFAULT 0,
          reconciled_balance_paise INTEGER,
          reconciled_at TEXT,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
        'CREATE INDEX IF NOT EXISTS idx_accounts_workspace_profile ON accounts(workspace_id, profile)',
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_workspace_profile_name ON accounts(workspace_id, profile, lower(name))",
        "ALTER TABLE transactions ADD COLUMN counterparty_account TEXT",
        `INSERT INTO accounts (id, workspace_id, profile, name, account_type, opening_balance_paise, notes, created_at, updated_at)
         SELECT lower(hex(randomblob(16))), t.workspace_id, t.profile, trim(t.account), 'cash', 0, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
         FROM (SELECT DISTINCT workspace_id, profile, account FROM transactions WHERE trim(coalesce(account,'')) <> '') t
         WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.workspace_id=t.workspace_id AND a.profile=t.profile AND lower(a.name)=lower(trim(t.account)))`,
        `INSERT INTO accounts (id, workspace_id, profile, name, account_type, opening_balance_paise, notes, created_at, updated_at)
         SELECT lower(hex(randomblob(16))), p.workspace_id, p.profile, 'Cash', 'cash', 0, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
         FROM (SELECT DISTINCT workspace_id, profile FROM settings) p
         WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.workspace_id=p.workspace_id AND a.profile=p.profile)`,
      ],
    },
    {
      version: 7,
      name: 'receipt_direction_and_payments',
      sql: [
        `ALTER TABLE receipts ADD COLUMN direction TEXT NOT NULL DEFAULT 'received'`,
        'CREATE INDEX IF NOT EXISTS idx_receipts_workspace_profile_direction ON receipts(workspace_id, profile, direction)',
        `CREATE TABLE IF NOT EXISTS receipt_payments (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          receipt_id TEXT NOT NULL,
          amount_paise INTEGER NOT NULL DEFAULT 0,
          payment_date TEXT NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'cash',
          account TEXT NOT NULL DEFAULT 'cash',
          reference_number TEXT,
          notes TEXT,
          transaction_id TEXT,
          created_at TEXT NOT NULL,
          deleted_at TEXT,
          FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
        )`,
        'CREATE INDEX IF NOT EXISTS idx_receipt_payments_workspace_receipt ON receipt_payments(workspace_id, profile, receipt_id)',
        'CREATE INDEX IF NOT EXISTS idx_receipt_payments_transaction ON receipt_payments(transaction_id)',
        `INSERT INTO receipt_payments (
          id, workspace_id, profile, receipt_id, amount_paise, payment_date,
          payment_method, account, reference_number, notes, transaction_id, created_at
        )
        SELECT
          lower(hex(randomblob(16))),
          r.workspace_id,
          r.profile,
          r.id,
          r.amount_paise,
          r.receipt_date,
          r.payment_method,
          COALESCE((
            SELECT t.account FROM transactions t
            WHERE t.workspace_id = r.workspace_id AND t.profile = r.profile AND t.receipt_id = r.id
            ORDER BY t.created_at ASC LIMIT 1
          ), 'cash'),
          r.reference_number,
          r.notes,
          (
            SELECT t.id FROM transactions t
            WHERE t.workspace_id = r.workspace_id AND t.profile = r.profile AND t.receipt_id = r.id
            ORDER BY t.created_at ASC LIMIT 1
          ),
          r.created_at
        FROM receipts r
        WHERE r.status != 'cancelled'
          AND r.amount_paise > 0
          AND r.deleted_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM receipt_payments rp WHERE rp.receipt_id = r.id
          )`,
      ],
    },
    {
      version: 8,
      name: 'direction_aware_numbering',
      sql: [
        `CREATE TABLE IF NOT EXISTS receipt_sequences_new (
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          year INTEGER NOT NULL,
          direction TEXT NOT NULL DEFAULT 'received'
            CHECK (direction IN ('received', 'paid')),
          prefix TEXT NOT NULL DEFAULT 'REC',
          next_number INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (workspace_id, profile, year, direction)
        )`,
        `INSERT OR IGNORE INTO receipt_sequences_new (
          workspace_id, profile, year, direction, prefix, next_number, updated_at
        )
        SELECT workspace_id, profile, year, 'received', prefix, next_number, updated_at
        FROM receipt_sequences`,
        'DROP TABLE receipt_sequences',
        'ALTER TABLE receipt_sequences_new RENAME TO receipt_sequences',
        `INSERT INTO settings (workspace_id, profile, key, value, updated_at)
        SELECT p.workspace_id, p.profile, 'voucher.prefix', 'PV', strftime('%Y-%m-%dT%H:%M:%fZ','now')
        FROM (SELECT DISTINCT workspace_id, profile FROM settings) p
        WHERE NOT EXISTS (
          SELECT 1 FROM settings s
          WHERE s.workspace_id = p.workspace_id
            AND s.profile = p.profile
            AND s.key = 'voucher.prefix'
        )`,
        `UPDATE settings SET value = 'REC', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE key = 'receipt.prefix' AND value = 'PN'
          AND NOT EXISTS (
            SELECT 1 FROM receipts r
            WHERE r.workspace_id = settings.workspace_id
              AND r.profile = settings.profile
          )`,
        `UPDATE receipt_sequences SET prefix = 'REC', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE direction = 'received' AND prefix = 'PN'
          AND NOT EXISTS (
            SELECT 1 FROM receipts r
            WHERE r.workspace_id = receipt_sequences.workspace_id
              AND r.profile = receipt_sequences.profile
          )`,
      ],
    },
    {
      version: 9,
      name: 'google_drive_documents',
      sql: [
        `CREATE TABLE IF NOT EXISTS google_drive_connections (
          workspace_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          provider TEXT NOT NULL DEFAULT 'google_drive',
          google_subject TEXT,
          google_email TEXT,
          scopes TEXT NOT NULL DEFAULT '',
          refresh_token_encrypted TEXT,
          access_token_encrypted TEXT,
          access_token_expires_at TEXT,
          root_folder_id TEXT,
          folder_map_json TEXT NOT NULL DEFAULT '{}',
          status TEXT NOT NULL DEFAULT 'disconnected',
          last_error TEXT,
          connected_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS documents (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          related_record_type TEXT NOT NULL DEFAULT 'other',
          related_record_id TEXT,
          provider TEXT NOT NULL DEFAULT 'google_drive',
          drive_file_id TEXT,
          drive_folder_id TEXT,
          file_name TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          file_size INTEGER NOT NULL DEFAULT 0,
          checksum_sha256 TEXT,
          status TEXT NOT NULL DEFAULT 'uploading',
          error_message TEXT,
          uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          uploaded_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        )`,
        'CREATE INDEX IF NOT EXISTS idx_documents_workspace_profile_related ON documents(workspace_id, profile, related_record_type, related_record_id)',
        'CREATE INDEX IF NOT EXISTS idx_documents_workspace_drive_file ON documents(workspace_id, drive_file_id)',
        'CREATE INDEX IF NOT EXISTS idx_documents_workspace_status ON documents(workspace_id, profile, status, created_at)',
      ],
    },
    {
      version: 10,
      name: 'google_drive_admin_config',
      sql: [
        `CREATE TABLE IF NOT EXISTS google_drive_config (
          provider TEXT PRIMARY KEY,
          client_id TEXT NOT NULL,
          client_secret_encrypted TEXT NOT NULL,
          redirect_uri TEXT NOT NULL,
          scope TEXT NOT NULL DEFAULT 'https://www.googleapis.com/auth/drive.file',
          updated_at TEXT NOT NULL,
          updated_by_user_id TEXT
        )`,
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
  for (const table of ['customers', 'properties', 'receipts', 'receipt_payments']) {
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
