import { describe, expect, it } from '@guchho/test'

import type { Receipt } from '../db/types.ts'
import { buildPrintableReceipt, type PrintableReceipt } from '../domain/print.ts'
import { RECEIPT_CATEGORIES } from '../domain/receipt-categories.ts'
import { FakeDocument, FakeElement, FakeWindow } from '../test/fake-dom.ts'

import { renderReceiptSheet } from './receipt-sheet.ts'

function printable(): PrintableReceipt {
  return {
    business: {
      name: 'Asha Traders',
      address: '',
      phone: '',
      email: '',
      logo: '',
    },
    receiptNumber: 'PN-2026-0001',
    receiptDate: '2026-11-03',
    status: 'Paid',
    direction: 'received',
    directionLabel: 'Payment Received',
    paidPaise: 125050,
    outstandingPaise: 0,
    payments: [],
    category: 'Rent',
    customerName: 'Asha Rao',
    customerPhone: '9876543210',
    customerEmail: 'asha@example.com',
    customerAddress: '42 River Lane',
    propertyName: '',
    propertyType: '',
    paymentMethod: 'UPI',
    referenceLabel: '',
    referenceNumber: '',
    description: '',
    notes: '',
    details: [],
    items: [],
    subtotalPaise: 125050,
    discountPaise: 0,
    totalPaise: 125050,
    amountWords: 'One Thousand Two Hundred Fifty Rupees and Fifty Paise Only',
  }
}

function receipt(overrides: Partial<Receipt> = {}): Receipt {
  return {
    id: 'receipt-test',
    receiptNumber: 'PN-2026-0001',
    receiptType: 'other',
    customerId: null,
    customerName: 'Asha Rao',
    propertyId: null,
    propertyName: null,
    receiptDate: '2026-12-01',
    paymentPeriod: null,
    amountPaise: 100000,
    paymentMethod: '',
    status: 'paid',
    direction: 'received',
    paidPaise: 100000,
    outstandingPaise: 0,
    payments: [],
    referenceNumber: null,
    description: null,
    notes: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    details: [],
    items: [],
    ...overrides,
  }
}

function collectText(element: FakeElement): string {
  return [element.textContent, ...element.children.map(collectText)].join(' ')
}

function findAllByClass(root: FakeElement, name: string): FakeElement[] {
  const matches = root.className.split(/\s+/).includes(name) ? [root] : []
  return [...matches, ...root.children.flatMap((child) => findAllByClass(child, name))]
}

function findByClass(root: FakeElement, name: string): FakeElement | null {
  if (root.className.split(/\s+/).includes(name)) {
    return root
  }

  for (const child of root.children) {
    const found = findByClass(child, name)

    if (found) {
      return found
    }
  }

  return null
}

function paymentTable(sheet: FakeElement): FakeElement {
  const table = findByClass(sheet, 'receipt-sheet-table')

  if (!table) {
    throw new Error('Payment details table not found')
  }

  return table
}

