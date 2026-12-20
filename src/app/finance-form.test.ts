import { describe, expect, it } from '@guchho/test'

import {
  formatFinancePreview,
  normalizeFinanceInput,
  parseAmountPaise,
  validateAccountForm,
  validateFinanceForm,
  validateTransferForm,
} from './finance-form.ts'

describe('finance form helpers', () => {
  it('parses amounts into paise and tolerates invalid input', () => {
    expect(parseAmountPaise('12.34')).toBe(1234)
    expect(parseAmountPaise(10)).toBe(1000)
    expect(parseAmountPaise('')).toBe(0)
    expect(parseAmountPaise(null)).toBe(0)
    expect(parseAmountPaise('not-a-number')).toBe(0)
  })

  it('validates income and expense forms', () => {
    const result = validateFinanceForm({
      transactionDate: '2026-12-13',
      category: 'Rent',
      amount: '1500',
      account: 'Cash',
    })

    expect(result.errors).toEqual({})
    expect(result.amountPaise).toBe(150000)
  })

  it('reports missing date, category, and amount', () => {
    const result = validateFinanceForm({
      transactionDate: '',
      category: '  ',
      amount: '0',
    })

    expect(result.errors).toEqual({
      transactionDate: 'Choose a valid date.',
      category: 'Category is required.',
      account: 'Select an account.',
      amount: 'Amount must be greater than zero.',
    })
  })

  it('normalizes finance input with fallbacks', () => {
    const value = normalizeFinanceInput('income', {
      transactionDate: '2026-12-13',
      category: '  ',
      amount: '25',
      account: '  ',
      paymentMethod: '',
      contactId: '',
      description: '  ',
    })

    expect(value).toMatchObject({
      kind: 'income',
      category: 'other',
      account: 'Cash',
      amountPaise: 2500,
      paymentMethod: 'cash',
      contactId: null,
      description: null,
      notes: null,
      status: 'active',
    })
  })

  it('validates transfers including same-account selections', () => {
    expect(
      validateTransferForm({
        fromAccount: 'Cash',
        toAccount: 'Cash',
        amount: '10',
        transferDate: '2026-12-13',
      }),
    ).toEqual({ toAccount: 'Choose a different account.' })

    expect(
      validateTransferForm({
        fromAccount: '',
        toAccount: '',
        amount: '0',
        transferDate: '',
      }),
    ).toEqual({
      fromAccount: 'Choose a source account.',
      toAccount: 'Choose a destination account.',
      amount: 'Amount must be greater than zero.',
      transferDate: 'Choose a valid date.',
    })
  })

  it('requires an account name', () => {
    expect(validateAccountForm({ name: '' })).toEqual({
      name: 'Account name is required.',
    })
    expect(validateAccountForm({ name: 'Cash' })).toEqual({})
  })

  it('describes a live finance preview', () => {
    expect(
      formatFinancePreview({
        kind: 'expense',
        category: 'Supplies',
        account: 'Bank',
        amount: '99.5',
        transactionDate: '2026-12-13',
      }),
    ).toContain('Supplies')
    expect(
      formatFinancePreview({
        kind: 'income',
        category: '',
        account: '',
        amount: '0',
      }),
    ).toContain('Uncategorised')
  })
})
