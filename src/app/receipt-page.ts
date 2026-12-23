import type {
  Customer,
  CustomerInput,
  Property,
  PropertyInput,
  Receipt,
  ReceiptInput,
} from '../db/types.ts'
import { billingPeriodLabel } from '../domain/billing-period.ts'
import { buildPrintableReceipt, type PrintableReceipt } from '../domain/print.ts'
import {
  categoryPartyLabel,
  detailFieldLabel,
  findCategory,
  paymentMethodLabel,
  receiptReferenceLabel,
} from '../domain/receipt-categories.ts'
import {
  RECEIPT_STATUS_LABELS,
  nextStatuses,
  type ReceiptStatus,
} from '../domain/receipt-status.ts'
import {
  businessProfileFromSettings,
  type BusinessProfile,
} from '../domain/settings.ts'
import {
  DEFAULT_TAX_CONFIG,
  taxConfigFromSettings,
  type CountryTaxConfig,
} from '../domain/tax.ts'
import { amountInWords } from '../domain/words.ts'
import type { CustomerLoader } from '../services/customers.ts'
import * as customerService from '../services/customers.ts'
import type { PropertyLoader } from '../services/properties.ts'
import * as propertyService from '../services/properties.ts'
import { createQrSvg } from '../services/qr.ts'
import { createReceiptQrLink } from '../services/receipt-share.ts'
import * as receiptService from '../services/receipts.ts'
import { canUseVerificationQr } from '../domain/verification.ts'
import { confirmDialog } from './dialog.ts'
import {
  createVerificationUrl,
  loadVerificationConfig,
  type VerificationConfig,
  type VerificationConfigLoader,
} from '../services/receipt-verification.ts'
import { readSettings } from '../services/settings.ts'
import { formatCurrency, formatDate, formatLabel } from '../utils/format.ts'

import {
  RECEIPT_DIRECTION_LABELS,
  RECEIPT_DOCUMENT_LABELS,
} from '../domain/receipt-direction.ts'
import { canonicalPath } from './navigation.ts'
import { createReceiptForm, type ReceiptFormController } from './receipt-form.ts'
import {
  renderReceiptSheet,
  type ReceiptQr,
} from './receipt-sheet.ts'
import {
  createReceiptList,
  statusVariant,
  type ReceiptListController,
} from './receipts.ts'
import {
  ACCOUNTS_CHANGED_EVENT,
  findAccountOptionByName,
  listAccountOptions,
  openAccountEditor,
  populateAccountSelect,
  type AccountOption,
} from './account-options.ts'

export interface ReceiptPageDeps {
  list?: typeof receiptService.listReceipts
  get?: typeof receiptService.getReceipt
  create?: typeof receiptService.createReceipt
  update?: typeof receiptService.updateReceipt
  remove?: typeof receiptService.deleteReceipt
  addPayment?: typeof receiptService.addReceiptPayment
  deletePayment?: typeof receiptService.deleteReceiptPayment
  loadCustomers?: CustomerLoader
  loadCustomer?: (id: string) => Promise<Customer>
  loadProperties?: PropertyLoader
  createCustomer?: (input: CustomerInput) => Promise<Customer>
  createProperty?: (input: PropertyInput) => Promise<Property>
  loadBusiness?: () => Promise<BusinessProfile>
  loadVerificationConfig?: VerificationConfigLoader
}

export interface ReceiptPageController {
  refresh(): Promise<void>
  openAdd(): void
  openEdit(id: string): Promise<void>
  openDetail(id: string): Promise<void>
  destroy(): void
}

interface PageElements {
  listContainer: HTMLElement
  addButton: HTMLButtonElement
  emptyAdd: HTMLButtonElement | null
  notice: HTMLElement | null
  formPanel: HTMLElement
  detailPanel: HTMLElement
  contactLabels: HTMLElement[]
  detailNumber: HTMLElement
  detailStatus: HTMLElement
  detailMeta: HTMLElement
  detailCategory: HTMLElement
  detailCustomer: HTMLElement
  detailProperty: HTMLElement
  detailAmount: HTMLElement
  detailDirection: HTMLElement | null
  detailPaid: HTMLElement | null
  detailOutstanding: HTMLElement | null
  detailWords: HTMLElement
  paymentsTable: HTMLElement | null
  paymentsBody: HTMLTableSectionElement | null
  paymentsEmpty: HTMLElement | null
  paymentForm: HTMLFormElement | null
  paymentAmount: HTMLInputElement | null
  paymentDate: HTMLInputElement | null
  paymentAccount: HTMLSelectElement | null
  paymentAccountNew: HTMLButtonElement | null
  paymentAccountEdit: HTMLButtonElement | null
  paymentReference: HTMLInputElement | null
  paymentError: HTMLElement | null
  paymentAdd: HTMLButtonElement | null
  detailInfo: HTMLElement
  detailFields: HTMLElement
  detailFieldsSection: HTMLElement
  detailItems: HTMLTableSectionElement
  detailItemsEmpty: HTMLElement
  detailItemsTable: HTMLElement
  detailDescription: HTMLElement
  detailDescriptionSection: HTMLElement
  detailNotes: HTMLElement
  detailNotesSection: HTMLElement
  statusActions: HTMLElement
  verificationControl: HTMLElement
  verificationToggle: HTMLInputElement
  verificationState: HTMLElement
  detailEdit: HTMLButtonElement
  detailDuplicate: HTMLButtonElement
  detailDelete: HTMLButtonElement
  detailPrint: HTMLButtonElement
  detailClose: HTMLButtonElement
  deletePanel: HTMLElement
  deleteMessage: HTMLElement
  deleteConfirm: HTMLButtonElement
  deleteCancel: HTMLButtonElement
  printArea: HTMLElement
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}

