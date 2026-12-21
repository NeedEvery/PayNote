import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const mode = process.argv[2] === 'start' ? 'start' : 'dev'

if (mode === 'start' && process.argv.length > 4) {
  console.error('Usage: npm run start:full -- [persistent-data-directory]')
  process.exit(1)
}

const dataDirArg = mode === 'start' ? process.argv[3] : undefined
if (dataDirArg !== undefined && !dataDirArg.trim()) {
  console.error('Persistent data directory cannot be empty.')
  process.exit(1)
}
const cliDataDir = dataDirArg ? resolve(dataDirArg) : undefined

const DEV_UI_ORIGIN = 'http://127.0.0.1:5173'
const DEFAULT_API_PORT = 8787
const DIST_DIR = join(repoRoot, 'dist')
const BUILD_INFO_PATH = join(DIST_DIR, 'paynote-build.json')

function toPort(value, fallback) {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 ? port : fallback
}

function signalGroup(child, signal) {
  try {
    process.kill(-child.pid, signal)
  } catch (error) {
    try {
      child.kill(signal)
    } catch (fallbackError) {
      void error
      void fallbackError
    }
  }
}

function killTree(child) {
  if (!child || !child.pid) return
  if (child.exitCode !== null || child.signalCode !== null) return

  if (process.platform === 'win32') {
    const taskkill = process.env.SystemRoot
      ? join(process.env.SystemRoot, 'System32', 'taskkill.exe')
      : 'taskkill'
    spawnSync(taskkill, ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    return
  }

  signalGroup(child, 'SIGTERM')

  const timer = setTimeout(() => signalGroup(child, 'SIGKILL'), 4000)
  timer.unref()
}

function waitForClose(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  return new Promise((resolve) => child.once('close', resolve))
}

function runDevelopment() {
  const apiPort = toPort(process.env.PAYNOTE_API_PORT, DEFAULT_API_PORT)
  const apiOrigin = `http://127.0.0.1:${apiPort}`
  const baseEnv = { ...process.env }

  const api = spawn(
    process.execPath,
    ['--watch', '--experimental-strip-types', 'server/src/index.ts'],
    {
      cwd: repoRoot,
      env: {
        ...baseEnv,
        PORT: String(apiPort),
        PAYNOTE_CORS_ORIGIN: baseEnv.PAYNOTE_CORS_ORIGIN ?? DEV_UI_ORIGIN,
      },
      stdio: 'inherit',
      detached: process.platform !== 'win32',
    },
  )

  const ui = spawn(process.execPath, ['scripts/dev.mjs'], {
    cwd: repoRoot,
    env: {
      ...baseEnv,
      PAYNOTE_MODE: baseEnv.PAYNOTE_MODE ?? 'selfhosted',
      PAYNOTE_API_BASE: baseEnv.PAYNOTE_API_BASE ?? apiOrigin,
    },
    stdio: 'inherit',
    detached: process.platform !== 'win32',
  })

  const children = [
    { name: 'API', child: api },
    { name: 'UI', child: ui },
  ]

  let shuttingDown = false

  const shutdown = (code) => {
    if (shuttingDown) return
    shuttingDown = true

    for (const { child } of children) killTree(child)

    const timer = setTimeout(() => process.exit(code), 5000)
    timer.unref()

    Promise.all(children.map(({ child }) => waitForClose(child))).then(() => {
      process.exit(code)
    })
  }

  for (const { name, child } of children) {
    child.on('error', (error) => {
      console.error(`${name} failed to start:`, error)
      shutdown(1)
    })

    child.on('close', (code, signal) => {
      if (shuttingDown) return
      const reason = signal ? `signal ${signal}` : `code ${code ?? 0}`
      console.error(`${name} exited (${reason}); stopping the other process.`)
      shutdown(code ?? 1)
    })
  }

  process.once('SIGINT', () => shutdown(0))
  process.once('SIGTERM', () => shutdown(0))

  console.log(`Dev API: ${apiOrigin}`)
  console.log(`Dev UI:  ${DEV_UI_ORIGIN}`)
}

function readBuildInfo() {
  try {
    return JSON.parse(readFileSync(BUILD_INFO_PATH, 'utf8'))
  } catch {
    return null
  }
}

function checkProductionBuild() {
  if (!existsSync(join(DIST_DIR, 'index.html'))) {
    console.error('PayNote: dist/index.html was not found.')
    console.error('PayNote: build the UI first with "npm run build:full".')
    process.exit(1)
  }

  const info = readBuildInfo()
  const builtMode = typeof info?.mode === 'string' ? info.mode : 'unknown'
  const apiBase = typeof info?.apiBase === 'string' ? info.apiBase : ''
  const problems = []

  if (builtMode !== 'selfhosted') {
    problems.push(
      `dist/ was built in "${builtMode}" mode, so the UI will not call this server's API.`,
    )
  }

  if (apiBase) {
    problems.push(
      `dist/ was built with PAYNOTE_API_BASE="${apiBase}", so the UI will bypass this server's API.`,
    )
  }

  if (problems.length === 0) return

  if (process.env.PAYNOTE_ALLOW_OFFLINE_BUILD === '1') {
    console.warn(
      'PayNote: warning: incompatible UI build; continuing because PAYNOTE_ALLOW_OFFLINE_BUILD=1.',
    )
    for (const problem of problems) console.warn(`PayNote: ${problem}`)
    return
  }

  console.error('PayNote: refusing to start start:full with an incompatible UI build:')
  for (const problem of problems) console.error(`  - ${problem}`)
  console.error('PayNote: rebuild for single-port production with "npm run build:full".')
  console.error('PayNote: set PAYNOTE_ALLOW_OFFLINE_BUILD=1 to override.')
  process.exit(1)
}

async function runProduction() {
  checkProductionBuild()

  const port = toPort(process.env.PORT, DEFAULT_API_PORT)
  const host = process.env.HOST ?? '0.0.0.0'

  let db
  let server

  try {
    const { createPaynoteHandler } = await import('../server/src/index.ts')
    const { createStaticHandler } = await import('./serve.mjs')

    const opened = createPaynoteHandler({
      port,
      db: cliDataDir ? { dataDir: cliDataDir } : undefined,
    })
    db = opened.db
    const apiHandler = opened.handler
    const serveStatic = createStaticHandler()

    server = createServer((request, response) => {
      let pathname

      try {
        pathname = new URL(request.url ?? '/', 'http://localhost').pathname
      } catch {
        response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
        response.end('Bad Request')
        return
      }

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        Promise.resolve(apiHandler(request, response)).catch((error) => {
          console.error(error)
          if (response.writableEnded) return
          if (!response.headersSent) {
            response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
          }
          response.end(JSON.stringify({ ok: false, error: 'Internal server error' }))
        })
        return
      }

      serveStatic(request, response)
    })

    let closing = false
    let finished = false

    const finish = (code) => {
      if (finished) return
      finished = true

      try {
        db?.close()
      } catch (error) {
        void error
      }

      process.exit(code)
    }

    const shutdown = (code = 0) => {
      if (closing) return
      closing = true

      console.log('PayNote: shutting down...')

      const timer = setTimeout(() => {
        server.closeAllConnections?.()
        finish(code)
      }, 5000)
      timer.unref()

      server.close(() => {
        clearTimeout(timer)
        finish(code)
      })
      server.closeIdleConnections?.()
    }

    server.on('error', (error) => {
      console.error('PayNote full server failed:', error)

      try {
        db?.close()
      } catch (closeError) {
        void closeError
      }

      process.exit(1)
    })

    process.once('SIGINT', () => shutdown(0))
    process.once('SIGTERM', () => shutdown(0))

    server.listen(port, host, () => {
      const urlHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host
      console.log(`PayNote: serving UI and API on http://${urlHost}:${port}`)
      console.log(`PayNote: static files from dist/, API at /api/*`)
    })
  } catch (error) {
    try {
      db?.close()
    } catch (closeError) {
      void closeError
    }

    console.error('PayNote full server failed to start:', error)
    process.exit(1)
  }
}

if (mode === 'start') {
  await runProduction()
} else {
  runDevelopment()
}
