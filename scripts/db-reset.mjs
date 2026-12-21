import { existsSync, rmSync, statSync } from 'node:fs'
import { extname, parse, resolve, join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'

const DEFAULT_DATA_DIR = './data'
const DEFAULT_DB_PATH = join(DEFAULT_DATA_DIR, 'database', 'paynote.sqlite')
const LEGACY_DB_PATH = join(DEFAULT_DATA_DIR, 'paynote.sqlite')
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

function configuredDbPath() {
  if (process.env.PAYNOTE_DB_PATH) return resolve(process.env.PAYNOTE_DB_PATH)
  const dataDir = resolve(process.env.PAYNOTE_DATA_DIR ?? DEFAULT_DATA_DIR)
  const preferred = resolve(join(dataDir, 'database', 'paynote.sqlite'))
  const legacy = resolve(LEGACY_DB_PATH)
  if (!process.env.PAYNOTE_DATA_DIR && existsSync(legacy) && !existsSync(preferred)) return legacy
  return preferred
}

function databaseFiles(dbPath) {
  const files = [dbPath, ...SIDECAR_SUFFIXES.map((suffix) => `${dbPath}${suffix}`)]
  const dataDir = resolve(process.env.PAYNOTE_DATA_DIR ?? DEFAULT_DATA_DIR)
  const extras = [
    join(dataDir, '.initialized'),
    join(dataDir, '.paynote-db.lock'),
  ]
  for (const file of extras) {
    if (!files.includes(file)) files.push(file)
  }
  return files
}

function assertSafePath(dbPath) {
  const root = parse(dbPath).root
  const cwd = resolve('.')

  if (!dbPath || dbPath === root) {
    throw new Error(`Refusing to delete unsafe database path: ${dbPath}`)
  }

  if (dbPath === cwd) {
    throw new Error('Refusing to delete the project directory.')
  }

  if (!DB_EXTENSIONS.has(extname(dbPath).toLowerCase())) {
    throw new Error(
      `Refusing to delete a file that does not look like a SQLite database: ${dbPath}`,
    )
  }

  if (existsSync(dbPath) && statSync(dbPath).isDirectory()) {
    throw new Error(`Refusing to delete a directory: ${dbPath}`)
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
        `A PayNote server is running on port ${port}. Stop "npm run start:full" before resetting the database.`,
      )
    }
  }
}

async function confirmReset(dbPath) {
  if (!stdin.isTTY) {
    throw new Error('Refusing to delete without confirmation. Re-run with --yes.')
  }

  const prompt = createInterface({ input: stdin, output: stdout })

  try {
    const answer = await prompt.question(
      `Type "reset" to permanently delete ${dbPath} (users, sessions, and all records): `,
    )
    return answer.trim().toLowerCase() === 'reset'
  } finally {
    prompt.close()
  }
}

function deleteFiles(files) {
  let deleted = 0

  for (const file of files) {
    if (!existsSync(file)) {
      continue
    }

    try {
      rmSync(file, { force: true })
    } catch (error) {
      if (error?.code === 'EBUSY' || error?.code === 'EPERM') {
        throw new Error(
          `Could not delete ${file}. Stop "npm run start:full" and try again.`,
        )
      }
      throw error
    }

    deleted += 1
    console.log(`Deleted ${file}`)
  }

  return deleted
}

async function main() {
  const args = new Set(process.argv.slice(2))
  const known = new Set(['--yes', '-y', '--dry-run'])
  const unknown = [...args].filter((arg) => !known.has(arg))

  if (unknown.length > 0) {
    throw new Error(`Unknown option: ${unknown[0]}`)
  }

  const yes = args.has('--yes') || args.has('-y')
  const dryRun = args.has('--dry-run')
  const dbPath = configuredDbPath()
  const files = databaseFiles(dbPath)

  assertSafePath(dbPath)
  await assertServerStopped()

  if (dryRun) {
    const existing = files.filter((file) => existsSync(file))
    console.log(`Database path: ${dbPath}`)
    console.log(
      existing.length > 0
        ? `Would delete:\n${existing.map((file) => `  ${file}`).join('\n')}`
        : 'No database files found; nothing to delete.',
    )
    return
  }

  if (!yes && !(await confirmReset(dbPath))) {
    console.log('Reset cancelled.')
    return
  }

  const deleted = deleteFiles(files)

  if (deleted === 0) {
    console.log(`No database files found at ${dbPath}; nothing to delete.`)
  } else {
    console.log('PayNote server database reset. Start it again with "npm run start:full".')
    console.log('Backup files in PAYNOTE_BACKUP_DIR were not changed.')
  }
}

main().catch((error) => {
  console.error(`PayNote database reset failed: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 1
})
