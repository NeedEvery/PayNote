import { describe, expect, it } from '@guchho/test'

import { FakeDocument, FakeElement, FakeWindow } from '../test/fake-dom.ts'

import { registerAccountEditor, type AccountEditorRequest } from './account-options.ts'
import { createReceiptForm, type ReceiptFormController } from './receipt-form.ts'

interface Fixture {
  doc: FakeDocument
  controller: ReceiptFormController
  category: FakeElement
  amount: FakeElement
  billingPeriod: FakeElement
  referenceLabel: FakeElement
  propertyField: FakeElement
  property: FakeElement
  paymentPeriodField: FakeElement
  contactLabel: FakeElement
  details: FakeElement
  direction: {
    received: FakeElement
    paid: FakeElement
  }
  account: FakeElement
  accountNew: FakeElement
  accountEdit: FakeElement
}

function createFixture(): Fixture {
  const doc = new FakeDocument(new FakeWindow())
  const panel = doc.add(new FakeElement({ receiptFormPanel: '' }))
  const form = doc.createElement('form')
  form.dataset.receiptForm = ''
  panel.append(form)

  const title = new FakeElement({ receiptFormTitle: '' })
  const contactLabel = new FakeElement({ receiptContactLabel: '' })
  const propertyField = new FakeElement({ receiptPropertyField: '' })
  const paymentPeriodField = new FakeElement({ receiptPaymentPeriodField: '' })
  const details = new FakeElement({ receiptDetails: '' })
  const items = new FakeElement({ receiptItems: '' })
  const referenceLabel = new FakeElement({ receiptReferenceLabel: '' })
  const amountLabel = new FakeElement({ receiptAmountLabel: '' })

  const addInput = (name: string, type = 'text', value = '') => {
    const input = doc.createElement(type === 'textarea' ? 'textarea' : 'input')
    input.dataset.receiptInput = name
    input.type = type
    input.value = value
    form.append(input)
    return input
  }

  const addSelect = (name: string, value = '') => {
    const select = doc.createElement('select')
    select.dataset.receiptInput = name
    select.value = value
    form.append(select)
    return select
  }

  const category = addSelect('receiptType', 'rent')
  addSelect('customerId')
  const property = addSelect('propertyId')
  addInput('receiptDate', 'date', '2026-11-03')
  addInput('paymentPeriod')
  addInput('paidNow', 'number')
  const account = addInput('account', 'text', 'cash')
  const accountNew = new FakeElement({ receiptAccountNew: '' })
  const accountEdit = new FakeElement({ receiptAccountEdit: '' })
  form.append(accountNew, accountEdit)
  addInput('referenceNumber')
  addInput('description')
  addInput('notes', 'textarea')
  const amount = addInput('amount', 'number', '1000')
  addSelect('paymentMethod', 'cash')
  addSelect('status', 'issued')
  const billingPeriod = addSelect('billingPeriod', 'monthly')
  addInput('customBillingMonths', 'number')

  const received = addInput('direction', 'radio', '')
  received.value = 'received'
  received.checked = true
  const paid = addInput('direction', 'radio', '')
  paid.value = 'paid'
  paid.checked = false

  form.append(
    title,
    contactLabel,
    propertyField,
    paymentPeriodField,
    details,
    items,
    referenceLabel,
    amountLabel,
  )

  const save = new FakeElement({ receiptSave: '' })
  const cancel = new FakeElement({ receiptCancel: '' })
  const addItem = new FakeElement({ receiptAddItem: '' })
  form.append(save, cancel, addItem)

  const controller = createReceiptForm(doc as unknown as Document, {
    loadCustomers: async () => ({ items: [], total: 0, limit: 0, offset: 0 }),
    loadProperties: async () => ({ items: [], total: 0, limit: 0, offset: 0 }),
  })

  return {
    doc,
    controller,
    category,
    amount,
    billingPeriod,
    referenceLabel,
    propertyField,
    property,
    paymentPeriodField,
    contactLabel,
    details,
    direction: { received, paid },
    account,
    accountNew,
    accountEdit,
  }
}

function detailInput(details: FakeElement, key: string): FakeElement {
  return details.querySelector(`[data-receipt-detail="${key}"]`) as FakeElement
}

describe('dynamic receipt form', () => {
  it('keeps category detail values when switching categories', () => {
    const fixture = createFixture()
    fixture.controller.openAdd()

    detailInput(fixture.details, 'dueDate').value = '2026-11-05'
    fixture.category.value = 'sale'
    fixture.category.dispatch('change')

    const invoice = detailInput(fixture.details, 'invoiceNumber')
    invoice.value = 'INV-9'

    fixture.category.value = 'rent'
    fixture.category.dispatch('change')

    expect(detailInput(fixture.details, 'dueDate').value).toBe('2026-11-05')
    expect(
      fixture.details.querySelector('[data-receipt-detail="invoiceNumber"]'),
    ).toBeNull()
  })

  it('updates party labels, property visibility, and reference labels', () => {
    const fixture = createFixture()
    fixture.controller.openAdd()

    expect(fixture.contactLabel.textContent).toBe('Tenant')
    expect(fixture.propertyField.hidden).toBe(false)
    expect(fixture.paymentPeriodField.hidden).toBe(false)

    fixture.direction.received.checked = false
    fixture.direction.paid.checked = true
    fixture.category.value = 'utilities'
    fixture.category.dispatch('change')

    expect(fixture.contactLabel.textContent).toBe('Utility provider')
    expect(fixture.propertyField.hidden).toBe(true)
    expect(fixture.property.value).toBe('')
    expect(fixture.paymentPeriodField.hidden).toBe(true)

    fixture.category.value = 'loan'
    fixture.category.dispatch('change')
    expect(fixture.referenceLabel.textContent).toBe('Loan reference')

    fixture.category.value = 'sale'
    fixture.category.dispatch('change')
    expect(fixture.referenceLabel.textContent).toBe('Reference number')
  })

  it('multiplies rent billing but records utility billing only', () => {
    const fixture = createFixture()
    fixture.controller.openAdd()

    fixture.amount.value = '1000'
    fixture.billingPeriod.value = 'quarterly'
    fixture.amount.dispatch('input')
    expect(fixture.controller.totalPaise()).toBe(300000)

    fixture.category.value = 'utilities'
    fixture.category.dispatch('change')
    fixture.amount.value = '1000'
    fixture.billingPeriod.value = 'quarterly'
    fixture.amount.dispatch('input')
    expect(fixture.controller.totalPaise()).toBe(100000)
  })

  it('opens the shared account editor from the New/Edit account buttons', () => {
    const fixture = createFixture()
    const requests: AccountEditorRequest[] = []
    registerAccountEditor({
      open: (request = {}) => {
        requests.push(request)
      },
    })

    try {
      fixture.account.dispatch('change')
      expect(fixture.accountEdit.disabled).toBe(true)

      fixture.accountNew.click()
      expect(requests).toHaveLength(1)
      expect(requests[0]?.accountId).toBeNull()
      expect(typeof requests[0]?.onSaved).toBe('function')

      fixture.accountEdit.click()
      expect(requests).toHaveLength(1)
    } finally {
      registerAccountEditor(null)
    }
  })
})