function queryElements(doc: Document): PageElements {
  const elements: PageElements = {
    listContainer: doc.querySelector<HTMLElement>('[data-receipt-list]')!,
    addButton: doc.querySelector<HTMLButtonElement>('[data-receipt-add]')!,
    emptyAdd: doc.querySelector<HTMLButtonElement>('[data-receipt-empty-add]'),
    notice: doc.querySelector<HTMLElement>('[data-receipt-notice]'),
    formPanel: doc.querySelector<HTMLElement>('[data-receipt-form-panel]')!,
    detailPanel: doc.querySelector<HTMLElement>('[data-receipt-detail-panel]')!,
    contactLabels: Array.from(
      doc.querySelectorAll<HTMLElement>('[data-receipt-contact-label]'),
    ),
    detailNumber: doc.querySelector<HTMLElement>('[data-receipt-detail-number]')!,
    detailStatus: doc.querySelector<HTMLElement>('[data-receipt-detail-status]')!,
    detailMeta: doc.querySelector<HTMLElement>('[data-receipt-detail-meta]')!,
    detailCategory: doc.querySelector<HTMLElement>('[data-receipt-detail-category]')!,
    detailCustomer: doc.querySelector<HTMLElement>('[data-receipt-detail-customer]')!,
    detailProperty: doc.querySelector<HTMLElement>('[data-receipt-detail-property]')!,
    detailAmount: doc.querySelector<HTMLElement>('[data-receipt-detail-amount]')!,
    detailDirection: doc.querySelector<HTMLElement>('[data-receipt-detail-direction]'),
    detailPaid: doc.querySelector<HTMLElement>('[data-receipt-detail-paid]'),
    detailOutstanding: doc.querySelector<HTMLElement>('[data-receipt-detail-outstanding]'),
    detailWords: doc.querySelector<HTMLElement>('[data-receipt-detail-words]')!,
    paymentsTable: doc.querySelector<HTMLElement>('[data-receipt-payments-table]'),
    paymentsBody: doc.querySelector<HTMLTableSectionElement>('[data-receipt-payments]'),
    paymentsEmpty: doc.querySelector<HTMLElement>('[data-receipt-payments-empty]'),
    paymentForm: doc.querySelector<HTMLFormElement>('[data-receipt-payment-form]'),
    paymentAmount: doc.querySelector<HTMLInputElement>('[data-receipt-payment-input="amount"]'),
    paymentDate: doc.querySelector<HTMLInputElement>('[data-receipt-payment-input="date"]'),
    paymentAccount: doc.querySelector<HTMLSelectElement>('[data-receipt-payment-input="account"]'),
    paymentAccountNew: doc.querySelector<HTMLButtonElement>('[data-receipt-payment-account-new]'),
    paymentAccountEdit: doc.querySelector<HTMLButtonElement>('[data-receipt-payment-account-edit]'),
    paymentReference: doc.querySelector<HTMLInputElement>('[data-receipt-payment-input="reference"]'),
    paymentError: doc.querySelector<HTMLElement>('[data-receipt-payment-error-message]'),
    paymentAdd: doc.querySelector<HTMLButtonElement>('[data-receipt-payment-add]'),
    detailInfo: doc.querySelector<HTMLElement>('[data-receipt-detail-info]')!,
    detailFields: doc.querySelector<HTMLElement>('[data-receipt-detail-fields]')!,
    detailFieldsSection: doc.querySelector<HTMLElement>('[data-receipt-detail-fields-section]')!,
    detailItems: doc.querySelector<HTMLTableSectionElement>('[data-receipt-detail-items]')!,
    detailItemsEmpty: doc.querySelector<HTMLElement>('[data-receipt-detail-items-empty]')!,
    detailItemsTable: doc.querySelector<HTMLElement>('[data-receipt-detail-items-table]')!,
    detailDescription: doc.querySelector<HTMLElement>('[data-receipt-detail-description]')!,
    detailDescriptionSection: doc.querySelector<HTMLElement>(
      '[data-receipt-detail-description-section]',
    )!,
    detailNotes: doc.querySelector<HTMLElement>('[data-receipt-detail-notes]')!,
    detailNotesSection: doc.querySelector<HTMLElement>('[data-receipt-detail-notes-section]')!,
    statusActions: doc.querySelector<HTMLElement>('[data-receipt-status-actions]')!,
    verificationControl: doc.querySelector<HTMLElement>('[data-receipt-verification-control]')!,
    verificationToggle: doc.querySelector<HTMLInputElement>('[data-receipt-verification-toggle]')!,
    verificationState: doc.querySelector<HTMLElement>('[data-receipt-verification-state]')!,
    detailEdit: doc.querySelector<HTMLButtonElement>('[data-receipt-detail-edit]')!,
    detailDuplicate: doc.querySelector<HTMLButtonElement>('[data-receipt-detail-duplicate]')!,
    detailDelete: doc.querySelector<HTMLButtonElement>('[data-receipt-detail-delete]')!,
    detailPrint: doc.querySelector<HTMLButtonElement>('[data-receipt-detail-print]')!,
    detailClose: doc.querySelector<HTMLButtonElement>('[data-receipt-detail-close]')!,
    deletePanel: doc.querySelector<HTMLElement>('[data-receipt-delete-panel]')!,
    deleteMessage: doc.querySelector<HTMLElement>('[data-receipt-delete-message]')!,
    deleteConfirm: doc.querySelector<HTMLButtonElement>('[data-receipt-delete-confirm]')!,
    deleteCancel: doc.querySelector<HTMLButtonElement>('[data-receipt-delete-cancel]')!,
    printArea: doc.querySelector<HTMLElement>('[data-print-receipt]')!,
  }

  for (const [name, value] of Object.entries(elements)) {
    if (
      value === null &&
      name !== 'emptyAdd' &&
      name !== 'notice' &&
      !name.startsWith('detailDirection') &&
      name !== 'detailPaid' &&
      name !== 'detailOutstanding' &&
      name !== 'paymentsTable' &&
      name !== 'paymentsBody' &&
      name !== 'paymentsEmpty' &&
      name !== 'paymentForm' &&
      name !== 'paymentAmount' &&
      name !== 'paymentDate' &&
      name !== 'paymentAccount' &&
      name !== 'paymentReference' &&
      name !== 'paymentError' &&
      name !== 'paymentAdd'
    ) {
      throw new Error(`Receipt page markup is incomplete: ${name}.`)
    }
  }

  return elements
}

