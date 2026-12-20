export const VERIFICATION_TOKEN_PREFIX = 'vrf_'
export const VERIFICATION_TOKEN_BYTES = 32

const VERIFICATION_TOKEN_PATTERN = /^vrf_[A-Za-z0-9_-]{43}$/

export function isVerificationToken(value: unknown): value is string {
  return typeof value === 'string' && VERIFICATION_TOKEN_PATTERN.test(value)
}
