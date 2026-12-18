import crypto from 'node:crypto'
import { decryptIntegrationSecret, encryptIntegrationSecret, isIntegrationCryptoConfigured, randomToken, sha256Hex } from './integration-crypto.ts'

export const GOOGLE_DRIVE_PROVIDER = 'google_drive'
export const DEFAULT_GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file'

export type DriveConnectionStatus = 'disconnected' | 'connected' | 'revoked' | 'error'

export interface DriveConnectionRow {
  workspace_id: string
  provider: string
  google_subject: string | null
  google_email: string | null
  scopes: string
  refresh_token_encrypted: string | null
  access_token_encrypted: string | null
  access_token_expires_at: string | null
  root_folder_id: string | null
  folder_map_json: string
  status: string
  last_error: string | null
  connected_at: string | null
  created_at: string
  updated_at: string
}

export interface OAuthStatePayload {
  uid: string
  profile: 'business' | 'individual'
  redirect: string
  verifier: string
  nonce: string
  exp: number
}

export interface DriveFileMeta {
  id: string
  name?: string
  mimeType?: string
  size?: string | number
  webViewLink?: string
  parents?: string[]
  trashed?: boolean
}

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024
const ALLOWED_MIME = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword',
  'application/vnd.ms-excel',
])

function env(name: string) {
  return process.env[name]?.trim() || ''
}

export function googleEndpoints() {
  const authBase = env('PAYNOTE_GOOGLE_AUTH_BASE') || 'https://accounts.google.com/o/oauth2/v2'
  const tokenBase = env('PAYNOTE_GOOGLE_TOKEN_BASE') || 'https://oauth2.googleapis.com'
  const apiBase = env('PAYNOTE_GOOGLE_API_BASE') || 'https://www.googleapis.com'
  const userinfo = env('PAYNOTE_GOOGLE_USERINFO_URL') || 'https://openidconnect.googleapis.com/v1/userinfo'
  return {
    authUrl: `${authBase.replace(/\/$/, '')}/auth`,
    tokenUrl: `${tokenBase.replace(/\/$/, '')}/token`,
    revokeUrl: `${tokenBase.replace(/\/$/, '')}/revoke`,
    userinfoUrl: userinfo,
    driveApi: `${apiBase.replace(/\/$/, '')}/drive/v3`,
    driveUploadApi: `${apiBase.replace(/\/$/, '')}/upload/drive/v3`,
  }
}

export function googleConfig() {
  const clientId = env('PAYNOTE_GOOGLE_CLIENT_ID')
  const clientSecret = env('PAYNOTE_GOOGLE_CLIENT_SECRET')
  const redirectUri = env('PAYNOTE_GOOGLE_REDIRECT_URI')
  const scope = env('PAYNOTE_GOOGLE_DRIVE_SCOPE') || DEFAULT_GOOGLE_DRIVE_SCOPE
  const configured = Boolean(clientId && clientSecret && redirectUri)
  return { clientId, clientSecret, redirectUri, scope, configured }
}

export function requireGoogleConfig() {
  const cfg = googleConfig()
  if (!cfg.configured) throw new Error('Google Drive is not configured on this server.')
  if (!isIntegrationCryptoConfigured()) throw new Error('PAYNOTE_INTEGRATION_KEY is not configured on this server.')
  return cfg
}