export function createReceiptPage(
  doc: Document,
  deps: ReceiptPageDeps = {},
): ReceiptPageController {
  const view = doc.defaultView
  const elements = queryElements(doc)
  const get = deps.get ?? receiptService.getReceipt
  const create = deps.create ?? receiptService.createReceipt
  const update = deps.update ?? receiptService.updateReceipt
  const remove = deps.remove ?? receiptService.deleteReceipt
  const addPayment =
    deps.addPayment ?? receiptService.addReceiptPayment
  const deletePayment =
    deps.deletePayment ?? receiptService.deleteReceiptPayment
  const loadCustomers = deps.loadCustomers ?? customerService.listCustomers
  const loadCustomer = deps.loadCustomer ?? customerService.getCustomer
  const loadProperties = deps.loadProperties ?? propertyService.listProperties

  let detailId: string | null = null
  let detailReceipt: Receipt | null = null
  let deletingId: string | null = null
  let verificationConfig: VerificationConfig | null = null
  let verificationConfigLoaded = false
  const loadConfig = deps.loadVerificationConfig ?? loadVerificationConfig

  async function ensureVerificationConfig(force = false): Promise<VerificationConfig | null> {
    if (!verificationConfigLoaded || force) {
      verificationConfig = await loadConfig()
      verificationConfigLoaded = true
    }
    return verificationConfig
  }

  const list: ReceiptListController = createReceiptList(doc, {
    load: deps.list,
    onView: (receipt) => {
      void openDetail(receipt.id)
    },
    onEdit: (receipt) => {
      void openEdit(receipt.id)
    },
    onDelete: (receipt) => {
      void confirmDelete(receipt.id)
    },
  })

  async function loadTaxConfig(): Promise<CountryTaxConfig> {
    try {
      return taxConfigFromSettings(await readSettings())
    } catch {
      return DEFAULT_TAX_CONFIG
    }
  }

  let accountOptions: AccountOption[] = []
  function syncPaymentAccountEditButton() {
    if (elements.paymentAccountEdit) {
      elements.paymentAccountEdit.disabled = !findAccountOptionByName(accountOptions, elements.paymentAccount?.value || '')
    }
  }

  function handlePaymentAccountEditor(edit: boolean) {
    const selected = edit && elements.paymentAccount ? findAccountOptionByName(accountOptions, elements.paymentAccount.value) : null
    if (edit && !selected) return
    openAccountEditor({
      accountId: selected?.id ?? null,
      onSaved: (account) => {
        void refreshAccountOptions(true).then(() => {
          populateAccountSelect(elements.paymentAccount, accountOptions, { selected: account.name, allowCustom: true })
          syncPaymentAccountEditButton()
        })
      },
    })
  }

  async function refreshAccountOptions(force = false) {
    try {
      accountOptions = await listAccountOptions(force)
    } catch {
      if (!accountOptions.length) accountOptions = [{ id: 'cash', name: 'Cash', accountType: 'cash', currentBalancePaise: 0 }]
    }
    populateAccountSelect(elements.paymentAccount, accountOptions, { selected: elements.paymentAccount?.value || 'Cash', allowCustom: true })
    syncPaymentAccountEditButton()
  }

  const form: ReceiptFormController = createReceiptForm(doc, {
    loadCustomers,
    loadProperties,
    createCustomer: deps.createCustomer ?? customerService.createCustomer,
    createProperty: deps.createProperty ?? propertyService.createProperty,
    loadTaxConfig,
    onCreate: create,
    onUpdate: update,
    onSaved: (message) => {
      setNotice(message)
      showView('list')
      void list.refresh()
      view?.dispatchEvent(new CustomEvent('paynote:data-changed'))
      void refreshAccountOptions(true)
    },
    onCancel: () => {
      showView('list')
    },
  })

  function setNotice(message: string) {
    if (!elements.notice) {
      return
    }

    elements.notice.textContent = message
    elements.notice.hidden = message === ''
  }

  async function loadListOptions() {
    try {
      const [customers, properties] = await Promise.all([
        loadCustomers({ limit: 200, offset: 0 }),
        loadProperties({ limit: 200, offset: 0 }),
      ])

      populateFilter(
        doc.querySelector<HTMLSelectElement>('[data-receipt-customer]'),
        'All customers',
        customers.items.map((customer) => ({
          value: customer.id,
          label: customer.fullName,
        })),
      )
      populateFilter(
        doc.querySelector<HTMLSelectElement>('[data-receipt-property]'),
        'All properties',
        properties.items.map((property) => ({
          value: property.id,
          label: property.name,
        })),
      )
    } catch {
      return
    }
  }

  function showView(next: 'list' | 'form' | 'detail') {
    elements.listContainer.hidden = next !== 'list'
    elements.formPanel.hidden = next !== 'form'
    elements.detailPanel.hidden = next !== 'detail'
    elements.deletePanel.hidden = true
    deletingId = null
  }

  function openAdd() {
    setNotice('')
    showView('form')
    form.openAdd()
    void form.refreshOptions()
  }

  async function openEdit(id: string) {
    try {
      const receipt = await get(id)
      setNotice('')
      showView('form')
      await form.refreshOptions()
      form.openEdit(receipt)
    } catch (error) {
      setNotice(errorMessage(error))
    }
  }

  function receiptToInput(receipt: Receipt, status: ReceiptStatus): ReceiptInput {
    return {
      receiptType: receipt.receiptType,
      direction: receipt.direction,
      customerId: receipt.customerId,
      propertyId: receipt.propertyId,
      receiptDate: receipt.receiptDate,
      paymentPeriod: receipt.paymentPeriod,
      amountPaise: receipt.amountPaise,
      paymentMethod: receipt.paymentMethod,
      referenceNumber: receipt.referenceNumber,
      description: receipt.description,
      notes: receipt.notes,
      status,
      publiclyVisible: receipt.publiclyVisible,
      details: receipt.details.map((detail) => ({
        fieldKey: detail.fieldKey,
        fieldValue: detail.fieldValue,
      })),
      items: receipt.items.map((item) => ({
        description: item.description,
        quantity: item.quantity,
        ratePaise: item.ratePaise,
        discountPaise: item.discountPaise,
      })),
    }
  }

  function renderStatus(receipt: Receipt) {
    elements.detailStatus.className = `badge badge-${statusVariant(receipt.status)}`
    elements.detailStatus.textContent = RECEIPT_STATUS_LABELS[receipt.status]
    elements.statusActions.replaceChildren()

    const transitions = nextStatuses(receipt.status).filter(
      (status) => status !== receipt.status,
    )

    for (const status of transitions) {
      const button = doc.createElement('button')
      button.type = 'button'
      button.className = 'button button-small button-secondary'
      button.textContent = `Mark ${RECEIPT_STATUS_LABELS[status].toLowerCase()}`
      button.dataset.receiptTransition = status
      button.addEventListener('click', () => {
        void changeStatus(status)
      })
      elements.statusActions.append(button)
    }

    elements.statusActions.hidden = transitions.length === 0
  }

  function renderInfo(receipt: Receipt) {
    const category = findCategory(receipt.receiptType)
    const rows: Array<[string, string]> = [
      ['Document', RECEIPT_DOCUMENT_LABELS[receipt.direction]],
      ['Category', category?.label ?? formatLabel(receipt.receiptType)],
      ['Direction', RECEIPT_DIRECTION_LABELS[receipt.direction]],
      [
        categoryPartyLabel(category, receipt.direction),
        receipt.customerName ?? '—',
      ],
      ['Property', receipt.propertyName ?? '—'],
      ['Payment method', paymentMethodLabel(receipt.paymentMethod)],
      ['Transaction date', formatDate(receipt.receiptDate)],
      ['Payment period', receipt.paymentPeriod || '—'],
      [
        receiptReferenceLabel(receipt.receiptType, receipt.paymentMethod),
        receipt.referenceNumber || '—',
      ],
      ['Created', formatDate(receipt.createdAt)],
      ['Updated', formatDate(receipt.updatedAt)],
    ]

    elements.detailInfo.replaceChildren()

    for (const [label, value] of rows) {
      const row = doc.createElement('div')
      row.className = 'info-row'
      const term = doc.createElement('dt')
      term.textContent = label
      const description = doc.createElement('dd')
      description.textContent = value
      row.append(term, description)
      elements.detailInfo.append(row)
    }
  }

  function renderDetails(receipt: Receipt) {
    elements.detailFields.replaceChildren()

    for (const detail of receipt.details) {
      const label = detailFieldLabel(receipt.receiptType, detail.fieldKey)
      const row = doc.createElement('div')
      row.className = 'info-row'
      const term = doc.createElement('dt')
      term.textContent = label
      const description = doc.createElement('dd')
      description.textContent =
        detail.fieldKey === 'billingPeriod'
          ? billingPeriodLabel(detail.fieldValue)
          : detail.fieldValue
      row.append(term, description)
      elements.detailFields.append(row)
    }

    elements.detailFieldsSection.hidden = receipt.details.length === 0
  }

  function renderItems(receipt: Receipt) {
    elements.detailItems.replaceChildren()
    const items = receipt.items
    elements.detailItemsTable.hidden = items.length === 0
    elements.detailItemsEmpty.hidden = items.length > 0

    for (const item of items) {
      const row = doc.createElement('tr')
      const description = doc.createElement('td')
      description.className = 'table-cell-primary'
      description.textContent = item.description
      const quantity = doc.createElement('td')
      quantity.className = 'table-cell-muted'
      quantity.textContent = formatQuantity(item.quantity)
      const rate = doc.createElement('td')
      rate.textContent = formatCurrency(item.ratePaise)
      const discount = doc.createElement('td')
      discount.textContent = formatCurrency(item.discountPaise)
      const total = doc.createElement('td')
      total.textContent = formatCurrency(item.lineTotalPaise)
      row.append(description, quantity, rate, discount, total)
      elements.detailItems.append(row)
    }
  }

  function renderText(receipt: Receipt) {
    elements.detailDescription.textContent = receipt.description || ''
    elements.detailDescriptionSection.hidden = !receipt.description
    elements.detailNotes.textContent = receipt.notes || ''
    elements.detailNotesSection.hidden = !receipt.notes
  }

  function renderPayments(receipt: Receipt) {
    const body = elements.paymentsBody
    const table = elements.paymentsTable
    const empty = elements.paymentsEmpty
    const form = elements.paymentForm

    if (!body || !table || !empty || !form) {
      return
    }

    body.replaceChildren()
    table.hidden = receipt.payments.length === 0
    empty.hidden = receipt.payments.length > 0
    form.hidden =
      receipt.status === 'draft' ||
      receipt.status === 'cancelled' ||
      receipt.outstandingPaise <= 0

    for (const payment of receipt.payments) {
      const row = doc.createElement('tr')
      const date = doc.createElement('td')
      date.className = 'table-cell-muted'
      date.textContent = formatDate(payment.paymentDate)
      const amount = doc.createElement('td')
      amount.textContent = formatCurrency(payment.amountPaise)
      const method = doc.createElement('td')
      method.textContent = paymentMethodLabel(payment.paymentMethod)
      const account = doc.createElement('td')
      account.className = 'table-cell-muted'
      account.textContent = payment.account || 'cash'
      const reference = doc.createElement('td')
      reference.className = 'table-cell-muted'
      reference.textContent = payment.referenceNumber || '—'
      const actions = doc.createElement('td')
      actions.className = 'table-cell-actions'
      const removeButton = doc.createElement('button')
      removeButton.type = 'button'
      removeButton.className = 'button button-small button-secondary'
      removeButton.textContent = 'Delete'
      removeButton.dataset.receiptPaymentDelete = payment.id
      removeButton.addEventListener('click', () => {
        void removePayment(receipt.id, payment.id)
      })
      actions.append(removeButton)
      row.append(date, amount, method, account, reference, actions)
      body.append(row)
    }

    if (elements.paymentAmount && !elements.paymentAmount.value) {
      elements.paymentAmount.value =
        receipt.outstandingPaise > 0
          ? (receipt.outstandingPaise / 100).toFixed(2)
          : ''
    }

    if (elements.paymentDate && !elements.paymentDate.value) {
      elements.paymentDate.value = new Date().toISOString().slice(0, 10)
    }

    populateAccountSelect(elements.paymentAccount, accountOptions, { selected: elements.paymentAccount?.value || 'Cash', allowCustom: true })
    syncPaymentAccountEditButton()

    if (elements.paymentError) {
      elements.paymentError.hidden = true
      elements.paymentError.textContent = ''
    }
  }

  async function recordPayment(event: Event) {
    event.preventDefault()

    if (!detailReceipt || !elements.paymentAmount) {
      return
    }

    const paid = Number(elements.paymentAmount.value)
    const amountPaise = Number.isFinite(paid) ? Math.round(paid * 100) : 0

    if (amountPaise <= 0) {
      showPaymentError('Enter a payment amount greater than zero.')
      return
    }

    if (amountPaise > detailReceipt.outstandingPaise) {
      showPaymentError('Payment cannot be more than the outstanding amount.')
      return
    }

    try {
      const updated = await addPayment(detailReceipt.id, {
        amountPaise,
        paymentDate: elements.paymentDate?.value || detailReceipt.receiptDate,
        paymentMethod: detailReceipt.paymentMethod,
        account: elements.paymentAccount?.value.trim() || 'cash',
        referenceNumber:
          elements.paymentReference?.value.trim() || null,
        notes: null,
      })
      detailReceipt = updated
      detailId = updated.id
      if (elements.paymentAmount) {
        elements.paymentAmount.value = ''
      }
      if (elements.paymentReference) {
        elements.paymentReference.value = ''
      }
      renderDetail(updated)
      setNotice(`Payment recorded on ${updated.receiptNumber}.`)
      await list.refresh()
      view?.dispatchEvent(new CustomEvent('paynote:data-changed'))
    } catch (error) {
      showPaymentError(errorMessage(error))
    }
  }

  async function removePayment(receiptId: string, paymentId: string) {
    const ok = await confirmDialog({
      title: 'Delete payment?',
      message: 'Delete this payment? The linked transaction will be removed.',
      confirmLabel: 'Delete payment',
      cancelLabel: 'Cancel',
      tone: 'danger',
    })
    if (!ok) {
      return
    }

    try {
      const updated = await deletePayment(receiptId, paymentId)
      detailReceipt = updated
      detailId = updated.id
      renderDetail(updated)
      setNotice(`Payment removed from ${updated.receiptNumber}.`)
      await list.refresh()
      view?.dispatchEvent(new CustomEvent('paynote:data-changed'))
    } catch (error) {
      showPaymentError(errorMessage(error))
    }
  }

  function showPaymentError(message: string) {
    if (!elements.paymentError) {
      setNotice(message)
      return
    }

    elements.paymentError.textContent = message
    elements.paymentError.hidden = false
  }

  function renderVerificationControls(receipt: Receipt) {
    const enabled = Boolean(
      verificationConfig?.verificationEnabled && verificationConfig.publicAppUrl,
    )
    elements.verificationControl.hidden = !enabled
    elements.verificationControl.dataset.state = receipt.status === 'draft'
      ? 'draft'
      : receipt.publiclyVisible
        ? 'enabled'
        : 'private'
    elements.verificationToggle.checked = receipt.publiclyVisible === true
    elements.verificationToggle.disabled = receipt.status === 'draft'
    elements.verificationState.textContent = receipt.status === 'draft'
      ? 'Issue the receipt before enabling public verification.'
      : receipt.publiclyVisible
        ? 'Public verification is enabled for this receipt.'
        : 'Private by default. When enabled, a QR code can verify limited receipt details.'
  }

  function renderDetail(receipt: Receipt) {
    const category = findCategory(receipt.receiptType)
    elements.detailNumber.textContent = receipt.receiptNumber
    elements.detailMeta.textContent = `${formatDate(receipt.receiptDate)} · ${RECEIPT_DOCUMENT_LABELS[receipt.direction]} · ${category?.label ?? formatLabel(receipt.receiptType)}`

    const partyLabel = categoryPartyLabel(category, receipt.direction)

    for (const label of elements.contactLabels) {
      label.textContent = partyLabel
    }

    elements.detailCategory.textContent =
      category?.label ?? formatLabel(receipt.receiptType)
    elements.detailCustomer.textContent = receipt.customerName ?? 'Walk-in'
    elements.detailProperty.textContent = receipt.propertyName ?? 'No property'
    elements.detailAmount.textContent = formatCurrency(receipt.amountPaise)
    if (elements.detailDirection) {
      elements.detailDirection.textContent =
        RECEIPT_DIRECTION_LABELS[receipt.direction]
    }
    if (elements.detailPaid) {
      elements.detailPaid.textContent = formatCurrency(receipt.paidPaise)
    }
    if (elements.detailOutstanding) {
      elements.detailOutstanding.textContent = formatCurrency(
        receipt.outstandingPaise,
      )
    }
    elements.detailWords.textContent = amountInWords(receipt.amountPaise)
    renderStatus(receipt)
    renderInfo(receipt)
    renderDetails(receipt)
    renderItems(receipt)
    renderText(receipt)
    renderPayments(receipt)
    renderVerificationControls(receipt)
  }

  async function openDetail(id: string) {
    try {
      await refreshAccountOptions()
      const receipt = await get(id)
      await ensureVerificationConfig()
      detailId = receipt.id
      detailReceipt = receipt
      renderDetail(receipt)
      showView('detail')
      elements.detailNumber.focus?.()
    } catch (error) {
      setNotice(errorMessage(error))
    }
  }

  function closeDetail() {
    detailId = null
    detailReceipt = null
    showView('list')
    elements.addButton.focus?.()
  }

  async function changeStatus(status: ReceiptStatus) {
    if (!detailReceipt) {
      return
    }

    try {
      const updated = await update(
        detailReceipt.id,
        receiptToInput(detailReceipt, status),
      )
      detailReceipt = updated
      detailId = updated.id
      renderDetail(updated)
      setNotice(`Transaction ${updated.receiptNumber} marked ${RECEIPT_STATUS_LABELS[status].toLowerCase()}.`)
      await list.refresh()
      view?.dispatchEvent(new CustomEvent('paynote:data-changed'))
    } catch (error) {
      setNotice(errorMessage(error))
    }
  }

  async function changePublicVisibility(next: boolean) {
    if (!detailReceipt) {
      return
    }

    const previous = detailReceipt.publiclyVisible

    try {
      const updated = await update(detailReceipt.id, {
        ...receiptToInput(detailReceipt, detailReceipt.status),
        publiclyVisible: next,
      })
      detailReceipt = updated
      detailId = updated.id
      renderDetail(updated)
      setNotice(
        updated.publiclyVisible
          ? `Public verification enabled for ${updated.receiptNumber}.`
          : `Public verification disabled for ${updated.receiptNumber}.`,
      )
      await list.refresh()
      view?.dispatchEvent(new CustomEvent('paynote:data-changed'))
    } catch (error) {
      elements.verificationToggle.checked = previous === true
      setNotice(errorMessage(error))
    }
  }

  function confirmDelete(id: string) {
    deletingId = id
    elements.deleteMessage.textContent = 'Delete this transaction? This action cannot be undone.'
    elements.deleteConfirm.disabled = false
    elements.deletePanel.hidden = false
    elements.deleteCancel.focus?.()
  }

  function cancelDelete() {
    deletingId = null
    elements.deletePanel.hidden = true
  }

  async function deleteNow() {
    if (!deletingId || elements.deleteConfirm.disabled) {
      return
    }

    const id = deletingId
    elements.deleteConfirm.disabled = true

    try {
      await remove(id)
      deletingId = null
      elements.deletePanel.hidden = true

      if (detailId === id) {
        detailId = null
        detailReceipt = null
        showView('list')
      }

      setNotice('Transaction deleted.')
      await list.refresh()
      view?.dispatchEvent(new CustomEvent('paynote:data-changed'))
    } catch (error) {
      elements.deleteMessage.textContent = errorMessage(error)
      elements.deleteConfirm.disabled = false
    }
  }

  async function loadBusiness(): Promise<BusinessProfile> {
    if (deps.loadBusiness) {
      return deps.loadBusiness()
    }

    try {
      return businessProfileFromSettings(await readSettings())
    } catch {
      return { name: '', address: '', phone: '', email: '', logo: '' }
    }
  }

  async function printReceipt() {
    if (!detailReceipt) {
      return
    }

    try {
      const [business, customer] = await Promise.all([
        loadBusiness(),
        detailReceipt.customerId
          ? loadCustomer(detailReceipt.customerId).catch(() => null)
          : Promise.resolve(null),
      ])
      const printable = buildPrintableReceipt(
        detailReceipt,
        business,
        customer,
      )
      const qr = await createReceiptQr(printable, detailReceipt)
      elements.printArea.replaceChildren(
        renderReceiptSheet(doc, printable, { qr }),
      )
      view?.print?.()
    } catch (error) {
      setNotice(errorMessage(error))
    }
  }

  async function createReceiptQr(
    printable: PrintableReceipt,
    receipt: Receipt,
  ): Promise<ReceiptQr | undefined> {
    if (canUseVerificationQr(receipt)) {
      try {
        const url = await createVerificationUrl(receipt.verificationToken, loadConfig)
        if (url) {
          return {
            svg: await createQrSvg(url),
            link: url,
            label: 'Scan to verify this receipt',
          }
        }
        setNotice('Public verification is unavailable; using a local receipt link.')
      } catch (error) {
        setNotice(errorMessage(error))
      }
    }

    try {
      const href = view?.location.href ?? ''

      if (!/^https?:/i.test(href)) {
        return undefined
      }

      const share = createReceiptQrLink(href, printable)

      return {
        svg: await createQrSvg(share.url),
        link: share.url,
        label: 'Scan to view (unverified)',
      }
    } catch (error) {
      setNotice(errorMessage(error))
      return undefined
    }
  }

  function handleAddFromDetail() {
    if (!detailReceipt) {
      openAdd()
      return
    }

    showView('form')
    form.openDuplicate(detailReceipt)
    void form.refreshOptions()
  }

  function handleRouteChange() {
    const path = canonicalPath(
      (view?.location.hash ?? '').replace(/^#/, '').split('?')[0] ?? '',
    )

    if (path === '/transactions/new') {
      openAdd()
      void loadListOptions()
    } else if (path === '/transactions') {
      void loadListOptions()
      void list.refresh()
    }
  }

  function handleDataChanged() {
    void loadListOptions()
    void list.refresh()
    void refreshAccountOptions(true)
  }

  function handleProfileChanged() {
    detailId = null
    detailReceipt = null
    deletingId = null
    form.reset()
    setNotice('')
    showView('list')
    void loadListOptions()
    void list.refresh()
  }

  function handleOpenReceipt(event: Event) {
    const id = (event as CustomEvent<string>).detail

    if (id) {
      void openDetail(id)
    }
  }

  elements.addButton.addEventListener('click', openAdd)
  elements.emptyAdd?.addEventListener('click', openAdd)
  elements.detailClose.addEventListener('click', closeDetail)
  elements.detailEdit.addEventListener('click', () => {
    if (detailId) {
      void openEdit(detailId)
    }
  })
  elements.detailDelete.addEventListener('click', () => {
    if (detailId) {
      confirmDelete(detailId)
    }
  })
  elements.verificationToggle.addEventListener('change', async () => {
    if (elements.verificationToggle.checked) {
      const ok = await confirmDialog({
        title: 'Enable public verification?',
        message: 'Allow anyone with the verification link to see limited receipt details?',
        confirmLabel: 'Enable verification',
        cancelLabel: 'Cancel',
        tone: 'warning',
      })
      if (!ok) {
        elements.verificationToggle.checked = false
        return
      }
    }
    await changePublicVisibility(elements.verificationToggle.checked)
  })
  elements.detailDuplicate.addEventListener('click', handleAddFromDetail)
  elements.detailPrint.addEventListener('click', () => {
    void printReceipt()
  })
  elements.deleteCancel.addEventListener('click', cancelDelete)
  elements.deleteConfirm.addEventListener('click', () => {
    void deleteNow()
  })
  elements.paymentForm?.addEventListener('submit', (event) => {
    void recordPayment(event)
  })
  elements.paymentAccount?.addEventListener('change', syncPaymentAccountEditButton)
  elements.paymentAccountNew?.addEventListener('click', () => { handlePaymentAccountEditor(false) })
  elements.paymentAccountEdit?.addEventListener('click', () => { handlePaymentAccountEditor(true) })
  view?.addEventListener('hashchange', handleRouteChange)
  view?.addEventListener(ACCOUNTS_CHANGED_EVENT, handleDataChanged)
  view?.addEventListener('paynote:data-changed', handleDataChanged)
  view?.addEventListener('paynote:profile-changed', handleProfileChanged)
  view?.addEventListener('paynote:open-receipt', handleOpenReceipt)

  handleRouteChange()
  void loadListOptions()
  void refreshAccountOptions()

  return {
    refresh: () => list.refresh(),
    openAdd,
    openEdit,
    openDetail,
    destroy() {
      list.destroy()
      form.destroy()
      view?.removeEventListener('hashchange', handleRouteChange)
      view?.removeEventListener(ACCOUNTS_CHANGED_EVENT, handleDataChanged)
      view?.removeEventListener('paynote:data-changed', handleDataChanged)
      view?.removeEventListener('paynote:profile-changed', handleProfileChanged)
      view?.removeEventListener('paynote:open-receipt', handleOpenReceipt)
    },
  }
}

function populateFilter(
  select: HTMLSelectElement | null,
  placeholder: string,
  options: Array<{ value: string; label: string }>,
) {
  if (!select) {
    return
  }

  const current = select.value
  select.replaceChildren()
  const empty = select.ownerDocument.createElement('option')
  empty.value = ''
  empty.textContent = placeholder
  select.append(empty)

  for (const option of options) {
    const element = select.ownerDocument.createElement('option')
    element.value = option.value
    element.textContent = option.label
    select.append(element)
  }

  if (current && options.some((option) => option.value === current)) {
    select.value = current
  }
}

function formatQuantity(quantity: number): string {
  return Number.isInteger(quantity) ? String(quantity) : quantity.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
}
