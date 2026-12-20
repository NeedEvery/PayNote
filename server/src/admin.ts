import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { getAppSetting, setAppSetting } from './db.ts'

const DEFAULT_SIGNUP_RATE_LIMIT = 10
const MAX_SIGNUP_NOTICE_LENGTH = 500
const MAX_ALLOWED_DOMAINS = 50
const MAX_SIGNUP_USERS = 100_000
const MAX_SIGNUP_RATE_LIMIT = 1_000
const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i

export interface RegistrationSettings {
  publicSignupEnabled: boolean
  registrationOpen: boolean
  signupNotice: string
  allowedEmailDomains: string[]
  signupMaxUsers: number
  signupRateLimitPerHour: number
}

export interface AdminSettings extends RegistrationSettings {
  publicReceiptVerificationEnabled: boolean
}

export function isPublicSignupEnabled(db: DatabaseSync): boolean {
  return (getAppSetting(db, 'public_signup_enabled') ?? 'true') === 'true'
}

export function setPublicSignupEnabled(db: DatabaseSync, enabled: boolean): void {
  setAppSetting(db, 'public_signup_enabled', enabled ? 'true' : 'false')
}

export function isPublicReceiptVerificationEnabled(db: DatabaseSync): boolean {
  return (getAppSetting(db, 'public_receipt_verification_enabled') ?? 'false') === 'true'
}

export function setPublicReceiptVerificationEnabled(db: DatabaseSync, enabled: boolean): void {
  setAppSetting(db, 'public_receipt_verification_enabled', enabled ? 'true' : 'false')
}

function normalizeDomain(value: string): string {
  return value.trim().toLowerCase().replace(/^@+/, '')
}

function domainList(input: unknown): string[] {
  if (typeof input === 'string') return input.split(/[\s,]+/)
  if (Array.isArray(input)) {
    if (!input.every((entry) => typeof entry === 'string')) {
      throw new Error('Allowed domains must be a list of strings.')
    }
    return input as string[]
  }
  if (input === undefined || input === null) return []
  throw new Error('Allowed domains must be a list of strings.')
}

export function parseAllowedEmailDomains(input: unknown): string[] {
  const domains: string[] = []
  for (const raw of domainList(input)) {
    const domain = normalizeDomain(raw)
    if (!domain) continue
    if (!DOMAIN_PATTERN.test(domain)) throw new Error(`Invalid email domain: ${domain}.`)
    if (!domains.includes(domain)) domains.push(domain)
  }
  if (domains.length > MAX_ALLOWED_DOMAINS) {
    throw new Error(`At most ${MAX_ALLOWED_DOMAINS} email domains are allowed.`)
  }
  return domains
}

export function parseSignupNotice(input: unknown): string {
  if (typeof input !== 'string') throw new Error('Signup notice must be a string.')
  const notice = input.trim()
  if (notice.length > MAX_SIGNUP_NOTICE_LENGTH) {
    throw new Error(`Signup notice must be ${MAX_SIGNUP_NOTICE_LENGTH} characters or fewer.`)
  }
  return notice
}

function parseInteger(input: unknown, label: string): number {
  const value = typeof input === 'number' ? input : typeof input === 'string' && input.trim() !== '' ? Number(input) : Number.NaN
  if (!Number.isInteger(value)) throw new Error(`${label} must be an integer.`)
  return value
}

export function parseSignupMaxUsers(input: unknown): number {
  const value = parseInteger(input, 'Max users')
  if (value < 0 || value > MAX_SIGNUP_USERS) {
    throw new Error(`Max users must be between 0 and ${MAX_SIGNUP_USERS}.`)
  }
  return value
}

export function parseSignupRateLimit(input: unknown): number {
  const value = parseInteger(input, 'Rate limit')
  if (value < 1 || value > MAX_SIGNUP_RATE_LIMIT) {
    throw new Error(`Rate limit must be between 1 and ${MAX_SIGNUP_RATE_LIMIT}.`)
  }
  return value
}

