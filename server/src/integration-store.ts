import type { StoreContext } from './store.ts'
import type { DriveConnectionRow } from './google-drive.ts'

export const DOCUMENT_STATUSES = new Set(['uploading', 'ready', 'failed', 'missing', 'deleted'])
export const RELATED_RECORD_TYPES = new Set([
  'other', 'receipt', 'invoice', 'payment', 'expense', 'contract', 'property', 'contact', 'transaction',
])
const PROFILES = new Set(['business', 'individual'])

export class IntegrationStore {
  private readonly db: any

  constructor(db: any) {
    this.db = db
  }

  private validCtx(ctx: StoreContext) {
    if (!ctx?.userId || !PROFILES.has(ctx.profile)) throw new Error('Invalid workspace or profile.')
  }

  getConnection(workspaceId: string): DriveConnectionRow | null {
    return (this.db.selectObject(`SELECT * FROM google_drive_connections WHERE workspace_id=?`, [workspaceId]) as DriveConnectionRow | undefined) ?? null
  }

  saveConnection(row: DriveConnectionRow) {
    this.db.exec(
      `INSERT INTO google_drive_connections (
        workspace_id, provider, google_subject, google_email, scopes,
        refresh_token_encrypted, access_token_encrypted, access_token_expires_at,
        root_folder_id, folder_map_json, status, last_error, connected_at, created_at, updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(workspace_id) DO UPDATE SET
        provider=excluded.provider, google_subject=excluded.google_subject, google_email=excluded.google_email,
        scopes=excluded.scopes,
        refresh_token_encrypted=COALESCE(excluded.refresh_token_encrypted, google_drive_connections.refresh_token_encrypted),
        access_token_encrypted=excluded.access_token_encrypted,
        access_token_expires_at=excluded.access_token_expires_at,
        root_folder_id=excluded.root_folder_id, folder_map_json=excluded.folder_map_json,
        status=excluded.status, last_error=excluded.last_error, connected_at=excluded.connected_at,
        updated_at=excluded.updated_at`,
      { bind: [row.workspace_id, row.provider, row.google_subject, row.google_email, row.scopes, row.refresh_token_encrypted, row.access_token_encrypted, row.access_token_expires_at, row.root_folder_id, row.folder_map_json, row.status, row.last_error, row.connected_at, row.created_at, row.updated_at] },
    )
    return this.getConnection(row.workspace_id)!
  }

  disconnect(workspaceId: string, status: 'disconnected' | 'revoked' = 'disconnected') {
    const existing = this.getConnection(workspaceId)
    const now = new Date().toISOString()
    this.db.exec(
      `UPDATE google_drive_connections
       SET status=?, refresh_token_encrypted=NULL, access_token_encrypted=NULL, access_token_expires_at=NULL,
           last_error=NULL, updated_at=?
       WHERE workspace_id=?`,
      [status, now, workspaceId],
    )
    return existing
  }

  markConnectionError(workspaceId: string, message: string) {
    this.db.exec(
      `UPDATE google_drive_connections SET status='error', last_error=?, updated_at=? WHERE workspace_id=?`,
      [message.slice(0, 1000), new Date().toISOString(), workspaceId],
    )
  }

  markConnectionRevoked(workspaceId: string, message: string) {
    this.db.exec(
      `UPDATE google_drive_connections SET status='revoked', last_error=?, updated_at=? WHERE workspace_id=?`,
      [message.slice(0, 1000), new Date().toISOString(), workspaceId],
    )
    const documents = this.db.selectObjects(`SELECT id FROM documents WHERE workspace_id=? AND status IN ('uploading','ready')`, [workspaceId]) as Array<{ id: string }>
    for (const doc of documents) {
      this.db.exec(`UPDATE documents SET status='missing', error_message=?, updated_at=? WHERE id=? AND workspace_id=?`, ['Google Drive account disconnected.', new Date().toISOString(), doc.id, workspaceId])
    }
  }

  publicConnection(workspaceId: string) {
    const row = this.getConnection(workspaceId)
    if (!row) return { connected: false, status: 'disconnected', provider: 'google_drive', email: null, scopes: [], rootFolderId: null, connectedAt: null, lastError: null, configured: false }
    let scopes: string[] = []
    try { scopes = row.scopes ? String(row.scopes).split(/\s+/).filter(Boolean) : [] } catch { scopes = [] }
    return {
      connected: row.status === 'connected' && Boolean(row.refresh_token_encrypted),
      status: row.status,
      provider: row.provider,
      email: row.google_email,
      scopes,
      rootFolderId: row.root_folder_id,
      connectedAt: row.connected_at,
      lastError: row.last_error,
      configured: true,
    }
  }

