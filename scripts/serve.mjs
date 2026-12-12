import { createReadStream, statSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../dist', import.meta.url))

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
}

function sendFile(request, response, filePath, statusCode) {
  const extension = extname(filePath).toLowerCase()
  const name = filePath.slice(filePath.lastIndexOf(sep) + 1)
  const cacheControl =
    filePath.includes(`${sep}assets${sep}`)
      ? 'public, max-age=31536000, immutable'
      : name === 'index.html' || name === 'sw.js'
        ? 'no-cache'
        : 'public, max-age=3600'

  response.writeHead(statusCode, {
    'Content-Type': MIME_TYPES[extension] ?? 'application/octet-stream',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  })

  if (request.method === 'HEAD') {
    response.end()
    return
  }

  createReadStream(filePath).pipe(response)
}

function isFile(filePath) {
  try {
    return statSync(filePath).isFile()
  } catch {
    return false
  }
}

function insideRoot(filePath) {
  const withSeparator = root.endsWith(sep) ? root : `${root}${sep}`
  return filePath === root || filePath.startsWith(withSeparator)
}

function createProxy(apiProxy) {
  if (!apiProxy) return () => false
  const target = new URL(apiProxy)
  const client = target.protocol === 'https:' ? httpsRequest : httpRequest

  return (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (!url.pathname.startsWith('/api/')) return false

    const headers = { ...request.headers, host: target.host }
    const upstream = client(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        method: request.method,
        path: `${url.pathname}${url.search}`,
        headers,
      },
      (upstreamRes) => {
        response.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers)
        upstreamRes.pipe(response)
      },
    )
    upstream.on('error', () => {
      if (!response.headersSent) {
        response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
      }
      response.end(JSON.stringify({ ok: false, error: 'API proxy unavailable' }))
    })
    request.pipe(upstream)
    return true
  }
}

export function createStaticHandler() {
  return (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' })
      response.end()
      return
    }

    let pathname

    try {
      pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
    } catch {
      response.writeHead(400)
      response.end('Bad Request')
      return
    }

    const relative = normalize(pathname).replace(/^([\/])+/, '')
    const candidate = resolve(join(root, relative))
    const indexPath = join(root, 'index.html')

    if (insideRoot(candidate) && isFile(candidate)) {
      sendFile(request, response, candidate, 200)
      return
    }

    if (pathname.endsWith('/')) {
      const indexInDirectory = join(candidate, 'index.html')

      if (insideRoot(indexInDirectory) && isFile(indexInDirectory)) {
        sendFile(request, response, indexInDirectory, 200)
        return
      }
    }

    if (extname(pathname) === '' && isFile(indexPath)) {
      sendFile(request, response, indexPath, 200)
      return
    }

    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    response.end('Not Found')
  }
}

function createHandler(apiProxy) {
  const proxyApi = createProxy(apiProxy)
  const serveStatic = createStaticHandler()

  return (request, response) => {
    if (proxyApi(request, response)) return
    serveStatic(request, response)
  }
}

export function startWebServer(options = {}) {
  const requestedPort = Number(options.port ?? process.env.PORT ?? 3000)
  const listenPort = Number.isInteger(requestedPort) && requestedPort > 0 ? requestedPort : 3000
  const listenHost = options.host ?? process.env.HOST ?? '0.0.0.0'
  const apiProxy = options.apiOrigin ?? process.env.PAYNOTE_API_ORIGIN ?? ''
  const registerSignals = options.registerSignals ?? true
  const server = createServer(createHandler(apiProxy))

  server.listen(listenPort, listenHost, () => {
    const urlHost = listenHost === '0.0.0.0' || listenHost === '::' ? '127.0.0.1' : listenHost
    console.log(`PayNote: serving ${root}`)
    console.log(`PayNote: http://${urlHost}:${listenPort}`)
    if (apiProxy) console.log(`PayNote: proxying /api -> ${apiProxy}`)
  })

  const shutdown = () => {
    server.close(() => {
      process.exit(0)
    })
  }

  if (registerSignals) {
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  }

  return server
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  startWebServer()
}
