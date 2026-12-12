export const RECEIPT_DIRECTIONS = ['received', 'paid'] as const

export type ReceiptDirection = (typeof RECEIPT_DIRECTIONS)[number]

export const RECEIPT_DIRECTION_LABELS: Record<ReceiptDirection, string> = {
  received: 'Money Received',
  paid: 'Money Paid',
}

export const RECEIPT_DIRECTION_SHORT_LABELS: Record<ReceiptDirection, string> = {
  received: 'Received',
  paid: 'Paid',
}

export const RECEIPT_CONTACT_LABELS: Record<ReceiptDirection, string> = {
  received: 'Received From',
  paid: 'Paid To',
}

export const RECEIPT_DOCUMENT_LABELS: Record<ReceiptDirection, string> = {
  received: 'Receipt',
  paid: 'Payment Voucher',
}

export const RECEIPT_DOCUMENT_NUMBER_LABELS: Record<ReceiptDirection, string> = {
  received: 'Receipt No.',
  paid: 'Voucher No.',
}

export const RECEIPT_AMOUNT_LABELS: Record<ReceiptDirection, string> = {
  received: 'Amount Received',
  paid: 'Amount Paid',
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
    throw new Error('Transaction direction must be received or paid.')
  }

  return value
}
