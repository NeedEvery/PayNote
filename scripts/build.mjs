import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const packageJson = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
)

// guchho leaves `import.meta.env` untouched by default, so bake the public
// PAYNOTE_* values into the bundle with a `define`. Only non-secret values are
// ever exposed here — the API holds all secrets server-side on Homedroid.
export function publicEnv() {
  const env = {}

  for (const key of ['PAYNOTE_MODE', 'PAYNOTE_API_BASE']) {
    const value = process.env[key]
    if (typeof value === 'string') {
      env[key] = value
    }
  }

  if (!env.PAYNOTE_MODE) {
    env.PAYNOTE_MODE = 'offline'
  }

  // Self-hosted builds call the API on the same origin by default. Set
  // PAYNOTE_API_BASE for split-origin deployments (scheme + host only).

  return env
}

export function buildInfo() {
  const env = publicEnv()
  return {
    mode: env.PAYNOTE_MODE,
    apiBase: env.PAYNOTE_API_BASE ?? '',
    version: packageJson.version,
  }
}

export function connectOrigins() {
  const origins = new Set()

  for (const key of ['PAYNOTE_API_BASE', 'PAYNOTE_PUBLIC_APP_URL']) {
    const value = process.env[key]
    if (!value) continue

    try {
      const url = new URL(value)
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        origins.add(url.origin)
      }
    } catch {
      continue
    }
  }

  return [...origins].join(' ')
}

export function createBuildOptions() {
  return {
    entrypoints: [
      'index.html',
      { in: 'src/db/sqlite.worker.ts', out: 'sqlite.worker' },
    ],
    outdir: 'dist',
    format: 'esm',
    loader: {
      '.wasm': 'file',
      '.webmanifest': 'file',
    },
    define: {
      __APP_VERSION__: JSON.stringify(packageJson.version),
      'import.meta.env': JSON.stringify(publicEnv()),
    },
    minify: true,
  }
}

const pwaFiles = ['manifest.webmanifest', 'robots.txt']

function copyPwaFiles(outdir) {
  for (const file of pwaFiles) {
    copyFileSync(new URL(`../${file}`, import.meta.url), join(outdir, file))
  }

  mkdirSync(join(outdir, 'public'), { recursive: true })
  copyFileSync(
    new URL('../public/favicon.svg', import.meta.url),
    join(outdir, 'public', 'favicon.svg'),
  )

  const indexPath = join(outdir, 'index.html')
  const html = readFileSync(indexPath, 'utf8').replace(
    '__PAYNOTE_CONNECT_ORIGINS__',
    connectOrigins(),
  )
  writeFileSync(indexPath, html)
  const assets = new Set([
    './',
    './index.html',
    './manifest.webmanifest',
    './public/favicon.svg',
    './sqlite.worker.js',
  ])

  for (const match of html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)) {
    const path = match[1]

    if (path.startsWith('./assets/')) {
      assets.add(path)
    }
  }

  for (const file of readdirSync(join(outdir, 'assets'))) {
    if (file.endsWith('.wasm')) {
      assets.add(`./assets/${file}`)
    }
  }

  const serviceWorker = readFileSync(new URL('../sw.js', import.meta.url), 'utf8').replace(
    '/* __BUILD_ASSETS__ */',
    [...assets].map((path) => `  '${path}',`).join('\n'),
  )

  writeFileSync(join(outdir, 'sw.js'), serviceWorker)
}

async function runNativeBuild(buildOptions) {
  const { build } = await import('guchho')
  const result = await build({
    ...buildOptions,
    metafile: true,
  })

  for (const warning of result.warnings) {
    console.warn(warning.text)
  }

  for (const output of result.outputs ?? []) {
    console.log(`${output.path} ${output.size} B`)
  }
  console.log(`Built in ${result.duration ?? 0}ms`)
}

async function runWasmBuild(buildOptions) {
  const { runCli } = await import('@guchho/wasm')
  const args = ['build']
  for (const entry of buildOptions.entrypoints) {
    if (typeof entry === 'string') args.push(entry)
    else args.push(entry.in)
  }
  args.push(`--outdir=${buildOptions.outdir}`)
  args.push('--minify')
  for (const [ext, loader] of Object.entries(buildOptions.loader ?? {})) {
    args.push(`--loader:${ext}=${loader}`)
  }
  for (const [key, value] of Object.entries(buildOptions.define ?? {})) {
    args.push(`--define:${key}=${value}`)
  }

  // wasm CLI tries to eval guchho.config.js by spawning node and fails in its sandbox;
  // hide config for the duration of the build.
  const configPath = new URL('../guchho.config.js', import.meta.url)
  const backupPath = new URL('../guchho.config.js.bak-build', import.meta.url)
  const { renameSync, existsSync, rmSync } = await import('node:fs')
  let moved = false
  if (existsSync(configPath)) {
    renameSync(configPath, backupPath)
    moved = true
  }
  try {
    const code = await runCli(args)
    if (code !== 0) throw new Error(`guchho wasm build failed with exit code ${code}`)
  } finally {
    if (moved) renameSync(backupPath, configPath)
  }

  // wasm CLI preserves entry path (dist/src/db/sqlite.worker.js); native uses {out}.
  const nestedWorker = join(buildOptions.outdir, 'src', 'db', 'sqlite.worker.js')
  const flatWorker = join(buildOptions.outdir, 'sqlite.worker.js')
  if (existsSync(nestedWorker) && !existsSync(flatWorker)) {
    renameSync(nestedWorker, flatWorker)
  }
  if (existsSync(join(buildOptions.outdir, 'src'))) {
    rmSync(join(buildOptions.outdir, 'src'), { recursive: true, force: true })
  }
}

async function runBuild() {
  if (process.argv.includes('--full')) {
    process.env.PAYNOTE_MODE = 'selfhosted'
    delete process.env.PAYNOTE_API_BASE
  }

  const buildOptions = createBuildOptions()
  const useWasm = process.argv.includes('--wasm')

  try {
    if (useWasm) await runWasmBuild(buildOptions)
    else await runNativeBuild(buildOptions)

    copyPwaFiles(buildOptions.outdir)

    const info = buildInfo()
    writeFileSync(
      join(buildOptions.outdir, 'paynote-build.json'),
      `${JSON.stringify({ ...info, builtAt: new Date().toISOString() }, null, 2)}\n`,
    )
  } catch (error) {
    if (error && typeof error === 'object' && Array.isArray(error.errors)) {
      for (const message of error.errors) {
        console.error(message.text)
      }
    } else {
      console.error(error)
    }

    process.exitCode = 1
  }
}

const isMain = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href === import.meta.url
  : false

if (isMain) {
  await runBuild()
}
