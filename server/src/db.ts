import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

import { createVerificationToken } from './verification-token.ts'

const DEFAULT_DATA_DIR = './data'
const DB_FILE_NAME = 'paynote.sqlite'
const INIT_MARKER_FILE = '.initialized'
const STARTUP_LOCK_FILE = '.paynote-db.lock'
const DB_EXTENSIONS = new Set(['.db', '.sqlite', '.sqlite3'])

export interface OpenServerDbOptions {
  dbPath?: string
  dataDir?: string
  skipStartupLock?: boolean
  migrationsForTest?: Array<{ version: number; name: string; sql: string[] }>
}

export interface ResolvedDataPaths {
  dataDir: string
  databaseDir: string
  dbPath: string
  uploadsDir: string
  backupsDir: string
  logsDir: string
  markerPath: string
  lockPath: string
  legacyDbPath: string
}

export interface ServerDb {
  db: DatabaseSync
  path: string
  dataDir: string
  backupsDir: string
  uploadsDir: string
  logsDir: string
  schemaVersion: number
}

function isSafePathValue(value: string): boolean {
  return value.trim().length > 0 && !/[\u0000]/.test(value)
}

function assertSafeDbPath(dbPath: string): void {
  if (!isSafePathValue(dbPath)) throw new Error('Database path is empty or invalid.')
  const parsed = path.parse(dbPath)
  if (dbPath === parsed.root) throw new Error(`Refusing to use unsafe database path: ${dbPath}`)
  const ext = path.extname(dbPath).toLowerCase()
  if (!DB_EXTENSIONS.has(ext)) {
    throw new Error(`Refusing to use a database path without a SQLite extension (.db/.sqlite/.sqlite3): ${dbPath}`)
  }
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true })
  try {
    fs.chmodSync(dir, 0o700)
  } catch {}
}

function ensureFileMode(file: string): void {
  try {
    fs.chmodSync(file, 0o600)
  } catch {}
}

function existsAsFile(file: string): boolean {
  try { return fs.statSync(file).isFile() } catch { return false }
}

function assertWritableDir(dir: string, label: string): void {
  try {
    const st = fs.statSync(dir)
    if (!st.isDirectory()) {
      throw new Error(`${label} exists but is not a directory: ${dir}`)
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      const parent = path.dirname(dir)
      try {
        const pst = fs.statSync(parent)
        if (!pst.isDirectory()) throw new Error(`Parent path is not a directory: ${parent}`)
        fs.accessSync(parent, fs.constants.W_OK)
      } catch (parentError) {
        const msg = parentError instanceof Error ? parentError.message : String(parentError)
        throw new Error(`Persistent storage is not available for ${label} (${dir}). ${msg}`)
      }
      return
    }
    throw error
  }
  fs.accessSync(dir, fs.constants.W_OK)
}

function readMarker(markerPath: string): { createdAt?: string } | null {
  try {
    const raw = fs.readFileSync(markerPath, 'utf8')
    return JSON.parse(raw) as { createdAt?: string }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    return { createdAt: undefined }
  }
}

function writeMarker(markerPath: string, dbPath: string): void {
  const payload = JSON.stringify({
    app: 'paynote',
    initializedAt: new Date().toISOString(),
    dbFile: path.basename(dbPath),
  }) + '\n'
  const tmp = `${markerPath}.tmp-${process.pid}`
  fs.writeFileSync(tmp, payload, { mode: 0o600 })
  fs.renameSync(tmp, markerPath)
  ensureFileMode(markerPath)
}