describe('receipt sheet', () => {
  it('places the QR beside the authorised signatory', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      printable(),
      {
        qr: {
          svg: '<svg viewBox="0 0 1 1"></svg>',
          link: 'https://example.com/?p=test#k=test',
        },
      },
    ) as unknown as FakeElement
    const signatureRow = findByClass(
      sheet,
      'receipt-sheet-signature-row',
    )
    const qr = findByClass(sheet, 'receipt-sheet-qr')
    const qrGraphic = findByClass(sheet, 'receipt-sheet-qr-code')
    const signature = findByClass(sheet, 'receipt-sheet-signature')

    expect(signatureRow?.children).toEqual([qr, signature])
    expect(
      (qrGraphic as unknown as { innerHTML?: string } | undefined)
        ?.innerHTML ?? '',
    ).toContain('<svg')
    expect(collectText(sheet)).toContain('Authorised Signatory')
  })

  it('shows rent particulars in priority order with TDS and max seven rows', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      {
        ...printable(),
        propertyName: 'Main Shop',
        paymentMethod: 'Bank Transfer',
        referenceLabel: 'UTR No.',
        referenceNumber: 'UTR123',
        outstandingPaise: 50000,
        subtotalPaise: 3870000,
        totalPaise: 3870000,
        rentBilling: {
          monthlyPaise: 4300000,
          billingPeriod: 'Monthly',
          billingMonths: 1,
          grossPaise: 4300000,
          ratePercent: 10,
          tdsPaise: 430000,
          netPaise: 3870000,
        },
      },
    ) as unknown as FakeElement
    const rows = paymentTable(sheet).children[1]?.children ?? []
    const labels = rows.map((row) => row.children[0]?.textContent)
    const text = collectText(paymentTable(sheet))

    expect(labels).toEqual([
      'Monthly Rent',
      'TDS Deducted @ 10%',
      'Net Amount Received',
      'Payment Mode',
      'UTR No.',
      'Outstanding',
      'Amount in Words',
    ])
    expect(text).toContain('₹43,000.00')
    expect(text).toContain('₹4,300.00')
    expect(text).toContain('Net Amount Received')
    expect(text).toContain('Outstanding')
    expect(text).not.toContain('Category')
    expect(text).not.toContain('Property')
  })

  it('shows period rent label and skips missing optional/TDS rows', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      {
        ...printable(),
        receiptNumber: 'PN-2026-0002',
        paymentMethod: '',
        referenceNumber: '',
        outstandingPaise: 0,
        details: [{ label: 'Payment period', value: 'Apr-Jun 2026' }],
        subtotalPaise: 3000000,
        totalPaise: 3000000,
        amountWords: 'Thirty Thousand Rupees Only',
        rentBilling: {
          monthlyPaise: 1000000,
          billingPeriod: 'Quarterly',
          billingMonths: 3,
          grossPaise: 3000000,
          ratePercent: null,
          tdsPaise: 0,
          netPaise: 3000000,
        },
      },
    ) as unknown as FakeElement
    const rows = paymentTable(sheet).children[1]?.children ?? []
    const labels = rows.map((row) => row.children[0]?.textContent)
    const text = collectText(paymentTable(sheet))

    expect(labels).toEqual(['Quarterly Rent', 'Net Amount Received', 'Payment Period', 'Amount in Words'])
    expect(text).toContain('₹30,000.00')
    expect(text).toContain('Apr-Jun 2026')
    expect(text).not.toContain('TDS Deducted')
    expect(text).not.toContain('Outstanding')
    expect(text).not.toContain('Reference')
  })

  it('shows the net amount for a stored rent TDS receipt', () => {
    const receipt: Receipt = {
      id: 'r1',
      receiptNumber: 'PN-2026-0006',
      receiptType: 'rent',
      customerId: null,
      customerName: null,
      propertyId: null,
      propertyName: 'Main Shop',
      receiptDate: '2026-12-01',
      paymentPeriod: 'December 2026',
      amountPaise: 3870000,
      paymentMethod: 'bank-transfer',
      status: 'paid',
      direction: 'received',
      paidPaise: 3870000,
      outstandingPaise: 0,
      payments: [],
      referenceNumber: '2078882324',
      description: null,
      notes: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      details: [
        { fieldKey: 'tdsRate', fieldValue: '10' },
        { fieldKey: 'monthlyRent', fieldValue: '43000.00' },
        { fieldKey: 'billingPeriod', fieldValue: 'monthly' },
        { fieldKey: 'billingMonths', fieldValue: '1' },
        { fieldKey: 'grossRent', fieldValue: '43000.00' },
        { fieldKey: 'tdsAmount', fieldValue: '4300.00' },
      ],
      items: [],
    }
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      buildPrintableReceipt(receipt, {
        name: 'Asha Traders',
        address: '',
        phone: '',
        email: '',
        logo: '',
      }),
    ) as unknown as FakeElement
    const tableText = collectText(paymentTable(sheet))

    const rows = paymentTable(sheet).children[1]?.children ?? []

    expect(rows).toHaveLength(7)
    expect(tableText).toContain('Monthly Rent')
    expect(tableText).toContain('TDS Deducted @ 10%')
    expect(tableText).toContain('Net Amount Received')
    expect(tableText).not.toContain('Category')
    expect(tableText).not.toContain('Property')
    expect(collectText(sheet)).toContain('₹38,700.00')
  })

  it('shows net and property particulars for a stored legacy rent TDS receipt', () => {
    const receipt: Receipt = {
      id: 'r2',
      receiptNumber: 'PN-2026-0007',
      receiptType: 'rent',
      customerId: null,
      customerName: null,
      propertyId: null,
      propertyName: 'Main Shop',
      receiptDate: '2026-12-01',
      paymentPeriod: 'December 2026',
      amountPaise: 3870000,
      paymentMethod: 'bank-transfer',
      status: 'paid',
      direction: 'received',
      paidPaise: 3870000,
      outstandingPaise: 0,
      payments: [],
      referenceNumber: '2078882324',
      description: null,
      notes: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      details: [
        { fieldKey: 'tdsRate', fieldValue: '10' },
        { fieldKey: 'grossRent', fieldValue: '43000.00' },
        { fieldKey: 'tdsAmount', fieldValue: '4300.00' },
      ],
      items: [],
    }
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      buildPrintableReceipt(receipt, {
        name: 'Asha Traders',
        address: '',
        phone: '',
        email: '',
        logo: '',
      }),
    ) as unknown as FakeElement
    const tableText = collectText(paymentTable(sheet))

    const rows = paymentTable(sheet).children[1]?.children ?? []

    expect(rows).toHaveLength(7)
    expect(tableText).toContain('Net Amount Received')
    expect(tableText).not.toContain('Category')
    expect(tableText).not.toContain('Property')
    expect(collectText(sheet)).toContain('₹38,700.00')
  })

  it('keeps non-rent particulars limited to important valued rows', () => {
    const receipt: Receipt = {
      id: 'r3',
      receiptNumber: 'PN-2026-0008',
      receiptType: 'maintenance',
      customerId: null,
      customerName: null,
      propertyId: null,
      propertyName: 'Main Shop',
      receiptDate: '2026-12-01',
      paymentPeriod: null,
      amountPaise: 100000,
      paymentMethod: 'cash',
      status: 'paid',
      direction: 'received',
      paidPaise: 100000,
      outstandingPaise: 0,
      payments: [],
      referenceNumber: null,
      description: null,
      notes: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      details: [],
      items: [],
    }
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      buildPrintableReceipt(receipt, {
        name: 'Asha Traders',
        address: '',
        phone: '',
        email: '',
        logo: '',
      }),
    ) as unknown as FakeElement
    const rows = paymentTable(sheet).children[1]?.children ?? []
    const labels = rows.map((row) => row.children[0]?.textContent)
    const tableText = collectText(paymentTable(sheet))

    expect(labels).toEqual([
      'Amount Received',
      'Amount in Words',
      'Property',
      'Payment Mode',
    ])
    expect(tableText).toContain('Main Shop')
    expect(tableText).not.toContain('Category')
    expect(tableText).not.toContain('Monthly Rent')
    expect(tableText).not.toContain('Outstanding')
  })

  it('shows valued category details within seven particulars rows', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(document as unknown as Document, {
      ...printable(),
      propertyName: 'Main Shop',
      propertyType: 'retail',
      paymentMethod: 'Cash',
      details: [
        { label: 'Work description', value: 'Leaking tap repair' },
        { label: 'Due date', value: '2026-12-31' },
      ],
    }) as unknown as FakeElement
    const rows = paymentTable(sheet).children[1]?.children ?? []
    const labels = rows.map((row) => row.children[0]?.textContent)
    const text = collectText(paymentTable(sheet))

    expect(rows).toHaveLength(6)
    expect(labels).toEqual([
      'Amount Received',
      'Amount in Words',
      'Property',
      'Work description',
      'Due date',
      'Payment Mode',
    ])
    expect(text).toContain('Main Shop (Retail)')
    expect(text).toContain('Leaking tap repair')
    expect(text).toContain('2026-12-31')
  })

  it('limits particulars to the first seven populated rows', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(document as unknown as Document, {
      ...printable(),
      details: Array.from({ length: 8 }, (_, index) => ({
        label: `Detail ${index + 1}`,
        value: `Value ${index + 1}`,
      })),
    }) as unknown as FakeElement
    const rows = paymentTable(sheet).children[1]?.children ?? []
    const labels = rows.map((row) => row.children[0]?.textContent)
    const text = collectText(paymentTable(sheet))

    expect(labels).toEqual([
      'Amount Received',
      'Amount in Words',
      'Detail 1',
      'Detail 2',
      'Detail 3',
      'Detail 4',
      'Payment Mode',
    ])
    expect(text).not.toContain('Detail 5')
    expect(text).not.toContain('Detail 6')
  })

  it('renders a payment voucher for paid transactions', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(document as unknown as Document, {
      ...printable(),
      receiptNumber: 'PV-2026-0001',
      direction: 'paid',
      directionLabel: 'Money Paid',
      customerName: 'Landlord',
    })

    const text = collectText(sheet as unknown as FakeElement)

    expect(text).toContain('Payment Voucher')
    expect(text).toContain('Paid To')
    expect(text).not.toContain('Received From')
  })

  it('shows the customer address, mobile, and email in the receiver box', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      printable(),
    ) as unknown as FakeElement
    const text = collectText(sheet)

    expect(text).toContain('Received From')
    expect(text).toContain('42 River Lane · 9876543210 · asha@example.com')
    expect(text).toContain('Asha Traders')
  })

  it('maps and renders populated fields for every receipt category', () => {
    const business = { name: '', address: '', phone: '', email: '', logo: '' }

    for (const category of RECEIPT_CATEGORIES) {
      const details = category.fields.map((field, index) => ({
        fieldKey: field.key,
        fieldValue: `value-${index + 1}`,
      }))
      const sheet = renderReceiptSheet(
        new FakeDocument(new FakeWindow()) as unknown as Document,
        buildPrintableReceipt(
          receipt({
            receiptType: category.value,
            propertyName: 'Main Shop',
            details,
          }),
          business,
        ),
      ) as unknown as FakeElement
      const rows = paymentTable(sheet).children[1]?.children ?? []
      const labels = rows.map((row) => row.children[0]?.textContent)
      const text = collectText(paymentTable(sheet))

      expect(labels).toEqual([
        'Amount Received',
        'Amount in Words',
        'Property',
        ...category.fields.map((field) => field.label),
      ])
      expect(rows.length <= 7).toBe(true)

      for (const detail of details) {
        expect(text).toContain(detail.fieldValue)
      }
    }
  })

  it('renders distinct service and payment periods from saved receipt data', () => {
    const sheet = renderReceiptSheet(
      new FakeDocument(new FakeWindow()) as unknown as Document,
      buildPrintableReceipt(
        receipt({
          receiptType: 'service',
          paymentPeriod: 'April 2026',
          details: [{ fieldKey: 'servicePeriod', fieldValue: 'Q1 2026' }],
        }),
        { name: '', address: '', phone: '', email: '', logo: '' },
      ),
    ) as unknown as FakeElement
    const rows = paymentTable(sheet).children[1]?.children ?? []
    const labels = rows.map((row) => row.children[0]?.textContent)

    expect(labels).toEqual([
      'Amount Received',
      'Amount in Words',
      'Service period',
      'Payment Period',
    ])
  })

  it('prioritizes essential rent payment rows over extra rent fields', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      {
        ...printable(),
        propertyName: 'Main Shop',
        paymentMethod: 'Bank Transfer',
        referenceLabel: 'UTR No.',
        referenceNumber: 'UTR123',
        outstandingPaise: 50000,
        totalPaise: 3870000,
        details: [
          { label: 'Due date', value: '2026-12-31' },
          { label: 'Payment period', value: 'December 2026' },
        ],
        rentBilling: {
          monthlyPaise: 4300000,
          billingPeriod: 'Monthly',
          billingMonths: 1,
          grossPaise: 4300000,
          ratePercent: 10,
          tdsPaise: 430000,
          netPaise: 3870000,
        },
      },
    ) as unknown as FakeElement
    const rows = paymentTable(sheet).children[1]?.children ?? []
    const labels = rows.map((row) => row.children[0]?.textContent)
    const text = collectText(paymentTable(sheet))

    expect(labels).toEqual([
      'Monthly Rent',
      'TDS Deducted @ 10%',
      'Net Amount Received',
      'Payment Mode',
      'UTR No.',
      'Outstanding',
      'Amount in Words',
    ])
    expect(text).toContain('UTR123')
    expect(text).not.toContain('Due date')
    expect(text).not.toContain('Property')
    expect(text).not.toContain('Payment Period')
  })

  it('prioritizes essential non-rent payment rows over category details', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      {
        ...printable(),
        propertyName: 'Main Shop',
        paymentMethod: 'UPI',
        referenceLabel: 'UTR No.',
        referenceNumber: 'UTR123',
        outstandingPaise: 50000,
        details: [
          ...Array.from({ length: 8 }, (_, index) => ({
            label: `Detail ${index + 1}`,
            value: `Value ${index + 1}`,
          })),
          { label: 'Payment period', value: 'December 2026' },
        ],
      },
    ) as unknown as FakeElement
    const rows = paymentTable(sheet).children[1]?.children ?? []
    const labels = rows.map((row) => row.children[0]?.textContent)
    const text = collectText(paymentTable(sheet))

    expect(labels).toEqual([
      'Amount Received',
      'Amount in Words',
      'Property',
      'Payment Mode',
      'UTR No.',
      'Payment Period',
      'Outstanding',
    ])
    expect(text).toContain('December 2026')
    expect(text).not.toContain('Detail 1')
  })

  it('removes empty and duplicate particular labels', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      {
        ...printable(),
        paymentMethod: '',
        details: [
          { label: 'Due date', value: '   ' },
          { label: 'Work description', value: ' Repair ' },
          { label: 'work description', value: 'Duplicate repair' },
          { label: 'Meter number', value: ' M-1 ' },
        ],
      },
    ) as unknown as FakeElement
    const rows = paymentTable(sheet).children[1]?.children ?? []
    const labels = rows.map((row) => row.children[0]?.textContent)
    const text = collectText(paymentTable(sheet))

    expect(labels).toEqual([
      'Amount Received',
      'Amount in Words',
      'Work description',
      'Meter number',
    ])
    expect(text).toContain('Repair')
    expect(text).toContain('M-1')
    expect(text).not.toContain('Duplicate repair')
  })

  it('keeps line items intact when particulars overflow', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      {
        ...printable(),
        details: Array.from({ length: 8 }, (_, index) => ({
          label: `Detail ${index + 1}`,
          value: `Value ${index + 1}`,
        })),
        items: [
          {
            description: 'Rent',
            quantity: 1,
            ratePaise: 100000,
            discountPaise: 0,
            lineTotalPaise: 100000,
          },
          {
            description: 'Parking',
            quantity: 2,
            ratePaise: 5000,
            discountPaise: 0,
            lineTotalPaise: 10000,
          },
        ],
      },
    ) as unknown as FakeElement
    const particulars = paymentTable(sheet).children[1]?.children ?? []
    const itemsTable = findAllByClass(sheet, 'receipt-sheet-items-table')[0]
    const itemRows = itemsTable?.children[1]?.children ?? []

    expect(particulars).toHaveLength(7)
    expect(itemRows).toHaveLength(2)
    expect(collectText(itemsTable as unknown as FakeElement)).toContain('Parking')
  })

  it('keeps paid-direction amount labels under the seven-row cap', () => {
    const document = new FakeDocument(new FakeWindow())
    const sheet = renderReceiptSheet(
      document as unknown as Document,
      {
        ...printable(),
        direction: 'paid',
        directionLabel: 'Money Paid',
        details: Array.from({ length: 8 }, (_, index) => ({
          label: `Detail ${index + 1}`,
          value: `Value ${index + 1}`,
        })),
      },
    ) as unknown as FakeElement
    const rows = paymentTable(sheet).children[1]?.children ?? []
    const labels = rows.map((row) => row.children[0]?.textContent)

    expect(labels[0]).toBe('Amount Paid')
    expect(rows).toHaveLength(7)
  })
})
