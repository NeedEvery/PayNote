import { describe, expect, it } from '@guchho/test'

import type { Receipt } from '../db/types.ts'

import { RECEIPT_CATEGORIES } from './receipt-categories.ts'
import { buildPrintableReceipt } from './print.ts'
import { businessProfileFromSettings, SETTING_KEYS } from './settings.ts'

function makeReceipt(overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: 'receipt-1',
    receiptNumber: 'PN-2026-0001',
    receiptType: 'rent',
    customerId: 'customer-1',
    customerName: 'Asha Rao',
    propertyId: 'property-1',
    propertyName: 'Main Shop',
    receiptDate: '2026-11-03',
    paymentPeriod: 'November 2026',
    amountPaise: 125050,
    paymentMethod: 'upi',
    status: 'paid',
    direction: 'received',
    paidPaise: 125050,
    outstandingPaise: 0,
    payments: [],
    referenceNumber: 'UPI-1',
    description: 'Rent',
    notes: 'Paid in full',
    createdAt: '2026-11-03T10:00:00.000Z',
    updatedAt: '2026-11-03T10:00:00.000Z',
    details: [
      { fieldKey: 'tenant', fieldValue: 'Asha Rao' },
      { fieldKey: 'unknownField', fieldValue: 'value' },
    ],
    items: [
      {
        description: 'Rent',
        quantity: 1,
        ratePaise: 125050,
        discountPaise: 0,
        lineTotalPaise: 125050,
      },
    ],
    ...overrides,
  }
}

