import type { PrintableReceipt } from '../domain/print.ts'
import {
  RECEIPT_DIRECTION_LABELS,
  RECEIPT_DOCUMENT_LABELS,
} from '../domain/receipt-direction.ts'
import { amountInWords } from '../domain/words.ts'
import {
  parseReceiptShare,
  type ReceiptShareDetails,
  type ReceiptShareToken,
} from '../services/receipt-share.ts'

import { renderReceiptSheet } from './receipt-sheet.ts'

export async function openSharedReceipt(
  doc: Document,
  token: ReceiptShareToken,
): Promise<boolean> {
  const root = required<HTMLElement>(doc, '[data-shared-receipt]')
  const loading = required<HTMLElement>(doc, '[data-shared-receipt-loading]')
  const errorPanel = required<HTMLElement>(doc, '[data-shared-receipt-error]')
  const errorMessage = required<HTMLElement>(
    doc,
    '[data-shared-receipt-error-message]',
  )
  const sheet = required<HTMLElement>(doc, '[data-shared-receipt-sheet]')
  const userShell = doc.querySelector<HTMLElement>('[data-user-shell]') ?? doc.querySelector<HTMLElement>('[data-app-shell]')
  const appShell = doc.querySelector<HTMLElement>('[data-app-shell]')

  if (userShell) {
    userShell.hidden = true
  }
  const adminShell = doc.querySelector<HTMLElement>('[data-admin-shell]')
  if (adminShell) adminShell.hidden = true

  if (appShell) {
    appShell.hidden = true
  }

  root.hidden = false
  loading.hidden = false
  errorPanel.hidden = true
  sheet.replaceChildren()
  doc.title = 'Unverified local copy · PayNote'

  try {
    const details = await parseReceiptShare(token)
    const printable = printableFromShare(details)
    sheet.append(
      renderReceiptSheet(doc, printable, { footerMessage: '' }),
    )
    loading.hidden = true
    doc.title = `${RECEIPT_DOCUMENT_LABELS[details.direction ?? 'received']} ${details.receiptNumber} · Unverified local copy · PayNote`
    return true
  } catch (error) {
    loading.hidden = true
    errorMessage.textContent =
      error instanceof Error
        ? error.message
        : 'This document link is invalid or has been altered.'
    errorPanel.hidden = false
    doc.title = 'Document link unavailable · PayNote'
    return false
  }
}

export function markSharedReceiptNoIndex(doc: Document): void {
  if (doc.querySelector('meta[name="robots"]')) {
    return
  }

  const meta = doc.createElement('meta')
  meta.setAttribute('name', 'robots')
  meta.setAttribute('content', 'noindex, nofollow')
  doc.head.append(meta)
}

export function clearSharedReceiptUrl(
  view: Pick<Window, 'location' | 'history'>,
): void {
  try {
    const url = new URL(view.location.href)
    url.search = ''
    url.hash = ''
    view.history.replaceState(view.history.state, '', url.pathname)
  } catch {
    return
  }
}

function printableFromShare(
  details: ReceiptShareDetails,
): PrintableReceipt {
  const direction = details.direction ?? 'received'

  return {
    business: {
      name: details.businessName,
      address: details.businessAddress,
      phone: details.businessPhone,
      email: details.businessEmail,
      logo: '',
    },
    receiptNumber: details.receiptNumber,
    receiptDate: details.receiptDate,
    status: details.status,
    direction,
    directionLabel: RECEIPT_DIRECTION_LABELS[direction],
    paidPaise: details.amountPaise,
    outstandingPaise: 0,
    payments: [],
    category: details.category,
    customerName: details.customerName,
    customerPhone: details.customerPhone,
    customerEmail: details.customerEmail,
    customerAddress: details.customerAddress,
    propertyName: details.propertyName,
    propertyType: '',
    paymentMethod: '',
    referenceLabel: '',
    referenceNumber: '',
    description: '',
    notes: '',
    details: [],
    items: [],
    subtotalPaise: details.amountPaise,
    discountPaise: 0,
    totalPaise: details.amountPaise,
    amountWords: amountInWords(details.amountPaise),
  }
}

function required<T extends Element>(
  doc: Document,
  selector: string,
): T {
  const element = doc.querySelector<T>(selector)

  if (!element) {
    throw new Error(`Shared document markup is incomplete: ${selector}.`)
  }

  return element
}
