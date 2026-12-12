export interface TdsBreakdown {
  grossPaise: number
  ratePercent: number
  tdsPaise: number
  netPaise: number
}

export const DEFAULT_TDS_RATE_PERCENT = 10
export const MAX_TDS_RATE_PERCENT = 100

export function computeTds(
  grossPaise: number,
  ratePercent: number,
): TdsBreakdown {
  const gross =
    Number.isFinite(grossPaise) && grossPaise > 0 ? Math.round(grossPaise) : 0
  const rate = Number.isFinite(ratePercent) && ratePercent > 0 ? ratePercent : 0
  const tdsPaise = Math.min(
    gross,
    Math.max(0, Math.round((gross * rate) / MAX_TDS_RATE_PERCENT)),
  )

  return {
    grossPaise: gross,
    ratePercent: rate,
    tdsPaise,
    netPaise: gross - tdsPaise,
  }
}

export function parseTdsRate(
  value: string | null | undefined,
): number | null {
  const trimmed = (value ?? '').trim()

  if (trimmed === '') {
    return null
  }

  return Number(trimmed)
}

export function isValidTdsRate(ratePercent: number): boolean {
  return (
    Number.isFinite(ratePercent) &&
    ratePercent > 0 &&
    ratePercent <= MAX_TDS_RATE_PERCENT
  )
}

export function formatTdsRate(ratePercent: number): string {
  return String(ratePercent)
}
