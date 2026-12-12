import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { serve } from 'guchho'

import { createBuildOptions } from './build.mjs'

const host = '127.0.0.1'
const port = 5173
const outdir = '.guchho'
const pwaFiles = ['manifest.webmanifest', 'robots.txt']

function copyPwaFiles() {
  for (const file of pwaFiles) {
    copyFileSync(new URL(`../${file}`, import.meta.url), join(outdir, file))
  }

  mkdirSync(join(outdir, 'public'), { recursive: true })
  copyFileSync(
    new URL('../public/favicon.svg', import.meta.url),
    join(outdir, 'public', 'favicon.svg'),
  )
}

const server = await serve({
  build: {
    ...createBuildOptions(),
    outdir,
  },
  server: {
    host,
    port,
    fallback: 'index.html',
  },
})

await server.context.watch({ delay: 150 })
copyPwaFiles()

const timer = setInterval(() => {
  server
    .rebuild()
    .then(copyPwaFiles)
    .catch((error) => {
      console.error(error)
    })
}, 250)

const shutdown = async () => {
  clearInterval(timer)
  await server.close()
  process.exit(0)
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)

console.log(`Dev server: ${server.url}`)