export function isAllowedMimeType(mime: string) {
  return ALLOWED_MIME.has(mime.toLowerCase())
}
export function maxUploadBytes() { return MAX_UPLOAD_BYTES }
export function sanitizeFileName(name: string) {
  const cleaned = name.replace(/[\/\0<>:"|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim()
  return cleaned.slice(0, 180) || 'document'
}

function getStateKey() {
  const raw = env('PAYNOTE_INTEGRATION_KEY') || env('PAYNOTE_BACKUP_KEY')
  if (!raw) throw new Error('PAYNOTE_INTEGRATION_KEY is not configured on this server.')
  return crypto.scryptSync(raw, 'paynote-google-oauth-state-v1', 32)
}

export function encodeOAuthState(payload: OAuthStatePayload) {
  const raw = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = crypto.createHmac('sha256', getStateKey()).update(raw).digest('base64url')
  return `${raw}.${sig}`
}

export function decodeOAuthState(state: string): OAuthStatePayload {
  const [raw, sig] = state.split('.')
  if (!raw || !sig) throw new Error('Invalid OAuth state.')
  const expected = crypto.createHmac('sha256', getStateKey()).update(raw).digest('base64url')
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error('Invalid OAuth state.')
  const payload = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as OAuthStatePayload
  if (!payload?.uid || !payload?.verifier || !payload?.nonce || !payload?.exp) throw new Error('Invalid OAuth state.')
  if (payload.exp < Date.now()) throw new Error('Google sign-in expired. Please try again.')
  if (payload.profile !== 'business' && payload.profile !== 'individual') throw new Error('Invalid OAuth state.')
  if (typeof payload.redirect !== 'string') throw new Error('Invalid OAuth state.')
  return payload
}

export function makePkce() {
  const verifier = randomToken(48)
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

export function buildGoogleAuthUrl(args: { state: string; codeChallenge: string; redirectUri: string; clientId: string; scope: string }) {
  const { authUrl } = googleEndpoints()
  const url = new URL(authUrl)
  url.searchParams.set('client_id', args.clientId)
  url.searchParams.set('redirect_uri', args.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', `${args.scope} openid email profile`)
  url.searchParams.set('access_type', 'offline')
  url.searchParams.set('prompt', 'consent')
  url.searchParams.set('include_granted_scopes', 'true')
  url.searchParams.set('state', args.state)
  url.searchParams.set('code_challenge', args.codeChallenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}

async function tokenRequest(body: URLSearchParams) {
  const { tokenUrl } = googleEndpoints()
  const res = await fetch(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body })
  const data = await res.json().catch(() => ({})) as any
  if (!res.ok) {
    const msg = data?.error_description || data?.error || `Google token request failed (${res.status}).`
    throw new Error(String(msg))
  }
  return data as { access_token: string; expires_in?: number; refresh_token?: string; scope?: string; token_type?: string; id_token?: string }
}

export async function exchangeCodeForTokens(args: { code: string; codeVerifier: string; redirectUri: string; clientId: string; clientSecret: string }) {
  return tokenRequest(new URLSearchParams({
    code: args.code, client_id: args.clientId, client_secret: args.clientSecret,
    redirect_uri: args.redirectUri, grant_type: 'authorization_code', code_verifier: args.codeVerifier,
  }))
}

export async function refreshAccessToken(args: { refreshToken: string; clientId: string; clientSecret: string }) {
  return tokenRequest(new URLSearchParams({
    refresh_token: args.refreshToken, client_id: args.clientId, client_secret: args.clientSecret, grant_type: 'refresh_token',
  }))
}

export async function fetchGoogleUserinfo(accessToken: string) {
  const { userinfoUrl } = googleEndpoints()
  const res = await fetch(userinfoUrl, { headers: { authorization: `Bearer ${accessToken}` } })
  const data = await res.json().catch(() => ({})) as any
  if (!res.ok) throw new Error(data?.error_description || data?.error || 'Failed to read Google account profile.')
  return { sub: typeof data.sub === 'string' ? data.sub : null, email: typeof data.email === 'string' ? data.email : null }
}

export async function revokeGoogleToken(token: string) {
  const { revokeUrl } = googleEndpoints()
  const body = new URLSearchParams({ token })
  const res = await fetch(revokeUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body })
  if (!res.ok && res.status !== 400) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `Google revoke failed (${res.status}).`)
  }
}

function authHeaders(accessToken: string, extra: Record<string, string> = {}) {
  return { authorization: `Bearer ${accessToken}`, ...extra }
}

async function driveJson<T>(accessToken: string, path: string, init: RequestInit = {}): Promise<T> {
  const { driveApi } = googleEndpoints()
  const res = await fetch(`${driveApi}${path}`, {
    ...init,
    headers: authHeaders(accessToken, { 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) }),
  })
  const data = await res.json().catch(() => ({})) as any
  if (!res.ok) {
    const msg = data?.error?.message || data?.error_description || data?.error || `Google Drive request failed (${res.status}).`
    const err = new Error(String(msg)) as Error & { status?: number; googleError?: unknown }
    err.status = res.status
    err.googleError = data?.error
    throw err
  }
  return data as T
}

export async function driveFindFolder(accessToken: string, name: string, parentId?: string) {
  const qParts = ["mimeType='application/vnd.google-apps.folder'", 'trashed=false', `name='${name.replace(/'/g, "\'")}'`]
  if (parentId) qParts.push(`'${parentId.replace(/'/g, "\'")}' in parents`)
  const q = encodeURIComponent(qParts.join(' and '))
  const data = await driveJson<{ files?: DriveFileMeta[] }>(accessToken, `/files?q=${q}&fields=files(id,name,mimeType,parents)&pageSize=1&spaces=drive`, { method: 'GET', headers: {} as any })
  return data.files?.[0] ?? null
}

export async function driveCreateFolder(accessToken: string, name: string, parentId?: string) {
  return driveJson<DriveFileMeta>(accessToken, `/files?fields=id,name,mimeType,parents`, {
    method: 'POST',
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parentId ? { parents: [parentId] } : {}) }),
  })
}

export async function driveEnsureFolder(accessToken: string, name: string, parentId?: string) {
  const found = await driveFindFolder(accessToken, name, parentId)
  if (found?.id) return found
  return driveCreateFolder(accessToken, name, parentId)
}

export function parseFolderMap(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) if (typeof v === 'string' && v) out[k] = v
    return out
  } catch { return {} }
}
export function serializeFolderMap(map: Record<string, string>) { return JSON.stringify(map) }

