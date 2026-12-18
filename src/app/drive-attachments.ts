import { getActiveProfile, type DbProfile } from '../db/profile.ts'
import { isSelfHostedMode } from '../services/app-mode.ts'
import {
  type DriveDocument,
  type DriveRecordType,
  formatFileSize,
  documentContentUrl,
  getDriveStatus,
  listDocuments,
  replaceDocument,
  deleteDocument,
  uploadDocument,
} from '../services/google-drive.ts'

export interface DriveUploadResult {
  uploaded: number
  failed: string[]
}

export interface DriveAttachmentsController {
  prepare(): Promise<void>
  uploadPending(recordId: string): Promise<DriveUploadResult>
  show(recordId: string): Promise<void>
  clearPending(): void
  destroy(): void
}

export interface DriveAttachmentsService {
  getDriveStatus: typeof getDriveStatus
  listDocuments: typeof listDocuments
  uploadDocument: typeof uploadDocument
  replaceDocument: typeof replaceDocument
  deleteDocument: typeof deleteDocument
  documentContentUrl: typeof documentContentUrl
}

export interface DriveAttachmentsOptions {
  root: HTMLElement | null
  recordType: DriveRecordType
  service?: DriveAttachmentsService
  getProfile?: () => DbProfile
  selfHosted?: boolean
  onNotice?: (message: string, error?: boolean) => void
}

const defaultService: DriveAttachmentsService = {
  getDriveStatus,
  listDocuments,
  uploadDocument,
  replaceDocument,
  deleteDocument,
  documentContentUrl,
}

function formatDate(value: string | null) {
  if (!value) return '—'
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString()
}

