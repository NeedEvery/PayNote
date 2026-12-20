import type { IncomingMessage } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'

import { isPublicReceiptVerificationEnabled } from './admin.ts'
import { effectiveHost } from './http.ts'
import { trustProxy } from './security.ts'
import { isVerificationToken } from './verification-token.ts'

export type ReceiptVerificationStatus =
  | 'verified'
  | 'cancelled'
  | 'not_found'

export interface VerifiedReceipt {
  status: Exclude<ReceiptVerificationStatus, 'not_found'>
  receiptNumber: string
  transactionType: string
  amountPaise: number
  currency: string
  paymentStatus: string
  paymentPeriod: string | null
  issueDate: string
  selfHosted: true
}

export type ReceiptVerificationResult =
  | VerifiedReceipt
  | { status: 'not_found' }

interface VerificationRow {
  receipt_number: string | null
  receipt_type: string | null
  receipt_date: string | null
  payment_period: string | null
  amount_paise: number | bigint | null
  status: string | null
  currency: string | null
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

export function publicAppUrlFor(req: IncomingMessage): string {
  const configured = normalizePublicAppUrl(process.env.PAYNOTE_PUBLIC_APP_URL)
  if (configured) return configured

  const host = effectiveHost(req)
  if (!host) return ''
  return `${requestProtocol(req)}://${host}/`
}

export function publicVerificationConfig(
  db: DatabaseSync,
  req: IncomingMessage,
) {
  return {
    ok: true,
    mode: 'selfhosted',
    config: {
      verificationEnabled: isPublicReceiptVerificationEnabled(db),
      publicAppUrl: publicAppUrlFor(req),
    },
  }
}

export function verifyReceiptToken(
  db: DatabaseSync,
  token: string,
): ReceiptVerificationResult {
  if (!isVerificationToken(token)) return { status: 'not_found' }
  if (!isPublicReceiptVerificationEnabled(db)) return { status: 'not_found' }

  const row = db.prepare(
    `SELECT r.receipt_number, r.receipt_type, r.receipt_date, r.payment_period,
            r.amount_paise, r.status, s.value AS currency
     FROM receipts r
     LEFT JOIN settings s
       ON s.workspace_id = r.workspace_id
      AND s.profile = r.profile
      AND s.key = 'receipt.currency'
     WHERE r.verification_token = ?
       AND r.deleted_at IS NULL
       AND r.publicly_visible = 1`,
  ).get(token) as VerificationRow | undefined

  if (!row || row.status === 'draft') return { status: 'not_found' }

  const rawCurrency = typeof row.currency === 'string' ? row.currency.trim() : ''
  const currency = /^[A-Za-z]{3}$/.test(rawCurrency)
    ? rawCurrency.toUpperCase()
    : 'INR'

  return {
    status: row.status === 'cancelled' ? 'cancelled' : 'verified',
    receiptNumber: readLimited(row.receipt_number, 200),
    transactionType: readLimited(row.receipt_type, 200),
    amountPaise: Math.max(0, Math.trunc(Number(row.amount_paise ?? 0))),
    currency,
    paymentStatus: paymentStatus(row.status),
    paymentPeriod: nullableLimited(row.payment_period, 200),
    issueDate: readLimited(row.receipt_date, 20),
    selfHosted: true,
  }
}

function requestProtocol(req: IncomingMessage): string {
  const configured = process.env.PAYNOTE_SECURE_COOKIES
  if (configured === 'true') return 'https'
  if (configured !== 'false' && trustProxy()) {
    const forwarded = req.headers['x-forwarded-proto']
    if (typeof forwarded === 'string' && forwarded.split(',')[0]?.trim() === 'https') {
      return 'https'
    }
  }

  return (req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http'
}

function paymentStatus(status: string | null): string {
  if (status === 'paid') return 'Paid'
  if (status === 'partial') return 'Partially paid'
  return 'Unpaid'
}

function readLimited(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.slice(0, limit) : ''
}

function nullableLimited(value: unknown, limit: number): string | null {
  return typeof value === 'string' && value ? value.slice(0, limit) : null
}
