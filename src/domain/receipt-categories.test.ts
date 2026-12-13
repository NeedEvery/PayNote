import { describe, expect, it } from '@guchho/test'

import {
  categoryPartyLabel,
  categoryReferenceLabel,
  detailFieldLabel,
  findCategory,
  receiptReferenceLabel,
} from './receipt-categories.ts'

describe('receipt categories', () => {
  it('describes category-specific party, billing, and field capabilities', () => {
    const rent = findCategory('rent')
    const utilities = findCategory('utilities')
    const loan = findCategory('loan')

    expect(rent).toMatchObject({
      property: true,
      paymentPeriod: true,
      billing: 'multiply',
    })
    expect(rent?.fields.map((field) => field.key)).toEqual([
      'dueDate',
      'tdsRate',
    ])

    expect(utilities).toMatchObject({
      property: false,
      paymentPeriod: false,
      billing: 'record',
    })

    expect(loan).toMatchObject({
      property: false,
      paymentPeriod: false,
      billing: 'none',
      referenceLabel: 'Loan reference',
    })
  })

  it('uses direction-aware party labels', () => {
    const rent = findCategory('rent')
    const loan = findCategory('loan')

    expect(categoryPartyLabel(rent, 'received')).toBe('Tenant')
    expect(categoryPartyLabel(rent, 'paid')).toBe('Landlord')
    expect(categoryPartyLabel(loan, 'received')).toBe('Borrower')
    expect(categoryPartyLabel(loan, 'paid')).toBe('Lender')
    expect(categoryPartyLabel(undefined, 'paid')).toBe('Paid To')
  })

  it('uses category reference labels before payment-method labels', () => {
    const loan = findCategory('loan')
    const sale = findCategory('sale')

    expect(categoryReferenceLabel(loan, 'upi')).toBe('Loan reference')
    expect(categoryReferenceLabel(sale, 'upi')).toBe('Transaction number')
    expect(categoryReferenceLabel(sale, 'cash')).toBe('Reference number')
    expect(receiptReferenceLabel('loan', 'cash')).toBe('Loan reference')
  })

  it('labels active, legacy, and unknown detail keys', () => {
    expect(detailFieldLabel('rent', 'dueDate')).toBe('Due date')
    expect(detailFieldLabel('rent', 'tenant')).toBe('Tenant name')
    expect(detailFieldLabel('rent', 'legacyCustomKey')).toBe('Legacy Custom Key')
  })
})
