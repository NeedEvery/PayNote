export const ACCOUNT_TYPES = ['cash', 'bank', 'savings', 'wallet', 'other'] as const
export type AccountType = (typeof ACCOUNT_TYPES)[number]

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  cash: 'Cash',
  bank: 'Bank Account',
  savings: 'Savings Account',
  wallet: 'Digital Wallet',
  other: 'Other',
}

export function isAccountType(value: unknown): value is AccountType {
  return typeof value === 'string' && (ACCOUNT_TYPES as readonly string[]).includes(value)
}
