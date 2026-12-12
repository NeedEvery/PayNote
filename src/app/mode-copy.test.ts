import { describe, expect, it } from '@guchho/test'

import { FakeDocument, FakeElement, FakeWindow } from '../test/fake-dom.ts'

import { applyModeCopy } from './mode-copy.ts'

function createDoc(keys: string[]): { doc: FakeDocument; elements: FakeElement[] } {
  const doc = new FakeDocument(new FakeWindow())
  const elements = keys.map((key) => {
    const element = new FakeElement({ modeCopy: key })
    element.textContent = 'placeholder'
    doc.add(element)
    return element
  })
  return { doc, elements }
}

function text(doc: FakeDocument): string[] {
  return doc.elements.map((element) => element.textContent)
}

describe('applyModeCopy', () => {
  it('keeps offline wording in offline mode', () => {
    const { doc } = createDoc(['sidebar-note', 'storage-title', 'settings-profile-description'])

    applyModeCopy(doc as unknown as Document, 'offline')

    expect(text(doc)).toEqual([
      'Offline-first. Your records stay on this computer and are never uploaded.',
      'Local storage',
      'Personal or business details that appear on printed documents. Everything is stored only in this browser.',
    ])
  })

  it('uses server wording in self-hosted mode', () => {
    const { doc } = createDoc(['sidebar-note', 'storage-title', 'settings-profile-description'])

    applyModeCopy(doc as unknown as Document, 'selfhosted')

    expect(text(doc)).toEqual([
      'Self-hosted. Your records are stored on your own server and linked to your account.',
      'Server storage',
      'Personal or business details that appear on printed documents. Everything is stored in your server account.',
    ])
  })

  it('leaves unknown copy keys untouched', () => {
    const { doc, elements } = createDoc(['unknown-key'])
    elements[0]!.textContent = 'keep me'

    applyModeCopy(doc as unknown as Document, 'selfhosted')

    expect(elements[0]!.textContent).toBe('keep me')
  })
})
