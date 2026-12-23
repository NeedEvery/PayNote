import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { openServerDb, type OpenServerDbOptions } from './db.ts'
import { type StoreContext, ServerStore, isProfile } from './store.ts'
import { startBackupScheduler } from './backup-scheduler.ts'
import {
  authenticateUser,
  clearPasswordResetRequired,
  countAdmins,
  createSession,
  createUser,
  deleteSession,
  deleteUser,
  getSessionUser,
  getUserById,
  hasAnyAdmin,
  listUsers,
  normalizeEmail,
  sanitizeName,
  setUserActiveProfile,
  setUserPassword,
  setUserStatus,
  toPublicUser,
  updateUserProfile,
  validatePassword,
  verifyUserPassword,
  type User,
} from './auth.ts'
import {
  getAdminSettings,
  getPublicSettings,
  getRegistrationSettings,
  getSignupRateLimit,
  listAuditLog,
  logAdminAction,
  setAllowedEmailDomains,
  setPublicReceiptVerificationEnabled,
  setPublicSignupEnabled,
  setSignupMaxUsers,
  setSignupNotice,
  setSignupRateLimit,
} from './admin.ts'
import {
  assertSameOrigin,
  clearSessionCookie,
  corsHeaders,
  effectiveHost,
  getCookie,
  json,
  readJson,
  setSessionCookie,
} from './http.ts'
import { clientIp, rateLimit, secureCookies, trustProxy } from './security.ts'
import { SqliteShim } from './sqlite-shim.ts'
import {
  publicVerificationConfig,
  verifyReceiptToken,
} from './verification.ts'

function hostOf(value: string): string {
  try {
    return new URL(value).host
  } catch {
    return ''
  }
}

function readJsonFile(url: URL): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(url, 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

const ROOT_PACKAGE = readJsonFile(new URL('../../package.json', import.meta.url))
const BUILD_INFO = readJsonFile(new URL('../../dist/paynote-build.json', import.meta.url))

function totalFileBytes(basePath: string): number {
  let total = 0
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      total += statSync(basePath + suffix).size
    } catch {
      // sidecar files may not exist yet
    }
  }
  return total
}

function isEnvAdmin(user: { email: string } | null): boolean {
  if (!user) return false
  const configured = (process.env.PAYNOTE_ADMIN_EMAILS ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
  return configured.includes(user.email.trim().toLowerCase())
}

function isAdmin(user: User | null): boolean {
  if (!user) return false
  return user.role === 'admin' || isEnvAdmin(user)
}

function requireAdmin(user: User | null): asserts user is User {
  if (!user || !isAdmin(user)) {
    const err = new Error('Administrator access required.') as Error & { status?: number }
    err.status = 403
    throw err
  }
}

function requireAuth(user: User | null): asserts user is User {
  if (!user) {
    const err = new Error('Authentication required.') as Error & { status?: number }
    err.status = 401
    throw err
  }
}

function badRequest(message: string): Error & { status?: number } {
  const err = new Error(message) as Error & { status?: number }
  err.status = 400
  return err
}

function notFound(message = 'Not found'): Error & { status?: number } {
  const err = new Error(message) as Error & { status?: number }
  err.status = 404
  return err
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function userSummary(dbUser: ReturnType<typeof getUserById>) {
  if (!dbUser) return null
  return toPublicUser(dbUser)
}

function requireWorkspaceUser(user: User | null): asserts user is User {
  requireAuth(user)
  if (isAdmin(user)) throw new Error('Admin accounts cannot access user workspace data.') as Error & { status?: number }
  if (user.passwordResetRequired) {
    const err = new Error('Password reset required.', { cause: 'PASSWORD_RESET_REQUIRED' }) as Error & { status?: number; code?: string }
    err.status = 403
    err.code = 'PASSWORD_RESET_REQUIRED'
    throw err
  }
}

function requireProfile(value: unknown): 'business' | 'individual' {
  if (!isProfile(value)) throw badRequest('Valid profile is required.')
  return value
}

function safeRedirect(value: unknown) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw || raw.includes('\r') || raw.includes('\n')) return '/#/settings'
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw.slice(0, 500)
  return '/#/settings'
}

function conflict(message: string): Error & { status?: number } {
  const err = new Error(message) as Error & { status?: number }
  err.status = 409
  return err
}

