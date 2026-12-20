import { isVerificationToken } from '../domain/verification-token.ts'
import { buildVerificationUrl } from '../domain/verification.ts'
import { isSelfHostedMode } from './app-mode.ts'

export interface VerificationConfig {
  verificationEnabled: boolean
  publicAppUrl: string | null
}

export type VerificationConfigLoader = () => Promise<VerificationConfig | null>

export type PublicVerificationStatus =
  | 'verified'
  | 'cancelled'
  | 'not_found'
  | 'server_unavailable'

export interface PublicVerificationReceipt {
  receiptNumber: string
  transactionType: string
  amountPaise: number
  currency: string
  paymentStatus: string
  paymentPeriod: string | null
  issueDate: string
  selfHosted: true
}

export interface PublicVerificationResult {
  status: PublicVerificationStatus
  receipt: PublicVerificationReceipt | null
}

function serverBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
  return typeof env?.PAYNOTE_API_BASE === 'string' ? env.PAYNOTE_API_BASE : ''
}

export async function loadVerificationConfig(): Promise<VerificationConfig | null> {
  if (!isSelfHostedMode()) return null

  try {
    const res = await fetch(`${serverBaseUrl()}/api/verify/config`, {
      credentials: 'omit',
      headers: { accept: 'application/json' },
    })
    if (!res.ok) return null
    const payload = (await res.json()) as {
      ok?: unknown
      config?: {
        verificationEnabled?: unknown
        publicAppUrl?: unknown
      }
    }
    if (payload.ok !== true || !payload.config) return null
    return {
      verificationEnabled: payload.config.verificationEnabled === true,
      publicAppUrl: typeof payload.config.publicAppUrl === 'string' && payload.config.publicAppUrl
        ? payload.config.publicAppUrl
        : null,
    }
  } catch {
    return null
  }
}

export async function createVerificationUrl(
  token: string,
  loader: VerificationConfigLoader = loadVerificationConfig,
): Promise<string | null> {
  if (!isVerificationToken(token)) return null
  const config = await loader()
  if (!config?.verificationEnabled || !config.publicAppUrl) return null

  try {
    return buildVerificationUrl(config.publicAppUrl, token)
  } catch {
    return null
  }
}

export async function fetchReceiptVerification(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PublicVerificationResult> {
  if (!isVerificationToken(token)) {
    return { status: 'not_found', receipt: null }
  }

  try {
    const res = await fetchImpl(
      `${serverBaseUrl()}/api/verify/receipt?token=${encodeURIComponent(token)}`,
      {
        credentials: 'omit',
        headers: { accept: 'application/json' },
      },
    )

    if (res.status === 404) return { status: 'not_found', receipt: null }
    if (!res.ok) return { status: 'server_unavailable', receipt: null }

    const payload = (await res.json()) as Partial<PublicVerificationResult> & {
      ok?: unknown
    }
    if (payload.ok !== true || !payload.status) {
      return { status: 'server_unavailable', receipt: null }
    }
    if (payload.status === 'not_found') return { status: 'not_found', receipt: null }
    if (payload.status !== 'verified' && payload.status !== 'cancelled') {
      return { status: 'server_unavailable', receipt: null }
    }

    return {
      status: payload.status,
      receipt: normalizeReceipt(payload.receipt),
    }
  } catch {
    return { status: 'server_unavailable', receipt: null }
  }
}

function normalizeReceipt(value: unknown): PublicVerificationReceipt | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const amountPaise = Number(record.amountPaise)
  if (!Number.isFinite(amountPaise) || amountPaise < 0) return null
  if (record.selfHosted !== true) return null

  return {
    receiptNumber: limitedString(record.receiptNumber, 200),
    transactionType: limitedString(record.transactionType, 200),
    amountPaise: Math.trunc(amountPaise),
    currency: limitedString(record.currency, 12).toUpperCase() || 'INR',
    paymentStatus: limitedString(record.paymentStatus, 80),
    paymentPeriod: typeof record.paymentPeriod === 'string' && record.paymentPeriod
      ? limitedString(record.paymentPeriod, 200)
      : null,
    issueDate: limitedString(record.issueDate, 20),
    selfHosted: true,
  }
}

function limitedString(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.slice(0, limit) : ''
}
