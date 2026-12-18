import type { DatabaseSync } from 'node:sqlite'
import { decryptIntegrationSecret, encryptIntegrationSecret, isIntegrationCryptoConfigured } from './integration-crypto.ts'
import { DEFAULT_GOOGLE_DRIVE_SCOPE } from './google-drive.ts'

export interface GoogleDriveStoredConfig {
  clientId: string
  clientSecretEncrypted: string
  redirectUri: string
  scope: string
  updatedAt: string
  updatedByUserId: string | null
}

export interface GoogleDriveResolvedConfig {
  clientId: string
  clientSecret: string
  redirectUri: string
  scope: string
  configured: boolean
  source: 'db' | 'env' | 'none'
}

export interface GoogleDriveConfigStatus {
  configured: boolean
  source: 'db' | 'env' | 'none'
  clientId: string | null
  clientIdMasked: string | null
  clientSecretConfigured: boolean
  redirectUri: string | null
  scope: string
  encryptionKeyConfigured: boolean
  updatedAt: string | null
  updatedByUserId: string | null
  issues: string[]
}

function env(name: string) {
  return process.env[name]?.trim() || ''
}

function normalizeScope(scope: unknown) {
  const value = typeof scope === 'string' ? scope.trim() : ''
  return value || DEFAULT_GOOGLE_DRIVE_SCOPE
}

export function maskClientId(value: string | null | undefined) {
  if (!value) return null
  const t = value.trim()
  if (!t) return null
  if (t.length <= 12) return `${t.slice(0, 4)}…${t.slice(-2)}`
  return `${t.slice(0, 8)}…${t.slice(-6)}`
}

export function validateRedirectUri(value: string): string {
  const raw = value.trim()
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('Redirect URI must be a valid absolute URL.')
  }
  const isLocalHttp = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  if (url.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('Redirect URI must use https (or http for localhost development).')
  }
  if (url.username || url.password) throw new Error('Redirect URI must not include credentials.')
  if (url.hash) throw new Error('Redirect URI must not include a fragment.')
  return url.toString()
}

export function validateClientId(value: string): string {
  const t = value.trim()
  if (!t) throw new Error('Client ID is required.')
  if (t.length > 512) throw new Error('Client ID is too long.')
  if (/\s/.test(t)) throw new Error('Client ID must not contain spaces.')
  return t
}

export function validateClientSecret(value: string, opts: { required: boolean }): string {
  const t = value.trim()
  if (!t) {
    if (opts.required) throw new Error('Client Secret is required.')
    return ''
  }
  if (t.length > 512) throw new Error('Client Secret is too long.')
  return t
}

export function getStoredGoogleDriveConfig(db: DatabaseSync): GoogleDriveStoredConfig | null {
  const row = db.prepare(
    `SELECT client_id as clientId, client_secret_encrypted as clientSecretEncrypted, redirect_uri as redirectUri, scope, updated_at as updatedAt, updated_by_user_id as updatedByUserId
     FROM google_drive_config WHERE provider='google_drive'`,
  ).get() as GoogleDriveStoredConfig | undefined
  if (!row || !row.clientId) return null
  return row
}

export function resolveGoogleDriveConfig(db: DatabaseSync): GoogleDriveResolvedConfig {
  const stored = getStoredGoogleDriveConfig(db)
  if (stored) {
    let clientSecret = ''
    try {
      clientSecret = decryptIntegrationSecret(stored.clientSecretEncrypted)
    } catch {
      clientSecret = ''
    }
    const clientId = stored.clientId.trim()
    const redirectUri = stored.redirectUri.trim()
    const scope = normalizeScope(stored.scope)
    return {
      clientId,
      clientSecret,
      redirectUri,
      scope,
      configured: Boolean(clientId && clientSecret && redirectUri),
      source: 'db',
    }
  }

  const clientId = env('PAYNOTE_GOOGLE_CLIENT_ID')
  const clientSecret = env('PAYNOTE_GOOGLE_CLIENT_SECRET')
  const redirectUri = env('PAYNOTE_GOOGLE_REDIRECT_URI')
  const scope = normalizeScope(env('PAYNOTE_GOOGLE_DRIVE_SCOPE'))
  const configured = Boolean(clientId && clientSecret && redirectUri)
  return {
    clientId,
    clientSecret,
    redirectUri,
    scope,
    configured,
    source: configured || clientId || clientSecret || redirectUri ? 'env' : 'none',
  }
}

export function requireResolvedGoogleDriveConfig(db: DatabaseSync): GoogleDriveResolvedConfig & { configured: true } {
  const cfg = resolveGoogleDriveConfig(db)
  if (!cfg.configured) throw new Error('Google Drive is not configured on this server.')
  if (!isIntegrationCryptoConfigured()) throw new Error('PAYNOTE_INTEGRATION_KEY is not configured on this server.')
  return cfg as GoogleDriveResolvedConfig & { configured: true }
}

