import { existsSync, statSync } from 'node:fs'
import { extname, parse, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { resolveDataPaths } from '../server/src/db.ts'

const DEFAULT_PORT = 8787
const SIDECAR_SUFFIXES = ['-wal', '-shm', '-journal']
const DB_EXTENSIONS = new Set(['.db', '.sqlite', '.sqlite3'])

function toPort(value, fallback) {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 ? port : fallback
}

function configuredPorts() {
  const values = [process.env.PORT, process.env.PAYNOTE_API_PORT, String(DEFAULT_PORT)]
  return [...new Set(values.map((value) => toPort(value, DEFAULT_PORT)))]
}

function configuredDbPath(dataDirArg) {
  if (process.env.PAYNOTE_DB_PATH) return resolve(process.env.PAYNOTE_DB_PATH)
  return resolveDataPaths({
    dataDir: dataDirArg ? resolve(dataDirArg) : undefined,
  }).dbPath
}

function assertSafePath(dbPath) {
  const root = parse(dbPath).root
  const cwd = resolve('.')

  if (!dbPath || dbPath === root || dbPath === cwd) {
    throw new Error(`Refusing to use unsafe database path: ${dbPath}`)
  }

  if (!DB_EXTENSIONS.has(extname(dbPath).toLowerCase())) {
    throw new Error(
      `Refusing to use a file that does not look like a SQLite database: ${dbPath}`,
    )
  }

  if (existsSync(dbPath) && statSync(dbPath).isDirectory()) {
    throw new Error(`Refusing to use a directory as a database: ${dbPath}`)
  }
}

async function isPaynoteServerRunning(port) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 800)

  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: controller.signal,
    })
    if (!response.ok) return false
    const payload = await response.json().catch(() => null)
    return payload?.service === 'paynote-server'
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

async function assertServerStopped() {
  for (const port of configuredPorts()) {
    if (await isPaynoteServerRunning(port)) {
      throw new Error(
        `A PayNote server is running on port ${port}. Stop "npm run start:full" before repairing the database.`,
      )
    }
  }
}

async function confirmRepair(dbPath) {
  if (!stdin.isTTY) {
    throw new Error('Refusing to modify the database without confirmation. Re-run with --yes.')
  }

  const prompt = createInterface({ input: stdin, output: stdout })

  try {
    const answer = await prompt.question(
      `Type "dedupe" to remove unreferenced receipt transactions in ${dbPath}: `,
    )
    return answer.trim().toLowerCase() === 'dedupe'
  } finally {
    prompt.close()
  }
}

function backupPathFor(dbPath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return `${dbPath}.dedupe-${stamp}.bak`
}

function analyze(db) {
  const payments = db.prepare(
    `SELECT id, workspace_id as workspaceId, profile, receipt_id as receiptId,
            amount_paise as amountPaise, payment_date as paymentDate, account
     FROM receipt_payments
     WHERE transaction_id IS NULL AND deleted_at IS NULL`,
  ).all()

  const candidate = db.prepare(
    `SELECT t.id FROM transactions t
     WHERE t.workspace_id=? AND t.profile=? AND t.receipt_id=?
       AND t.deleted_at IS NULL AND t.kind IN ('income','expense')
       AND t.amount_paise=? AND t.transaction_date=? AND lower(t.account)=lower(?)
       AND NOT EXISTS (
         SELECT 1 FROM receipt_payments rp
         WHERE rp.transaction_id=t.id AND rp.deleted_at IS NULL
       )
     ORDER BY t.created_at ASC LIMIT 2`,
  )

  const link = db.prepare('UPDATE receipt_payments SET transaction_id=? WHERE id=?')
  let backfilled = 0

  for (const payment of payments) {
    const matches = candidate.all(
      payment.workspaceId,
      payment.profile,
      payment.receiptId,
      payment.amountPaise,
      payment.paymentDate,
      payment.account || 'cash',
    )
    if (matches.length > 1) {
      throw new Error(
        `Ambiguous transaction match for receipt payment ${payment.id}; no changes were made.`,
      )
    }
    if (matches.length === 1) {
      link.run(matches[0].id, payment.id)
      backfilled += 1
    }
  }

  const orphans = db.prepare(
    `SELECT COUNT(*) as count FROM transactions t
     WHERE t.receipt_id IS NOT NULL AND t.deleted_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM receipt_payments rp
         WHERE rp.workspace_id=t.workspace_id AND rp.profile=t.profile
           AND rp.transaction_id=t.id AND rp.deleted_at IS NULL
       )`,
  ).get().count

  return { backfilled, orphans }
}

