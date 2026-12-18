import crypto from 'node:crypto'

const VERSION = 1
const PREFIX = 'pni1'

function getKeyMaterial() {
  const raw = process.env.PAYNOTE_INTEGRATION_KEY?.trim()
  if (!raw) {
    throw new Error('PAYNOTE_INTEGRATION_KEY is not configured.')
  }
  return crypto.scryptSync(raw, 'paynote-integrations-v1', 32)
}

export function isIntegrationCryptoConfigured() {
  return Boolean(process.env.PAYNOTE_INTEGRATION_KEY?.trim())
}

export function encryptIntegrationSecret(value: string): string {
  const key = getKeyMaterial()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [PREFIX, String(VERSION), iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.')
}

export function decryptIntegrationSecret(payload: string): string {
  const [prefix, version, ivRaw, tagRaw, dataRaw] = payload.split('.')
  if (prefix !== PREFIX || version !== String(VERSION) || !ivRaw || !tagRaw || !dataRaw) {
    throw new Error('Unsupported encrypted integration payload.')
  }
  const key = getKeyMaterial()
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivRaw, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagRaw, 'base64url'))
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(dataRaw, 'base64url')),
    decipher.final(),
  ])
  return plaintext.toString('utf8')
}

export function sha256Hex(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url')
}
