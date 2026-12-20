import { describe, expect, it } from '@guchho/test'

import {
  createVerificationUrl,
  fetchReceiptVerification,
  type VerificationConfig,
} from './receipt-verification.ts'

const TOKEN = 'vrf_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq'

function jsonResponse(status: number, payload: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as unknown as Response
}

describe('receipt verification service', () => {
  it('builds a public URL only when verification is enabled', async () => {
    const enabled: VerificationConfig = {
      verificationEnabled: true,
      publicAppUrl: 'https://pay.example/app/',
    }

    expect(await createVerificationUrl(TOKEN, async () => enabled)).toBe(
      `https://pay.example/app/#/verify?t=${TOKEN}`,
    )
    expect(
      await createVerificationUrl(TOKEN, async () => ({
        ...enabled,
        verificationEnabled: false,
      })),
    ).toBe(null)
  })

  it('maps verified responses to safe display fields', async () => {
    let requested = ''
    const result = await fetchReceiptVerification(TOKEN, async (input) => {
      requested = String(input)
      return jsonResponse(200, {
        ok: true,
        status: 'verified',
        receipt: {
          receiptNumber: 'R-1',
          transactionType: 'rent',
          amountPaise: 100000,
          currency: 'inr',
          paymentStatus: 'Paid',
          paymentPeriod: '2026-12',
          issueDate: '2026-12-01',
          selfHosted: true,
          secret: 'private',
        },
      })
    })

    expect(requested.includes('/api/verify/receipt?token=')).toBe(true)
    expect(result.status).toBe('verified')
    expect(result.receipt?.receiptNumber).toBe('R-1')
    expect(result.receipt?.currency).toBe('INR')
    expect('secret' in (result.receipt ?? {})).toBe(false)
  })

  it('accepts the self-hosted endpoint payload shape', async () => {
    const result = await fetchReceiptVerification(TOKEN, async () =>
      jsonResponse(200, {
        ok: true,
        status: 'cancelled',
        mode: 'selfhosted',
        receipt: {
          status: 'cancelled',
          receiptNumber: 'R-100',
          transactionType: 'rent.received',
          amountPaise: 250000,
          currency: 'USD',
          paymentStatus: 'Unpaid',
          paymentPeriod: null,
          issueDate: '2026-12-01',
          selfHosted: true,
        },
      }),
    )

    expect(result.status).toBe('cancelled')
    expect(result.receipt?.receiptNumber).toBe('R-100')
    expect(result.receipt?.currency).toBe('USD')
    expect('status' in (result.receipt ?? {})).toBe(false)
  })

  it('maps missing records and server errors', async () => {
    expect(
      (
        await fetchReceiptVerification(TOKEN, async () =>
          jsonResponse(404, { ok: false }),
        )
      ).status,
    ).toBe('not_found')
    expect(
      (
        await fetchReceiptVerification(TOKEN, async () =>
          jsonResponse(500, { ok: false }),
        )
      ).status,
    ).toBe('server_unavailable')
    expect((await fetchReceiptVerification('bad')).status).toBe('not_found')
  })
})