async function main() {
  const args = process.argv.slice(2)
  const known = new Set(['--yes', '-y', '--dry-run'])
  const positionals = args.filter((arg) => !arg.startsWith('--'))
  const unknown = args.filter((arg) => arg.startsWith('--') && !known.has(arg))

  if (unknown.length > 0) {
    throw new Error(`Unknown option: ${unknown[0]}`)
  }
  if (positionals.length > 1) {
    throw new Error(
      'Usage: npm run db:dedupe -- [persistent-data-directory] [--dry-run] [--yes]',
    )
  }
  const dataDirArg = positionals[0]
  if (dataDirArg !== undefined && !dataDirArg.trim()) {
    throw new Error('Persistent data directory cannot be empty.')
  }

  const yes = args.includes('--yes') || args.includes('-y')
  const dryRun = args.includes('--dry-run')
  const dbPath = configuredDbPath(dataDirArg)

  assertSafePath(dbPath)

  if (!existsSync(dbPath)) {
    console.log(`No database found at ${dbPath}; nothing to repair.`)
    return
  }

  await assertServerStopped()

  for (const suffix of SIDECAR_SUFFIXES) {
    if (existsSync(`${dbPath}${suffix}`)) {
      throw new Error(
        `Found ${dbPath}${suffix}. Stop "npm run start:full" and let SQLite checkpoint before repairing.`,
      )
    }
  }

  if (!dryRun && !yes && !(await confirmRepair(dbPath))) {
    console.log('Repair cancelled.')
    return
  }

  const db = new DatabaseSync(dbPath)
  let inTransaction = false

  try {
    db.exec('BEGIN IMMEDIATE')
    inTransaction = true
    const { backfilled, orphans } = analyze(db)
    db.exec('ROLLBACK')
    inTransaction = false

    console.log(`Database: ${dbPath}`)
    console.log(`Receipt payments without a linked transaction: ${backfilled} matched`)
    console.log(`Unreferenced receipt-linked transactions: ${orphans}`)

    if (dryRun) {
      console.log('Dry run; no changes made.')
      return
    }
    if (backfilled === 0 && orphans === 0) {
      console.log('Nothing to repair.')
      return
    }

    const backup = backupPathFor(dbPath)
    db.prepare('VACUUM INTO ?').run(backup)
    console.log(`Backup written to ${backup}`)

    db.exec('BEGIN IMMEDIATE')
    inTransaction = true
    const result = analyze(db)
    const deleted = db.prepare(
      `DELETE FROM transactions
       WHERE receipt_id IS NOT NULL AND deleted_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM receipt_payments rp
           WHERE rp.workspace_id=transactions.workspace_id
             AND rp.profile=transactions.profile
             AND rp.transaction_id=transactions.id
             AND rp.deleted_at IS NULL
         )`,
    ).run().changes
    db.exec('COMMIT')
    inTransaction = false

    console.log(`Receipt payments linked: ${result.backfilled}`)
    console.log(`Duplicate/orphan transactions deleted: ${deleted}`)
    console.log('Repair complete. Start "npm run start:full" to reload the server.')
  } catch (error) {
    if (inTransaction) db.exec('ROLLBACK')
    throw error
  } finally {
    db.close()
  }
}

main().catch((error) => {
  console.error(`PayNote transaction repair failed: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 1
})
