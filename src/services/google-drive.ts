import { getAppMode } from './app-mode.ts'

export type DriveProfile = 'business' | 'individual'
export type DriveRecordType =
  | 'receipt'
  | 'invoice'
  | 'payment'
  | 'expense'
  | 'income'
  | 'contact'
  | 'contract'
  | 'property'
  | 'other'
export type DocumentStatus = 'uploading' | 'ready' | 'failed' | 'missing' | 'deleted'

export interface DriveConnectionStatus {
  connected: boolean
  status: 'disconnected' | 'connected' | 'revoked' | 'error' | string
  provider: string
  email: string | null
  scopes: string[]
  rootFolderId: string | null
  connectedAt: string | null
  lastError: string | null
  configured: boolean
}

export interface DriveDocument {
  id: string
  workspaceId: string
  profile: DriveProfile
  relatedRecordType: string
  relatedRecordId: string | null
  provider: string
  driveFileId: string | null
  driveFolderId: string | null
  fileName: string
  mimeType: string
  fileSize: number
  checksumSha256: string | null
  status: DocumentStatus
  errorMessage: string | null
  uploadedAt: string | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

function baseUrl() {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
  return typeof env?.PAYNOTE_API_BASE === 'string' ? env.PAYNOTE_API_BASE : ''
}

function assertSelfHosted() {
  if (getAppMode() !== 'selfhosted') throw new Error('Google Drive is available in self-hosted mode only.')
}

async function parseError(res: Response) {
  const data = await res.json().catch(() => null) as any
  const message = typeof data?.error === 'string' ? data.error : data?.error?.message
  throw new Error(message || `Request failed (${res.status}).`)
}

export async function getDriveStatus(): Promise<{ configured: boolean; scope: string; connection: DriveConnectionStatus }> {
  assertSelfHosted()
  const res = await fetch(`${baseUrl()}/api/integrations/google/status`, { credentials: 'include' })
  if (!res.ok) await parseError(res)
  return res.json() as Promise<{ configured: boolean; scope: string; connection: DriveConnectionStatus }>
}

export async function startDriveConnect(profile: DriveProfile, redirect = '/#/settings') {
  assertSelfHosted()
  const res = await fetch(`${baseUrl()}/api/integrations/google/connect/start`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ profile, redirect }),
  })
  if (!res.ok) await parseError(res)
  const data = await res.json() as { url: string }
  window.location.assign(data.url)
}

export async function disconnectDrive() {
  assertSelfHosted()
  const res = await fetch(`${baseUrl()}/api/integrations/google/disconnect`, { method: 'POST', credentials: 'include' })
  if (!res.ok) await parseError(res)
  return res.json() as Promise<{ ok: true; connection: DriveConnectionStatus }>
}

export async function listDocuments(profile: DriveProfile, relatedRecordType?: DriveRecordType, relatedRecordId?: string) {
  assertSelfHosted()
  const params = new URLSearchParams({ profile })
  if (relatedRecordType) params.set('relatedRecordType', relatedRecordType)
  if (relatedRecordId) params.set('relatedRecordId', relatedRecordId)
  const res = await fetch(`${baseUrl()}/api/documents?${params}`, { credentials: 'include' })
  if (!res.ok) await parseError(res)
  return ((await res.json()) as { documents: DriveDocument[] }).documents
}

function uploadBody(profile: DriveProfile, file: File, relatedRecordType: string, relatedRecordId?: string) {
  const body = new FormData()
  body.set('profile', profile)
  body.set('relatedRecordType', relatedRecordType)
  if (relatedRecordId) body.set('relatedRecordId', relatedRecordId)
  body.set('file', file)
  return body
}

export async function uploadDocument(profile: DriveProfile, file: File, relatedRecordType: DriveRecordType, relatedRecordId?: string) {
  assertSelfHosted()
  const res = await fetch(`${baseUrl()}/api/documents/upload`, { method: 'POST', credentials: 'include', body: uploadBody(profile, file, relatedRecordType, relatedRecordId) })
  if (!res.ok) await parseError(res)
  return ((await res.json()) as { document: DriveDocument }).document
}

export async function replaceDocument(id: string, profile: DriveProfile, file: File, relatedRecordType: DriveRecordType, relatedRecordId?: string) {
  assertSelfHosted()
  const res = await fetch(`${baseUrl()}/api/documents/${encodeURIComponent(id)}`, { method: 'POST', credentials: 'include', body: uploadBody(profile, file, relatedRecordType, relatedRecordId) })
  if (!res.ok) await parseError(res)
  return ((await res.json()) as { document: DriveDocument }).document
}

export async function deleteDocument(id: string, profile: DriveProfile) {
  assertSelfHosted()
  const params = new URLSearchParams({ profile, confirm: '1' })
  const res = await fetch(`${baseUrl()}/api/documents/${encodeURIComponent(id)}?${params}`, { method: 'DELETE', credentials: 'include' })
  if (!res.ok) await parseError(res)
}

export function documentContentUrl(id: string, profile: DriveProfile, download = false) {
  const params = new URLSearchParams({ profile })
  if (download) params.set('download', '1')
  return `${baseUrl()}/api/documents/${encodeURIComponent(id)}/content?${params}`
}

export function formatFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
