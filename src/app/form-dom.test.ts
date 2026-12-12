import { describe, expect, it } from '@guchho/test'

import { FakeDocument, FakeElement, FakeWindow } from '../test/fake-dom.ts'

import { readFormValues, setFormValues } from './form-dom.ts'

type FakeRadio = FakeElement & { type: string; checked: boolean }

function addDirectionRadio(
  doc: FakeDocument,
  value: string,
  checked: boolean,
): FakeRadio {
  return Object.assign(doc.add(new FakeElement({ receiptInput: 'direction' })), {
    type: 'radio',
    checked,
    value,
  })
}

describe('form dom values', () => {
  it('reads only the checked radio value', () => {
    const doc = new FakeDocument(new FakeWindow())
    addDirectionRadio(doc, 'received', false)
    addDirectionRadio(doc, 'paid', true)

    expect(readFormValues(doc as unknown as Document, 'receipt')).toEqual({
      direction: 'paid',
    })
  })

  it('checks the matching radio when setting values', () => {
    const doc = new FakeDocument(new FakeWindow())
    const received = addDirectionRadio(doc, 'received', true)
    const paid = addDirectionRadio(doc, 'paid', false)

    setFormValues(doc as unknown as Document, 'receipt', { direction: 'paid' })

    expect(received.checked).toBe(false)
    expect(paid.checked).toBe(true)
  })
})
