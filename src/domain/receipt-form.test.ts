import { describe, expect, it } from '@guchho/test'

import {
  buildReceiptInput,
  computeFormTotals,
  itemsTotalPaise,
  parsePositiveAmount,
  validateReceiptForm,
  type ReceiptFormValues,
} from './receipt-form.ts'

function makeValues(overrides: Partial<ReceiptFormValues> = {}): ReceiptFormValues {
  const values: ReceiptFormValues = {
    receiptType: 'rent',
    customerId: '',
    propertyId: '',
    receiptDate: '2026-11-03',
    paymentPeriod: '',
    paymentMethod: 'cash',
    referenceNumber: '',
    description: '',
    notes: '',
    status: 'issued',
    amount: '1250.50',
    billingPeriod: 'monthly',
    customBillingMonths: '',
    direction: 'received',
    paidNow: '',
    account: 'cash',
    details: {},
    items: [],
  }

  return Object.assign(values, overrides)
}

describe('receipt form domain', () => {
  it('parses positive amounts and rounds to paise', () => {
    expect(parsePositiveAmount('')).toBe(0)
    expect(parsePositiveAmount('12.345')).toBe(1235)
    expect(parsePositiveAmount('-1')).toBe(Number.NaN)
    expect(parsePositiveAmount('abc')).toBe(Number.NaN)
  })

  it('computes totals from line items in paise', () => {
    expect(itemsTotalPaise([])).toBe(0)
    expect(
      itemsTotalPaise([
        { description: 'A', quantity: '2', rate: '10', discount: '1' },
        { description: 'B', quantity: '1.5', rate: '20.50', discount: '' },
      ]),
    ).toBe(4975)
  })

  it('accepts a valid receipt', () => {
    expect(validateReceiptForm(makeValues(), 125050)).toEqual({})
  })

  it('allows a zero amount only for drafts', () => {
    expect(validateReceiptForm(makeValues({ status: 'draft' }), 0).amount).toBeUndefined()
    expect(validateReceiptForm(makeValues(), 0).amount).toBe(
      'Amount must be greater than zero.',
    )
  })

  it('validates required fields, dates, and category fields', () => {
    const errors = validateReceiptForm(
      makeValues({
        receiptType: 'unknown',
        receiptDate: '2026-02-30',
        paymentMethod: 'barter',
        status: 'refunded',
        referenceNumber: 'x'.repeat(101),
        details: { dueDate: 'not-a-date' },
      }),
      -1,
    )

    expect(errors.receiptType).toBe('Choose a valid transaction category.')
    expect(errors.receiptDate).toBe('Enter a valid date.')
    expect(errors.paymentMethod).toBe('Choose a valid payment method.')
    expect(errors.status).toBe('Choose a valid status.')
    expect(errors.referenceNumber).toBe(
      'Reference number must be 100 characters or fewer.',
    )
    expect(errors.amount).toBe('Enter a valid amount.')

    const rentErrors = validateReceiptForm(
      makeValues({
        receiptType: 'rent',
        receiptDate: '2026-02-01',
        paymentMethod: 'cash',
        status: 'issued',
        details: { dueDate: 'not-a-date' },
      }),
      1000,
    )

    expect(rentErrors['detail.dueDate']).toBe('Due date must be a valid date.')
  })

  it('validates every populated line item and discount limits', () => {
    const errors = validateReceiptForm(
      makeValues({
        items: [
          { description: '', quantity: '0', rate: '-1', discount: '5' },
          { description: 'Valid', quantity: '1', rate: '10', discount: '' },
          { description: 'Overdiscounted', quantity: '1', rate: '1', discount: '5' },
        ],
      }),
      1000,
    )

    expect(errors['item.0.description']).toBe('Describe this line item.')
    expect(errors['item.0.quantity']).toBe('Quantity must be greater than zero.')
    expect(errors['item.0.rate']).toBe('Rate must be zero or greater.')
    expect(errors['item.0.discount']).toBeUndefined()
    expect(errors['item.1.description']).toBeUndefined()
    expect(errors['item.2.discount']).toBe('Discount cannot exceed the line amount.')
  })

  it('requires a positive total when line items have content', () => {
    const errors = validateReceiptForm(
      makeValues({
        items: [{ description: 'Free item', quantity: '1', rate: '0', discount: '' }],
      }),
      0,
    )

    expect(errors.amount).toBe('Line items must add up to more than zero.')
  })

  it('builds a normalized receipt input', () => {
    const values = makeValues({
      receiptType: 'rent',
      customerId: 'customer-1',
      propertyId: 'property-1',
      paymentPeriod: 'November 2026',
      referenceNumber: '  REF-1 ',
      description: '  Rent for November ',
      notes: ' Received in full ',
      details: { tenant: '  Asha Rao ', dueDate: '2026-11-05' },
      items: [
        { description: ' Rent ', quantity: '1', rate: '1000', discount: '50' },
        { description: '', quantity: '', rate: '', discount: '' },
      ],
    })
    const input = buildReceiptInput(values, 95000)

    expect(input).toMatchObject({
      receiptType: 'rent',
      customerId: 'customer-1',
      propertyId: 'property-1',
      receiptDate: '2026-11-03',
      paymentPeriod: 'November 2026',
      amountPaise: 95000,
      paymentMethod: 'cash',
      referenceNumber: 'REF-1',
      description: 'Rent for November',
      notes: 'Received in full',
      status: 'issued',
    })
    expect(input.details).toEqual([
      { fieldKey: 'dueDate', fieldValue: '2026-11-05' },
      { fieldKey: 'tenant', fieldValue: 'Asha Rao' },
      { fieldKey: 'period', fieldValue: 'November 2026' },
    ])
    expect(input.items).toEqual([
      { description: 'Rent', quantity: 1, ratePaise: 100000, discountPaise: 5000 },
    ])
  })

  it('falls back to issued for unknown statuses when building input', () => {
    expect(
      buildReceiptInput(makeValues({ status: 'unknown' }), 100).status,
    ).toBe('issued')
  })

  it('computes rent TDS from the gross amount', () => {
    const totals = computeFormTotals(
      makeValues({ amount: '43000', details: { tdsRate: '10' } }),
    )

    expect(totals).toMatchObject({
      monthlyPaise: 4300000,
      billingMonths: 1,
      grossPaise: 4300000,
      tdsRatePercent: 10,
      tdsPaise: 430000,
      netPaise: 3870000,
      usesItems: false,
    })
  })

  it('multiplies the monthly rent by the billing period', () => {
    const quarterly = computeFormTotals(
      makeValues({ amount: '10000', billingPeriod: 'quarterly' }),
    )
    expect(quarterly).toMatchObject({
      monthlyPaise: 1000000,
      billingMonths: 3,
      grossPaise: 3000000,
      netPaise: 3000000,
    })

    const halfYearly = computeFormTotals(
      makeValues({ amount: '10000', billingPeriod: 'half-yearly' }),
    )
    expect(halfYearly.grossPaise).toBe(6000000)

    const yearly = computeFormTotals(
      makeValues({ amount: '10000', billingPeriod: 'yearly' }),
    )
    expect(yearly.grossPaise).toBe(12000000)

    const custom = computeFormTotals(
      makeValues({
        amount: '10000',
        billingPeriod: 'custom',
        customBillingMonths: '4',
      }),
    )
    expect(custom).toMatchObject({ billingMonths: 4, grossPaise: 4000000 })
  })

  it('applies TDS to the total rent across the billing period', () => {
    const totals = computeFormTotals(
      makeValues({
        amount: '10000',
        billingPeriod: 'quarterly',
        details: { tdsRate: '10' },
      }),
    )

    expect(totals).toMatchObject({
      monthlyPaise: 1000000,
      billingMonths: 3,
      grossPaise: 3000000,
      tdsPaise: 300000,
      netPaise: 2700000,
    })
  })

  it('ignores billing periods when line items are present', () => {
    const totals = computeFormTotals(
      makeValues({
        amount: '10000',
        billingPeriod: 'yearly',
        items: [
          { description: 'Rent', quantity: '1', rate: '10000', discount: '' },
        ],
      }),
    )

    expect(totals).toMatchObject({ billingMonths: 1, grossPaise: 1000000 })
  })

  it('validates a custom billing period', () => {
    const invalid = validateReceiptForm(
      makeValues({
        amount: '10000',
        billingPeriod: 'custom',
        customBillingMonths: '0',
      }),
      1000000,
    )
    expect(invalid.customBillingMonths).toBe(
      'Enter a whole number of months between 1 and 1200.',
    )

    const valid = validateReceiptForm(
      makeValues({
        amount: '10000',
        billingPeriod: 'custom',
        customBillingMonths: '4',
      }),
      4000000,
    )
    expect(valid.customBillingMonths).toBeUndefined()
  })

  it('ignores TDS when line items are present', () => {
    const totals = computeFormTotals(
      makeValues({
        amount: '43000',
        details: { tdsRate: '10' },
        items: [{ description: 'Rent', quantity: '1', rate: '43000', discount: '' }],
      }),
    )

    expect(totals.usesItems).toBe(true)
    expect(totals.tdsRatePercent).toBeNull()
    expect(totals.netPaise).toBe(4300000)
  })

  it('validates the TDS rate and rent amount', () => {
    const invalidRate = validateReceiptForm(
      makeValues({ amount: '43000', details: { tdsRate: '150' } }),
      4300000,
    )
    expect(invalidRate['detail.tdsRate']).toBe(
      'TDS rate must be greater than 0 and at most 100.',
    )

    const missingAmount = validateReceiptForm(
      makeValues({ amount: '', details: { tdsRate: '10' } }),
      0,
    )
    expect(missingAmount.amount).toBe(
      'Enter a valid rent amount before applying TDS.',
    )

    const withItems = validateReceiptForm(
      makeValues({
        amount: '43000',
        details: { tdsRate: '10' },
        items: [{ description: 'Rent', quantity: '1', rate: '43000', discount: '' }],
      }),
      4300000,
    )
    expect(withItems['detail.tdsRate']).toBe(
      'TDS cannot be combined with line items.',
    )
  })

  it('stores the net amount and the TDS breakdown when building input', () => {
    const input = buildReceiptInput(
      makeValues({ amount: '43000', details: { tdsRate: '10' } }),
      3870000,
    )

    expect(input.amountPaise).toBe(3870000)
    expect(input.details).toEqual([
      { fieldKey: 'tdsRate', fieldValue: '10' },
      { fieldKey: 'monthlyRent', fieldValue: '43000.00' },
      { fieldKey: 'billingPeriod', fieldValue: 'monthly' },
      { fieldKey: 'billingMonths', fieldValue: '1' },
      { fieldKey: 'grossRent', fieldValue: '43000.00' },
      { fieldKey: 'tdsAmount', fieldValue: '4300.00' },
      { fieldKey: 'taxRuleId', fieldValue: 'in-rent-tds-legacy' },
      { fieldKey: 'taxRuleVersion', fieldValue: '1' },
      { fieldKey: 'taxName', fieldValue: 'TDS' },
      { fieldKey: 'taxMethod', fieldValue: 'percentage' },
      { fieldKey: 'taxBasis', fieldValue: 'gross' },
      { fieldKey: 'taxBase', fieldValue: '43000.00' },
      { fieldKey: 'taxAmount', fieldValue: '4300.00' },
      { fieldKey: 'taxNet', fieldValue: '38700.00' },
      { fieldKey: 'taxCurrency', fieldValue: 'INR' },
      { fieldKey: 'taxManual', fieldValue: 'true' },
      { fieldKey: 'taxRate', fieldValue: '10' },
      { fieldKey: 'taxSection', fieldValue: '194-I' },
    ])
  })

  it('stores the billing breakdown when the period spans months', () => {
    const input = buildReceiptInput(
      makeValues({ amount: '10000', billingPeriod: 'quarterly' }),
      3000000,
    )

    expect(input.amountPaise).toBe(3000000)
    expect(input.details).toEqual([
      { fieldKey: 'monthlyRent', fieldValue: '10000.00' },
      { fieldKey: 'billingPeriod', fieldValue: 'quarterly' },
      { fieldKey: 'billingMonths', fieldValue: '3' },
      { fieldKey: 'grossRent', fieldValue: '30000.00' },
    ])
  })

  it('does not store billing details for monthly rent or other categories', () => {
    const monthly = buildReceiptInput(
      makeValues({ amount: '10000', billingPeriod: 'monthly' }),
      1000000,
    )
    expect(monthly.details).toEqual([])

    const other = buildReceiptInput(
      makeValues({
        receiptType: 'maintenance',
        amount: '10000',
        billingPeriod: 'yearly',
      }),
      1000000,
    )
    expect(other.details).toEqual([])
  })

  it('records a utility billing period without multiplying the amount', () => {
    const totals = computeFormTotals(
      makeValues({
        receiptType: 'utilities',
        amount: '1000',
        billingPeriod: 'quarterly',
      }),
    )

    expect(totals).toMatchObject({
      monthlyPaise: 100000,
      billingMode: 'record',
      billingMonths: 3,
      grossPaise: 100000,
      netPaise: 100000,
    })

    const input = buildReceiptInput(
      {
        ...makeValues({
          receiptType: 'utilities',
          propertyId: 'property-1',
          paymentPeriod: 'November 2026',
          amount: '1000',
          billingPeriod: 'quarterly',
          details: { utilityType: ' Electricity ' },
        }),
      },
      100000,
    )

    expect(input.propertyId).toBeNull()
    expect(input.paymentPeriod).toBeNull()
    expect(input.details).toEqual([
      { fieldKey: 'utilityType', fieldValue: 'Electricity' },
      { fieldKey: 'billingPeriod', fieldValue: 'quarterly' },
      { fieldKey: 'billingMonths', fieldValue: '3' },
    ])
  })

  it('keeps unrendered details when editing a category', () => {
    const input = buildReceiptInput(
      makeValues({
        receiptType: 'rent',
        details: {
          dueDate: '2026-11-05',
          tdsRate: '',
          tenant: 'Asha Rao',
          legacyCustomKey: ' kept ',
        },
      }),
      1000000,
    )

    expect(input.details).toEqual([
      { fieldKey: 'dueDate', fieldValue: '2026-11-05' },
      { fieldKey: 'tenant', fieldValue: 'Asha Rao' },
      { fieldKey: 'legacyCustomKey', fieldValue: 'kept' },
    ])
  })
})
