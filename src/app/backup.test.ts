import { describe, expect, it } from '@guchho/test'

import { FakeDocument, FakeElement, FakeWindow } from '../test/fake-dom.ts'

import {
  createBackupPage,
  deleteConfirmationError,
  type BackupController,
  type BackupDeps,
} from './backup.ts'

interface Fixture {
  document: FakeDocument
  view: FakeWindow
  exportButton: FakeElement
  exportStatus: FakeElement
  deleteAllButton: FakeElement
  deleteModal: FakeElement
  deleteForm: FakeElement
  deleteInput: FakeElement
  deleteLabel: FakeElement
  deleteDescription: FakeElement
  deleteError: FakeElement
}

function createFixture(): Fixture {
  const view = new FakeWindow()
  Object.assign(view, { dispatchEvent: () => {} })
  const document = new FakeDocument(view)
  const add = (key: string) => document.add(new FakeElement({ [key]: '' }))

  const fixture = {
    document,
    view,
    exportButton: add('backupExport'),
    exportStatus: add('backupExportStatus'),
    deleteAllButton: add('backupDeleteAll'),
    deleteModal: add('backupDeleteModal'),
    deleteForm: add('backupDeleteForm'),
    deleteInput: add('backupDeleteInput'),
    deleteLabel: add('backupDeleteLabel'),
    deleteDescription: add('backupDeleteDescription'),
    deleteError: add('backupDeleteError'),
  }

  fixture.deleteModal.hidden = true

  for (const key of [
    'backup',
    'backupExportError',
    'backupFile',
    'backupFileLabel',
    'backupDropzone',
    'backupPreview',
    'backupPreviewName',
    'backupPreviewMeta',
    'backupPreviewCounts',
    'backupRestore',
    'backupClear',
    'backupCsv',
    'backupNotice',
    'backupError',
    'backupErrorPanel',
    'backupErrorMessage',
    'backupStatusLine',
    'backupDeleteSubmit',
    'backupDeleteCancel',
  ]) {
    add(key)
  }

  return fixture
}

function createPage(fixture: Fixture, deps: BackupDeps): BackupController {
  return createBackupPage(fixture.document as unknown as Document, deps)
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

const BACKUP = {
  manifest: {
    createdAt: '2026-01-01T00:00:00.000Z',
    counts: { customers: 0, properties: 0, receipts: 0, settings: 0 },
  },
  receipts: [],
}

describe('backup delete confirmation', () => {
  it('requires DELETE in self-hosted mode', () => {
    expect(deleteConfirmationError('selfhosted', '')).toBe('Type DELETE to confirm.')
    expect(deleteConfirmationError('selfhosted', 'delete')).toBeNull()
    expect(deleteConfirmationError('selfhosted', ' DELETE ')).toBeNull()
  })

  it('requires DELETE confirmation in offline mode', () => {
    expect(deleteConfirmationError('offline', '')).toBe('Type DELETE to confirm.')
    expect(deleteConfirmationError('offline', 'DELETE')).toBeNull()
  })
})

describe('backup actions', () => {
  it('deletes workspace data after typing DELETE', async () => {
    const fixture = createFixture()
    let deleted = 0
    const page = createPage(fixture, {
      deleteAllData: async () => {
        deleted += 1
        return null
      },
    })

    fixture.deleteAllButton.click()
    expect(fixture.deleteModal.hidden).toBe(false)

    fixture.deleteInput.value = 'nope'
    fixture.deleteForm.dispatch('submit')
    expect(fixture.deleteError.textContent).toContain('Type DELETE')

    fixture.deleteInput.value = 'DELETE'
    fixture.deleteForm.dispatch('submit')
    await tick()

    expect(deleted).toBe(1)
    expect(fixture.deleteModal.hidden).toBe(true)
    page.destroy()
  })

  it('exports a backup directly', async () => {
    const fixture = createFixture()
    const page = createPage(fixture, {
      exportBackup: async () => BACKUP as never,
    })

    fixture.exportButton.click()
    await tick()

    expect(fixture.exportStatus.textContent).toContain('Backup created')
    page.destroy()
  })
})
