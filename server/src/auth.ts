import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import type { Profile } from './store.ts'

export type UserRole = 'admin' | 'user'
export type UserStatus = 'active' | 'disabled' | 'suspended'

export interface User {
  id: string
  email: string
  name: string
  role: UserRole
  status: UserStatus
  passwordResetRequired: boolean
  createdAt: string
  updatedAt: string
  lastLoginAt: string | null
  activeProfile: Profile
}

interface UserRow {
  id: string
  email: string
  name: string
  role: string
  status: string
  password_reset_required: number
  created_at: string
  updated_at: string
  last_login_at: string | null
  active_profile: string
  password_hash?: string
}

function nowIso(): string {
  return new Date().toISOString()
}

function id(prefix: string): string {
  return `${prefix}_${randomBytes(16).toString('hex')}`
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  const derived = scryptSync(password, salt, 64)
  return `scrypt$${salt.toString('base64')}$${derived.toString('base64')}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [algo, saltB64, hashB64] = stored.split('$')
  if (algo !== 'scrypt' || !saltB64 || !hashB64) {
    return false
  }
  const salt = Buffer.from(saltB64, 'base64')
  const expected = Buffer.from(hashB64, 'base64')
  const actual = scryptSync(password, salt, expected.length)
  return timingSafeEqual(actual, expected)
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function validateEmail(email: string): string {
  const normalized = normalizeEmail(email)
  if (!normalized || !normalized.includes('@') || normalized.length > 320) {
    throw new Error('A valid email is required.')
  }
  return normalized
}

export function validatePassword(password: string): void {
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new Error('Password must be at least 8 characters and include a letter and a number.')
  }
}

export function sanitizeName(name: unknown): string {
  if (typeof name !== 'string') return ''
  return name.trim().slice(0, 120)
}

function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name ?? '',
    role: row.role === 'admin' ? 'admin' : 'user',
    status: row.status === 'disabled' ? 'disabled' : row.status === 'suspended' ? 'suspended' : 'active',
    passwordResetRequired: Number(row.password_reset_required) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at ?? null,
    activeProfile: row.active_profile === 'individual' ? 'individual' : 'business',
  }
}

const USER_COLUMNS = `id, email, name, role, status, password_reset_required, created_at, updated_at, last_login_at, active_profile`

export function getUserById(db: DatabaseSync, userId: string): User | null {
  const row = db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(userId) as UserRow | undefined
  return row ? toUser(row) : null
}

export function getUserByEmail(db: DatabaseSync, email: string): User | null {
  const row = db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE email = ?`).get(normalizeEmail(email)) as UserRow | undefined
  return row ? toUser(row) : null
}

export function countAdmins(db: DatabaseSync): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND status = 'active'`).get() as { count: number }
  return Number(row.count)
}

export function listUsers(db: DatabaseSync): User[] {
  const rows = db.prepare(`SELECT ${USER_COLUMNS} FROM users ORDER BY created_at DESC`).all() as unknown as UserRow[]
  return rows.map(toUser)
}

export interface CreateUserInput {
  email: string
  password: string
  name?: string
  role?: UserRole
  status?: UserStatus
  passwordResetRequired?: boolean
  createdByUserId?: string | null
}

export function createUser(db: DatabaseSync, input: CreateUserInput): User {
  const email = validateEmail(input.email)
  validatePassword(input.password)
  const name = sanitizeName(input.name)
  const role: UserRole = input.role === 'admin' ? 'admin' : 'user'
  const status: UserStatus = input.status === 'disabled' ? 'disabled' : input.status === 'suspended' ? 'suspended' : 'active'

  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email)
  if (existing) {
    throw new Error('An account with this email already exists.')
  }

  const now = nowIso()
  const userId = id('usr')
  db.prepare(
    `INSERT INTO users (id, email, name, role, status, password_hash, password_reset_required, created_by_user_id, active_profile, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    userId,
    email,
    name,
    role,
    status,
    hashPassword(input.password),
    input.passwordResetRequired ? 1 : 0,
    input.createdByUserId ?? null,
    'business',
    now,
    now,
  )
  const user = getUserById(db, userId)
  if (!user) throw new Error('Failed to create user.')
  return user
}

export function authenticateUser(
  db: DatabaseSync,
  email: string,
  password: string,
): User | null {
  const row = db.prepare(
    `SELECT ${USER_COLUMNS}, password_hash FROM users WHERE email = ?`,
  ).get(normalizeEmail(email)) as (UserRow & { password_hash: string }) | undefined

  if (!row || !verifyPassword(password, row.password_hash)) {
    return null
  }
  if (row.status !== 'active') {
    return null
  }

  const now = nowIso()
  db.prepare(`UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?`).run(now, now, row.id)
  const fresh = getUserById(db, row.id)
  return fresh
}

