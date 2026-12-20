import { describe, expect, it } from '@guchho/test'

import { fetchReceiptVerification } from '../services/receipt-verification.ts'
import { FakeDocument, FakeElement, FakeWindow } from '../test/fake-dom.ts'

import {
  openReceiptVerification,
  type VerificationPageDeps,
} from './receipt-verification.ts'

const TOKEN = 'vrf_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq'

interface Fixture {
  document: FakeDocument
  root: FakeElement
  loading: FakeElement
  errorPanel: FakeElement
  errorMessage: FakeElement
  resultPanel: FakeElement
  status: FakeElement
  mode: FakeElement
  details: FakeElement
  number: FakeElement
  type: FakeElement
  amount: FakeElement
  paymentStatus: FakeElement
  period: FakeElement
  date: FakeElement
  head: FakeElement
  appShell: FakeElement
}

function createFixture(): Fixture {
  const document = new FakeDocument(new FakeWindow())
  const head = Object.assign(document, { head: new FakeElement() }).head
  const element = (dataset: Record<string, string>) =>
    document.add(new FakeElement(dataset))

  const fixture: Fixture = {
    document,
    head,
    root: element({ receiptVerification: '' }),
    loading: element({ receiptVerificationLoading: '' }),
    errorPanel: element({ receiptVerificationError: '' }),
    errorMessage: element({ receiptVerificationErrorMessage: '' }),
    resultPanel: element({ receiptVerificationResult: '' }),
    status: element({ receiptVerificationStatus: '' }),
    mode: element({ receiptVerificationMode: '' }),
    details: element({ receiptVerificationDetails: '' }),
    number: element({ receiptVerificationNumber: '' }),
    type: element({ receiptVerificationType: '' }),
    amount: element({ receiptVerificationAmount: '' }),
    paymentStatus: element({ receiptVerificationPaymentStatus: '' }),
    period: element({ receiptVerificationPeriod: '' }),
    date: element({ receiptVerificationDate: '' }),
    appShell: element({ appShell: '' }),
  }

  fixture.root.hidden = true
  fixture.errorPanel.hidden = true
  fixture.resultPanel.hidden = true
  fixture.details.hidden = true

  return fixture
}

function jsonResponse(status: number, payload: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as unknown as Response
}

function depsFor(status: number, payload: unknown): VerificationPageDeps {
  return {
    loadConfig: async () => ({
      verificationEnabled: true,
      publicAppUrl: 'https://pay.example/app/',
    }),
    fetchVerification: (token) =>
      fetchReceiptVerification(token, async () => jsonResponse(status, payload)),
  }
}

function verifiedPayload(status = 'verified') {
  return {
    ok: true,
    status,
    receipt: {
      receiptNumber: 'PN-2026-0001',
      transactionType: 'rent.received',
      amountPaise: 250000,
      currency: 'USD',
      paymentStatus: 'Paid',
      paymentPeriod: '2026-12',
      issueDate: '2026-12-01',
      selfHosted: true,
    },
  }
}

describe('public receipt verification page', () => {
  it('renders verified receipt details and hides the app shell', async () => {
    const fixture = createFixture()
    const loaded = await openReceiptVerification(
      fixture.document as unknown as Document,
      TOKEN,
      depsFor(200, verifiedPayload()),
    )

    expect(loaded).toBe(true)
    expect(fixture.root.hidden).toBe(false)
    expect(fixture.appShell.hidden).toBe(true)
    expect(fixture.loading.hidden).toBe(true)
    expect(fixture.errorPanel.hidden).toBe(true)
    expect(fixture.resultPanel.hidden).toBe(false)
    expect(fixture.details.hidden).toBe(false)
    expect(fixture.status.textContent).toBe('Verified')
    expect(fixture.mode.textContent).toBe('Self-hosted verification')
    expect(fixture.number.textContent).toBe('PN-2026-0001')
    expect(fixture.type.textContent).toBe('Rent.received')
    expect(fixture.amount.textContent).toContain('2,500.00')
    expect(fixture.paymentStatus.textContent).toBe('Paid')
    expect(fixture.period.textContent).toBe('2026-12')
    expect(fixture.document.title).toBe('Verified receipt · PayNote')
    expect(fixture.head.children.some((meta) => meta.getAttribute('name') === 'robots')).toBe(true)
    expect(fixture.head.children.some((meta) => meta.getAttribute('name') === 'referrer')).toBe(true)
  })

  it('renders cancelled receipts and hides unknown receipts identically', async () => {
    const cancelled = createFixture()
    const cancelledLoaded = await openReceiptVerification(
      cancelled.document as unknown as Document,
      TOKEN,
      depsFor(200, verifiedPayload('cancelled')),
    )

    expect(cancelledLoaded).toBe(true)
    expect(cancelled.status.textContent).toBe('Cancelled')
    expect(cancelled.details.hidden).toBe(false)

    const missing = createFixture()
    const missingLoaded = await openReceiptVerification(
      missing.document as unknown as Document,
      TOKEN,
      depsFor(404, { ok: false, status: 'not_found' }),
    )

    expect(missingLoaded).toBe(false)
    expect(missing.status.textContent).toBe('Not found')
    expect(missing.details.hidden).toBe(true)
    expect(missing.errorPanel.hidden).toBe(true)
  })

  it('renders a server unavailable state for a failed request', async () => {
    const fixture = createFixture()
    const loaded = await openReceiptVerification(
      fixture.document as unknown as Document,
      TOKEN,
      depsFor(500, { ok: false }),
    )

    expect(loaded).toBe(false)
    expect(fixture.loading.hidden).toBe(true)
    expect(fixture.errorPanel.hidden).toBe(false)
    expect(fixture.resultPanel.hidden).toBe(true)
    expect(fixture.errorMessage.textContent).toContain('server is unavailable')
    expect(fixture.document.title).toBe('Verification unavailable · PayNote')
  })
})
