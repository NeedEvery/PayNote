import type { Database } from '@sqlite.org/sqlite-wasm'

import { DbSchemaError } from './errors.ts'

interface Migration {
  version: number
  name: string
  statements: readonly string[]
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"

const REQUIRED_TABLES = [
  'settings',
  'customers',
  'properties',
  'receipts',
  'receipt_details',
  'receipt_items',
  'receipt_payments',
  'receipt_sequences',
  'transactions',
  'loans',
  'loan_payments',
  'utility_meters',
  'utility_readings',
  'utility_bills',
  'utility_payments',
  'utility_sequences',
  'audit_logs',
  'schema_migrations',
] as const

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    statements: [
      `CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE customers (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        email TEXT,
        address TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      'CREATE INDEX idx_customers_name ON customers(full_name)',
      'CREATE INDEX idx_customers_phone ON customers(phone)',
      `CREATE TABLE properties (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        property_type TEXT NOT NULL
          CHECK (property_type IN ('house', 'godown', 'shop', 'other')),
        property_number TEXT,
        address TEXT,
        description TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      'CREATE INDEX idx_properties_name ON properties(name)',
      'CREATE INDEX idx_properties_type ON properties(property_type)',
      `CREATE TABLE receipts (
        id TEXT PRIMARY KEY,
        receipt_number TEXT NOT NULL UNIQUE,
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
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
        FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE RESTRICT
      )`,
      'CREATE INDEX idx_receipts_receipt_date ON receipts(receipt_date)',
      'CREATE INDEX idx_receipts_receipt_type ON receipts(receipt_type)',
      'CREATE INDEX idx_receipts_customer_id ON receipts(customer_id)',
      'CREATE INDEX idx_receipts_property_id ON receipts(property_id)',
      `CREATE TABLE receipt_details (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        receipt_id TEXT NOT NULL,
        field_key TEXT NOT NULL CHECK (length(field_key) > 0),
        field_value TEXT NOT NULL,
        UNIQUE (receipt_id, field_key),
        FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
      )`,
      'CREATE INDEX idx_receipt_details_receipt_id ON receipt_details(receipt_id)',
      `CREATE TABLE receipt_sequences (
        year INTEGER PRIMARY KEY,
        prefix TEXT NOT NULL DEFAULT 'PN',
        next_number INTEGER NOT NULL DEFAULT 1 CHECK (next_number > 0),
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        details TEXT,
        created_at TEXT NOT NULL
      )`,
      'CREATE INDEX idx_audit_logs_created_at ON audit_logs(created_at)',
      'CREATE INDEX idx_audit_logs_entity ON audit_logs(entity_type, entity_id)',
      `INSERT INTO settings (key, value, updated_at) VALUES
        ('business.name', '', ${NOW}),
        ('receipt.prefix', 'PN', ${NOW}),
        ('receipt.timezone', 'Asia/Kolkata', ${NOW})
        ON CONFLICT(key) DO NOTHING`,
      `INSERT INTO receipt_sequences (year, prefix, next_number, updated_at)
        VALUES (
          CAST(strftime('%Y', 'now') AS INTEGER),
          'PN',
          1,
          ${NOW}
        )
        ON CONFLICT(year) DO NOTHING`,
    ],
  },
  {
    version: 2,
    name: 'receipt_status_and_items',
    statements: [
      `ALTER TABLE receipts ADD COLUMN status TEXT NOT NULL DEFAULT 'issued'
        CHECK (status IN ('draft', 'issued', 'paid', 'cancelled'))`,
      'CREATE INDEX idx_receipts_status ON receipts(status)',
      `CREATE TABLE receipt_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        receipt_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        description TEXT NOT NULL,
        quantity REAL NOT NULL CHECK (quantity > 0),
        rate_paise INTEGER NOT NULL CHECK (rate_paise >= 0),
        discount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
        line_total_paise INTEGER NOT NULL CHECK (line_total_paise >= 0),
        FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
      )`,
      'CREATE INDEX idx_receipt_items_receipt_id ON receipt_items(receipt_id)',
    ],
  },
  {
    version: 3,
    name: 'profile_scoped_data',
    statements: [
      `ALTER TABLE customers ADD COLUMN profile TEXT NOT NULL DEFAULT 'business'`,
      `ALTER TABLE properties ADD COLUMN profile TEXT NOT NULL DEFAULT 'business'`,
      `ALTER TABLE audit_logs ADD COLUMN profile TEXT NOT NULL DEFAULT 'business'`,
      'CREATE INDEX idx_customers_profile ON customers(profile)',
      'CREATE INDEX idx_properties_profile ON properties(profile)',
      `CREATE TABLE settings_new (
        profile TEXT NOT NULL DEFAULT 'business',
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (profile, key)
      )`,
      `INSERT INTO settings_new (profile, key, value, updated_at)
        SELECT 'business', key, value, updated_at FROM settings`,
      'DROP TABLE settings',
      'ALTER TABLE settings_new RENAME TO settings',
      `INSERT INTO settings (profile, key, value, updated_at) VALUES
        ('business', 'profile.type', 'business', ${NOW}),
        ('individual', 'profile.type', 'individual', ${NOW}),
        ('individual', 'business.name', '', ${NOW}),
        ('individual', 'receipt.prefix', 'PN', ${NOW}),
        ('individual', 'receipt.timezone', 'Asia/Kolkata', ${NOW})
        ON CONFLICT(profile, key) DO NOTHING`,
      `UPDATE settings SET value = 'business', updated_at = ${NOW}
        WHERE profile = 'business' AND key = 'profile.type'`,
      `UPDATE settings SET value = 'individual', updated_at = ${NOW}
        WHERE profile = 'individual' AND key = 'profile.type'`,
      `CREATE TABLE receipt_sequences_new (
        profile TEXT NOT NULL DEFAULT 'business',
        year INTEGER NOT NULL,
        prefix TEXT NOT NULL DEFAULT 'PN',
        next_number INTEGER NOT NULL DEFAULT 1 CHECK (next_number > 0),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (profile, year)
      )`,
      `INSERT INTO receipt_sequences_new (profile, year, prefix, next_number, updated_at)
        SELECT 'business', year, prefix, next_number, updated_at FROM receipt_sequences`,
      'DROP TABLE receipt_sequences',
      'ALTER TABLE receipt_sequences_new RENAME TO receipt_sequences',
      `CREATE TABLE receipts_new (
        id TEXT PRIMARY KEY,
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
        status TEXT NOT NULL DEFAULT 'issued'
          CHECK (status IN ('draft', 'issued', 'paid', 'cancelled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (profile, receipt_number),
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
        FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE RESTRICT
      )`,
      `INSERT INTO receipts_new (
        id, profile, receipt_number, receipt_type, customer_id, property_id,
        receipt_date, payment_period, amount_paise, payment_method, status,
        reference_number, description, notes, created_at, updated_at
      )
      SELECT
        id, 'business', receipt_number, receipt_type, customer_id, property_id,
        receipt_date, payment_period, amount_paise, payment_method, status,
        reference_number, description, notes, created_at, updated_at
      FROM receipts`,
      'DROP TABLE receipts',
      'ALTER TABLE receipts_new RENAME TO receipts',
      'CREATE INDEX idx_receipts_profile ON receipts(profile)',
      'CREATE INDEX idx_receipts_receipt_date ON receipts(receipt_date)',
      'CREATE INDEX idx_receipts_receipt_type ON receipts(receipt_type)',
      'CREATE INDEX idx_receipts_customer_id ON receipts(customer_id)',
      'CREATE INDEX idx_receipts_property_id ON receipts(property_id)',
      'CREATE INDEX idx_receipts_status ON receipts(status)',
    ],
  },
  {
    version: 4,
    name: 'contacts_transactions_loans',
    statements: [
      `ALTER TABLE customers ADD COLUMN contact_type TEXT NOT NULL DEFAULT 'customer'`,
      'CREATE INDEX IF NOT EXISTS idx_customers_contact_type ON customers(contact_type)',
      `CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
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
        FOREIGN KEY (contact_id) REFERENCES customers(id) ON DELETE SET NULL,
        FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE SET NULL,
        FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE SET NULL
      )`,
      'CREATE INDEX IF NOT EXISTS idx_transactions_profile ON transactions(profile)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_kind ON transactions(kind)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(transaction_date)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_contact ON transactions(contact_id)',
      'CREATE INDEX IF NOT EXISTS idx_transactions_receipt ON transactions(receipt_id)',
      `INSERT INTO transactions (id, profile, kind, category, amount_paise, transaction_date, payment_method, contact_id, property_id, receipt_id, loan_id, description, notes, status, created_at, updated_at)
       SELECT lower(hex(randomblob(16))), profile, 'income', receipt_type, amount_paise, receipt_date, payment_method, customer_id, property_id, id, NULL, description, notes,
              CASE WHEN status = 'cancelled' THEN 'void' ELSE 'active' END, created_at, updated_at
       FROM receipts WHERE NOT EXISTS (SELECT 1 FROM transactions t WHERE t.receipt_id = receipts.id)`,
      `CREATE TABLE IF NOT EXISTS loans (
        id TEXT PRIMARY KEY,
        profile TEXT NOT NULL DEFAULT 'business',
        direction TEXT NOT NULL CHECK (direction IN ('lent','borrowed')),
        contact_id TEXT,
        principal_paise INTEGER NOT NULL CHECK (principal_paise >= 0),
        interest_rate REAL,
        start_date TEXT NOT NULL,
        due_date TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','repaid','defaulted')),
        description TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (contact_id) REFERENCES customers(id) ON DELETE SET NULL
      )`,
      'CREATE INDEX IF NOT EXISTS idx_loans_profile ON loans(profile)',
      'CREATE INDEX IF NOT EXISTS idx_loans_direction ON loans(direction)',
      `CREATE TABLE IF NOT EXISTS loan_payments (
        id TEXT PRIMARY KEY,
        profile TEXT NOT NULL DEFAULT 'business',
        loan_id TEXT NOT NULL,
        amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
        payment_date TEXT NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'cash',
        reference_number TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE CASCADE
      )`,
      'CREATE INDEX IF NOT EXISTS idx_loan_payments_loan ON loan_payments(loan_id)',
    ],
  },
  {
    version: 5,
    name: 'transaction_accounts',
    statements: [
      "ALTER TABLE transactions ADD COLUMN account TEXT NOT NULL DEFAULT 'cash'",
      'CREATE INDEX IF NOT EXISTS idx_transactions_account ON transactions(account)',
    ],
  },
  {
    version: 6,
    name: 'accounts',
    statements: [
      `CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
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
      'CREATE INDEX IF NOT EXISTS idx_accounts_profile ON accounts(profile)',
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_profile_name ON accounts(profile, lower(name))",
      "ALTER TABLE transactions ADD COLUMN counterparty_account TEXT",
      `INSERT INTO accounts (id, profile, name, account_type, opening_balance_paise, notes, created_at, updated_at)
       SELECT lower(hex(randomblob(16))), t.profile, trim(t.account), 'cash', 0, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
       FROM (SELECT DISTINCT profile, account FROM transactions WHERE trim(coalesce(account,'')) <> '') t
       WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.profile = t.profile AND lower(a.name)=lower(trim(t.account)))`,
      `INSERT INTO accounts (id, profile, name, account_type, opening_balance_paise, notes, created_at, updated_at)
       SELECT lower(hex(randomblob(16))), p.profile, 'Cash', 'cash', 0, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')
       FROM (SELECT DISTINCT profile FROM settings) p
       WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.profile = p.profile)`,
    ],
  },
  {
    version: 7,
    name: 'receipt_direction_and_payments',
    statements: [
      `CREATE TABLE receipts_new (
        id TEXT PRIMARY KEY,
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
        status TEXT NOT NULL DEFAULT 'issued'
          CHECK (status IN ('draft', 'issued', 'partial', 'paid', 'cancelled')),
        direction TEXT NOT NULL DEFAULT 'received'
          CHECK (direction IN ('received', 'paid')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (profile, receipt_number),
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
        FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE RESTRICT
      )`,
      `INSERT INTO receipts_new (
        id, profile, receipt_number, receipt_type, customer_id, property_id,
        receipt_date, payment_period, amount_paise, payment_method,
        reference_number, description, notes, status, direction,
        created_at, updated_at
      )
      SELECT
        id, profile, receipt_number, receipt_type, customer_id, property_id,
        receipt_date, payment_period, amount_paise, payment_method,
        reference_number, description, notes, status, 'received',
        created_at, updated_at
      FROM receipts`,
      'DROP TABLE receipts',
      'ALTER TABLE receipts_new RENAME TO receipts',
      'CREATE INDEX idx_receipts_profile ON receipts(profile)',
      'CREATE INDEX idx_receipts_receipt_date ON receipts(receipt_date)',
      'CREATE INDEX idx_receipts_receipt_type ON receipts(receipt_type)',
      'CREATE INDEX idx_receipts_customer_id ON receipts(customer_id)',
      'CREATE INDEX idx_receipts_property_id ON receipts(property_id)',
      'CREATE INDEX idx_receipts_status ON receipts(status)',
      'CREATE INDEX idx_receipts_direction ON receipts(direction)',
      `CREATE TABLE IF NOT EXISTS receipt_payments (
        id TEXT PRIMARY KEY,
        profile TEXT NOT NULL DEFAULT 'business',
        receipt_id TEXT NOT NULL,
        amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
        payment_date TEXT NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'cash',
        account TEXT NOT NULL DEFAULT 'cash',
        reference_number TEXT,
        notes TEXT,
        transaction_id TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
      )`,
      'CREATE INDEX IF NOT EXISTS idx_receipt_payments_receipt ON receipt_payments(receipt_id)',
      'CREATE INDEX IF NOT EXISTS idx_receipt_payments_transaction ON receipt_payments(transaction_id)',
      `INSERT INTO receipt_payments (
        id, profile, receipt_id, amount_paise, payment_date, payment_method,
        account, reference_number, notes, transaction_id, created_at
      )
      SELECT
        lower(hex(randomblob(16))),
        r.profile,
        r.id,
        r.amount_paise,
        r.receipt_date,
        r.payment_method,
        COALESCE((
          SELECT t.account FROM transactions t
          WHERE t.profile = r.profile AND t.receipt_id = r.id
          ORDER BY t.created_at ASC LIMIT 1
        ), 'cash'),
        r.reference_number,
        r.notes,
        (
          SELECT t.id FROM transactions t
          WHERE t.profile = r.profile AND t.receipt_id = r.id
          ORDER BY t.created_at ASC LIMIT 1
        ),
        r.created_at
      FROM receipts r
      WHERE r.status != 'cancelled'
        AND r.amount_paise > 0
        AND NOT EXISTS (
          SELECT 1 FROM receipt_payments rp WHERE rp.receipt_id = r.id
        )`,
    ],
  },
  {
    version: 8,
    name: 'direction_aware_numbering',
    statements: [
      `CREATE TABLE receipt_sequences_new (
        profile TEXT NOT NULL DEFAULT 'business',
        year INTEGER NOT NULL,
        direction TEXT NOT NULL DEFAULT 'received'
          CHECK (direction IN ('received', 'paid')),
        prefix TEXT NOT NULL DEFAULT 'REC',
        next_number INTEGER NOT NULL DEFAULT 1 CHECK (next_number > 0),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (profile, year, direction)
      )`,
      `INSERT INTO receipt_sequences_new (
        profile, year, direction, prefix, next_number, updated_at
      )
      SELECT profile, year, 'received', prefix, next_number, updated_at
      FROM receipt_sequences`,
      'DROP TABLE receipt_sequences',
      'ALTER TABLE receipt_sequences_new RENAME TO receipt_sequences',
      `INSERT INTO settings (profile, key, value, updated_at)
      SELECT p.profile, 'voucher.prefix', 'PV', ${NOW}
      FROM (SELECT DISTINCT profile FROM settings) p
      WHERE NOT EXISTS (
        SELECT 1 FROM settings s
        WHERE s.profile = p.profile AND s.key = 'voucher.prefix'
      )`,
      `UPDATE settings SET value = 'REC', updated_at = ${NOW}
      WHERE key = 'receipt.prefix' AND value = 'PN'
        AND NOT EXISTS (
          SELECT 1 FROM receipts r WHERE r.profile = settings.profile
        )`,
      `UPDATE receipt_sequences SET prefix = 'REC', updated_at = ${NOW}
      WHERE direction = 'received' AND prefix = 'PN'
        AND NOT EXISTS (
          SELECT 1 FROM receipts r WHERE r.profile = receipt_sequences.profile
        )`,
    ],
  },
  {
    version: 9,
    name: 'utilities_module',
    statements: [
      `CREATE TABLE IF NOT EXISTS utility_meters (
        id TEXT NOT NULL,
        profile TEXT NOT NULL DEFAULT 'business',
        name TEXT NOT NULL,
        meter_number TEXT,
        utility_type TEXT NOT NULL CHECK (utility_type IN ('electricity','water','gas','other')),
        custom_utility_label TEXT,
        meter_type TEXT NOT NULL CHECK (meter_type IN ('main','individual','sub','shared')),
        property_id TEXT NOT NULL,
        assigned_customer_id TEXT,
        parent_meter_id TEXT,
        unit TEXT NOT NULL DEFAULT 'unit',
        initial_reading REAL NOT NULL DEFAULT 0,
        installation_date TEXT,
        default_unit_rate_paise INTEGER,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (id, profile),
        FOREIGN KEY (property_id, profile) REFERENCES properties(id, profile) ON DELETE RESTRICT,
        FOREIGN KEY (assigned_customer_id, profile) REFERENCES customers(id, profile) ON DELETE RESTRICT
      )`,
      'CREATE INDEX IF NOT EXISTS idx_utility_meters_profile ON utility_meters(profile, property_id, utility_type, status)',
      `CREATE TABLE IF NOT EXISTS utility_readings (
        id TEXT NOT NULL,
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
        PRIMARY KEY (id, profile),
        FOREIGN KEY (meter_id, profile) REFERENCES utility_meters(id, profile) ON DELETE RESTRICT,
        FOREIGN KEY (property_id, profile) REFERENCES properties(id, profile) ON DELETE RESTRICT
      )`,
      'CREATE INDEX IF NOT EXISTS idx_utility_readings_meter_date ON utility_readings(profile, meter_id, reading_date DESC)',
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_utility_readings_unique_date ON utility_readings(profile, meter_id, reading_date)',
      `CREATE TABLE IF NOT EXISTS utility_bills (
        id TEXT NOT NULL,
        profile TEXT NOT NULL DEFAULT 'business',
        bill_kind TEXT NOT NULL CHECK (bill_kind IN ('supplier','tenant')),
        reference_number TEXT NOT NULL,
        supplier_name TEXT,
        customer_id TEXT,
        property_id TEXT NOT NULL,
        meter_id TEXT,
        utility_type TEXT NOT NULL CHECK (utility_type IN ('electricity','water','gas','other')),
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
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','partial','paid','void')),
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (id, profile),
        UNIQUE (profile, reference_number),
        FOREIGN KEY (customer_id, profile) REFERENCES customers(id, profile) ON DELETE RESTRICT,
        FOREIGN KEY (property_id, profile) REFERENCES properties(id, profile) ON DELETE RESTRICT,
        FOREIGN KEY (meter_id, profile) REFERENCES utility_meters(id, profile) ON DELETE RESTRICT
      )`,
      'CREATE INDEX IF NOT EXISTS idx_utility_bills_kind_date ON utility_bills(profile, bill_kind, bill_date DESC)',
      `CREATE TABLE IF NOT EXISTS utility_payments (
        id TEXT NOT NULL,
        profile TEXT NOT NULL DEFAULT 'business',
        bill_id TEXT NOT NULL,
        bill_kind TEXT NOT NULL CHECK (bill_kind IN ('supplier','tenant')),
        amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
        payment_date TEXT NOT NULL,
        account_id TEXT,
        method TEXT,
        reference TEXT,
        notes TEXT,
        transaction_id TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (id, profile),
        FOREIGN KEY (bill_id, profile) REFERENCES utility_bills(id, profile) ON DELETE CASCADE,
        FOREIGN KEY (account_id, profile) REFERENCES accounts(id, profile) ON DELETE SET NULL
      )`,
      'CREATE INDEX IF NOT EXISTS idx_utility_payments_bill ON utility_payments(profile, bill_id, payment_date DESC)',
      'CREATE INDEX IF NOT EXISTS idx_utility_payments_transaction ON utility_payments(transaction_id)',
      `CREATE TABLE IF NOT EXISTS utility_sequences (
        year_month TEXT NOT NULL,
        bill_kind TEXT NOT NULL CHECK (bill_kind IN ('supplier','tenant')),
        profile TEXT NOT NULL DEFAULT 'business',
        next_number INTEGER NOT NULL,
        PRIMARY KEY (year_month, bill_kind, profile)
      )`,
    ],
  },
  {
    version: 10,
    name: 'utility_foreign_keys',
    statements: [
      `CREATE TABLE utility_meters_new (
        id TEXT NOT NULL,
        profile TEXT NOT NULL DEFAULT 'business',
        name TEXT NOT NULL,
        meter_number TEXT,
        utility_type TEXT NOT NULL CHECK (utility_type IN ('electricity','water','gas','other')),
        custom_utility_label TEXT,
        meter_type TEXT NOT NULL CHECK (meter_type IN ('main','individual','sub','shared')),
        property_id TEXT NOT NULL,
        assigned_customer_id TEXT,
        parent_meter_id TEXT,
        unit TEXT NOT NULL DEFAULT 'unit',
        initial_reading REAL NOT NULL DEFAULT 0,
        installation_date TEXT,
        default_unit_rate_paise INTEGER,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (id, profile),
        FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE RESTRICT,
        FOREIGN KEY (assigned_customer_id) REFERENCES customers(id) ON DELETE RESTRICT
      )`,
      `INSERT INTO utility_meters_new SELECT * FROM utility_meters`,
      'DROP TABLE utility_meters',
      'ALTER TABLE utility_meters_new RENAME TO utility_meters',
      `CREATE INDEX IF NOT EXISTS idx_utility_meters_profile ON utility_meters(profile, property_id, utility_type, status)`,
      `CREATE TABLE utility_readings_new (
        id TEXT NOT NULL,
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
        PRIMARY KEY (id, profile),
        FOREIGN KEY (meter_id, profile) REFERENCES utility_meters(id, profile) ON DELETE RESTRICT,
        FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE RESTRICT
      )`,
      `INSERT INTO utility_readings_new SELECT * FROM utility_readings`,
      'DROP TABLE utility_readings',
      'ALTER TABLE utility_readings_new RENAME TO utility_readings',
      'CREATE INDEX IF NOT EXISTS idx_utility_readings_meter_date ON utility_readings(profile, meter_id, reading_date DESC)',
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_utility_readings_unique_date ON utility_readings(profile, meter_id, reading_date)',
      `CREATE TABLE utility_bills_new (
        id TEXT NOT NULL,
        profile TEXT NOT NULL DEFAULT 'business',
        bill_kind TEXT NOT NULL CHECK (bill_kind IN ('supplier','tenant')),
        reference_number TEXT NOT NULL,
        supplier_name TEXT,
        customer_id TEXT,
        property_id TEXT NOT NULL,
        meter_id TEXT,
        utility_type TEXT NOT NULL CHECK (utility_type IN ('electricity','water','gas','other')),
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
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','partial','paid','void')),
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (id, profile),
        UNIQUE (profile, reference_number),
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
        FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE RESTRICT,
        FOREIGN KEY (meter_id, profile) REFERENCES utility_meters(id, profile) ON DELETE RESTRICT
      )`,
      `INSERT INTO utility_bills_new SELECT * FROM utility_bills`,
      'DROP TABLE utility_bills',
      'ALTER TABLE utility_bills_new RENAME TO utility_bills',
      'CREATE INDEX IF NOT EXISTS idx_utility_bills_kind_date ON utility_bills(profile, bill_kind, bill_date DESC)',
      `CREATE TABLE utility_payments_new (
        id TEXT NOT NULL,
        profile TEXT NOT NULL DEFAULT 'business',
        bill_id TEXT NOT NULL,
        bill_kind TEXT NOT NULL CHECK (bill_kind IN ('supplier','tenant')),
        amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
        payment_date TEXT NOT NULL,
        account_id TEXT,
        method TEXT,
        reference TEXT,
        notes TEXT,
        transaction_id TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (id, profile),
        FOREIGN KEY (bill_id, profile) REFERENCES utility_bills(id, profile) ON DELETE CASCADE,
        FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL
      )`,
      `INSERT INTO utility_payments_new SELECT * FROM utility_payments`,
      'DROP TABLE utility_payments',
      'ALTER TABLE utility_payments_new RENAME TO utility_payments',
      'CREATE INDEX IF NOT EXISTS idx_utility_payments_bill ON utility_payments(profile, bill_id, payment_date DESC)',
      'CREATE INDEX IF NOT EXISTS idx_utility_payments_transaction ON utility_payments(transaction_id)',
    ],
  },
  {
    version: 11,
    name: 'receipt_public_verification',
    statements: [
      'ALTER TABLE receipts ADD COLUMN verification_token TEXT',
      'ALTER TABLE receipts ADD COLUMN publicly_visible INTEGER NOT NULL DEFAULT 0',
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_receipts_verification_token ON receipts(verification_token) WHERE verification_token IS NOT NULL',
    ],
  },
]

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0

export function readSchemaVersion(db: Database): number {
  return toNumber(db.selectValue('PRAGMA user_version'))
}

export function migrateDatabase(
  db: Database,
  targetVersion: number = LATEST_SCHEMA_VERSION,
): number {
  let currentVersion = readSchemaVersion(db)

  if (currentVersion > LATEST_SCHEMA_VERSION) {
    throw new DbSchemaError(
      `This workspace uses database version ${currentVersion}, but this PayNote build supports version ${LATEST_SCHEMA_VERSION}. Update PayNote or restore a compatible backup.`,
    )
  }

  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`)