export function createSession(db: DatabaseSync, userId: string): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString()
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`,
  ).run(id('sess'), userId, tokenHash(token), expiresAt, nowIso())
  return { token, expiresAt }
}

export function getSessionUser(db: DatabaseSync, token: string | undefined): User | null {
  if (!token) {
    return null
  }

  const row = db.prepare(
    `SELECT s.expires_at, ${USER_COLUMNS.split(', ').map((c) => 'u.' + c).join(', ')}
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
  ).get(tokenHash(token)) as (UserRow & { expires_at: string }) | undefined

  if (!row) {
    return null
  }

  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash(token))
    return null
  }

  const user = toUser(row)
  if (user.status !== 'active') {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash(token))
    return null
  }
  return user
}

export function deleteSession(db: DatabaseSync, token: string | undefined): void {
  if (!token) {
    return
  }
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash(token))
}

export function deleteSessionsForUser(db: DatabaseSync, userId: string): void {
  db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId)
}

export function setUserStatus(db: DatabaseSync, userId: string, status: UserStatus): User {
  const now = nowIso()
  const disabledAt = status === 'disabled' ? now : null
  db.prepare(`UPDATE users SET status = ?, disabled_at = ?, updated_at = ? WHERE id = ?`).run(status, disabledAt, now, userId)
  if (status === 'disabled') {
    deleteSessionsForUser(db, userId)
  }
  const user = getUserById(db, userId)
  if (!user) throw new Error('User not found.')
  return user
}

export function setUserPassword(
  db: DatabaseSync,
  userId: string,
  password: string,
  opts: { requireReset?: boolean; invalidateSessions?: boolean } = {},
): void {
  validatePassword(password)
  const now = nowIso()
  db.prepare(`UPDATE users SET password_hash = ?, password_reset_required = ?, updated_at = ? WHERE id = ?`).run(
    hashPassword(password),
    opts.requireReset ? 1 : 0,
    now,
    userId,
  )
  if (opts.invalidateSessions) {
    deleteSessionsForUser(db, userId)
  }
}

export function clearPasswordResetRequired(db: DatabaseSync, userId: string): void {
  db.prepare(`UPDATE users SET password_reset_required = 0, updated_at = ? WHERE id = ?`).run(nowIso(), userId)
}

export function updateUserProfile(db: DatabaseSync, userId: string, input: { name?: string; role?: UserRole }): User {
  const existing = getUserById(db, userId)
  if (!existing) throw new Error('User not found.')
  const name = input.name === undefined ? existing.name : sanitizeName(input.name)
  const role = input.role === undefined ? existing.role : (input.role === 'admin' ? 'admin' : 'user')
  db.prepare(`UPDATE users SET name = ?, role = ?, updated_at = ? WHERE id = ?`).run(name, role, nowIso(), userId)
  const user = getUserById(db, userId)
  if (!user) throw new Error('User not found.')
  return user
}

export function setUserActiveProfile(db: DatabaseSync, userId: string, profile: Profile): User {
  const existing = getUserById(db, userId)
  if (!existing) throw new Error('User not found.')
  if (existing.activeProfile === profile) return existing
  db.prepare(`UPDATE users SET active_profile = ?, updated_at = ? WHERE id = ?`).run(profile, nowIso(), userId)
  const user = getUserById(db, userId)
  if (!user) throw new Error('User not found.')
  return user
}

export function deleteUser(db: DatabaseSync, userId: string): void {
  deleteSessionsForUser(db, userId)
  db.prepare(`DELETE FROM admin_audit_log WHERE actor_user_id = ? OR target_user_id = ?`).run(userId, userId)
  db.prepare(`DELETE FROM users WHERE id = ?`).run(userId)
}

export function countUsers(db: DatabaseSync): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM users`).get() as { count: number }
  return Number(row.count)
}

export function hasAnyAdmin(db: DatabaseSync): boolean {
  const row = db.prepare(`SELECT 1 AS ok FROM users WHERE role = 'admin' LIMIT 1`).get() as { ok: number } | undefined
  return Boolean(row?.ok)
}

export function verifyUserPassword(db: DatabaseSync, userId: string, password: string): boolean {
  const row = db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(userId) as { password_hash: string } | undefined
  if (!row) return false
  return verifyPassword(password, row.password_hash)
}

export function toPublicUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
    passwordResetRequired: user.passwordResetRequired,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastLoginAt: user.lastLoginAt,
    activeProfile: user.activeProfile,
  }
}
