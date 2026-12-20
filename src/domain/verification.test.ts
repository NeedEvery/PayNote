import { describe, expect, it } from '@guchho/test'

import { isVerificationToken } from './verification-token.ts'
import {
  buildVerificationUrl,
  canUseVerificationQr,
  createVerificationToken,
  normalizePublicAppUrl,
  readVerificationToken,
} from './verification.ts'

const TOKEN = 'vrf_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq'

describe('receipt verification links', () => {
  it('creates opaque tokens with the expected prefix and shape', () => {
    const token = createVerificationToken()

    expect(token.startsWith('vrf_')).toBe(true)
    expect(isVerificationToken(token)).toBe(true)
    expect(isVerificationToken('not-a-token')).toBe(false)
  })

  it('normalizes public app URLs without credentials or fragments', () => {
    expect(normalizePublicAppUrl('https://pay.example/app?x=1')).toBe(null)
    expect(normalizePublicAppUrl('https://user:pass@pay.example')).toBe(null)
    expect(normalizePublicAppUrl('https://pay.example/app///')).toBe('https://pay.example/app/')
  })

  it('builds and reads verification URLs', () => {
    const url = buildVerificationUrl('https://pay.example/app', TOKEN)

    expect(url).toBe(`https://pay.example/app/#/verify?t=${TOKEN}`)
    expect(readVerificationToken(url)).toBe(TOKEN)
  })

  it('allows verification QR codes only for eligible issued receipts', () => {
    const eligible = {
      status: 'issued',
      publiclyVisible: true,
      verificationToken: TOKEN,
    }

    expect(canUseVerificationQr(eligible)).toBe(true)
    expect(canUseVerificationQr({ ...eligible, status: 'draft' })).toBe(false)
    expect(canUseVerificationQr({ ...eligible, publiclyVisible: false })).toBe(false)
    expect(canUseVerificationQr({ ...eligible, verificationToken: undefined })).toBe(false)
    expect(canUseVerificationQr({ ...eligible, verificationToken: 'bad' })).toBe(false)
  })

  it('rejects malformed verification links', () => {
    expect(readVerificationToken('https://pay.example/#/verify?t=bad')).toBe(null)
    expect(readVerificationToken('https://pay.example/#/share?t=' + TOKEN)).toBe(null)
  })
})
