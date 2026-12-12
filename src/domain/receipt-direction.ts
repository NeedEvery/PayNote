export const RECEIPT_DIRECTIONS = ['received', 'paid'] as const

export type ReceiptDirection = (typeof RECEIPT_DIRECTIONS)[number]

export const RECEIPT_DIRECTION_LABELS: Record<ReceiptDirection, string> = {
  received: 'Payment received',
  paid: 'Payment made',
}

export const RECEIPT_DIRECTION_SHORT_LABELS: Record<ReceiptDirection, string> = {
  received: 'Received',
  paid: 'Paid',
}

export function isReceiptDirection(value: unknown): value is ReceiptDirection {
  return (
    typeof value === 'string' &&
    (RECEIPT_DIRECTIONS as readonly string[]).includes(value)
  )
}

export function normalizeReceiptDirection(value: unknown): ReceiptDirection {
  if (value === undefined || value === null || value === '') {
    return 'received'
  }

  if (!isReceiptDirection(value)) {
    throw new Error('Receipt direction must be received or paid.')
  }

  return value
}
