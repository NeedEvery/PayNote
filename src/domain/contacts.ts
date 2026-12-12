export const CONTACT_TYPES = ['customer', 'supplier', 'employee', 'other'] as const
export type ContactType = (typeof CONTACT_TYPES)[number]

export function isContactType(value: unknown): value is ContactType {
  return typeof value === 'string' && (CONTACT_TYPES as readonly string[]).includes(value)
}