  createDocument(ctx: StoreContext, input: any) {
    this.validCtx(ctx)
    const id = String(input.id ?? '')
    const fileName = String(input.fileName ?? '').trim()
    const mimeType = String(input.mimeType ?? '').trim()
    const relatedType = String(input.relatedRecordType ?? 'other').trim()
    if (!id || !fileName || !mimeType) throw new Error('Invalid document metadata.')
    if (!DOCUMENT_STATUSES.has(String(input.status ?? 'uploading'))) throw new Error('Invalid document status.')
    if (!RELATED_RECORD_TYPES.has(relatedType)) throw new Error('Invalid related record type.')
    const now = new Date().toISOString()
    this.db.exec(
      `INSERT INTO documents (
        id,workspace_id,profile,related_record_type,related_record_id,provider,drive_file_id,drive_folder_id,
        file_name,mime_type,file_size,checksum_sha256,status,error_message,uploaded_by_user_id,uploaded_at,created_at,updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      { bind: [id, ctx.userId, ctx.profile, relatedType, input.relatedRecordId ?? null, String(input.provider ?? 'google_drive'), input.driveFileId ?? null, input.driveFolderId ?? null, fileName, mimeType, Math.max(0, Math.trunc(Number(input.fileSize ?? 0))), input.checksumSha256 ?? null, String(input.status ?? 'uploading'), input.errorMessage ?? null, ctx.userId, input.uploadedAt ?? null, now, now] },
    )
    return this.getDocument(ctx, id)!
  }

  getDocument(ctx: StoreContext, id: string) {
    this.validCtx(ctx)
    const row = this.db.selectObject(
      `SELECT id,workspace_id as workspaceId,profile,related_record_type as relatedRecordType,related_record_id as relatedRecordId,
              provider,drive_file_id as driveFileId,drive_folder_id as driveFolderId,file_name as fileName,
              mime_type as mimeType,file_size as fileSize,checksum_sha256 as checksumSha256,status,
              error_message as errorMessage,uploaded_by_user_id as uploadedByUserId,uploaded_at as uploadedAt,
              created_at as createdAt,updated_at as updatedAt,deleted_at as deletedAt
       FROM documents WHERE workspace_id=? AND profile=? AND id=? AND deleted_at IS NULL`,
      [ctx.userId, ctx.profile, id],
    ) as any
    if (!row) throw new Error('Document not found.')
    return row
  }

  listDocuments(ctx: StoreContext, options: any = {}) {
    this.validCtx(ctx)
    const where = ['workspace_id=?', 'profile=?', 'deleted_at IS NULL']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    if (options.relatedRecordType) { where.push('related_record_type=?'); bind.push(String(options.relatedRecordType)) }
    if (options.relatedRecordId) { where.push('related_record_id=?'); bind.push(String(options.relatedRecordId)) }
    if (options.status) { where.push('status=?'); bind.push(String(options.status)) }
    const rows = this.db.selectObjects(
      `SELECT id,workspace_id as workspaceId,profile,related_record_type as relatedRecordType,related_record_id as relatedRecordId,
              provider,drive_file_id as driveFileId,drive_folder_id as driveFolderId,file_name as fileName,
              mime_type as mimeType,file_size as fileSize,checksum_sha256 as checksumSha256,status,
              error_message as errorMessage,uploaded_by_user_id as uploadedByUserId,uploaded_at as uploadedAt,
              created_at as createdAt,updated_at as updatedAt,deleted_at as deletedAt
       FROM documents WHERE ${where.join(' AND ')} ORDER BY created_at DESC`,
      bind,
    )
    return Array.isArray(rows) ? rows : []
  }

  updateDocument(ctx: StoreContext, id: string, patch: any) {
    this.getDocument(ctx, id)
    const allowed: Record<string, string> = {
      driveFileId: 'drive_file_id', driveFolderId: 'drive_folder_id', fileName: 'file_name', mimeType: 'mime_type',
      fileSize: 'file_size', checksumSha256: 'checksum_sha256', status: 'status', errorMessage: 'error_message', uploadedAt: 'uploaded_at',
    }
    const keys = Object.keys(allowed).filter((k) => patch[k] !== undefined)
    if (keys.length === 0) return this.getDocument(ctx, id)
    if (patch.status !== undefined && !DOCUMENT_STATUSES.has(String(patch.status))) throw new Error('Invalid document status.')
    const now = new Date().toISOString()
    const sets = keys.map((k) => `${allowed[k]}=?`)
    sets.push('updated_at=?')
    this.db.exec(
      `UPDATE documents SET ${sets.join(',')} WHERE workspace_id=? AND profile=? AND id=?`,
      { bind: [...keys.map((k) => (k === 'fileSize' ? Math.max(0, Math.trunc(Number(patch[k]))) : patch[k])), now, ctx.userId, ctx.profile, id] },
    )
    return this.getDocument(ctx, id)
  }

  softDeleteDocument(ctx: StoreContext, id: string) {
    this.getDocument(ctx, id)
    const now = new Date().toISOString()
    this.db.exec(`UPDATE documents SET status='deleted', deleted_at=?, updated_at=? WHERE workspace_id=? AND profile=? AND id=?`, [now, now, ctx.userId, ctx.profile, id])
    return null
  }

  findUploadingDocument(ctx: StoreContext, args: { relatedRecordType: string; relatedRecordId: string | null; fileName: string; mimeType: string; fileSize: number; checksumSha256: string }) {
    this.validCtx(ctx)
    return (this.db.selectObject(
      `SELECT id FROM documents WHERE workspace_id=? AND profile=? AND related_record_type=? AND COALESCE(related_record_id,'')=COALESCE(?, '')
       AND file_name=? AND mime_type=? AND file_size=? AND checksum_sha256=? AND status='uploading' AND deleted_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [ctx.userId, ctx.profile, args.relatedRecordType, args.relatedRecordId, args.fileName, args.mimeType, args.fileSize, args.checksumSha256],
    ) as { id: string } | undefined)?.id ?? null
  }
}