function readAllowedEmailDomains(db: DatabaseSync): string[] {
  const raw = getAppSetting(db, 'signup_allowed_domains')
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return parseAllowedEmailDomains(Array.isArray(parsed) ? parsed : [])
  } catch {
    return []
  }
}

function readIntegerSetting(db: DatabaseSync, key: string, fallback: number, min: number, max: number): number {
  const raw = getAppSetting(db, key)
  const value = raw === null || raw === undefined ? Number.NaN : Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) return fallback
  return value
}

export function getSignupNotice(db: DatabaseSync): string {
  return getAppSetting(db, 'signup_notice') ?? ''
}

export function getSignupMaxUsers(db: DatabaseSync): number {
  return readIntegerSetting(db, 'signup_max_users', 0, 0, MAX_SIGNUP_USERS)
}

export function getSignupRateLimit(db: DatabaseSync): number {
  return readIntegerSetting(db, 'signup_rate_limit_per_hour', DEFAULT_SIGNUP_RATE_LIMIT, 1, MAX_SIGNUP_RATE_LIMIT)
}

export function getRegistrationSettings(db: DatabaseSync): RegistrationSettings {
  const publicSignupEnabled = isPublicSignupEnabled(db)
  const signupMaxUsers = getSignupMaxUsers(db)
  const userCount = Number((db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count)
  const registrationOpen = publicSignupEnabled && (signupMaxUsers === 0 || userCount < signupMaxUsers)
  return {
    publicSignupEnabled,
    registrationOpen,
    signupNotice: getSignupNotice(db),
    allowedEmailDomains: readAllowedEmailDomains(db),
    signupMaxUsers,
    signupRateLimitPerHour: getSignupRateLimit(db),
  }
}

export function setSignupNotice(db: DatabaseSync, input: unknown): void {
  setAppSetting(db, 'signup_notice', parseSignupNotice(input))
}

export function setAllowedEmailDomains(db: DatabaseSync, input: unknown): void {
  setAppSetting(db, 'signup_allowed_domains', JSON.stringify(parseAllowedEmailDomains(input)))
}

export function setSignupMaxUsers(db: DatabaseSync, input: unknown): void {
  setAppSetting(db, 'signup_max_users', String(parseSignupMaxUsers(input)))
}

export function setSignupRateLimit(db: DatabaseSync, input: unknown): void {
  setAppSetting(db, 'signup_rate_limit_per_hour', String(parseSignupRateLimit(input)))
}

export function getAdminSettings(db: DatabaseSync): AdminSettings {
  return {
    ...getRegistrationSettings(db),
    publicReceiptVerificationEnabled: isPublicReceiptVerificationEnabled(db),
  }
}

export function getPublicSettings(db: DatabaseSync) {
  const settings = getRegistrationSettings(db)
  return {
    publicSignupEnabled: settings.publicSignupEnabled,
    registrationOpen: settings.registrationOpen,
    signupNotice: settings.signupNotice,
    allowedEmailDomains: settings.allowedEmailDomains,
  }
}

export interface AuditInput {
  actorUserId?: string | null
  action: string
  targetUserId?: string | null
  metadata?: Record<string, unknown>
  ip?: string | null
}

export function logAdminAction(db: DatabaseSync, input: AuditInput): void {
  const id = `aud_${randomBytes(16).toString('hex')}`
  db.prepare(
    `INSERT INTO admin_audit_log (id, actor_user_id, action, target_user_id, metadata_json, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.actorUserId ?? null,
    input.action,
    input.targetUserId ?? null,
    JSON.stringify(input.metadata ?? {}),
    input.ip ?? null,
    new Date().toISOString(),
  )
}

export function listAuditLog(db: DatabaseSync, limit = 100) {
  const safe = Math.min(Math.max(limit, 1), 500)
  return db.prepare(
    `SELECT id, actor_user_id as actorUserId, action, target_user_id as targetUserId, metadata_json as metadataJson, ip, created_at as createdAt
     FROM admin_audit_log ORDER BY created_at DESC LIMIT ?`,
  ).all(safe)
}