export async function ensurePayNoteFolders(accessToken: string, profile: 'business' | 'individual', existing: Record<string, string>) {
  const map = { ...existing }
  const root = map.root || (await driveEnsureFolder(accessToken, 'PayNote')).id!
  map.root = root
  const profileName = profile === 'business' ? 'Business' : 'Individual'
  const profileKey = `profile:${profile}`
  const profileFolder = map[profileKey] || (await driveEnsureFolder(accessToken, profileName, root)).id!
  map[profileKey] = profileFolder
  const categories = profile === 'business'
    ? ['Receipts', 'Invoices', 'Payments', 'Expenses', 'Contracts', 'Properties', 'Other Documents']
    : ['Receipts', 'Payments', 'Expenses', 'Contracts', 'Other Documents']
  for (const cat of categories) {
    const key = `cat:${profile}:${cat}`
    if (!map[key]) map[key] = (await driveEnsureFolder(accessToken, cat, profileFolder)).id!
  }
  return map
}

export function categoryFolderName(relatedType: string) {
  switch (relatedType) {
    case 'receipt': return 'Receipts'
    case 'invoice': return 'Invoices'
    case 'payment': return 'Payments'
    case 'expense': return 'Expenses'
    case 'contract': return 'Contracts'
    case 'property': return 'Properties'
    default: return 'Other Documents'
  }
}

export async function ensureCategoryFolder(accessToken: string, profile: 'business' | 'individual', relatedType: string, existing: Record<string, string>) {
  const map = await ensurePayNoteFolders(accessToken, profile, existing)
  const category = categoryFolderName(relatedType)
  const key = `cat:${profile}:${category}`
  if (!map[key]) {
    const profileFolder = map[`profile:${profile}`]
    map[key] = (await driveEnsureFolder(accessToken, category, profileFolder)).id!
  }
  return { map, folderId: map[key]!, category }
}

export async function uploadDriveFile(args: { accessToken: string; folderId: string; name: string; mimeType: string; bytes: Uint8Array }) {
  if (args.bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error(`File is too large. Maximum size is ${Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`)
  if (!isAllowedMimeType(args.mimeType)) throw new Error('This file type is not allowed.')
  const { driveUploadApi } = googleEndpoints()
  const boundary = `paynote-${randomToken(8)}`
  const metadata = JSON.stringify({ name: args.name, parents: [args.folderId] })
  const pre = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${args.mimeType}\r\n\r\n`
  const post = `\r\n--${boundary}--`
  const body = Buffer.concat([Buffer.from(pre, 'utf8'), Buffer.from(args.bytes), Buffer.from(post, 'utf8')])
  const res = await fetch(`${driveUploadApi}/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink,parents`, {
    method: 'POST',
    headers: authHeaders(args.accessToken, { 'content-type': `multipart/related; boundary=${boundary}` }),
    body,
  })
  const data = await res.json().catch(() => ({})) as any
  if (!res.ok) {
    const msg = data?.error?.message || data?.error_description || data?.error || `Google Drive upload failed (${res.status}).`
    const err = new Error(String(msg)) as Error & { status?: number }
    err.status = res.status
    throw err
  }
  return data as DriveFileMeta
}

export async function downloadDriveFile(accessToken: string, fileId: string) {
  const { driveApi } = googleEndpoints()
  const res = await fetch(`${driveApi}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=false`, { headers: authHeaders(accessToken) })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let msg = `Google Drive download failed (${res.status}).`
    try { const j = JSON.parse(text); msg = j?.error?.message || msg } catch { if (text) msg = text.slice(0, 200) }
    const err = new Error(msg) as Error & { status?: number }
    err.status = res.status
    throw err
  }
  return new Uint8Array(await res.arrayBuffer())
}

export async function deleteDriveFile(accessToken: string, fileId: string) {
  const { driveApi } = googleEndpoints()
  const res = await fetch(`${driveApi}/files/${encodeURIComponent(fileId)}?supportsAllDrives=false`, { method: 'DELETE', headers: authHeaders(accessToken) })
  if (!res.ok && res.status !== 404) {
    const data = await res.json().catch(() => ({})) as any
    const msg = data?.error?.message || `Google Drive delete failed (${res.status}).`
    const err = new Error(String(msg)) as Error & { status?: number }
    err.status = res.status
    throw err
  }
}

export async function getDriveFileMeta(accessToken: string, fileId: string) {
  return driveJson<DriveFileMeta>(accessToken, `/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,webViewLink,parents,trashed`, { method: 'GET', headers: {} as any })
}

export function encryptToken(value: string | undefined | null) {
  if (!value) return null
  return encryptIntegrationSecret(value)
}
export function decryptToken(value: string | null | undefined) {
  if (!value) return null
  return decryptIntegrationSecret(value)
}
export function computeChecksum(bytes: Uint8Array) {
  return sha256Hex(Buffer.from(bytes).toString('base64'))
}
