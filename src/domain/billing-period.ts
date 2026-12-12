export interface BillingPeriodOption {
  value: string
  label: string
  months: number
}

export const BILLING_PERIODS: readonly BillingPeriodOption[] = [
  { value: 'monthly', label: 'Monthly', months: 1 },
  { value: 'quarterly', label: 'Quarterly', months: 3 },
  { value: 'half-yearly', label: 'Half-Yearly', months: 6 },
  { value: 'yearly', label: 'Yearly', months: 12 },
  { value: 'custom', label: 'Custom Period (optional)', months: 1 },
]

export const DEFAULT_BILLING_PERIOD = 'monthly'
export const MAX_BILLING_MONTHS = 1200

export function findBillingPeriod(
  value: string,
): BillingPeriodOption | undefined {
  return BILLING_PERIODS.find((option) => option.value === value)
}

export function isBillingPeriod(value: string): boolean {
  return findBillingPeriod(value) !== undefined
}

export function billingPeriodLabel(value: string): string {
  return findBillingPeriod(value)?.label ?? value
}

export function billingPeriodMonths(
  period: string,
  customMonths: string,
): number {
  if (period === 'custom') {
    const months = Number(customMonths)

    return Number.isInteger(months) &&
      months >= 1 &&
      months <= MAX_BILLING_MONTHS
      ? months
      : 1
  }

  return findBillingPeriod(period)?.months ?? 1
}

export function isValidBillingMonths(value: string): boolean {
  const months = Number(value)

  return (
    Number.isInteger(months) &&
    months >= 1 &&
    months <= MAX_BILLING_MONTHS
  )
}