describe('printable receipt', () => {
  it('renders business, category, details, totals, and words', () => {
    const printable = buildPrintableReceipt(makeReceipt(), {
      name: 'Asha Traders',
      address: '12 Lake Road',
      phone: '9876543210',
      email: 'asha@example.com',
      logo: 'https://example.com/logo.png',
    })

    expect(printable.business.name).toBe('Asha Traders')
    expect(printable.receiptNumber).toBe('PN-2026-0001')
    expect(printable.status).toBe('Paid')
    expect(printable.category).toBe('Rent')
    expect(printable.customerName).toBe('Asha Rao')
    expect(printable.propertyName).toBe('Main Shop')
    expect(printable.paymentMethod).toBe('UPI')
    expect(printable.referenceLabel).toBe('Transaction number')
    expect(printable.details).toEqual([
      { label: 'Tenant name', value: 'Asha Rao' },
      { label: 'Unknown Field', value: 'value' },
      { label: 'Payment period', value: 'November 2026' },
    ])
    expect(printable.subtotalPaise).toBe(125050)
    expect(printable.totalPaise).toBe(125050)
    expect(printable.amountWords).toBe(
      'One Thousand Two Hundred Fifty Rupees and Fifty Paise Only',
    )
  })

  it('shows the full name for individuals and the business name for businesses', () => {
    const receipt = makeReceipt()
    const settings = {
      [SETTING_KEYS.fullName]: 'Asha Rao',
      [SETTING_KEYS.businessName]: 'Asha Traders',
    }

    const individual = buildPrintableReceipt(
      receipt,
      businessProfileFromSettings({
        ...settings,
        [SETTING_KEYS.profileType]: 'individual',
      }),
    )
    expect(individual.business.name).toBe('Asha Rao')

    const business = buildPrintableReceipt(
      receipt,
      businessProfileFromSettings({
        ...settings,
        [SETTING_KEYS.profileType]: 'business',
      }),
    )
    expect(business.business.name).toBe('Asha Traders')
  })

  it('includes customer address, mobile, and email when available', () => {
    const printable = buildPrintableReceipt(
      makeReceipt(),
      { name: '', address: '', phone: '', email: '', logo: '' },
      {
        phone: '9876543210',
        email: 'asha@example.com',
        address: '42 River Lane',
      },
    )

    expect(printable.customerPhone).toBe('9876543210')
    expect(printable.customerEmail).toBe('asha@example.com')
    expect(printable.customerAddress).toBe('42 River Lane')
  })

  it('exposes the rent billing and TDS breakdown and hides internal details', () => {
    const printable = buildPrintableReceipt(
      makeReceipt({
        amountPaise: 3870000,
        paymentPeriod: null,
        items: [],
        details: [
          { fieldKey: 'tenant', fieldValue: 'Asha Rao' },
          { fieldKey: 'monthlyRent', fieldValue: '43000.00' },
          { fieldKey: 'billingPeriod', fieldValue: 'monthly' },
          { fieldKey: 'billingMonths', fieldValue: '1' },
          { fieldKey: 'tdsRate', fieldValue: '10' },
          { fieldKey: 'grossRent', fieldValue: '43000.00' },
          { fieldKey: 'tdsAmount', fieldValue: '4300.00' },
        ],
      }),
      { name: '', address: '', phone: '', email: '', logo: '' },
    )

    expect(printable.rentBilling).toEqual({
      monthlyPaise: 4300000,
      billingPeriod: 'Monthly',
      billingMonths: 1,
      grossPaise: 4300000,
      ratePercent: 10,
      tdsPaise: 430000,
      taxPaise: 430000,
      taxName: 'TDS',
      taxSection: '',
      netPaise: 3870000,
    })
    expect(printable.details).toEqual([
      { label: 'Tenant name', value: 'Asha Rao' },
    ])
  })

  it('exposes the billing breakdown for multi-month rent', () => {
    const printable = buildPrintableReceipt(
      makeReceipt({
        amountPaise: 2700000,
        paymentPeriod: null,
        items: [],
        details: [
          { fieldKey: 'monthlyRent', fieldValue: '10000.00' },
          { fieldKey: 'billingPeriod', fieldValue: 'quarterly' },
          { fieldKey: 'billingMonths', fieldValue: '3' },
          { fieldKey: 'grossRent', fieldValue: '30000.00' },
          { fieldKey: 'tdsRate', fieldValue: '10' },
          { fieldKey: 'tdsAmount', fieldValue: '3000.00' },
        ],
      }),
      { name: '', address: '', phone: '', email: '', logo: '' },
    )

    expect(printable.rentBilling).toEqual({
      monthlyPaise: 1000000,
      billingPeriod: 'Quarterly',
      billingMonths: 3,
      grossPaise: 3000000,
      ratePercent: 10,
      tdsPaise: 300000,
      taxPaise: 300000,
      taxName: 'TDS',
      taxSection: '',
      netPaise: 2700000,
    })
  })

  it('does not expose billing for non-rent receipts', () => {
    const printable = buildPrintableReceipt(
      makeReceipt({
        receiptType: 'maintenance',
        items: [],
        paymentPeriod: null,
        details: [
          { fieldKey: 'monthlyRent', fieldValue: '10000.00' },
          { fieldKey: 'billingPeriod', fieldValue: 'quarterly' },
          { fieldKey: 'billingMonths', fieldValue: '3' },
        ],
      }),
      { name: '', address: '', phone: '', email: '', logo: '' },
    )

    expect(printable.rentBilling).toBeNull()
  })

  it('uses the stored amount when a receipt has no line items', () => {
    const printable = buildPrintableReceipt(
      makeReceipt({ items: [], details: [], paymentPeriod: null }),
      { name: '', address: '', phone: '', email: '', logo: '' },
    )

    expect(printable.items).toEqual([])
    expect(printable.subtotalPaise).toBe(125050)
    expect(printable.totalPaise).toBe(125050)
    expect(printable.details).toEqual([])
  })

  it('maps every configured receipt category detail field', () => {
    const business = { name: '', address: '', phone: '', email: '', logo: '' }

    for (const category of RECEIPT_CATEGORIES) {
      const printable = buildPrintableReceipt(
        makeReceipt({
          receiptType: category.value,
          paymentPeriod: null,
          details: category.fields.map((field, index) => ({
            fieldKey: field.key,
            fieldValue: `value-${index + 1}`,
          })),
        }),
        business,
      )

      expect(printable.details).toEqual(
        category.fields.map((field, index) => ({
          label: field.label,
          value: `value-${index + 1}`,
        })),
      )
    }
  })

  it('keeps payment period when another detail label contains period', () => {
    const printable = buildPrintableReceipt(
      makeReceipt({
        receiptType: 'service',
        paymentPeriod: 'April 2026',
        details: [
          { fieldKey: 'servicePeriod', fieldValue: 'Q1 2026' },
          { fieldKey: 'serviceDescription', fieldValue: 'Consulting' },
        ],
      }),
      { name: '', address: '', phone: '', email: '', logo: '' },
    )

    expect(printable.details).toEqual([
      { label: 'Service period', value: 'Q1 2026' },
      { label: 'Service description', value: 'Consulting' },
      { label: 'Payment period', value: 'April 2026' },
    ])
  })

  it('trims and deduplicates printable details by label', () => {
    const printable = buildPrintableReceipt(
      makeReceipt({
        paymentPeriod: null,
        details: [
          { fieldKey: 'tenant', fieldValue: ' Asha Rao ' },
          { fieldKey: 'tenant', fieldValue: 'Duplicate Tenant' },
          { fieldKey: 'reference', fieldValue: ' REF-1 ' },
          { fieldKey: 'Reference', fieldValue: 'REF-2' },
          { fieldKey: 'blank', fieldValue: '   ' },
        ],
      }),
      { name: '', address: '', phone: '', email: '', logo: '' },
    )

    expect(printable.details).toEqual([
      { label: 'Tenant name', value: 'Asha Rao' },
      { label: 'Reference', value: 'REF-1' },
    ])
  })
})