export function resolveDataPaths(options: OpenServerDbOptions | string = {}): ResolvedDataPaths {
  const opts: OpenServerDbOptions = typeof options === 'string' ? { dbPath: options } : options
  const explicitDbPath = opts.dbPath ?? process.env.PAYNOTE_DB_PATH
  const explicitDataDir = opts.dataDir ?? process.env.PAYNOTE_DATA_DIR

  let dataDir: string
  let dbPath: string
  const legacyDbPath = path.resolve(DEFAULT_DATA_DIR, DB_FILE_NAME)

  if (explicitDbPath) {
    dbPath = path.resolve(explicitDbPath)
    dataDir = path.resolve(explicitDataDir ?? path.dirname(dbPath))
  } else {
    dataDir = path.resolve(explicitDataDir ?? DEFAULT_DATA_DIR)
    const defaultDbPath = path.join(dataDir, 'database', DB_FILE_NAME)
    if (!explicitDataDir && existsAsFile(legacyDbPath) && !existsAsFile(defaultDbPath)) {
      dbPath = legacyDbPath
      dataDir = path.resolve(DEFAULT_DATA_DIR)
    } else {
      dbPath = defaultDbPath
    }
  }

  assertSafeDbPath(dbPath)
  if (!isSafePathValue(dataDir)) throw new Error('PAYNOTE_DATA_DIR is empty or invalid.')

  const databaseDir = path.dirname(dbPath)
  return {
    dataDir,
    databaseDir,
    dbPath,
    uploadsDir: path.join(dataDir, 'uploads'),
    backupsDir: process.env.PAYNOTE_BACKUP_DIR ? path.resolve(process.env.PAYNOTE_BACKUP_DIR) : path.join(dataDir, 'backups'),
    logsDir: path.join(dataDir, 'logs'),
    markerPath: path.join(dataDir, INIT_MARKER_FILE),
    lockPath: path.join(dataDir, STARTUP_LOCK_FILE),
    legacyDbPath,
  }
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function acquireStartupLock(lockPath: string): () => void {
  ensureDir(path.dirname(lockPath))
  const started = Date.now()
  const timeoutMs = 30_000
  for (;;) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600)
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }) + '\n')
      return () => {
        try { fs.closeSync(fd) } catch {}
        try { fs.unlinkSync(lockPath) } catch {}
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EEXIST') throw error
      try {
        const st = fs.statSync(lockPath)
        if (Date.now() - st.mtimeMs > timeoutMs) {
          fs.unlinkSync(lockPath)
          continue
        }
      } catch {}
      if (Date.now() - started > timeoutMs) {
        throw new Error(`Timed out waiting for PayNote database startup lock: ${lockPath}. Another process may be initializing; if stale, remove the lock file and retry.`)
      }
      sleepMs(250)
    }
  }
}

function totalFileBytes(basePath: string): number {
  let total = 0
  for (const suffix of ['', '-wal', '-shm']) {
    try { total += fs.statSync(basePath + suffix).size } catch {}
  }
  return total
}

function safeStamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function createPreMigrationBackup(db: DatabaseSync, dbPath: string, backupsDir: string): string {
  ensureDir(backupsDir)
  const out = path.resolve(backupsDir, `paynote-pre-migration-${safeStamp()}-${path.basename(dbPath)}`)
  const escaped = out.replace(/'/g, "''")
  db.exec(`VACUUM INTO '${escaped}'`)
  ensureFileMode(out)
  return out
}

function quickCheck(db: DatabaseSync, dbPath: string, phase: string): void {
  let row: unknown
  try {
    row = db.prepare('PRAGMA quick_check').get()
  } catch (error) {
    throw dataSafetyError(
      `Database integrity check failed during ${phase}. The existing database was NOT modified or replaced.`,
      dbPath,
      error,
    )
  }
  const value = row && typeof row === 'object' ? (Object.values(row as Record<string, unknown>)[0] ?? row) : row
  if (String(value) !== 'ok') {
    throw new Error(
      `Database integrity check failed during ${phase} (${String(value)}). The existing database was NOT modified or replaced: ${dbPath}. Restore from a known-good backup.`,
    )
  }
}

function dataSafetyError(message: string, dbPath: string, cause: unknown): Error {
  const detail = cause instanceof Error ? cause.message : String(cause)
  const err = new Error(`${message} Database: ${dbPath}. ${detail}`) as Error & { cause?: unknown }
  err.cause = cause
  return err
}

export function openServerDb(options: OpenServerDbOptions | string = {}): ServerDb {
  const opts: OpenServerDbOptions = typeof options === 'string' ? { dbPath: options } : options
  const paths = resolveDataPaths(opts)

  // Validate/create data dir structure before touching DB.
  if (fs.existsSync(paths.dataDir)) {
    assertWritableDir(paths.dataDir, 'PAYNOTE_DATA_DIR')
  } else {
    const parent = path.dirname(paths.dataDir)
    assertWritableDir(parent, 'PAYNOTE_DATA_DIR parent')
    ensureDir(paths.dataDir)
  }
  for (const dir of [paths.databaseDir, paths.uploadsDir, paths.backupsDir, paths.logsDir]) {
    if (fs.existsSync(dir)) assertWritableDir(dir, dir)
    else ensureDir(dir)
  }

  const marker = readMarker(paths.markerPath)
  const dbExists = existsAsFile(paths.dbPath)

  if (marker && !dbExists) {
    throw new Error(
      `PayNote persistent database is missing but this installation was previously initialized. Refusing to create a new empty database. ` +
      `Expected database: ${paths.dbPath}. Restore the database from backup or place the existing database file at this path.`,
    )
  }

  if (dbExists) {
    const st = fs.statSync(paths.dbPath)
    if (!st.isFile()) {
      throw new Error(`Database path exists but is not a file: ${paths.dbPath}`)
    }
    try {
      fs.accessSync(paths.dbPath, fs.constants.R_OK | fs.constants.W_OK)
    } catch (error) {
      throw dataSafetyError('Existing database is not readable/writable. The existing database was NOT modified or replaced.', paths.dbPath, error)
    }
  } else {
    // New installation: ensure we can create the DB in target dir.
    assertWritableDir(paths.databaseDir, 'database directory')
  }

  const release = opts.skipStartupLock ? () => {} : acquireStartupLock(paths.lockPath)
  let db: DatabaseSync | null = null
  try {
    try {
      db = new DatabaseSync(paths.dbPath)
    } catch (error) {
      throw dataSafetyError(
        dbExists
          ? 'Failed to open existing database. The existing database was NOT modified or replaced.'
          : 'Failed to create database file. Check PAYNOTE_DATA_DIR/PAYNOTE_DB_PATH permissions and persistent storage.',
        paths.dbPath,
        error,
      )
    }

    try {
      db.exec('PRAGMA foreign_keys = ON')
      db.exec('PRAGMA busy_timeout = 5000')
      db.exec('PRAGMA journal_mode = WAL')
      db.exec('PRAGMA synchronous = NORMAL')
    } catch (error) {
      throw dataSafetyError('Failed to configure SQLite database. The existing database was NOT modified or replaced.', paths.dbPath, error)
    }

    quickCheck(db, paths.dbPath, 'startup')

    const beforeBytes = dbExists ? totalFileBytes(paths.dbPath) : 0
    migrate(db, { ...opts, paths, dbExisted: dbExists, beforeBytes })

    quickCheck(db, paths.dbPath, 'post-migration')

    const schemaVersion = Number(
      (db.prepare('SELECT MAX(version) as version FROM schema_migrations').get() as { version?: number | bigint | null } | undefined)?.version ?? 0,
    )
    ensureFileMode(paths.dbPath)
    if (!marker) {
      writeMarker(paths.markerPath, paths.dbPath)
    }

    return {
      db,
      path: paths.dbPath,
      dataDir: paths.dataDir,
      backupsDir: paths.backupsDir,
      uploadsDir: paths.uploadsDir,
      logsDir: paths.logsDir,
      schemaVersion,
    }
  } catch (error) {
    if (db) {
      try { db.close() } catch {}
    }
    throw error
  } finally {
    release()
  }
}

interface MigrateContext {
  paths?: ResolvedDataPaths
  dbExisted?: boolean
  beforeBytes?: number
  migrationsForTest?: Array<{ version: number; name: string; sql: string[] }>
}

function migrate(db: DatabaseSync, context: MigrateContext = {}): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`)

  const row = db.prepare('SELECT MAX(version) as version FROM schema_migrations').get() as
    | { version: number | bigint | null }
    | undefined
  const current = Number(row?.version ?? 0)

  const migrations: Array<{ version: number; name: string; sql: string[] }> = context.migrationsForTest ?? [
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
      name: 'utilities_module',
      sql: [
        `CREATE TABLE IF NOT EXISTS utility_meters (
          id TEXT NOT NULL,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          name TEXT NOT NULL,
          meter_number TEXT,
          utility_type TEXT NOT NULL,
          custom_utility_label TEXT,
          meter_type TEXT NOT NULL,
          property_id TEXT NOT NULL,
          assigned_customer_id TEXT,
          parent_meter_id TEXT,
          unit TEXT NOT NULL DEFAULT 'unit',
          initial_reading REAL NOT NULL DEFAULT 0,
          installation_date TEXT,
          default_unit_rate_paise INTEGER,
          status TEXT NOT NULL DEFAULT 'active',
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (id, workspace_id, profile)
        )`,
        `CREATE TABLE IF NOT EXISTS utility_readings (
          id TEXT NOT NULL,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          meter_id TEXT NOT NULL,
          property_id TEXT NOT NULL,
          reading_date TEXT NOT NULL,
          previous_reading REAL NOT NULL,
          current_reading REAL NOT NULL,
          consumption REAL NOT NULL,
          unit TEXT NOT NULL,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (id, workspace_id, profile)
        )`,
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_utility_readings_unique_date ON utility_readings(workspace_id, profile, meter_id, reading_date)',
        `CREATE TABLE IF NOT EXISTS utility_bills (
          id TEXT NOT NULL,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          bill_kind TEXT NOT NULL,
          reference_number TEXT NOT NULL,
          supplier_name TEXT,
          customer_id TEXT,
          property_id TEXT NOT NULL,
          meter_id TEXT,
          utility_type TEXT NOT NULL,
          billing_period_start TEXT,
          billing_period_end TEXT,
          bill_date TEXT NOT NULL,
          due_date TEXT,
          previous_reading REAL,
          current_reading REAL,
          consumption REAL NOT NULL DEFAULT 0,
          unit TEXT,
          unit_rate_paise INTEGER NOT NULL DEFAULT 0,
          fixed_charges_paise INTEGER NOT NULL DEFAULT 0,
          additional_charges_paise INTEGER NOT NULL DEFAULT 0,
          tax_paise INTEGER NOT NULL DEFAULT 0,
          adjustments_paise INTEGER NOT NULL DEFAULT 0,
          total_paise INTEGER NOT NULL DEFAULT 0,
          amount_paid_paise INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'draft',
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (id, workspace_id, profile)
        )`,
        `CREATE TABLE IF NOT EXISTS utility_payments (
          id TEXT NOT NULL,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          bill_id TEXT NOT NULL,
          bill_kind TEXT NOT NULL,
          amount_paise INTEGER NOT NULL,
          payment_date TEXT NOT NULL,
          account_id TEXT,
          method TEXT,
          reference TEXT,
          notes TEXT,
          transaction_id TEXT,
          created_at TEXT NOT NULL,
          PRIMARY KEY (id, workspace_id, profile)
        )`,
        'CREATE INDEX IF NOT EXISTS idx_utility_payments_transaction ON utility_payments(transaction_id)',
        `CREATE TABLE IF NOT EXISTS utility_sequences (
          workspace_id TEXT NOT NULL DEFAULT 'default',
          profile TEXT NOT NULL DEFAULT 'business',
          year_month TEXT NOT NULL,
          bill_kind TEXT NOT NULL,
          next_number INTEGER NOT NULL,
          PRIMARY KEY (workspace_id, profile, year_month, bill_kind)
        )`,
      ],
    },
    {
      version: 10,
      name: 'utility_report_indexes',
      sql: [
        'CREATE INDEX IF NOT EXISTS idx_utility_readings_meter_date ON utility_readings(workspace_id, profile, meter_id, reading_date DESC)',
        'CREATE INDEX IF NOT EXISTS idx_utility_bills_kind_date ON utility_bills(workspace_id, profile, bill_kind, bill_date DESC)',
        'CREATE INDEX IF NOT EXISTS idx_utility_payments_bill ON utility_payments(workspace_id, profile, bill_id, payment_date DESC)',
      ],
    },
    {
      version: 11,
      name: 'receipt_public_verification',
      sql: [
        'ALTER TABLE receipts ADD COLUMN verification_token TEXT',
        'ALTER TABLE receipts ADD COLUMN publicly_visible INTEGER NOT NULL DEFAULT 0',
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_verification_token ON receipts(verification_token) WHERE verification_token IS NOT NULL',
      ],
    },
    {
      version: 12,
      name: 'user_active_profile',
      sql: [
        `ALTER TABLE users ADD COLUMN active_profile TEXT NOT NULL DEFAULT 'business'`,
        `UPDATE users
         SET active_profile = 'individual'
         WHERE NOT EXISTS (SELECT 1 FROM customers WHERE workspace_id = users.id AND profile = 'business' AND deleted_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM properties WHERE workspace_id = users.id AND profile = 'business' AND deleted_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM receipts WHERE workspace_id = users.id AND profile = 'business' AND deleted_at IS NULL)
           AND (
             EXISTS (SELECT 1 FROM customers WHERE workspace_id = users.id AND profile = 'individual' AND deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM properties WHERE workspace_id = users.id AND profile = 'individual' AND deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM receipts WHERE workspace_id = users.id AND profile = 'individual' AND deleted_at IS NULL)
           )`,
      ],
    },
  ]

  const pending = migrations.filter((migration) => migration.version > current)
  if (pending.length > 0 && context.dbExisted && (context.beforeBytes ?? 0) > 0 && context.paths) {
    try {
      const backupPath = createPreMigrationBackup(db, context.paths.dbPath, context.paths.backupsDir)
      console.log(`[db] Pre-migration backup created: ${backupPath}`)
    } catch (error) {
      throw dataSafetyError(
        'Failed to create required pre-migration backup. Migration was NOT started and existing data was NOT modified.',
        context.paths.dbPath,
        error,
      )
    }
  }

  for (const migration of pending) {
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
      try { db.exec('ROLLBACK') } catch {}
      throw dataSafetyError(
        `Database migration ${migration.version} (${migration.name}) failed. Existing data was preserved; review the error and restore the pre-migration backup if needed.`,
        context.paths?.dbPath ?? 'unknown',
        error,
      )
    }
  }

  // The change log / sync scaffolding was never populated. Remove it so the
  // schema reflects the disabled-sync decision. Safe: table is always empty.
  db.exec('DROP TABLE IF EXISTS change_log')

  ensureDefaultAppSettings(db)
  backfillVerificationTokens(db)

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
    ['public_receipt_verification_enabled', 'false'],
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

function backfillVerificationTokens(db: DatabaseSync): void {
  const rows = db.prepare(
    'SELECT id FROM receipts WHERE verification_token IS NULL',
  ).all() as Array<{ id: string }>
  if (rows.length === 0) return

  const update = db.prepare(
    'UPDATE receipts SET verification_token = ? WHERE id = ? AND verification_token IS NULL',
  )
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const row of rows) {
      update.run(createVerificationToken(), row.id)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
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
