import { isVerificationToken } from './verification-token.ts'

export const VERIFICATION_HASH_PARAM = 't'
export const VERIFICATION_ROUTE = '/verify'

export interface VerificationQrEligible {
  status: string
  publiclyVisible?: boolean | null
  verificationToken?: string | null
}

export function canUseVerificationQr(
  receipt: VerificationQrEligible,
): receipt is VerificationQrEligible & { verificationToken: string } {
  return Boolean(
    receipt.publiclyVisible &&
      receipt.status !== 'draft' &&
      isVerificationToken(receipt.verificationToken),
  )
}

export function createVerificationToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return `vrf_${btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')}`
}

export function normalizePublicAppUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null

  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.username || url.password || url.search || url.hash) return null
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.protocol}//${url.host}${path}/`
  } catch {
    return null
  }
}

export function buildVerificationUrl(baseUrl: string, token: string): string {
  const normalized = normalizePublicAppUrl(baseUrl)
  if (!normalized || !isVerificationToken(token)) {
    throw new Error('A valid public URL and verification token are required.')
  }

  const url = new URL(normalized)
  url.hash = `${VERIFICATION_ROUTE}?${VERIFICATION_HASH_PARAM}=${encodeURIComponent(token)}`
  return url.toString()
}

export function readVerificationToken(href: string): string | null {
  try {
    const url = new URL(href)
    const hash = url.hash.replace(/^#/, '')
    if (!hash.startsWith(`${VERIFICATION_ROUTE}?`)) return null
    const params = new URLSearchParams(hash.slice(VERIFICATION_ROUTE.length + 1))
    const token = params.get(VERIFICATION_HASH_PARAM) ?? ''
    return isVerificationToken(token) ? token : null
  } catch {
    return null
  }
}