  db.exec('PRAGMA foreign_keys = OFF')

  try {
    for (const migration of MIGRATIONS) {
      if (migration.version <= currentVersion) {
        continue
      }

      if (migration.version > targetVersion) {
        break
      }

      if (migration.version !== currentVersion + 1) {
        throw new DbSchemaError(
          `Database version ${currentVersion} cannot be upgraded because migration ${migration.version} is out of sequence. Restore a backup or clear site data.`,
        )
      }

      try {
        db.transaction('IMMEDIATE', () => {
          for (const statement of migration.statements) {
            db.exec(statement)
          }

          db.exec(
            'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
            {
              bind: [migration.version, migration.name, new Date().toISOString()],
            },
          )
          db.exec(`PRAGMA user_version = ${migration.version}`)
        })
      } catch (error) {
        throw new DbSchemaError(
          `The database could not be upgraded to version ${migration.version}: ${errorMessage(error)}`,
        )
      }

      currentVersion = migration.version
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON')
  }

  if (currentVersion >= LATEST_SCHEMA_VERSION) {
    assertDatabaseHealth(db)
  }
  return currentVersion
}

export function assertDatabaseHealth(db: Database): void {
  const tables = db.selectObjects(
    `SELECT name FROM sqlite_master WHERE type = 'table'`,
  )
  const tableNames = new Set(
    tables.map((row) => (typeof row.name === 'string' ? row.name : String(row.name ?? ''))),
  )
  const missingTables = REQUIRED_TABLES.filter((table) => !tableNames.has(table))

  if (missingTables.length > 0) {
    throw new DbSchemaError(
      `The database is missing required tables: ${missingTables.join(', ')}. Restore a backup or clear site data.`,
    )
  }

  const quickCheck = db.selectValue('PRAGMA quick_check')

  if (quickCheck !== 'ok') {
    throw new DbSchemaError(
      'The database file appears to be damaged. Restore a backup or clear site data to start over.',
    )
  }

  const foreignKeyViolations = db.selectObjects('PRAGMA foreign_key_check')

  if (foreignKeyViolations.length > 0) {
    throw new DbSchemaError(
      'The database contains records that point to missing records. Restore a backup before continuing.',
    )
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown migration error.'
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') {
    return value
  }

  if (typeof value === 'bigint') {
    return Number(value)
  }

  return Number(value ?? 0)
}