export function getGoogleDriveConfigStatus(db: DatabaseSync): GoogleDriveConfigStatus {
  const stored = getStoredGoogleDriveConfig(db)
  const resolved = resolveGoogleDriveConfig(db)
  const issues: string[] = []
  if (!resolved.clientId) issues.push('Client ID is missing.')
  if (!resolved.clientSecret) issues.push(stored ? 'Stored client secret cannot be decrypted or is missing.' : 'Client Secret is missing.')
  if (!resolved.redirectUri) issues.push('Redirect URI is missing.')
  else {
    try { validateRedirectUri(resolved.redirectUri) } catch (e) { issues.push(e instanceof Error ? e.message : 'Redirect URI is invalid.') }
  }
  if (!isIntegrationCryptoConfigured()) issues.push('PAYNOTE_INTEGRATION_KEY is not configured.')
  return {
    configured: resolved.configured && isIntegrationCryptoConfigured(),
    source: resolved.source,
    clientId: resolved.clientId || null,
    clientIdMasked: maskClientId(resolved.clientId || null),
    clientSecretConfigured: Boolean(resolved.clientSecret),
    redirectUri: resolved.redirectUri || null,
    scope: resolved.scope,
    encryptionKeyConfigured: isIntegrationCryptoConfigured(),
    updatedAt: stored?.updatedAt ?? null,
    updatedByUserId: stored?.updatedByUserId ?? null,
    issues,
  }
}

export function saveGoogleDriveConfig(
  db: DatabaseSync,
  input: { clientId: unknown; clientSecret?: unknown; redirectUri: unknown; scope?: unknown },
  actorUserId: string,
): GoogleDriveConfigStatus {
  if (!isIntegrationCryptoConfigured()) {
    throw new Error('PAYNOTE_INTEGRATION_KEY is not configured on this server. Set it before saving Google Drive credentials.')
  }
  const stored = getStoredGoogleDriveConfig(db)
  const clientId = validateClientId(typeof input.clientId === 'string' ? input.clientId : '')
  const redirectUri = validateRedirectUri(typeof input.redirectUri === 'string' ? input.redirectUri : '')
  const scope = normalizeScope(input.scope)
  const secretRaw = typeof input.clientSecret === 'string' ? input.clientSecret : ''
  const secret = validateClientSecret(secretRaw, { required: !stored?.clientSecretEncrypted })
  const clientSecretEncrypted = secret ? encryptIntegrationSecret(secret) : stored?.clientSecretEncrypted
  if (!clientSecretEncrypted) throw new Error('Client Secret is required.')
  decryptIntegrationSecret(clientSecretEncrypted)
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO google_drive_config (provider, client_id, client_secret_encrypted, redirect_uri, scope, updated_at, updated_by_user_id)
     VALUES ('google_drive', ?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider) DO UPDATE SET
       client_id=excluded.client_id,
       client_secret_encrypted=excluded.client_secret_encrypted,
       redirect_uri=excluded.redirect_uri,
       scope=excluded.scope,
       updated_at=excluded.updated_at,
       updated_by_user_id=excluded.updated_by_user_id`,
  ).run(clientId, clientSecretEncrypted, redirectUri, scope, now, actorUserId)
  return getGoogleDriveConfigStatus(db)
}

export function clearGoogleDriveConfig(db: DatabaseSync): GoogleDriveConfigStatus {
  db.prepare(`DELETE FROM google_drive_config WHERE provider='google_drive'`).run()
  return getGoogleDriveConfigStatus(db)
}

export function validateGoogleDriveConfigInput(
  db: DatabaseSync,
  input: { clientId?: unknown; clientSecret?: unknown; redirectUri?: unknown; scope?: unknown },
) {
  const stored = getStoredGoogleDriveConfig(db)
  const clientId = typeof input.clientId === 'string' ? input.clientId : (stored?.clientId ?? '')
  const redirectUri = typeof input.redirectUri === 'string' ? input.redirectUri : (stored?.redirectUri ?? '')
  const scope = normalizeScope(input.scope ?? stored?.scope)
  const secret = typeof input.clientSecret === 'string' ? input.clientSecret : ''
  const issues: string[] = []
  try { validateClientId(clientId) } catch (e) { issues.push(e instanceof Error ? e.message : 'Invalid Client ID.') }
  if (secret) {
    try { validateClientSecret(secret, { required: false }) } catch (e) { issues.push(e instanceof Error ? e.message : 'Invalid Client Secret.') }
  } else if (!stored?.clientSecretEncrypted && !env('PAYNOTE_GOOGLE_CLIENT_SECRET')) {
    issues.push('Client Secret is required.')
  }
  try { validateRedirectUri(redirectUri) } catch (e) { issues.push(e instanceof Error ? e.message : 'Invalid Redirect URI.') }
  if (!isIntegrationCryptoConfigured()) issues.push('PAYNOTE_INTEGRATION_KEY is not configured on this server.')
  if (stored?.clientSecretEncrypted) {
    try { decryptIntegrationSecret(stored.clientSecretEncrypted) } catch { issues.push('Stored client secret cannot be decrypted with the current PAYNOTE_INTEGRATION_KEY.') }
  }
  return { ok: issues.length === 0, issues, normalized: { clientId: clientId.trim(), redirectUri: redirectUri.trim(), scope, hasClientSecret: Boolean(secret || stored?.clientSecretEncrypted || env('PAYNOTE_GOOGLE_CLIENT_SECRET')) } }
}
