import { afterEach, describe, expect, it } from '@guchho/test'

import { setActiveProfile, type DbProfile } from '../db/profile.ts'
import { FakeDocument, FakeElement, FakeWindow } from '../test/fake-dom.ts'

import { createSettingsPage, type SettingsDeps } from './settings.ts'

type ConfirmOptions = Parameters<NonNullable<SettingsDeps['confirm']>>[0]

interface Fixture {
  doc: FakeDocument
  form: FakeElement
  save: FakeElement
  notice: FakeElement
  error: FakeElement
  saveState: FakeElement
  saveStateText: FakeElement
  individualRadio: FakeElement
  businessRadio: FakeElement
  controller: ReturnType<typeof createSettingsPage>
  confirmCalls: ConfirmOptions[]
  switchCalls: DbProfile[]
}

const originalLocalStorage = globalThis.localStorage

function createFixture(options: {
  confirm?: (options: ConfirmOptions) => Promise<boolean>
  switchProfile?: (profile: DbProfile) => Promise<void>
} = {}): Fixture {
  const store = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
    },
  })
  setActiveProfile('business')

  const doc = new FakeDocument(new FakeWindow())
  const add = (dataset: Record<string, string> = {}) =>
    doc.add(new FakeElement(dataset))

  const form = add({ settingsForm: '' })
  const save = add({ settingsSave: '' })
  const individualRadio = add({ settingsInput: 'profileType' })
  const businessRadio = add({ settingsInput: 'profileType' })
  individualRadio.type = 'radio'
  individualRadio.value = 'individual'
  businessRadio.type = 'radio'
  businessRadio.value = 'business'
  businessRadio.checked = true

  add({ settings: '' })
  add({ settingsReset: '' })
  add({ settingsTheme: '' })
  const notice = add({ settingsNotice: '' })
  const error = add({ settingsError: '' })
  const saveState = add({ settingsSaveState: '' })
  const saveStateText = add({ settingsSaveStateText: '' })
  add({ settingsInput: 'businessName' })
  add({ settingsInput: 'fullName' })
  add({ settingsLogoPreview: '' })
  add({ settingsLogoImage: '' })
  add({ settingsPreviewName: '' })
  add({ settingsPreviewAddress: '' })
  add({ settingsPreviewPhone: '' })
  add({ settingsPreviewEmail: '' })
  add({ settingsPreviewFooter: '' })
  add({ settingsPreviewType: '' })
  add({ settingsSignatureImage: '' })
  add({ settingsSignaturePreview: '' })
  add({ settingsSignaturePlaceholder: '' })
  add({ settingsSignatureDraw: '' })
  add({ settingsSignatureClear: '' })
  add({ settingsSignaturePad: '' })
  add({ settingsSignatureCanvas: '' })
  add({ settingsSignaturePadUndo: '' })
  add({ settingsSignaturePadClear: '' })
  add({ settingsSignaturePadSave: '' })
  add({ settingsSignaturePadCancel: '' })

  const confirmCalls: ConfirmOptions[] = []
  const switchCalls: DbProfile[] = []
  const confirm = options.confirm ?? (async (dialogOptions: ConfirmOptions) => {
    confirmCalls.push(dialogOptions)
    return false
  })
  const switchProfile = options.switchProfile ?? (async (profile: DbProfile) => {
    switchCalls.push(profile)
    setActiveProfile(profile)
  })

  const controller = createSettingsPage(doc as unknown as Document, {
    readSettings: async () => ({}),
    confirm: confirm as SettingsDeps['confirm'],
    switchProfile: switchProfile as SettingsDeps['switchProfile'],
  })

  return {
    doc,
    form,
    save,
    notice,
    error,
    saveState,
    saveStateText,
    individualRadio,
    businessRadio,
    controller,
    confirmCalls,
    switchCalls,
  }
}

function selectProfile(fixture: Fixture, profile: DbProfile) {
  const radio = profile === 'individual'
    ? fixture.individualRadio
    : fixture.businessRadio
  const other = profile === 'individual'
    ? fixture.businessRadio
    : fixture.individualRadio
  other.checked = false
  radio.checked = true
  fixture.form.dispatch('input', { target: radio })
  fixture.form.dispatch('change', { target: radio })
}

function flush() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}

afterEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: originalLocalStorage,
  })
})

describe('settings profile type switching', () => {
  it('uses the shared confirm dialog and cancels back to the active profile', async () => {
    const fixture = createFixture()

    await flush()
    selectProfile(fixture, 'individual')
    await flush()

    expect(fixture.confirmCalls.length).toBe(1)
    expect(fixture.confirmCalls[0]?.title).toBe('Switch workspace')
    expect(fixture.confirmCalls[0]?.confirmLabel).toBe('Switch workspace')
    expect(fixture.confirmCalls[0]?.message).toContain('Individual')
    expect(fixture.switchCalls).toEqual([])
    expect(fixture.businessRadio.checked).toBe(true)
    expect(fixture.individualRadio.checked).toBe(false)
    expect(fixture.save.disabled).toBe(false)
    expect(fixture.notice.textContent).toBe('')
    expect(fixture.saveState.dataset.state).toBe('saved')

    fixture.controller.destroy()
  })

  it('switches profile after confirmation', async () => {
    const fixture = createFixture({
      confirm: async () => true,
    })

    await flush()
    selectProfile(fixture, 'individual')
    await flush()
    await flush()

    expect(fixture.switchCalls).toEqual(['individual'])
    expect(fixture.individualRadio.checked).toBe(true)
    expect(fixture.businessRadio.checked).toBe(false)
    expect(fixture.save.disabled).toBe(false)
    expect(fixture.error.textContent).toBe('')
    expect(fixture.notice.textContent).toContain('Switched to the Individual workspace')
    expect(fixture.saveState.dataset.state).toBe('saved')

    fixture.controller.destroy()
  })

  it('restores the active radio and re-enables save when switching fails', async () => {
    const fixture = createFixture({
      confirm: async () => true,
      switchProfile: async () => {
        throw new Error('Connection lost')
      },
    })

    await flush()
    selectProfile(fixture, 'individual')
    await flush()

    expect(fixture.businessRadio.checked).toBe(true)
    expect(fixture.individualRadio.checked).toBe(false)
    expect(fixture.save.disabled).toBe(false)
    expect(fixture.error.textContent).toBe('Connection lost')
    expect(fixture.saveState.dataset.state).toBe('error')

    fixture.controller.destroy()
  })

  it('detaches the change listener on destroy', async () => {
    const fixture = createFixture()

    await flush()
    fixture.controller.destroy()
    selectProfile(fixture, 'individual')
    await flush()

    expect(fixture.confirmCalls).toEqual([])
    expect(fixture.switchCalls).toEqual([])
  })
})