export function createDriveAttachments(
  doc: Document,
  options: DriveAttachmentsOptions,
): DriveAttachmentsController {
  const root = options.root
  const noop: DriveAttachmentsController = {
    prepare: async () => {},
    uploadPending: async () => ({ uploaded: 0, failed: [] }),
    show: async () => {},
    clearPending: () => {},
    destroy: () => {},
  }
  if (!root) return noop

  const fileInputNode = root.querySelector<HTMLInputElement>('[data-drive-file]')
  const message = root.querySelector<HTMLElement>('[data-drive-message]')
  const listNode = root.querySelector<HTMLElement>('[data-drive-documents]')
  if (!fileInputNode || !listNode) return noop
  const fileInput = fileInputNode
  const list = listNode

  const service = options.service ?? defaultService
  const view = doc.defaultView
  const selfHosted = options.selfHosted ?? isSelfHostedMode()
  const profile = options.getProfile ?? getActiveProfile
  let connected = false
  let recordId: string | null = null
  let pending: File[] = []

  function setMessage(text: string, error = false) {
    if (!message) return
    message.textContent = text
    message.hidden = text === ''
    message.classList.toggle('form-error', error)
    options.onNotice?.(text, error)
  }

  function clearPending() {
    pending = []
    fileInput.value = ''
  }

  async function loadDocuments() {
    if (!connected || !recordId) {
      list.replaceChildren()
      return
    }
    list.replaceChildren()
    const empty = doc.createElement('p')
    empty.className = 'drive-empty'
    try {
      const documents = await service.listDocuments(profile(), options.recordType, recordId)
      if (documents.length === 0) {
        empty.textContent = 'No documents attached to this record yet.'
        list.append(empty)
        return
      }
      for (const item of documents) list.append(renderDocument(item))
    } catch (error) {
      empty.textContent = error instanceof Error ? error.message : 'Could not load documents.'
      list.append(empty)
    }
  }

  function renderDocument(item: DriveDocument) {
    const row = doc.createElement('div')
    row.className = 'drive-doc-row'
    const main = doc.createElement('div')
    main.className = 'drive-doc-main'
    const name = doc.createElement('div')
    name.className = 'drive-doc-name'
    name.textContent = item.fileName
    const meta = doc.createElement('div')
    meta.className = 'drive-doc-meta'
    meta.textContent = `${item.status} · ${formatFileSize(item.fileSize)} · uploaded ${formatDate(item.uploadedAt)}`
    main.append(name, meta)
    if (item.errorMessage && item.status !== 'ready') {
      const error = doc.createElement('div')
      error.className = 'drive-doc-meta'
      error.textContent = item.errorMessage
      main.append(error)
    }

    const actions = doc.createElement('div')
    actions.className = 'drive-doc-actions'
    if (item.status === 'ready' && item.driveFileId) {
      const preview = doc.createElement('a')
      preview.className = 'button button-small button-secondary'
      preview.href = service.documentContentUrl(item.id, item.profile)
      preview.target = '_blank'
      preview.rel = 'noopener'
      preview.textContent = 'Preview'
      const download = doc.createElement('a')
      download.className = 'button button-small button-secondary'
      download.href = service.documentContentUrl(item.id, item.profile, true)
      download.setAttribute('download', item.fileName)
      download.textContent = 'Download'
      actions.append(preview, download)
    }

    const replaceButton = doc.createElement('button')
    replaceButton.type = 'button'
    replaceButton.className = 'button button-small button-secondary'
    replaceButton.textContent = 'Replace'
    replaceButton.addEventListener('click', () => {
      const input = doc.createElement('input')
      input.type = 'file'
      input.accept = 'application/pdf,image/*,text/plain,text/csv,.docx,.xlsx'
      input.addEventListener('change', () => {
        const file = (input as HTMLInputElement).files?.[0]
        if (file) {
          void service.replaceDocument(item.id, profile(), file, options.recordType, item.relatedRecordId ?? undefined)
            .then(() => { setMessage('Document replaced.') })
            .then(loadDocuments)
            .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Replacement failed.', true))
        }
      })
      input.click()
    })
    actions.append(replaceButton)

    const deleteButton = doc.createElement('button')
    deleteButton.type = 'button'
    deleteButton.className = 'button button-small button-secondary'
    deleteButton.textContent = 'Delete'
    deleteButton.addEventListener('click', () => {
      if (!view?.confirm(`Delete "${item.fileName}" from Google Drive? This cannot be undone.`)) return
      void service.deleteDocument(item.id, profile())
        .then(() => { setMessage('Document deleted.') })
        .then(loadDocuments)
        .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Delete failed.', true))
    })
    actions.append(deleteButton)

    row.append(main, actions)
    return row
  }

  async function prepare() {
    if (!selfHosted) {
      connected = false
      root!.hidden = true
      return
    }
    try {
      const status = await service.getDriveStatus()
      connected = status.connection.connected
      root!.hidden = !connected
      if (connected) await loadDocuments()
      else setMessage('')
    } catch {
      connected = false
      root!.hidden = true
      setMessage('')
    }
  }

  async function show(nextRecordId: string) {
    recordId = nextRecordId
    await prepare()
  }

  async function uploadPending(nextRecordId: string): Promise<DriveUploadResult> {
    recordId = nextRecordId
    if (pending.length === 0) return { uploaded: 0, failed: [] }
    const files = pending
    const result: DriveUploadResult = { uploaded: 0, failed: [] }
    for (const file of files) {
      try {
        await service.uploadDocument(profile(), file, options.recordType, nextRecordId)
        result.uploaded += 1
      } catch (error) {
        result.failed.push(`${file.name}: ${error instanceof Error ? error.message : 'Upload failed.'}`)
      }
    }
    clearPending()
    if (result.failed.length === 0) setMessage(`${result.uploaded} document${result.uploaded === 1 ? '' : 's'} uploaded.`)
    else setMessage(`${result.uploaded} uploaded, ${result.failed.length} failed. ${result.failed[0]}`, true)
    await loadDocuments()
    return result
  }

  const onFilesChanged = () => {
    pending = Array.from(fileInput!.files ?? [])
  }
  fileInput.addEventListener('change', onFilesChanged)

  const onProfileChanged = () => {
    clearPending()
    recordId = null
    void prepare()
  }
  const onConnectionChanged = () => { void prepare() }
  view?.addEventListener('paynote:profile-changed', onProfileChanged)
  view?.addEventListener('paynote:drive-connection-changed', onConnectionChanged)

  return {
    prepare,
    uploadPending,
    show,
    clearPending,
    destroy() {
      fileInput!.removeEventListener('change', onFilesChanged)
      view?.removeEventListener('paynote:profile-changed', onProfileChanged)
      view?.removeEventListener('paynote:drive-connection-changed', onConnectionChanged)
    },
  }
}
