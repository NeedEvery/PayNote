import {
  fetchReceiptVerification,
  loadVerificationConfig,
  type PublicVerificationReceipt,
  type PublicVerificationResult,
  type PublicVerificationStatus,
  type VerificationConfig,
} from '../services/receipt-verification.ts'
import { formatCurrency, formatDate, formatLabel } from '../utils/format.ts'

import { markSharedReceiptNoIndex } from './shared-receipt.ts'

interface VerificationElements {
  root: HTMLElement
  loading: HTMLElement
  errorPanel: HTMLElement
  errorMessage: HTMLElement
  resultPanel: HTMLElement
  status: HTMLElement
  mode: HTMLElement
  details: HTMLElement
  number: HTMLElement
  type: HTMLElement
  amount: HTMLElement
  paymentStatus: HTMLElement
  period: HTMLElement
  date: HTMLElement
}

const STATUS_COPY: Record<PublicVerificationStatus, { label: string; tone: string }> = {
  verified: { label: 'Verified', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
  not_found: { label: 'Not found', tone: 'neutral' },
  server_unavailable: { label: 'Unavailable', tone: 'danger' },
}

export interface VerificationPageDeps {
  loadConfig?: () => Promise<VerificationConfig | null>
  fetchVerification?: (token: string) => Promise<PublicVerificationResult>
}

export async function openReceiptVerification(
  doc: Document,
  token: string,
  deps: VerificationPageDeps = {},
): Promise<boolean> {
  const elements = queryElements(doc)

  for (const selector of ['[data-user-shell]', '[data-app-shell]', '[data-admin-shell]']) {
    const shell = doc.querySelector<HTMLElement>(selector)
    if (shell) shell.hidden = true
  }

  elements.root.hidden = false
  elements.loading.hidden = false
  elements.errorPanel.hidden = true
  elements.resultPanel.hidden = true
  doc.title = 'Receipt verification · PayNote'
  markNoIndex(doc)

  try {
    const [config, result] = await Promise.all([
      (deps.loadConfig ?? loadVerificationConfig)(),
      (deps.fetchVerification ?? fetchReceiptVerification)(token),
    ])

    elements.loading.hidden = true
    renderMode(elements.mode, config?.verificationEnabled ?? null)

    if (result.status === 'server_unavailable') {
      elements.errorMessage.textContent =
        'Verification could not be completed because the server is unavailable. Try again later.'
      elements.errorPanel.hidden = false
      doc.title = 'Verification unavailable · PayNote'
      return false
    }

    const statusCopy = STATUS_COPY[result.status]
    elements.status.textContent = statusCopy.label
    elements.status.className = `badge badge-${statusCopy.tone}`
    elements.resultPanel.hidden = false
    renderReceipt(elements, result.receipt)
    doc.title = `${statusCopy.label} receipt · PayNote`
    return result.status === 'verified' || result.status === 'cancelled'
  } catch {
    elements.loading.hidden = true
    elements.errorMessage.textContent =
      'Verification could not be completed. Try again later.'
    elements.errorPanel.hidden = false
    doc.title = 'Verification unavailable · PayNote'
    return false
  }
}

function queryElements(doc: Document): VerificationElements {
  return {
    root: required(doc, '[data-receipt-verification]'),
    loading: required(doc, '[data-receipt-verification-loading]'),
    errorPanel: required(doc, '[data-receipt-verification-error]'),
    errorMessage: required(doc, '[data-receipt-verification-error-message]'),
    resultPanel: required(doc, '[data-receipt-verification-result]'),
    status: required(doc, '[data-receipt-verification-status]'),
    mode: required(doc, '[data-receipt-verification-mode]'),
    details: required(doc, '[data-receipt-verification-details]'),
    number: required(doc, '[data-receipt-verification-number]'),
    type: required(doc, '[data-receipt-verification-type]'),
    amount: required(doc, '[data-receipt-verification-amount]'),
    paymentStatus: required(doc, '[data-receipt-verification-payment-status]'),
    period: required(doc, '[data-receipt-verification-period]'),
    date: required(doc, '[data-receipt-verification-date]'),
  }
}

function required<T extends Element>(doc: Document, selector: string): T {
  const element = doc.querySelector<T>(selector)
  if (!element) {
    throw new Error(`Receipt verification markup is incomplete: ${selector}.`)
  }
  return element
}

function renderMode(element: HTMLElement, enabled: boolean | null): void {
  if (enabled === null) {
    element.textContent = 'Server status unavailable'
    element.className = 'badge badge-danger'
  } else if (enabled) {
    element.textContent = 'Self-hosted verification'
    element.className = 'badge badge-success'
  } else {
    element.textContent = 'Verification disabled'
    element.className = 'badge badge-neutral'
  }
}

function renderReceipt(
  elements: VerificationElements,
  receipt: PublicVerificationReceipt | null,
): void {
  if (!receipt) {
    elements.details.hidden = true
    return
  }

  elements.details.hidden = false
  elements.number.textContent = receipt.receiptNumber || '—'
  elements.type.textContent = receipt.transactionType
    ? formatLabel(receipt.transactionType)
    : '—'
  elements.amount.textContent = formatCurrency(receipt.amountPaise, {
    currency: receipt.currency,
  })
  elements.paymentStatus.textContent = receipt.paymentStatus || '—'
  elements.period.textContent = receipt.paymentPeriod || '—'
  elements.date.textContent = receipt.issueDate
    ? formatDate(receipt.issueDate)
    : '—'
}

function markNoIndex(doc: Document): void {
  markSharedReceiptNoIndex(doc)

  if (doc.querySelector('meta[name="referrer"]')) {
    return
  }

  const meta = doc.createElement('meta')
  meta.setAttribute('name', 'referrer')
  meta.setAttribute('content', 'no-referrer')
  doc.head.append(meta)
}
