import type { IncomingMessage, ServerResponse } from 'node:http'

import { trustProxy } from './security.ts'

export function effectiveHost(req: IncomingMessage): string | undefined {
  if (trustProxy()) {
    const forwarded = req.headers['x-forwarded-host']
    const host = typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : ''
    if (host) return host
  }

  return req.headers.host
}

export function corsHeaders(req: IncomingMessage): Record<string, string> {
  const origin = process.env.PAYNOTE_CORS_ORIGIN
  const reqOrigin = req.headers.origin
  if (!origin || !reqOrigin) return {}
  // Credentialed CORS requires an explicit origin. A wildcard ("*") is unsafe
  // with cookies, so refuse to emit CORS headers for it.
  if (origin === '*' || origin !== reqOrigin) return {}
  return {
    'access-control-allow-origin': reqOrigin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': 'content-type,x-paynote-csrf',
    'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    vary: 'Origin',
  }
}

export function assertSameOrigin(req: IncomingMessage): void {
  const origin = req.headers.origin
  if (!origin) return
  const allowed = process.env.PAYNOTE_CORS_ORIGIN
  // A wildcard must not bypass the same-origin check for state-changing requests.
  if (allowed && allowed !== '*' && allowed === origin) return
  const host = effectiveHost(req)
  if (!host) return
  try {
    const u = new URL(origin)
    if (u.host !== host) throw new Error('Cross-site request blocked.')
  } catch (e) {
    if (e instanceof Error && e.message === 'Cross-site request blocked.') throw e
    throw new Error('Invalid request origin.')
  }
}

export function json(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    ...extra,
  })
  res.end(JSON.stringify(body))
}

const MAX_BODY_BYTES = 5 * 1024 * 1024

export async function readJson<T>(req: IncomingMessage): Promise<T> {
  const declared = Number(req.headers['content-length'] ?? '0')
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new Error('Request body too large.')
  }

  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length
    if (total > MAX_BODY_BYTES) {
      throw new Error('Request body too large.')
    }
    chunks.push(buffer)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) {
    return {} as T
  }
  return JSON.parse(raw) as T
}

export interface MultipartFile {
  filename: string
  mimeType: string
  bytes: Uint8Array
}

export interface MultipartBody {
  fields: Record<string, string>
  files: Record<string, MultipartFile>
}

function multipartParam(header: string, key: string): string {
  const match = new RegExp(`(?:^|;)\\s*${key}=("[^"]*"|[^;]+)`, 'i').exec(header)
  if (!match?.[1]) return ''
  const value = match[1].trim()
  return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value
}

export async function readMultipart(req: IncomingMessage, maxBytes: number): Promise<MultipartBody> {
  const contentType = req.headers['content-type'] ?? ''
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType)
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2]
  if (!boundary || !contentType.toLowerCase().startsWith('multipart/form-data')) {
    throw new Error('Expected multipart/form-data upload.')
  }
  const declared = Number(req.headers['content-length'] ?? '0')
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error('Uploaded file is too large.')
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length
    if (total > maxBytes) throw new Error('Uploaded file is too large.')
    chunks.push(buffer)
  }
  const raw = Buffer.concat(chunks)
  const marker = Buffer.from(`--${boundary}`)
  const parts: Buffer[] = []
  let cursor = raw.indexOf(marker)
  if (cursor < 0) throw new Error('Malformed upload.')
  cursor += marker.length
  while (cursor < raw.length) {
    if (raw.subarray(cursor, cursor + 2).toString() === '--') break
    if (raw.subarray(cursor, cursor + 2).toString() === '\r\n') cursor += 2
    const next = raw.indexOf(marker, cursor)
    if (next < 0) throw new Error('Malformed upload.')
    let end = next
    if (end >= 2 && raw[end - 2] === 0x0d && raw[end - 1] === 0x0a) end -= 2
    parts.push(raw.subarray(cursor, end))
    cursor = next + marker.length
  }
  const fields: Record<string, string> = {}
  const files: Record<string, MultipartFile> = {}
  for (const part of parts) {
    const split = part.indexOf(Buffer.from('\r\n\r\n'))
    if (split < 0) continue
    const headerText = part.subarray(0, split).toString('utf8')
    const body = part.subarray(split + 4)
    const disposition = headerText.split('\r\n').find((line) => /^content-disposition:/i.test(line)) ?? ''
    const name = multipartParam(disposition, 'name')
    if (!name) continue
    const filename = multipartParam(disposition, 'filename')
    if (filename) {
      const typeMatch = /^content-type:\s*([^\r\n]+)/im.exec(headerText)
      files[name] = {
        filename,
        mimeType: (typeMatch?.[1] ?? 'application/octet-stream').trim(),
        bytes: new Uint8Array(body),
      }
    } else {
      fields[name] = body.toString('utf8')
    }
  }
  return { fields, files }
}

export function getCookie(req: IncomingMessage, name: string): string | undefined {
  const header = req.headers.cookie
  if (!header) {
    return undefined
  }
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) {
      return decodeURIComponent(rest.join('='))
    }
  }
  return undefined
}

export function setSessionCookie(
  res: ServerResponse,
  token: string,
  secure: boolean,
  sameSite: 'Lax' | 'None' = 'Lax',
): void {
  const attrs = [
    `paynote_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `SameSite=${sameSite}`,
    `Max-Age=${60 * 60 * 24 * 30}`,
  ]
  if (secure) {
    attrs.push('Secure')
  }
  res.setHeader('Set-Cookie', attrs.join('; '))
}

export function clearSessionCookie(
  res: ServerResponse,
  secure: boolean,
  sameSite: 'Lax' | 'None' = 'Lax',
): void {
  const attrs = [
    'paynote_session=',
    'Path=/',
    'HttpOnly',
    `SameSite=${sameSite}`,
    'Max-Age=0',
  ]
  if (secure) {
    attrs.push('Secure')
  }
  res.setHeader('Set-Cookie', attrs.join('; '))
}

export function isSecureRequest(req: IncomingMessage): boolean {
  const forwarded = req.headers['x-forwarded-proto']
  if (typeof forwarded === 'string') {
    return forwarded.split(',')[0]?.trim() === 'https'
  }
  return false
}