function contentDispositionFileName(name: string) {
  return name.replace(/["\r\n]/g, '_')
}

export function createPaynoteHandler(
  options: { port?: number; dbPath?: string; db?: OpenServerDbOptions } = {},
) {
  const port = options.port ?? Number(process.env.PORT ?? 8787)
  const opened = openServerDb(options.db ?? options.dbPath)
  const db = opened.db
  const store = new ServerStore(db, opened.path)
  const databaseDisplayPath = path.basename(opened.path)
  console.log(`[db] Ready: ${opened.path} (schema v${opened.schemaVersion})`)
  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const cors = corsHeaders(req)
    const send = (status: number, body: unknown) => json(res, status, body, cors)

    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
      const method = req.method ?? 'GET'
      if (method === 'OPTIONS') {
        res.writeHead(204, { ...cors, 'access-control-max-age': '86400' })
        res.end()
        return
      }
      if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
        assertSameOrigin(req)
      }
      const requestOrigin = req.headers.origin
      const allowedOrigin = process.env.PAYNOTE_CORS_ORIGIN
      const originHost = requestOrigin ? hostOf(requestOrigin) : ''
      const crossSite = Boolean(
        requestOrigin &&
          allowedOrigin &&
          (allowedOrigin === '*' || allowedOrigin === requestOrigin) &&
          originHost &&
          originHost !== effectiveHost(req),
      )
      const secure = secureCookies(req) || crossSite
      const sameSite = crossSite ? 'None' : 'Lax'
      const ip = clientIp(req)
      const token = getCookie(req, 'paynote_session')
      const user = getSessionUser(db, token)

      const publicUser = (u: User) => toPublicUser(u)

      if (method === 'GET' && url.pathname === '/api/health') {
        send(200, { ok: true, service: 'paynote-server' })
        return
      }

      if (method === 'GET' && url.pathname === '/api/verify/config') {
        send(200, publicVerificationConfig(db, req))
        return
      }

      if (method === 'GET' && url.pathname === '/api/verify/receipt') {
        if (!rateLimit(`receipt-verify:${ip}`, 60, 60 * 1000)) {
          send(429, { ok: false, error: 'Too many verification attempts. Try again later.' })
          return
        }
        const token = url.searchParams.get('token') ?? ''
        const result = verifyReceiptToken(db, token)
        if (result.status === 'not_found') {
          send(404, { ok: false, status: 'not_found' })
          return
        }
        const { status, ...receipt } = result
        send(200, { ok: true, status, receipt })
        return
      }

      if (method === 'GET' && url.pathname === '/api/auth/config') {
        send(200, { ok: true, ...getPublicSettings(db), hasAdmin: hasAnyAdmin(db) })
        return
      }

      if (method === 'GET' && url.pathname === '/api/auth/session') {
        send(200, {
          ok: true,
          authenticated: Boolean(user),
          user: user ? publicUser(user) : null,
          ...getPublicSettings(db),
        })
        return
      }

      if (method === 'POST' && url.pathname === '/api/auth/register') {
        const registration = getRegistrationSettings(db)
        if (!rateLimit(`register:${ip}`, registration.signupRateLimitPerHour, 60 * 60 * 1000)) {
          send(429, { ok: false, error: 'Too many registration attempts. Try again later.' })
          return
        }
        if (!registration.publicSignupEnabled) {
          send(403, { ok: false, error: 'Public signup is disabled. Contact an administrator.' })
          return
        }
        const body = await readJson<{ email?: string; password?: string; name?: string }>(req)
        const email = asString(body.email).trim().toLowerCase()
        if (registration.allowedEmailDomains.length > 0) {
          const domain = email.includes('@') ? email.split('@').pop() ?? '' : ''
          if (!registration.allowedEmailDomains.includes(domain)) {
            send(403, { ok: false, error: 'Registration is restricted to approved email domains.' })
            return
          }
        }
        if (!registration.registrationOpen) {
          send(403, { ok: false, error: 'Registration is closed because the account limit has been reached.' })
          return
        }
        const created = createUser(db, {
          email: asString(body.email),
          password: asString(body.password),
          name: sanitizeName(body.name),
          role: 'user',
          status: 'active',
          passwordResetRequired: false,
          createdByUserId: null,
        })
        const userCount = Number((db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count)
        if (userCount === 1) {
          store.claimLegacyWorkspace(created.id)
        }
        const session = createSession(db, created.id)
        setSessionCookie(res, session.token, secure, sameSite)
        logAdminAction(db, { actorUserId: created.id, action: 'user.self_register', targetUserId: created.id, ip })
        send(201, { ok: true, user: publicUser(created) })
        return
      }

      if (method === 'POST' && url.pathname === '/api/auth/login') {
        if (!rateLimit(`login:${ip}`, 20, 10 * 60 * 1000)) {
          send(429, { ok: false, error: 'Too many login attempts. Try again later.' })
          return
        }
        const body = await readJson<{ email?: string; password?: string }>(req)
        const email = normalizeEmail(asString(body.email))
        const authed = authenticateUser(db, email, asString(body.password))
        if (!authed) {
          const existingRow = db.prepare('SELECT id, status FROM users WHERE email = ?').get(email) as { id: string; status: string } | undefined
          if (existingRow?.status === 'disabled') {
            send(403, { ok: false, error: 'This account is disabled. Contact an administrator.' })
            return
          }
          send(401, { ok: false, error: 'Invalid email or password.' })
          return
        }
        const session = createSession(db, authed.id)
        setSessionCookie(res, session.token, secure, sameSite)
        send(200, { ok: true, user: publicUser(authed) })
        return
      }

      if (method === 'POST' && url.pathname === '/api/auth/logout') {
        deleteSession(db, token)
        clearSessionCookie(res, secure, sameSite)
        send(200, { ok: true })
        return
      }

      if (method === 'GET' && url.pathname === '/api/auth/me') {
        if (!user) {
          send(401, { ok: false, error: 'Not signed in.' })
          return
        }
        send(200, { ok: true, user: publicUser(user) })
        return
      }

      if (method === 'POST' && url.pathname === '/api/auth/profile') {
        requireAuth(user)
        const body = await readJson<{ profile?: unknown }>(req)
        if (!isProfile(body.profile)) throw badRequest('profile must be business or individual.')
        const updated = setUserActiveProfile(db, user.id, body.profile)
        send(200, { ok: true, user: publicUser(updated) })
        return
      }

      if (method === 'POST' && url.pathname === '/api/auth/change-password') {
        requireAuth(user)
        if (!rateLimit(`pw:${user.id}`, 10, 60 * 60 * 1000)) {
          send(429, { ok: false, error: 'Too many attempts. Try again later.' })
          return
        }
        const body = await readJson<{ currentPassword?: string; newPassword?: string }>(req)
        const currentPassword = asString(body.currentPassword)
        const newPassword = asString(body.newPassword)
        if (!verifyUserPassword(db, user.id, currentPassword)) {
          send(400, { ok: false, error: 'Current password is incorrect.' })
          return
        }
        validatePassword(newPassword)
        setUserPassword(db, user.id, newPassword, { requireReset: false, invalidateSessions: true })
        clearPasswordResetRequired(db, user.id)
        const session = createSession(db, user.id)
        setSessionCookie(res, session.token, secure, sameSite)
        logAdminAction(db, { actorUserId: user.id, action: 'user.password_changed', targetUserId: user.id, ip })
        const refreshed = getUserById(db, user.id)
        send(200, { ok: true, user: refreshed ? publicUser(refreshed) : null })
        return
      }

      if (url.pathname === '/api/admin/settings' && method === 'GET') {
        requireAdmin(user)
        send(200, { ok: true, settings: getAdminSettings(db) })
        return
      }

      if (url.pathname === '/api/admin/settings' && method === 'PUT') {
        requireAdmin(user)
        const body = await readJson<{
          publicSignupEnabled?: unknown
          publicReceiptVerificationEnabled?: unknown
          signupNotice?: unknown
          allowedEmailDomains?: unknown
          signupMaxUsers?: unknown
          signupRateLimitPerHour?: unknown
        }>(req)
        const changed: string[] = []
        if (body.publicSignupEnabled !== undefined) {
          if (typeof body.publicSignupEnabled !== 'boolean') throw badRequest('publicSignupEnabled must be boolean.')
          setPublicSignupEnabled(db, body.publicSignupEnabled)
          changed.push('publicSignupEnabled')
        }
        if (body.publicReceiptVerificationEnabled !== undefined) {
          if (typeof body.publicReceiptVerificationEnabled !== 'boolean') throw badRequest('publicReceiptVerificationEnabled must be boolean.')
          setPublicReceiptVerificationEnabled(db, body.publicReceiptVerificationEnabled)
          changed.push('publicReceiptVerificationEnabled')
        }
        if (body.signupNotice !== undefined) {
          setSignupNotice(db, body.signupNotice)
          changed.push('signupNotice')
        }
        if (body.allowedEmailDomains !== undefined) {
          setAllowedEmailDomains(db, body.allowedEmailDomains)
          changed.push('allowedEmailDomains')
        }
        if (body.signupMaxUsers !== undefined) {
          setSignupMaxUsers(db, body.signupMaxUsers)
          changed.push('signupMaxUsers')
        }
        if (body.signupRateLimitPerHour !== undefined) {
          setSignupRateLimit(db, body.signupRateLimitPerHour)
          changed.push('signupRateLimitPerHour')
        }
        if (changed.length === 0) throw badRequest('No registration settings were provided.')
        logAdminAction(db, {
          actorUserId: user.id,
          action: 'admin.settings.update',
          metadata: {
            changed,
            ...(body.publicSignupEnabled !== undefined ? { publicSignupEnabled: body.publicSignupEnabled } : {}),
            ...(body.publicReceiptVerificationEnabled !== undefined ? { publicReceiptVerificationEnabled: body.publicReceiptVerificationEnabled } : {}),
          },
          ip,
        })
        send(200, { ok: true, settings: getAdminSettings(db) })
        return
      }

      if (url.pathname === '/api/admin/audit' && method === 'GET') {
        requireAdmin(user)
        const rawLimit = Number(url.searchParams.get('limit') ?? '100')
        const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(500, Math.floor(rawLimit))) : 100
        const events = listAuditLog(db, limit)
        send(200, { ok: true, events })
        return
      }

      if (url.pathname === '/api/admin/system' && method === 'GET') {
        requireAdmin(user)
        const count = (table: string) =>
          Number((db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number | bigint }).c)
        const schemaRow = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as
          | { version: number | bigint | null }
          | undefined
        const journalRow = db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined
        const corsOrigin = process.env.PAYNOTE_CORS_ORIGIN ?? ''
        const adminEmails = (process.env.PAYNOTE_ADMIN_EMAILS ?? '')
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
        const memory = process.memoryUsage()
        const appVersion = typeof ROOT_PACKAGE?.version === 'string' ? ROOT_PACKAGE.version : '0.1.0'
        const buildMode = typeof BUILD_INFO?.mode === 'string' ? BUILD_INFO.mode : 'selfhosted'
        const builtAt = typeof BUILD_INFO?.builtAt === 'string' ? BUILD_INFO.builtAt : null
        send(200, {
          ok: true,
          app: { version: appVersion, mode: buildMode, builtAt },
          runtime: {
            node: process.version,
            platform: process.platform,
            uptimeSec: Math.round(process.uptime()),
            rssBytes: memory.rss,
            heapUsedBytes: memory.heapUsed,
            serverTime: new Date().toISOString(),
          },
          database: {
            path: databaseDisplayPath,
            schemaVersion: Number(schemaRow?.version ?? 0),
            journalMode: journalRow?.journal_mode ?? 'unknown',
            fileBytes: totalFileBytes(opened.path),
            counts: {
              users: count('users'),
              customers: count('customers'),
              properties: count('properties'),
              receipts: count('receipts'),
              sessions: count('sessions'),
              audit: count('admin_audit_log'),
            },
          },
          security: {
            sessionCookie: { httpOnly: true, sameSite, secure },
            trustProxy: trustProxy(),
            corsConfigured: Boolean(corsOrigin) && corsOrigin !== '*',
            backupKeySet: Boolean(process.env.PAYNOTE_BACKUP_KEY),
            backupDirSet: Boolean(process.env.PAYNOTE_BACKUP_DIR),
            adminEmailCount: adminEmails.length,
            passwordHashing: 'scrypt',
            sessionTtlDays: 30,
            rateLimits: {
              login: '20 / 10 min',
              register: `${getSignupRateLimit(db)} / hour`,
            },
          },
        })
        return
      }

      if (url.pathname === '/api/admin/users' && method === 'GET') {
        requireAdmin(user)
        const users = listUsers(db).map(publicUser)
        send(200, { ok: true, users })
        return
      }

      if (url.pathname === '/api/admin/users' && method === 'POST') {
        requireAdmin(user)
        if (!rateLimit(`admin-create:${user.id}`, 30, 60 * 60 * 1000)) {
          send(429, { ok: false, error: 'Too many attempts. Try again later.' })
          return
        }
        const body = await readJson<{ email?: string; password?: string; name?: string; role?: string; status?: string; passwordResetRequired?: boolean }>(req)
        const role = body.role === 'admin' ? 'admin' : 'user'
        const status = body.status === 'disabled' ? 'disabled' : 'active'
        const created = createUser(db, {
          email: asString(body.email),
          password: asString(body.password),
          name: sanitizeName(body.name),
          role,
          status,
          passwordResetRequired: body.passwordResetRequired !== false,
          createdByUserId: user.id,
        })
        logAdminAction(db, { actorUserId: user.id, action: 'admin.user.create', targetUserId: created.id, metadata: { role, status }, ip })
        send(201, { ok: true, user: publicUser(created) })
        return
      }

      const userIdMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)$/)
      if (userIdMatch && method === 'PATCH') {
        requireAdmin(user)
        const targetId = decodeURIComponent(userIdMatch[1] ?? '')
        const target = getUserById(db, targetId)
        if (!target) throw notFound('User not found.')
        const body = await readJson<{ status?: string; role?: string; name?: string }>(req)

        if (body.role !== undefined) {
          const nextRole = body.role === 'admin' ? 'admin' : 'user'
          if (target.id === user.id && nextRole !== 'admin') throw badRequest('You cannot remove your own admin role.')
          if (target.role === 'admin' && nextRole !== 'admin' && countAdmins(db) <= 1) {
            throw badRequest('Cannot demote the last active admin.')
          }
          updateUserProfile(db, target.id, { role: nextRole })
          logAdminAction(db, { actorUserId: user.id, action: 'admin.user.role', targetUserId: target.id, metadata: { role: nextRole }, ip })
        }

        if (body.name !== undefined) {
          updateUserProfile(db, target.id, { name: sanitizeName(body.name) })
        }

        if (body.status !== undefined) {
          const nextStatus = body.status === 'disabled' ? 'disabled' : 'active'
          if (target.id === user.id && nextStatus === 'disabled') throw badRequest('You cannot disable your own account.')
          if (target.role === 'admin' && target.status === 'active' && nextStatus === 'disabled' && countAdmins(db) <= 1) {
            throw badRequest('Cannot disable the last active admin.')
          }
          setUserStatus(db, target.id, nextStatus)
          logAdminAction(db, { actorUserId: user.id, action: 'admin.user.status', targetUserId: target.id, metadata: { status: nextStatus }, ip })
        }

        const refreshed = getUserById(db, targetId)
        send(200, { ok: true, user: refreshed ? publicUser(refreshed) : null })
        return
      }

      const resetMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/reset-password$/)
      if (resetMatch && method === 'POST') {
        requireAdmin(user)
        const targetId = decodeURIComponent(resetMatch[1] ?? '')
        const target = getUserById(db, targetId)
        if (!target) throw notFound('User not found.')
        const body = await readJson<{ password?: string; requireReset?: boolean }>(req)
        const tempPassword = asString(body.password)
        validatePassword(tempPassword)
        setUserPassword(db, target.id, tempPassword, { requireReset: body.requireReset !== false, invalidateSessions: true })
        logAdminAction(db, { actorUserId: user.id, action: 'admin.user.password_reset', targetUserId: target.id, ip })
        const refreshed = getUserById(db, target.id)
        send(200, { ok: true, user: refreshed ? publicUser(refreshed) : null })
        return
      }

      if (userIdMatch && method === 'DELETE') {
        requireAdmin(user)
        const targetId = decodeURIComponent(userIdMatch[1] ?? '')
        const target = getUserById(db, targetId)
        if (!target) {
          send(200, { ok: true, alreadyDeleted: true })
          return
        }
        if (target.id === user.id) throw badRequest('You cannot delete your own account.')
        if (target.role === 'admin' && countAdmins(db) <= 1) throw badRequest('Cannot delete the last admin.')
        store.deleteWorkspaceData(target.id)
        deleteUser(db, target.id)
        logAdminAction(db, { actorUserId: user.id, action: 'admin.user.delete', targetUserId: target.id, metadata: { email: target.email }, ip })
        send(200, { ok: true })
        return
      }

      if (url.pathname.startsWith('/api/') && user && user.status !== 'active') {
        send(403, { ok: false, error: 'This account is disabled.' })
        return
      }
      if (url.pathname === '/api/db' && user && isAdmin(user)) {
        send(403, { ok: false, error: 'Admin accounts cannot access user workspace data.' })
        return
      }

      if (url.pathname === '/api/db' && user?.passwordResetRequired) {
        send(403, { ok: false, error: 'Password reset required.', code: 'PASSWORD_RESET_REQUIRED' })
        return
      }

      if (url.pathname.startsWith('/api/') && !user) {
        if (url.pathname === '/api/auth/config' || url.pathname === '/api/auth/session' || url.pathname === '/api/auth/login' || url.pathname === '/api/auth/register' || url.pathname === '/api/health' || url.pathname === '/api/verify/config' || url.pathname === '/api/verify/receipt') {
          // handled
        } else {
          send(401, { ok: false, error: 'Authentication required.' })
          return
        }
      }

      if (method === 'POST' && url.pathname === '/api/db') {
        requireAuth(user)
        const body = await readJson<{ method?: string; params?: any; profile?: string }>(req)
        const name = body.method ?? ''
        const params = body.params
        const profile = isProfile(body.profile) ? body.profile : 'business'
        const ctx: StoreContext = { userId: user.id, profile }
        const result = await dispatchDb(store, ctx, name, params)
        send(200, { ok: true, result })
        return
      }

      if (method === 'POST' && url.pathname === '/api/admin/backup') {
        requireAdmin(user)
        const backupDir = process.env.PAYNOTE_BACKUP_DIR
        if (!backupDir) {
          send(400, { ok: false, error: 'PAYNOTE_BACKUP_DIR is not configured.' })
          return
        }
        const result = store.backupDatabaseSnapshot(backupDir)
        logAdminAction(db, { actorUserId: user.id, action: 'admin.backup.snapshot', metadata: { path: result.path }, ip })
        send(200, { ok: true, ...result })
        return
      }

      send(404, { ok: false, error: 'Not found' })
    } catch (error) {
      const status = typeof (error as any)?.status === 'number' ? (error as any).status : 400
      const message = error instanceof Error ? error.message : 'Internal server error'
      if (status >= 500) {
        send(500, { ok: false, error: { name: 'Error', code: 'INTERNAL_ERROR', message: 'Internal server error' } })
        return
      }
      send(status, { ok: false, error: { name: 'Error', code: (error as any)?.code ?? 'BAD_REQUEST', message } })
    }
  }

  async function dispatchDb(
    store: ServerStore,
    ctx: StoreContext,
    method: string,
    params: any,
  ): Promise<unknown> {
    switch (method) {
      case 'init':
        return store.init(ctx)
      case 'health':
        return store.health(ctx)
      case 'close':
        return null
      case 'settings.list':
        return store.listSettings(ctx)
      case 'settings.set':
        return store.setSettings(ctx, params?.values ?? {})
      case 'customers.list':
        return store.listCustomers(ctx, params)
      case 'customers.get':
        return store.getCustomer(ctx, params?.id)
      case 'customers.detail':
        return store.getCustomerDetail(ctx, params?.id)
      case 'customers.nameTaken':
        return store.isCustomerNameTaken(ctx, params?.name, params?.excludeId)
      case 'customers.create':
        return store.createCustomer(ctx, params)
      case 'customers.update':
        return store.updateCustomer(ctx, params?.id, params?.input)
      case 'customers.delete':
        return store.deleteCustomer(ctx, params?.id)
      case 'properties.list':
        return store.listProperties(ctx, params)
      case 'properties.get':
        return store.getProperty(ctx, params?.id)
      case 'properties.detail':
        return store.getPropertyDetail(ctx, params?.id)
      case 'properties.create':
        return store.createProperty(ctx, params)
      case 'properties.update':
        return store.updateProperty(ctx, params?.id, params?.input)
      case 'properties.delete':
        return store.deleteProperty(ctx, params?.id)
      case 'receipts.list':
        return store.listReceipts(ctx, params)
      case 'receipts.get':
        return store.getReceipt(ctx, params?.id)
      case 'receipts.create':
        return store.createReceipt(ctx, params)
      case 'receipts.update':
        return store.updateReceipt(ctx, params?.id, params?.input)
      case 'receipts.delete':
        return store.deleteReceipt(ctx, params?.id)
      case 'receipts.addPayment':
        return store.addReceiptPayment(ctx, params?.id, params?.input)
      case 'receipts.deletePayment':
        return store.deleteReceiptPayment(ctx, params?.id, params?.paymentId)
      case 'transactions.list':
        return store.listTransactions(ctx, params)
      case 'transactions.get':
        return store.getTransaction(ctx, params?.id)
      case 'transactions.create':
        return store.createTransaction(ctx, params)
      case 'transactions.update':
        return store.updateTransaction(ctx, params?.id, params?.input)
      case 'transactions.delete':
        return store.deleteTransaction(ctx, params?.id)
      case 'loans.list':
        return store.listLoans(ctx, params)
      case 'loans.get':
        return store.getLoan(ctx, params?.id)
      case 'loans.create':
        return store.createLoan(ctx, params)
      case 'loans.update':
        return store.updateLoan(ctx, params?.id, params?.input)
      case 'loans.delete':
        return store.deleteLoan(ctx, params?.id)
      case 'loans.addPayment':
        return store.addLoanPayment(ctx, params?.loanId ?? params?.id, params?.input ?? params?.payment ?? params)
      case 'accounts.list':
        return store.listAccounts(ctx, params)
      case 'accounts.get':
        return store.getAccount(ctx, params?.id)
      case 'accounts.create':
        return store.createAccount(ctx, params)
      case 'accounts.update':
        return store.updateAccount(ctx, params?.id, params?.input)
      case 'accounts.delete':
        return store.deleteAccount(ctx, params?.id)
      case 'accounts.transfer':
        return store.transferBetweenAccounts(ctx, params)
      case 'accounts.reconcile':
        return store.reconcileAccount(ctx, params?.id, params?.input)
      case 'accounts.transactions':
        return store.listAccountTransactions(ctx, params?.id, params?.options)
      case 'reports.summary':
        return store.getReportSummary(ctx, params)
      case 'backup.export':
        return store.exportBackup(ctx)
      case 'backup.restore':
        return store.restoreBackup(ctx, params?.backup, params?.mode)
      case 'backup.deleteAll':
        return store.deleteAllData(ctx)
      default:
        throw new Error(`Server method not implemented: ${method}`)
    }
  }

  const backupDir = process.env.PAYNOTE_BACKUP_DIR
  const backupIntervalHours = Number(process.env.PAYNOTE_BACKUP_INTERVAL_HOURS ?? '24')
  const backupRetain = Number(process.env.PAYNOTE_BACKUP_RETAIN ?? '14')
  if (backupDir) {
    startBackupScheduler(store, {
      dir: backupDir,
      intervalMs: Math.max(1, backupIntervalHours) * 60 * 60 * 1000,
      retain: Math.max(1, backupRetain),
    })
  }

  return { handler, db, store, port, path: opened.path }
}

export function createPaynoteServer(
  options: { port?: number; dbPath?: string; db?: OpenServerDbOptions } = {},
) {
  const created = createPaynoteHandler(options)
  const server = createServer(created.handler)
  return { ...created, server }
}

function assertRuntimeSupport(): void {
  const [majorRaw] = process.versions.node.split('.')
  const major = Number(majorRaw)
  if (!Number.isInteger(major) || major < 22) {
    throw new Error(`PayNote server requires Node.js 22+ (found ${process.versions.node}).`)
  }
}

if (process.argv[1] && (process.argv[1].endsWith('index.ts') || process.argv[1].endsWith('index.js'))) {
  assertRuntimeSupport()
  const host = process.env.PAYNOTE_HOST || process.env.HOST || '0.0.0.0'
  const { server, port } = createPaynoteServer()
  server.listen(port, host, () => {
    console.log(`PayNote server listening on ${host}:${port}`)
  })
}
