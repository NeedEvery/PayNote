import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { describe, it } from 'node:test'
import { DatabaseSync } from 'node:sqlite'

import { openServerDb, resolveDataPaths } from './db.ts'
import { ServerStore } from './store.ts'

function mkTmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'paynote-persist-'))
}

function bytes(file: string): Buffer | null {
  try {
    return fs.readFileSync(file)
  } catch {
    return null
  }
}

function totalSize(file: string): number {
  let total = 0
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      total += fs.statSync(file + suffix).size
    } catch {}
  }
  return total
}

function withEnv(overrides: Record<string, string | undefined>, fn: () => void): void {
  const saved = new Map<string, string | undefined>()
  for (const [key, value] of Object.entries(overrides)) {
    saved.set(key, process.env[key])
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    fn()
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

function runWorker(workerPath: string, dataDir: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--experimental-strip-types', workerPath, dataDir], {
      cwd: process.cwd(),
      env: { ...process.env },
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk) => { stdout += String(chunk) })
    child.stderr?.on('data', (chunk) => { stderr += String(chunk) })
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }))
  })
}

describe('persistent database deployment safety', () => {
  it('uses absolute project-local ./data by default', () => {
    withEnv({ PAYNOTE_DATA_DIR: undefined, PAYNOTE_DB_PATH: undefined }, () => {
      const paths = resolveDataPaths()
      assert.equal(paths.dataDir, path.resolve('./data'))
      assert.ok(path.isAbsolute(paths.dbPath))
      assert.equal(path.isAbsolute(path.relative(paths.dataDir, paths.dbPath)), false)
      assert.equal(path.relative(paths.dataDir, paths.dbPath).startsWith('..'), false)
      assert.equal(paths.markerPath, path.join(paths.dataDir, '.initialized'))
      assert.ok(path.isAbsolute(paths.markerPath))
    })
  })

  it('explicit data dir overrides PAYNOTE_DATA_DIR and resolves to absolute', () => {
    const dir = mkTmp()
    const envDir = path.join(dir, 'from-env')
    const cliDir = path.join(dir, 'from-cli')
    withEnv({ PAYNOTE_DATA_DIR: envDir, PAYNOTE_DB_PATH: undefined }, () => {
      const paths = resolveDataPaths({ dataDir: cliDir })
      assert.equal(paths.dataDir, cliDir)
      assert.equal(paths.dbPath, path.join(cliDir, 'database', 'paynote.sqlite'))
      assert.ok(path.isAbsolute(paths.dataDir))
      assert.ok(path.isAbsolute(paths.dbPath))
      assert.notEqual(paths.dataDir, envDir)
    })
  })

  it('first startup creates persistent db and marker; second startup reuses same db', () => {
    const dataDir = mkTmp()
    const first = openServerDb({ dataDir })
    const dbPath = first.path
    assert.ok(fs.existsSync(dbPath))
    assert.ok(fs.existsSync(path.join(dataDir, '.initialized')))
    assert.ok(first.schemaVersion > 0)
    const firstBytes = totalSize(dbPath)
    assert.ok(firstBytes > 0)
    first.db.close()

    const second = openServerDb({ dataDir })
    assert.equal(second.path, dbPath)
    assert.equal(second.schemaVersion, 12)
    assert.ok(totalSize(dbPath) > 0)
    assert.equal(fs.existsSync(path.join(dataDir, '.initialized')), true)
    second.db.close()
  })

  it('existing records and uploads survive restart and rebuild/clean deploy simulation', () => {
    const dir = mkTmp()
    const dataDir = path.join(dir, 'data')
    const opened = openServerDb({ dataDir })
    const store = new ServerStore(opened.db, opened.path)
    const ctx = { userId: 'u1', profile: 'business' } as const
    store.init(ctx)
    const customer = store.createCustomer(ctx, { fullName: 'Persist Me', phone: '999' }) as any
    const receipt = store.createReceipt(ctx, {
      receiptType: 'rent',
      customerId: customer.id,
      amountPaise: 12345,
      paymentMethod: 'cash',
      receiptDate: '2026-01-02',
    }) as any
    fs.writeFileSync(path.join(opened.uploadsDir, 'keep.txt'), 'upload-data')
    opened.db.close()

    fs.mkdirSync(path.join(dir, '.guchho'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'dist', 'index.html'), 'x')
    const clean = spawnSyncClean(dir)
    assert.equal(clean, 0)
    assert.equal(fs.existsSync(path.join(dir, 'dist')), false)
    assert.equal(fs.existsSync(opened.path), true)

    const reopened = openServerDb({ dataDir })
    const store2 = new ServerStore(reopened.db, reopened.path)
    assert.equal((store2.getCustomer(ctx, customer.id) as any).fullName, 'Persist Me')
    assert.equal((store2.getReceipt(ctx, receipt.id) as any).amountPaise, 12345)
    assert.equal(fs.readFileSync(path.join(reopened.uploadsDir, 'keep.txt'), 'utf8'), 'upload-data')
    reopened.db.close()
  })

  it('missing DB after initialization fails safely without creating replacement', () => {
    const dataDir = mkTmp()
    const opened = openServerDb({ dataDir })
    const dbPath = opened.path
    opened.db.close()
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.rmSync(dbPath + suffix, { force: true })
      } catch {}
    }
    assert.throws(
      () => openServerDb({ dataDir }),
      /previously initialized|Refusing to create a new empty database/,
    )
    assert.equal(fs.existsSync(dbPath), false)
  })

  it('corrupted DB fails startup and is not replaced', () => {
    const dataDir = mkTmp()
    const opened = openServerDb({ dataDir })
    const dbPath = opened.path
    opened.db.close()
    fs.writeFileSync(dbPath, Buffer.from('not-a-sqlite-db'))
    const before = bytes(dbPath)
    assert.throws(
      () => openServerDb({ dataDir }),
      /integrity check failed|Failed to open existing database|NOT modified or replaced/,
    )
    assert.deepEqual(bytes(dbPath), before)
  })

  it('missing/unwritable persistent storage gives clear diagnostic', () => {
    const dir = mkTmp()
    const blocker = path.join(dir, 'data-file')
    fs.writeFileSync(blocker, 'x')
    assert.throws(
      () => openServerDb({ dataDir: blocker }),
      /not a directory|Persistent storage is not available|PAYNOTE_DATA_DIR/,
    )
  })

  it('custom PAYNOTE_DATA_DIR works and keeps db under persistent dir', () => {
    const custom = path.join(mkTmp(), 'volume', 'paynote')
    const opened = openServerDb({ dataDir: custom })
    assert.equal(opened.path, path.join(custom, 'database', 'paynote.sqlite'))
    assert.ok(path.isAbsolute(opened.path))
    assert.ok(path.isAbsolute(opened.dataDir))
    assert.ok(path.isAbsolute(opened.uploadsDir))
    assert.ok(path.isAbsolute(opened.backupsDir))
    assert.ok(fs.existsSync(path.join(custom, 'uploads')))
    assert.ok(fs.existsSync(path.join(custom, 'backups')))
    opened.db.close()
  })

  it('explicit dbPath is preserved and uses the requested data dir', () => {
    const dir = mkTmp()
    const dataDir = path.join(dir, 'volume')
    const dbPath = path.join(dir, 'custom.sqlite')
    const opened = openServerDb({ dbPath, dataDir })
    assert.equal(opened.path, dbPath)
    assert.equal(resolveDataPaths({ dbPath, dataDir }).markerPath, path.join(dataDir, '.initialized'))
    opened.db.close()
  })

  it('normal restarts do not create unnecessary migration backups', () => {
    const dataDir = mkTmp()
    const opened = openServerDb({ dataDir })
    opened.db.close()
    const paths = resolveDataPaths({ dataDir })
    assert.equal(fs.existsSync(paths.backupsDir) ? fs.readdirSync(paths.backupsDir).length : 0, 0)
    const reopened = openServerDb({ dataDir })
    reopened.db.close()
    assert.equal(fs.readdirSync(paths.backupsDir).length, 0)
  })

  it('pre-migration backup is created before applying pending migrations', () => {
    const dataDir = mkTmp()
    const opened = openServerDb({ dataDir })
    opened.db.close()
    const paths = resolveDataPaths({ dataDir })
    const reopened = openServerDb({
      dataDir,
      migrationsForTest: [{
        version: 999001,
        name: 'test_pending',
        sql: ['CREATE TABLE IF NOT EXISTS _test_pending(id TEXT PRIMARY KEY)'],
      }],
    })
    const migrations = reopened.db.prepare('SELECT version FROM schema_migrations WHERE version=999001').all() as Array<{ version: number }>
    reopened.db.close()
    assert.equal(migrations.length, 1)
    assert.equal(Number(migrations[0].version), 999001)
    assert.ok(fs.readdirSync(paths.backupsDir).some((name) => name.startsWith('paynote-pre-migration-')))
  })

  it('failed migration preserves backup and does not commit partial changes', () => {
    const dataDir = mkTmp()
    const opened = openServerDb({ dataDir })
    opened.db.close()
    const paths = resolveDataPaths({ dataDir })
    const beforeDb = bytes(paths.dbPath)
    assert.throws(() => openServerDb({
      dataDir,
      migrationsForTest: [{
        version: 999002,
        name: 'broken_test',
        sql: [
          'CREATE TABLE IF NOT EXISTS _should_not_exist(id TEXT PRIMARY KEY)',
          'THIS IS NOT SQL',
        ],
      }],
    }), /migration 999002|broken_test|preserved/)

    const backups = fs.readdirSync(paths.backupsDir).filter((name) => name.startsWith('paynote-pre-migration-'))
    assert.ok(backups.length >= 1)

    const db = new DatabaseSync(paths.dbPath)
    const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='_should_not_exist'").get() as any
    const migration = db.prepare('SELECT version FROM schema_migrations WHERE version=999002').get() as any
    db.close()
    assert.equal(row?.name, undefined)
    assert.equal(migration?.version, undefined)
    assert.ok(beforeDb)
  })

  it('concurrent startups do not corrupt or duplicate schema state', async () => {
    const dir = mkTmp()
    const dataDir = path.join(dir, 'data')
    const workerPath = path.join(dir, 'worker.mjs')
    const dbModule = pathToFileURL(path.resolve('server/src/db.ts')).href
    fs.writeFileSync(workerPath, `import { openServerDb } from ${JSON.stringify(dbModule)}\nconst opened = openServerDb({ dataDir: process.argv[2] })\nopened.db.close()\n`)

    const results = await Promise.all([
      runWorker(workerPath, dataDir),
      runWorker(workerPath, dataDir),
      runWorker(workerPath, dataDir),
    ])
    for (const result of results) {
      assert.equal(result.code, 0, result.stderr || result.stdout)
    }

    const opened = openServerDb({ dataDir })
    const rows = opened.db.prepare('SELECT version, COUNT(*) as c FROM schema_migrations GROUP BY version').all() as Array<{ version: number; c: number }>
    for (const row of rows) assert.equal(Number(row.c), 1)
    opened.db.close()
  })

  it('deleteAllData and deleteWorkspaceData remove accounts and all workspace records', () => {
    const opened = openServerDb({ dataDir: mkTmp() })
    const store = new ServerStore(opened.db, opened.path)
    const ctx = { userId: 'owner-1', profile: 'business' } as const
    store.init(ctx)

    store.createAccount(ctx, { name: 'Main Bank', accountType: 'bank' })
    store.createTransaction(ctx, { kind: 'expense', category: 'supplies', account: 'Main Bank', amountPaise: 10000, transactionDate: '2026-05-02' })
    store.createLoan(ctx, { direction: 'lent', principalPaise: 50000, startDate: '2026-05-03' })

    store.deleteAllData(ctx)
    for (const table of ['accounts', 'transactions', 'loans', 'customers', 'properties', 'receipts', 'settings']) {
      const row = opened.db.prepare(`SELECT COUNT(*) as c FROM ${table} WHERE workspace_id=? AND profile=?`).get(ctx.userId, ctx.profile) as { c: number }
      if (table === 'settings') {
        assert.ok(Number(row.c) > 0, `${table} should keep default settings`)
      } else {
        assert.equal(Number(row.c), 0, `${table} should be empty after deleteAllData`)
      }
    }

    store.createAccount(ctx, { name: 'Main Bank', accountType: 'bank' })
    store.deleteWorkspaceData(ctx.userId)
    for (const table of ['accounts', 'transactions', 'loans', 'customers', 'properties', 'receipts', 'settings']) {
      const row = opened.db.prepare(`SELECT COUNT(*) as c FROM ${table} WHERE workspace_id=?`).get(ctx.userId) as { c: number }
      assert.equal(Number(row.c), 0, `${table} should be empty after deleteWorkspaceData`)
    }
    opened.db.close()
  })

  it('restoreBackup does not duplicate receipt transactions', () => {
    const opened = openServerDb({ dataDir: mkTmp() })
    const store = new ServerStore(opened.db, opened.path)
    const ctx = { userId: 'owner-1', profile: 'business' } as const
    store.init(ctx)

    const cash = store.createAccount(ctx, { name: 'Cash', accountType: 'cash' })
    store.createReceipt(ctx, {
      receiptType: 'rent',
      receiptDate: '2026-05-01',
      amountPaise: 100000,
      paymentMethod: 'cash',
      status: 'paid',
    })

    const count = () => Number(
      (opened.db.prepare('SELECT COUNT(*) as c FROM transactions WHERE workspace_id=? AND profile=?').get(ctx.userId, ctx.profile) as { c: number }).c,
    )
    const history = () => store.listAccountTransactions(ctx, cash.id) as { total: number; items: Array<{ id: string; amountPaise: number }> }
    const before = count()
    const beforeHistory = history()
    const backup = store.exportBackup(ctx)

    for (const mode of ['merge', 'replace'] as const) {
      store.restoreBackup(ctx, backup, mode)
      const after = history()
      assert.equal(count(), before, `${mode} should not duplicate transactions`)
      assert.equal(after.total, beforeHistory.total)
      assert.equal(after.items.reduce((sum, row) => sum + Number(row.amountPaise), 0), 100000)
      assert.equal(new Set(after.items.map((row) => row.id)).size, after.items.length)
    }

    opened.db.close()
  })
})

function spawnSyncClean(dir: string): number | null {
  return spawnSync(process.execPath, [path.resolve('scripts/clean.mjs')], { cwd: dir }).status
}
