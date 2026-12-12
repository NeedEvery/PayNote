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
