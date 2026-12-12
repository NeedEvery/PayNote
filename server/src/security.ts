import type { IncomingMessage } from 'node:http'

const hits = new Map<string, { count: number; resetAt: number }>()
let operations = 0

function sweep(now: number): void {
  for (const [key, entry] of hits) {
    if (entry.resetAt <= now) hits.delete(key)
  }
}

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  operations += 1
  // Opportunistically evict expired windows so the map cannot grow unbounded.
  if (operations % 256 === 0 || hits.size > 10_000) {
    sweep(now)
  }

  const entry = hits.get(key)
  if (!entry || entry.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }
  if (entry.count >= limit) return false
  entry.count += 1
  return true
}

export function trustProxy(): boolean {
  const value = process.env.PAYNOTE_TRUST_PROXY
  return value === '1' || value === 'true'
}

export function clientIp(req: IncomingMessage): string {
  if (trustProxy()) {
    const forwarded = req.headers['x-forwarded-for']
    const raw = typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : ''
    if (raw) return raw
  }

  return req.socket.remoteAddress || 'unknown'
}

export function secureCookies(req: IncomingMessage): boolean {
  const env = process.env.PAYNOTE_SECURE_COOKIES
  if (env === 'true') return true
  if (env === 'false') return false
  const forwarded = req.headers['x-forwarded-proto']
  if (typeof forwarded === 'string') return forwarded.split(',')[0]?.trim() === 'https'
  return false
}
