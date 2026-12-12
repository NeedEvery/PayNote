export const LOAN_DIRECTIONS = ['lent', 'borrowed'] as const
export type LoanDirection = (typeof LOAN_DIRECTIONS)[number]

export function isLoanDirection(value: unknown): value is LoanDirection {
  return typeof value === 'string' && (LOAN_DIRECTIONS as readonly string[]).includes(value)
}

export const LOAN_STATUSES = ['active', 'repaid', 'defaulted'] as const
export type LoanStatus = (typeof LOAN_STATUSES)[number]
