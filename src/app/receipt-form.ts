import type {
  Customer,
  CustomerInput,
  Property,
  PropertyInput,
  Receipt,
} from '../db/types.ts'
import {
  DEFAULT_BILLING_PERIOD,
  isBillingPeriod,
} from '../domain/billing-period.ts'
import {
  categoryAmountLabel,
  categoryPartyLabel,
  categoryReferenceLabel,
  findCategory,
} from '../domain/receipt-categories.ts'
import {
  buildReceiptInput,
  computeFormTotals,
  hasItemContent,
  parsePositiveAmount,
  validateReceiptForm,
  type ReceiptFormValues,
  type ReceiptItemFormValue,
} from '../domain/receipt-form.ts'
import {
  RECEIPT_DOCUMENT_LABELS,
  type ReceiptDirection,
} from '../domain/receipt-direction.ts'
import {
  nextStatuses,
  RECEIPT_STATUS_LABELS,
  type ReceiptStatus,
} from '../domain/receipt-status.ts'
import {
  DEFAULT_TAX_CONFIG,
  formatTaxRate,
  isTaxRuleApplicable,
  parseTaxRate,
  type CountryTaxConfig,
  type TaxRule,
} from '../domain/tax.ts'
import { amountInWords } from '../domain/words.ts'
import type { CustomerLoader } from '../services/customers.ts'
import type { PropertyLoader } from '../services/properties.ts'
import { getAppPreferences } from '../services/preferences.ts'

import { formatCurrency, formatDate, formatLabel } from '../utils/format.ts'

import {
  clearFormErrors,
  focusElement,
  focusFirstField,
  readFormValues,
  setFormValues,
  showFormError,
  showFormErrors,
} from './form-dom.ts'
import {
  ACCOUNTS_CHANGED_EVENT,
  findAccountOptionByName,
  listAccountOptions,
  openAccountEditor,
  populateAccountSelect,
  type AccountOption,
} from './account-options.ts'
import {
  clearReceiptDraft,
  loadReceiptDraft,
  saveReceiptDraft,
} from './receipt-draft.ts'

const DRAFT_DELAY_MS = 500

export interface ReceiptFormDeps {
  loadCustomers?: CustomerLoader
  loadProperties?: PropertyLoader
  createCustomer?: (input: CustomerInput) => Promise<Customer>
  createProperty?: (input: PropertyInput) => Promise<Property>
  onCreate?: (input: ReturnType<typeof buildReceiptInput>) => Promise<Receipt>
  onUpdate?: (
    id: string,
    input: ReturnType<typeof buildReceiptInput>,
  ) => Promise<Receipt>
  onSaved?: (message: string) => void
  onCancel?: () => void
  loadTaxConfig?: () => Promise<CountryTaxConfig>
}

export interface ReceiptFormController {
  openAdd(prefill?: PrefillValues, notice?: string): void
  openEdit(receipt: Receipt): void
  openDuplicate(receipt: Receipt): void
  getEditingId(): string | null
  isOpen(): boolean
  readValues(): ReceiptFormValues
  totalPaise(): number
  refreshOptions(): Promise<void>
  reset(): void
  destroy(): void
}

interface PrefillValues {
  receiptType?: string
  customerId?: string
  propertyId?: string
  status?: ReceiptStatus
}

interface FormElements {
  panel: HTMLElement
  title: HTMLElement
  documentHint: HTMLElement | null
  contactLabels: HTMLElement[]
  form: HTMLFormElement
  save: HTMLButtonElement
  cancel: HTMLButtonElement
  category: HTMLSelectElement
  customer: HTMLSelectElement
  propertyField: HTMLElement | null
  property: HTMLSelectElement
  date: HTMLInputElement
  amount: HTMLInputElement
  initialPayment: HTMLElement | null
  paidNow: HTMLInputElement | null
  account: HTMLSelectElement | null
  accountNew: HTMLButtonElement | null
  accountEdit: HTMLButtonElement | null
  paymentMethod: HTMLSelectElement
  referenceLabel: HTMLElement | null
  paymentPeriodField: HTMLElement | null
  paymentPeriod: HTMLInputElement | null
  status: HTMLSelectElement
  details: HTMLElement
  taxSection: HTMLElement | null
  taxRule: HTMLSelectElement | null
  taxRate: HTMLInputElement | null
  taxRateLabel: HTMLElement | null
  taxHint: HTMLElement | null
  taxError: HTMLElement | null
  items: HTMLElement
  addItem: HTMLButtonElement
  amountLabel: HTMLElement | null
  billingField: HTMLElement | null
  billingPeriod: HTMLSelectElement | null
  customMonthsField: HTMLElement | null
  customBillingMonths: HTMLInputElement | null
  subtotal: HTMLElement | null
  discount: HTMLElement | null
  total: HTMLElement | null
  totalLabel: HTMLElement | null
  words: HTMLElement | null
  subtotalRow: HTMLElement | null
  discountRow: HTMLElement | null
  grossRow: HTMLElement | null
  gross: HTMLElement | null
  totalRentRow: HTMLElement | null
  totalRent: HTMLElement | null
  tdsRow: HTMLElement | null
  tds: HTMLElement | null
  tdsLabel: HTMLElement | null
  draftStatus: HTMLElement | null
  notice: HTMLElement | null
  customerNew: HTMLButtonElement | null
  customerPanel: HTMLElement | null
  customerName: HTMLInputElement | null
  customerPhone: HTMLInputElement | null
  customerSave: HTMLButtonElement | null
  customerCancel: HTMLButtonElement | null
  customerError: HTMLElement | null
  propertyNew: HTMLButtonElement | null
  propertyPanel: HTMLElement | null
  propertyName: HTMLInputElement | null
  propertyType: HTMLSelectElement | null
  propertySave: HTMLButtonElement | null
  propertyCancel: HTMLButtonElement | null
  propertyError: HTMLElement | null
}

function queryElements(doc: Document): FormElements {
  const elements: FormElements = {
    panel: doc.querySelector<HTMLElement>('[data-receipt-form-panel]')!,
    title: doc.querySelector<HTMLElement>('[data-receipt-form-title]')!,
    documentHint: doc.querySelector<HTMLElement>('[data-receipt-document-hint]'),
    contactLabels: Array.from(
      doc.querySelectorAll<HTMLElement>('[data-receipt-contact-label]'),
    ),
    form: doc.querySelector<HTMLFormElement>('[data-receipt-form]')!,
    save: doc.querySelector<HTMLButtonElement>('[data-receipt-save]')!,
    cancel: doc.querySelector<HTMLButtonElement>('[data-receipt-cancel]')!,
    category: doc.querySelector<HTMLSelectElement>('[data-receipt-input="receiptType"]')!,
    customer: doc.querySelector<HTMLSelectElement>('[data-receipt-input="customerId"]')!,
    propertyField: doc.querySelector<HTMLElement>('[data-receipt-property-field]'),
    property: doc.querySelector<HTMLSelectElement>('[data-receipt-input="propertyId"]')!,
    date: doc.querySelector<HTMLInputElement>('[data-receipt-input="receiptDate"]')!,
    amount: doc.querySelector<HTMLInputElement>('[data-receipt-input="amount"]')!,
    initialPayment: doc.querySelector<HTMLElement>('[data-receipt-initial-payment]'),
    paidNow: doc.querySelector<HTMLInputElement>('[data-receipt-input="paidNow"]'),
    account: doc.querySelector<HTMLSelectElement>('[data-receipt-input="account"]'),
    accountNew: doc.querySelector<HTMLButtonElement>('[data-receipt-account-new]'),
    accountEdit: doc.querySelector<HTMLButtonElement>('[data-receipt-account-edit]'),
    paymentMethod: doc.querySelector<HTMLSelectElement>('[data-receipt-input="paymentMethod"]')!,
    referenceLabel: doc.querySelector<HTMLElement>('[data-receipt-reference-label]'),
    paymentPeriodField: doc.querySelector<HTMLElement>(
      '[data-receipt-payment-period-field]',
    ),
    paymentPeriod: doc.querySelector<HTMLInputElement>(
      '[data-receipt-input="paymentPeriod"]',
    ),
    status: doc.querySelector<HTMLSelectElement>('[data-receipt-input="status"]')!,
    details: doc.querySelector<HTMLElement>('[data-receipt-details]')!,
    taxSection: doc.querySelector<HTMLElement>('[data-receipt-tax-section]'),
    taxRule: doc.querySelector<HTMLSelectElement>('[data-receipt-tax-rule]'),
    taxRate: doc.querySelector<HTMLInputElement>('[data-receipt-tax-rate]'),
    taxRateLabel: doc.querySelector<HTMLElement>(
      '[data-receipt-tax-rate-label]',
    ),
    taxHint: doc.querySelector<HTMLElement>('[data-receipt-tax-hint]'),
    taxError: doc.querySelector<HTMLElement>('[data-receipt-tax-error]'),
    items: doc.querySelector<HTMLElement>('[data-receipt-items]')!,
    addItem: doc.querySelector<HTMLButtonElement>('[data-receipt-add-item]')!,
    amountLabel: doc.querySelector<HTMLElement>('[data-receipt-amount-label]'),
    billingField: doc.querySelector<HTMLElement>('[data-receipt-billing-field]'),
    billingPeriod: doc.querySelector<HTMLSelectElement>(
      '[data-receipt-input="billingPeriod"]',
    ),
    customMonthsField: doc.querySelector<HTMLElement>(
      '[data-receipt-custom-months-field]',
    ),
    customBillingMonths: doc.querySelector<HTMLInputElement>(
      '[data-receipt-input="customBillingMonths"]',
    ),
    subtotal: doc.querySelector<HTMLElement>('[data-receipt-subtotal]'),
    discount: doc.querySelector<HTMLElement>('[data-receipt-discount]'),
    total: doc.querySelector<HTMLElement>('[data-receipt-total]'),
    totalLabel: doc.querySelector<HTMLElement>('[data-receipt-total-label]'),
    words: doc.querySelector<HTMLElement>('[data-receipt-words]'),
    subtotalRow: doc.querySelector<HTMLElement>('[data-receipt-subtotal-row]'),
    discountRow: doc.querySelector<HTMLElement>('[data-receipt-discount-row]'),
    grossRow: doc.querySelector<HTMLElement>('[data-receipt-gross-row]'),
    gross: doc.querySelector<HTMLElement>('[data-receipt-gross]'),
    totalRentRow: doc.querySelector<HTMLElement>('[data-receipt-total-rent-row]'),
    totalRent: doc.querySelector<HTMLElement>('[data-receipt-total-rent]'),
    tdsRow: doc.querySelector<HTMLElement>('[data-receipt-tds-row]'),
    tds: doc.querySelector<HTMLElement>('[data-receipt-tds]'),
    tdsLabel: doc.querySelector<HTMLElement>('[data-receipt-tds-label]'),
    draftStatus: doc.querySelector<HTMLElement>('[data-receipt-draft-status]'),
    notice: doc.querySelector<HTMLElement>('[data-receipt-form-notice]'),
    customerNew: doc.querySelector<HTMLButtonElement>('[data-receipt-customer-new]'),
    customerPanel: doc.querySelector<HTMLElement>('[data-receipt-customer-panel]'),
    customerName: doc.querySelector<HTMLInputElement>('[data-receipt-customer-name]'),
    customerPhone: doc.querySelector<HTMLInputElement>('[data-receipt-customer-phone]'),
    customerSave: doc.querySelector<HTMLButtonElement>('[data-receipt-customer-save]'),
    customerCancel: doc.querySelector<HTMLButtonElement>('[data-receipt-customer-cancel]'),
    customerError: doc.querySelector<HTMLElement>('[data-receipt-customer-error]'),
    propertyNew: doc.querySelector<HTMLButtonElement>('[data-receipt-property-new]'),
    propertyPanel: doc.querySelector<HTMLElement>('[data-receipt-property-panel]'),
    propertyName: doc.querySelector<HTMLInputElement>('[data-receipt-property-name]'),
    propertyType: doc.querySelector<HTMLSelectElement>('[data-receipt-property-type]'),
    propertySave: doc.querySelector<HTMLButtonElement>('[data-receipt-property-save]'),
    propertyCancel: doc.querySelector<HTMLButtonElement>('[data-receipt-property-cancel]'),
    propertyError: doc.querySelector<HTMLElement>('[data-receipt-property-error]'),
  }

  const required: Array<[keyof FormElements, unknown]> = [
    ['panel', elements.panel],
    ['title', elements.title],
    ['form', elements.form],
    ['save', elements.save],
    ['cancel', elements.cancel],
    ['category', elements.category],
    ['customer', elements.customer],
    ['property', elements.property],
    ['date', elements.date],
    ['amount', elements.amount],
    ['paymentMethod', elements.paymentMethod],
    ['status', elements.status],
    ['details', elements.details],
    ['items', elements.items],
    ['addItem', elements.addItem],
  ]

  for (const [name, value] of required) {
    if (!value) {
      throw new Error(`Receipt form markup is incomplete: ${String(name)}.`)
    }
  }

  return elements
}

export function createReceiptForm(
  doc: Document,
  deps: ReceiptFormDeps,
): ReceiptFormController {
  const view = doc.defaultView
  const elements = queryElements(doc)

  let editingId: string | null = null
  let dirty = false
  let draftTimer: ReturnType<typeof setTimeout> | undefined
  let submitting = false
  let open = false
  let customers: Customer[] = []
  let properties: Property[] = []
  let paymentTouched = false
  let activeCategory = elements.category.value
  const detailCache: Record<string, Record<string, string>> = {}
  let taxConfig: CountryTaxConfig = DEFAULT_TAX_CONFIG
  let selectedTaxRuleId = ''
  let taxRateTouched = false
  let accountOptions: AccountOption[] = []

  function syncAccountEditButton() {
    if (elements.accountEdit) {
      elements.accountEdit.disabled = !findAccountOptionByName(accountOptions, elements.account?.value || '')
    }
  }

  function handleAccountEditor(edit: boolean) {
    const selected = edit && elements.account ? findAccountOptionByName(accountOptions, elements.account.value) : null
    if (edit && !selected) return
    openAccountEditor({
      accountId: selected?.id ?? null,
      onSaved: (account) => {
        void refreshAccountOptions(true).then(() => {
          populateAccountSelect(elements.account, accountOptions, { selected: account.name, allowCustom: true })
          syncAccountEditButton()
          markDirty()
        })
      },
    })
  }

  async function refreshAccountOptions(force = false) {
    try {
      accountOptions = await listAccountOptions(force)
    } catch {
      if (!accountOptions.length) {
        accountOptions = [{ id: 'cash', name: 'Cash', accountType: 'cash', currentBalancePaise: 0 }]
      }
    }
    populateAccountSelect(elements.account, accountOptions, { selected: elements.account?.value || 'Cash', allowCustom: true })
    syncAccountEditButton()
  }

  function selectedPropertyType(values: ReceiptFormValues): string | null {
    const property = properties.find((entry) => entry.id === values.propertyId)

    return property?.propertyType ?? null
  }

  function taxContext(values: ReceiptFormValues) {
    return {
      propertyType: selectedPropertyType(values),
    }
  }

  function applicableTaxRules(values: ReceiptFormValues): TaxRule[] {
    if (!taxConfig.taxEnabled) {
      return []
    }

    return taxConfig.rules.filter((rule) =>
      isTaxRuleApplicable(rule, {
        grossPaise: 0,
        category: values.receiptType.trim(),
        direction: values.direction.trim() || 'received',
        date: values.receiptDate.trim(),
        propertyType: selectedPropertyType(values),
      }),
    )
  }

  function taxDetails(): Record<string, string> {
    const details: Record<string, string> = {}

    if (selectedTaxRuleId !== '') {
      details.taxRuleId = selectedTaxRuleId
    }

    const rate = elements.taxRate?.value.trim() ?? ''

    if (rate !== '') {
      details.taxRate = rate
    }

    return details
  }

  function renderTaxControls(values: ReceiptFormValues) {
    if (!elements.taxSection || !elements.taxRule || !elements.taxRate) {
      return
    }

    const rules = applicableTaxRules(values)
    elements.taxSection.hidden = rules.length === 0

    if (rules.length === 0) {
      selectedTaxRuleId = ''
      return
    }

    if (elements.taxRateLabel) {
      elements.taxRateLabel.textContent = taxConfig.terminology.rateLabel
    }

    const desired =
      selectedTaxRuleId ||
      values.details.taxRuleId?.trim() ||
      taxConfig.defaultRuleId ||
      rules[0]?.id ||
      ''

    elements.taxRule.replaceChildren()

    const none = doc.createElement('option')
    none.value = ''
    none.textContent = 'No withholding tax'
    elements.taxRule.append(none)

    for (const rule of rules) {
      const option = doc.createElement('option')
      option.value = rule.id
      option.textContent =
        rule.version > 1 ? `${rule.name} (v${rule.version})` : rule.name
      elements.taxRule.append(option)
    }

    selectedTaxRuleId = rules.some((rule) => rule.id === desired)
      ? desired
      : (rules[0]?.id ?? '')
    elements.taxRule.value = selectedTaxRuleId

    const rule = rules.find((entry) => entry.id === selectedTaxRuleId) ?? null

    if (!taxRateTouched) {
      const storedRate =
        values.details.taxRate !== undefined
          ? values.details.taxRate
          : values.details.tdsRate
      const parsed = parseTaxRate(storedRate)
      const fallback =
        rule?.calculation.ratePercent !== null &&
        rule?.calculation.ratePercent !== undefined
          ? formatTaxRate(rule.calculation.ratePercent)
          : ''

      elements.taxRate.value =
        parsed !== null && Number.isFinite(parsed)
          ? String(parsed)
          : fallback
    }

    elements.taxRate.disabled = rule?.calculation.method !== 'percentage'

    if (elements.taxHint) {
      const rate = parseTaxRate(elements.taxRate.value)
      const manualHint =
        rule?.manualOverrideAllowed === true
          ? ' You can override the rate for this transaction.'
          : ''
      const thresholdHint =
        rule && rule.thresholdPaise > 0
          ? ` Applies when the base exceeds ${formatCurrency(rule.thresholdPaise)}.`
          : ''
      const rateHint =
        rule?.calculation.method === 'percentage' &&
        rule.calculation.ratePercent !== null
          ? ` Default rate ${formatTaxRate(rule.calculation.ratePercent)}%.`
          : ''
      const manualRate =
        rate !== null && Number.isFinite(rate)
          ? ` Manual rate ${formatTaxRate(rate)}%.`
          : ''

      elements.taxHint.textContent = rule
        ? `${rule.name}${rule.sectionReference ? ` · ${taxConfig.terminology.sectionLabel} ${rule.sectionReference}` : ''}.${rateHint}${thresholdHint}${manualHint}${manualRate}`.trim()
        : ''
    }
  }

  async function refreshTaxConfig() {
    if (!deps.loadTaxConfig) {
      return
    }

    try {
      taxConfig = await deps.loadTaxConfig()
      renderTaxControls(readValues())
      updateTotals()
    } catch {
      return
    }
  }

  function setNotice(message: string) {
    if (elements.notice) {
      elements.notice.textContent = message
      elements.notice.hidden = message === ''
    }
  }

  function setDraftStatus(message: string) {
    if (elements.draftStatus) {
      elements.draftStatus.textContent = message
      elements.draftStatus.hidden = message === ''
    }
  }

  function populateSelect(
    select: HTMLSelectElement,
    options: Array<{ value: string; label: string }>,
    placeholder: string,
    selected?: string,
  ) {
    const desired = selected ?? select.value
    select.replaceChildren()

    const empty = doc.createElement('option')
    empty.value = ''
    empty.textContent = placeholder
    select.append(empty)

    for (const option of options) {
      const element = doc.createElement('option')
      element.value = option.value
      element.textContent = option.label
      select.append(element)
    }

    if (desired && options.some((option) => option.value === desired)) {
      select.value = desired
    } else {
      select.value = ''
    }
  }

  async function refreshOptions(): Promise<void> {
    const [customerResult, propertyResult] = await Promise.all([
      deps.loadCustomers
        ? deps.loadCustomers({ limit: 200, offset: 0 })
        : Promise.resolve({ items: [], total: 0, limit: 0, offset: 0 }),
      deps.loadProperties
        ? deps.loadProperties({ limit: 200, offset: 0 })
        : Promise.resolve({ items: [], total: 0, limit: 0, offset: 0 }),
    ])

    customers = customerResult.items
    properties = propertyResult.items

    populateSelect(
      elements.customer,
      customers.map((customer) => ({
        value: customer.id,
        label: customer.phone
          ? `${customer.fullName} · ${customer.phone}`
          : customer.fullName,
      })),
      'No customer',
    )
    populateSelect(
      elements.property,
      properties.map((property) => ({
        value: property.id,
        label: `${property.name} (${formatLabel(property.propertyType)})`,
      })),
      'No property',
    )
  }

  function cacheVisibleDetails() {
    if (activeCategory === '') {
      return
    }

    detailCache[activeCategory] = {
      ...(detailCache[activeCategory] ?? {}),
      ...readDetails(),
    }
  }

  function renderCategoryFields(details?: Record<string, string>) {
    elements.details.replaceChildren()
    activeCategory = elements.category.value
    const category = findCategory(activeCategory)
    const cachedDetails = details ?? detailCache[activeCategory] ?? {}

    if (!category || category.fields.length === 0) {
      const empty = doc.createElement('p')
      empty.className = 'field-hint'
      empty.textContent = category
        ? 'No extra fields are needed for this category.'
        : 'Choose a category to see its fields.'
      elements.details.append(empty)
      return
    }

    for (const field of category.fields) {
      const label = doc.createElement('label')
      label.className = field.type === 'textarea' ? 'field span-2' : 'field'

      const labelText = doc.createElement('span')
      labelText.className = 'field-label'
      labelText.textContent = field.required ? `${field.label} *` : field.label

      let input: HTMLInputElement | HTMLTextAreaElement

      if (field.type === 'textarea') {
        input = doc.createElement('textarea')
        input.className = 'input input-textarea'
      } else {
        const inputElement = doc.createElement('input')
        inputElement.className = 'input'
        inputElement.type = field.type
        input = inputElement
      }

      input.dataset.receiptDetail = field.key
      input.value = cachedDetails[field.key] ?? ''

      if (field.placeholder) {
        input.placeholder = field.placeholder
      }

      if (field.maxLength) {
        input.maxLength = field.maxLength
      }

      const error = doc.createElement('span')
      error.className = 'field-error'
      error.dataset.receiptDetailError = field.key
      error.hidden = true

      input.addEventListener('input', () => {
        markDirty()
        updateTotals()
      })
      input.addEventListener('change', () => {
        markDirty()
        updateTotals()
      })

      label.append(labelText, input, error)
      elements.details.append(label)
    }
  }

  function createItemRow(item?: ReceiptItemFormValue): HTMLElement {
    const row = doc.createElement('div')
    row.className = 'line-item-row'
    row.dataset.receiptItem = ''

    const fields: Array<[keyof ReceiptItemFormValue, string, string, string]> = [
      ['description', 'Description', 'text', 'Item description'],
      ['quantity', 'Qty', 'number', '1'],
      ['rate', 'Rate', 'number', '0.00'],
      ['discount', 'Discount', 'number', '0.00'],
    ]

    for (const [key, labelText, type, placeholder] of fields) {
      const label = doc.createElement('label')
      label.className = key === 'description' ? 'field field-grow' : 'field field-compact'

      const labelSpan = doc.createElement('span')
      labelSpan.className = 'field-label'
      labelSpan.textContent = labelText

      const input = doc.createElement('input')
      input.className = 'input'
      input.type = type
      input.placeholder = placeholder
      input.value = item?.[key] ?? ''
      input.dataset.receiptItemField = key

      if (type === 'number') {
        input.step = key === 'quantity' ? '0.001' : '0.01'
        input.min = '0'
      }

      input.addEventListener('input', () => {
        markDirty()
        updateTotals()
      })

      label.append(labelSpan, input)
      row.append(label)
    }

    const actions = doc.createElement('div')
    actions.className = 'line-item-actions'

    const up = doc.createElement('button')
    up.type = 'button'
    up.className = 'button button-small button-secondary'
    up.textContent = '↑'
    up.setAttribute('aria-label', 'Move item up')
    up.addEventListener('click', () => {
      const previous = row.previousElementSibling

      if (previous) {
        elements.items.insertBefore(row, previous)
        markDirty()
        updateTotals()
      }
    })

    const down = doc.createElement('button')
    down.type = 'button'
    down.className = 'button button-small button-secondary'
    down.textContent = '↓'
    down.setAttribute('aria-label', 'Move item down')
    down.addEventListener('click', () => {
      const next = row.nextElementSibling

      if (next) {
        elements.items.insertBefore(next, row)
        markDirty()
        updateTotals()
      }
    })

    const remove = doc.createElement('button')
    remove.type = 'button'
    remove.className = 'button button-small button-secondary'
    remove.textContent = 'Remove'
    remove.addEventListener('click', () => {
      row.remove()
      markDirty()
      updateTotals()
    })

    actions.append(up, down, remove)
    row.append(actions)

    return row
  }

  function renderItems(items: ReceiptItemFormValue[] = []) {
    elements.items.replaceChildren()

    for (const item of items) {
      elements.items.append(createItemRow(item))
    }
  }

  function readItems(): ReceiptItemFormValue[] {
    const items: ReceiptItemFormValue[] = []

    for (const row of elements.items.querySelectorAll<HTMLElement>('[data-receipt-item]')) {
      const value = (field: keyof ReceiptItemFormValue): string =>
        row.querySelector<HTMLInputElement>(`[data-receipt-item-field="${field}"]`)?.value ?? ''

      items.push({
        description: value('description'),
        quantity: value('quantity'),
        rate: value('rate'),
        discount: value('discount'),
      })
    }

    return items
  }

  function readDetails(): Record<string, string> {
    const details: Record<string, string> = {}

    for (const element of elements.details.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      '[data-receipt-detail]',
    )) {
      const key = element.dataset.receiptDetail

      if (key) {
        details[key] = element.value
      }
    }

    return details
  }

  function currentTotal(): number {
    const values = readValues()
    return computeFormTotals(values, taxConfig, taxContext(values)).netPaise
  }

  function updateDirectionLabels(direction: ReceiptDirection) {
    if (elements.documentHint) {
      elements.documentHint.textContent = `The ${RECEIPT_DOCUMENT_LABELS[direction].toLowerCase()} number is assigned automatically when you save.`
    }

    const partyLabel = categoryPartyLabel(
      findCategory(elements.category.value),
      direction,
    )

    for (const label of elements.contactLabels) {
      label.textContent = partyLabel
    }
  }

  function updateTotals() {
    let values = readValues()
    renderTaxControls(values)
    values = readValues()
    const direction: ReceiptDirection = values.direction === 'paid' ? 'paid' : 'received'
    const totals = computeFormTotals(values, taxConfig, taxContext(values))
    const category = findCategory(values.receiptType)
    const tax = totals.tax?.applies === true ? totals.tax : null
    const tdsActive = tax !== null
    const multiplyMode = totals.billingMode === 'multiply'
    const billingActive = multiplyMode && totals.billingMonths > 1
    const billingPeriodValue = isBillingPeriod(values.billingPeriod)
      ? values.billingPeriod
      : DEFAULT_BILLING_PERIOD

    updateDirectionLabels(direction)

    if (totals.usesItems) {
      elements.amount.value = (totals.grossPaise / 100).toFixed(2)
      elements.amount.readOnly = true
    } else {
      elements.amount.readOnly = false
    }

    const computed = totals.usesItems
      ? values.items.filter(hasItemContent).reduce(
          (accumulator, item) => {
            const quantity = Number(item.quantity) || 0
            const rate = parsePositiveAmount(item.rate) || 0
            const discount = parsePositiveAmount(item.discount) || 0
            accumulator.subtotal += Math.round(quantity * rate)
            accumulator.discount += discount
            return accumulator
          },
          { subtotal: 0, discount: 0 },
        )
      : { subtotal: totals.grossPaise, discount: 0 }

    if (elements.subtotal) {
      elements.subtotal.textContent = formatCurrency(computed.subtotal)
    }

    if (elements.discount) {
      elements.discount.textContent = formatCurrency(computed.discount)
    }

    if (elements.total) {
      elements.total.textContent = formatCurrency(totals.netPaise)
    }

    if (elements.words) {
      elements.words.textContent = amountInWords(totals.netPaise)
    }

    if (elements.subtotalRow) {
      elements.subtotalRow.hidden = tdsActive || multiplyMode
    }

    if (elements.discountRow) {
      elements.discountRow.hidden = tdsActive || multiplyMode
    }

    if (elements.grossRow) {
      elements.grossRow.hidden = !(multiplyMode && (billingActive || tdsActive))
    }

    if (elements.gross) {
      elements.gross.textContent = formatCurrency(totals.monthlyPaise)
    }

    if (elements.totalRentRow) {
      elements.totalRentRow.hidden = !billingActive
    }

    if (elements.totalRent) {
      elements.totalRent.textContent = formatCurrency(totals.grossPaise)
    }

    if (elements.tdsRow) {
      elements.tdsRow.hidden = !tdsActive
    }

    if (elements.tds) {
      elements.tds.textContent = formatCurrency(tax?.taxPaise ?? totals.tdsPaise)
    }

    if (elements.tdsLabel) {
      if (tax) {
        const amountLabel =
          tax.terminology.amountLabel || `${tax.taxName} deducted`
        elements.tdsLabel.textContent =
          tax.ratePercent !== null
            ? `${amountLabel} @ ${formatTaxRate(tax.ratePercent)}%`
            : amountLabel
      } else {
        elements.tdsLabel.textContent =
          taxConfig.terminology.amountLabel || 'Tax deducted'
      }
    }

    if (elements.totalLabel) {
      elements.totalLabel.textContent = tdsActive
        ? tax?.terminology.netLabel || 'Net payable'
        : billingActive
          ? 'Total rent'
          : 'Total'
    }

    if (elements.amountLabel) {
      elements.amountLabel.textContent = multiplyMode
        ? 'Monthly rent'
        : categoryAmountLabel(category, direction)
    }

    if (elements.propertyField) {
      elements.propertyField.hidden = !category?.property
    }

    if (elements.paymentPeriodField) {
      elements.paymentPeriodField.hidden = !category?.paymentPeriod
    }

    if (elements.billingField) {
      elements.billingField.hidden = totals.billingMode === 'none'
    }

    if (elements.customMonthsField) {
      elements.customMonthsField.hidden =
        totals.billingMode === 'none' || billingPeriodValue !== 'custom'
    }

    const initialPaymentEditable =
      !editingId &&
      values.status !== 'draft' &&
      values.status !== 'cancelled'

    if (elements.initialPayment) {
      elements.initialPayment.hidden = !initialPaymentEditable
    }

    if (elements.paidNow && initialPaymentEditable && !paymentTouched) {
      elements.paidNow.value =
        totals.netPaise > 0 ? (totals.netPaise / 100).toFixed(2) : ''
    }
  }

  function markDirty() {
    dirty = true
    scheduleDraft()
  }

  function scheduleDraft() {
    if (editingId || !open) {
      return
    }

    if (draftTimer !== undefined) {
      clearTimeout(draftTimer)
    }

    draftTimer = setTimeout(() => {
      draftTimer = undefined
      saveReceiptDraft(readValues())
      setDraftStatus('Draft saved automatically.')
    }, DRAFT_DELAY_MS)
  }

  function statusOptions(status?: ReceiptStatus) {
    const statuses = status ? nextStatuses(status) : (['draft', 'issued', 'paid'] as ReceiptStatus[])
    elements.status.replaceChildren()

    for (const value of statuses) {
      const option = doc.createElement('option')
      option.value = value
      option.textContent = RECEIPT_STATUS_LABELS[value]
      elements.status.append(option)
    }

    elements.status.value = status ?? 'issued'
  }

  function updateReferenceLabel() {
    if (!elements.referenceLabel) {
      return
    }

    elements.referenceLabel.textContent = categoryReferenceLabel(
      findCategory(elements.category.value),
      elements.paymentMethod.value,
    )
  }

  function resetForm() {
    if (draftTimer !== undefined) {
      clearTimeout(draftTimer)
      draftTimer = undefined
    }

    editingId = null
    dirty = false
    paymentTouched = false
    selectedTaxRuleId = taxConfig.defaultRuleId ?? ''
    taxRateTouched = false

    for (const category of Object.keys(detailCache)) {
      delete detailCache[category]
    }

    setFormValues(doc, 'receipt', {
      receiptType: 'rent',
      direction: 'received',
      customerId: '',
      propertyId: '',
      receiptDate: formatDateInput(new Date()),
      paymentPeriod: '',
      paymentMethod: getAppPreferences().defaultPaymentMethod,
      paidNow: '',
      account: accountOptions.find((a) => a.name.toLowerCase() === 'cash')?.name || accountOptions[0]?.name || 'Cash',
      referenceNumber: '',
      description: '',
      notes: '',
      status: 'issued',
      amount: '',
      billingPeriod: DEFAULT_BILLING_PERIOD,
      customBillingMonths: '',
    })
    statusOptions()
    renderCategoryFields()
    renderItems()
    updateReferenceLabel()
    clearFormErrors(doc, 'receipt')
    updateTotals()
    elements.save.disabled = false
    elements.customerPanel && (elements.customerPanel.hidden = true)
    elements.propertyPanel && (elements.propertyPanel.hidden = true)
  }

  function applyValues(values: Partial<ReceiptFormValues>) {
    setFormValues(doc, 'receipt', {
      receiptType: values.receiptType ?? 'rent',
      direction: values.direction ?? 'received',
      customerId: values.customerId ?? '',
      propertyId: values.propertyId ?? '',
      receiptDate: values.receiptDate ?? formatDateInput(new Date()),
      paymentPeriod: values.paymentPeriod ?? '',
      paymentMethod: values.paymentMethod ?? getAppPreferences().defaultPaymentMethod,
      paidNow: values.paidNow ?? '',
      account: values.account ?? (accountOptions.find((a) => a.name.toLowerCase() === 'cash')?.name || accountOptions[0]?.name || 'Cash'),
      referenceNumber: values.referenceNumber ?? '',
      description: values.description ?? '',
      notes: values.notes ?? '',
      status: values.status ?? 'issued',
      amount: values.amount ?? '',
      billingPeriod: values.billingPeriod ?? DEFAULT_BILLING_PERIOD,
      customBillingMonths: values.customBillingMonths ?? '',
    })

    if (values.receiptType) {
      elements.category.value = values.receiptType
    }

    detailCache[elements.category.value] = { ...(values.details ?? {}) }
    selectedTaxRuleId = values.details?.taxRuleId?.trim() ?? ''
    taxRateTouched =
      (values.details?.taxRate ?? values.details?.tdsRate ?? '').trim() !== ''
    renderCategoryFields(detailCache[elements.category.value])
    renderItems(values.items)
    updateReferenceLabel()
    updateTotals()

    if (values.customerId) {
      elements.customer.value = values.customerId
    }

    if (values.propertyId) {
      elements.property.value = values.propertyId
    }
  }

  function openAdd(prefill: PrefillValues = {}, notice = '') {
    open = true
    void refreshTaxConfig()
    resetForm()
    void refreshAccountOptions().then(() => {
      if (elements.account && (!elements.account.value || elements.account.value.toLowerCase() === 'cash')) {
        populateAccountSelect(elements.account, accountOptions, { selected: elements.account.value || 'Cash', allowCustom: true })
        syncAccountEditButton()
      }
    })
    elements.panel.hidden = false
    elements.title.textContent = 'New transaction'
    elements.save.textContent = 'Save transaction'
    setNotice(notice)

    if (prefill.receiptType) {
      elements.category.value = prefill.receiptType
      renderCategoryFields()
    }

    if (prefill.customerId) {
      elements.customer.value = prefill.customerId
    }

    if (prefill.propertyId) {
      elements.property.value = prefill.propertyId
    }

    statusOptions(prefill.status)

    const draft = notice === '' ? loadReceiptDraft() : null

    if (draft) {
      applyValues(draft.values)
      setDraftStatus(`Recovered a draft saved ${formatDate(draft.savedAt)}.`)
      setNotice('A saved draft was restored. Review it before saving.')
    } else {
      setDraftStatus('')
    }

    dirty = false
    focusFirstField(doc, 'receiptType', 'receipt')
  }

  function receiptFormAmount(receipt: Receipt): string {
    const details = Object.fromEntries(
      receipt.details.map((detail) => [detail.fieldKey, detail.fieldValue]),
    )
    const monthly = Number(details.monthlyRent)

    if (Number.isFinite(monthly) && monthly > 0) {
      return monthly.toFixed(2)
    }

    const gross = Number(details.grossRent)

    if (Number.isFinite(gross) && gross > 0) {
      return gross.toFixed(2)
    }

    const tds = Number(details.tdsAmount)

    if (Number.isFinite(tds) && tds > 0) {
      return ((receipt.amountPaise + Math.round(tds * 100)) / 100).toFixed(2)
    }

    return (receipt.amountPaise / 100).toFixed(2)
  }

  function receiptBillingValues(receipt: Receipt): {
    billingPeriod: string
    customBillingMonths: string
  } {
    const details = Object.fromEntries(
      receipt.details.map((detail) => [detail.fieldKey, detail.fieldValue]),
    )
    const storedPeriod = details.billingPeriod ?? ''
    const period = isBillingPeriod(storedPeriod)
      ? storedPeriod
      : DEFAULT_BILLING_PERIOD

    return {
      billingPeriod: period,
      customBillingMonths:
        period === 'custom' ? (details.billingMonths ?? '') : '',
    }
  }

  function openEdit(receipt: Receipt) {
    open = true
    void refreshTaxConfig()
    void refreshAccountOptions().then(() => {
      const current = elements.account?.value
      if (current) populateAccountSelect(elements.account, accountOptions, { selected: current, allowCustom: true })
      syncAccountEditButton()
    })
    resetForm()
    editingId = receipt.id
    paymentTouched = true
    elements.panel.hidden = false
    elements.title.textContent = `Edit ${receipt.receiptNumber}`
    elements.save.textContent = 'Save changes'
    setNotice('The transaction number stays the same when you edit.')
    setDraftStatus('')
    statusOptions(receipt.status)
    applyValues({
      receiptType: receipt.receiptType,
      direction: receipt.direction,
      customerId: receipt.customerId ?? '',
      propertyId: receipt.propertyId ?? '',
      receiptDate: receipt.receiptDate,
      paymentPeriod: receipt.paymentPeriod ?? '',
      paymentMethod: receipt.paymentMethod,
      referenceNumber: receipt.referenceNumber ?? '',
      description: receipt.description ?? '',
      notes: receipt.notes ?? '',
      status: receipt.status,
      amount: receiptFormAmount(receipt),
      ...receiptBillingValues(receipt),
      details: Object.fromEntries(
        receipt.details.map((detail) => [detail.fieldKey, detail.fieldValue]),
      ),
      items: receipt.items.map((item) => ({
        description: item.description,
        quantity: String(item.quantity),
        rate: (item.ratePaise / 100).toFixed(2),
        discount: (item.discountPaise / 100).toFixed(2),
      })),
    })
    elements.customer.value = receipt.customerId ?? ''
    elements.property.value = receipt.propertyId ?? ''
    dirty = false
    focusFirstField(doc, 'receiptType', 'receipt')
  }

  function openDuplicate(receipt: Receipt) {
    openAdd(
      {
        receiptType: receipt.receiptType,
        customerId: receipt.customerId ?? '',
        propertyId: receipt.propertyId ?? '',
        status: 'draft',
      },
      `Duplicated from ${receipt.receiptNumber}. Saving creates a new transaction number.`,
    )
    applyValues({
      receiptType: receipt.receiptType,
      direction: receipt.direction,
      customerId: receipt.customerId ?? '',
      propertyId: receipt.propertyId ?? '',
      receiptDate: formatDateInput(new Date()),
      paymentPeriod: receipt.paymentPeriod ?? '',
      paymentMethod: receipt.paymentMethod,
      referenceNumber: receipt.referenceNumber ?? '',
      description: receipt.description ?? '',
      notes: receipt.notes ?? '',
      status: 'draft',
      amount: receiptFormAmount(receipt),
      ...receiptBillingValues(receipt),
      details: Object.fromEntries(
        receipt.details.map((detail) => [detail.fieldKey, detail.fieldValue]),
      ),
      items: receipt.items.map((item) => ({
        description: item.description,
        quantity: String(item.quantity),
        rate: (item.ratePaise / 100).toFixed(2),
        discount: (item.discountPaise / 100).toFixed(2),
      })),
    })
    elements.status.value = 'draft'
    dirty = true
  }

  function readValues(): ReceiptFormValues {
    const values = readFormValues(doc, 'receipt')

    return {
      receiptType: values.receiptType ?? '',
      direction: values.direction ?? 'received',
      customerId: values.customerId ?? '',
      propertyId: values.propertyId ?? '',
      receiptDate: values.receiptDate ?? '',
      paymentPeriod: values.paymentPeriod ?? '',
      paymentMethod: values.paymentMethod ?? '',
      paidNow: values.paidNow ?? '',
      account: values.account ?? 'cash',
      referenceNumber: values.referenceNumber ?? '',
      description: values.description ?? '',
      notes: values.notes ?? '',
      status: values.status ?? '',
      amount: values.amount ?? '',
      billingPeriod: values.billingPeriod ?? '',
      customBillingMonths: values.customBillingMonths ?? '',
      details: {
        ...(detailCache[activeCategory] ?? {}),
        ...readDetails(),
        ...taxDetails(),
      },
      items: readItems(),
    }
  }

  function handleSubmit(event?: Event) {
    event?.preventDefault()

    if (submitting) {
      return
    }

    const values = readValues()
    const total = currentTotal()
    const context = taxContext(values)
    const errors = validateReceiptForm(values, total, taxConfig, context)

    if (Object.keys(errors).length > 0) {
      showFormErrors(doc, 'receipt', errors)

      for (const [key, message] of Object.entries(errors)) {
        if (key.startsWith('detail.')) {
          const field = key.slice('detail.'.length)
          const element = elements.details.querySelector<HTMLElement>(
            `[data-receipt-detail-error="${field}"]`,
          )

          if (element) {
            element.textContent = message
            element.hidden = false
          }

          if (field === 'tdsRate' && elements.taxError) {
            elements.taxError.textContent = message
            elements.taxError.hidden = false
          }
        }
      }

      focusFirstField(doc, Object.keys(errors)[0] ?? 'receiptType', 'receipt')
      return
    }

    submitting = true
    elements.save.disabled = true
    clearFormErrors(doc, 'receipt')
    const input = buildReceiptInput(values, total, taxConfig, context)

    void (async () => {
      try {
        if (editingId) {
          const updated = await deps.onUpdate?.(editingId, input)

          if (!updated) {
            throw new Error('The transaction could not be saved.')
          }

          deps.onSaved?.(`Transaction ${updated.receiptNumber} updated.`)
        } else {
          const created = await deps.onCreate?.(input)

          if (!created) {
            throw new Error('The transaction could not be saved.')
          }

          deps.onSaved?.(`Transaction ${created.receiptNumber} created.`)
        }

        clearReceiptDraft()
        dirty = false
        open = false
        editingId = null
        elements.panel.hidden = true
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'The transaction could not be saved.'
        showFormError(doc, 'receipt', message)
      } finally {
        submitting = false
        elements.save.disabled = false
      }
    })()
  }

  function handleCancel() {
    if (dirty && !globalThis.confirm('Discard the unsaved transaction?')) {
      return
    }

    dirty = false
    open = false
    editingId = null
    elements.panel.hidden = true
    deps.onCancel?.()
  }

  function handleCategoryChange() {
    cacheVisibleDetails()
    const category = findCategory(elements.category.value)

    if (!category?.property) {
      elements.property.value = ''
    }

    if (!category?.paymentPeriod && elements.paymentPeriod) {
      elements.paymentPeriod.value = ''
    }

    renderCategoryFields()
    updateReferenceLabel()
    markDirty()
    updateTotals()
  }

  function handleFieldChange() {
    markDirty()
    updateReferenceLabel()
    updateTotals()
  }

  function handleBeforeUnload(event: BeforeUnloadEvent) {
    if (!dirty || !open) {
      return
    }

    event.preventDefault()
    event.returnValue = ''
  }

  async function saveInlineCustomer() {
    const name = elements.customerName?.value.trim() ?? ''
    const phone = elements.customerPhone?.value.trim() ?? ''

    if (!name) {
      if (elements.customerError) {
        elements.customerError.textContent = 'Customer name is required.'
        elements.customerError.hidden = false
      }
      return
    }

    if (!deps.createCustomer) {
      if (elements.customerError) {
        elements.customerError.textContent = 'Customer creation is unavailable.'
        elements.customerError.hidden = false
      }
      return
    }

    try {
      const customer = await deps.createCustomer({ fullName: name, phone })
      await refreshOptions()
      elements.customer.value = customer.id

      if (elements.customerPanel) {
        elements.customerPanel.hidden = true
      }

      if (elements.customerError) {
        elements.customerError.hidden = true
      }

      markDirty()
    } catch (error) {
      if (elements.customerError) {
        elements.customerError.textContent =
          error instanceof Error ? error.message : 'The customer could not be created.'
        elements.customerError.hidden = false
      }
    }
  }

  async function saveInlineProperty() {
    const name = elements.propertyName?.value.trim() ?? ''
    const propertyType = elements.propertyType?.value ?? 'house'

    if (!name) {
      if (elements.propertyError) {
        elements.propertyError.textContent = 'Property name is required.'
        elements.propertyError.hidden = false
      }
      return
    }

    if (!deps.createProperty) {
      if (elements.propertyError) {
        elements.propertyError.textContent = 'Property creation is unavailable.'
        elements.propertyError.hidden = false
      }
      return
    }

    try {
      const property = await deps.createProperty({
        name,
        propertyType: propertyType as Property['propertyType'],
      })
      await refreshOptions()
      elements.property.value = property.id

      if (elements.propertyPanel) {
        elements.propertyPanel.hidden = true
      }

      if (elements.propertyError) {
        elements.propertyError.hidden = true
      }

      markDirty()
    } catch (error) {
      if (elements.propertyError) {
        elements.propertyError.textContent =
          error instanceof Error ? error.message : 'The property could not be created.'
        elements.propertyError.hidden = false
      }
    }
  }

  elements.category.addEventListener('change', handleCategoryChange)

  for (const element of elements.form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    '[data-receipt-input]',
  )) {
    element.addEventListener('input', handleFieldChange)
    element.addEventListener('change', handleFieldChange)
  }

  elements.account?.addEventListener('change', syncAccountEditButton)
  elements.accountNew?.addEventListener('click', () => { handleAccountEditor(false) })
  elements.accountEdit?.addEventListener('click', () => { handleAccountEditor(true) })

  elements.amount.addEventListener('input', updateTotals)
  elements.taxRule?.addEventListener('change', () => {
    selectedTaxRuleId = elements.taxRule?.value ?? ''
    taxRateTouched = false
    if (elements.taxError) {
      elements.taxError.hidden = true
      elements.taxError.textContent = ''
    }
    markDirty()
    updateTotals()
  })
  elements.taxRate?.addEventListener('input', () => {
    taxRateTouched = true
    if (elements.taxError) {
      elements.taxError.hidden = true
      elements.taxError.textContent = ''
    }
    markDirty()
    updateTotals()
  })
  elements.paidNow?.addEventListener('input', () => {
    paymentTouched = true
  })
  elements.addItem.addEventListener('click', () => {
    elements.items.append(createItemRow())
    markDirty()
    updateTotals()
    const rows = elements.items.querySelectorAll<HTMLElement>('[data-receipt-item]')
    const last = rows[rows.length - 1]
    last?.querySelector<HTMLInputElement>('[data-receipt-item-field="description"]')?.focus()
  })
  elements.form.addEventListener('submit', handleSubmit)
  elements.cancel.addEventListener('click', handleCancel)
  elements.customerNew?.addEventListener('click', () => {
    if (elements.customerPanel) {
      elements.customerPanel.hidden = false
      focusElement(elements.customerName)
    }
  })
  elements.customerCancel?.addEventListener('click', () => {
    if (elements.customerPanel) {
      elements.customerPanel.hidden = true
    }
  })
  elements.customerSave?.addEventListener('click', () => void saveInlineCustomer())
  elements.propertyNew?.addEventListener('click', () => {
    if (elements.propertyPanel) {
      elements.propertyPanel.hidden = false
      focusElement(elements.propertyName)
    }
  })
  elements.propertyCancel?.addEventListener('click', () => {
    if (elements.propertyPanel) {
      elements.propertyPanel.hidden = true
    }
  })
  elements.propertySave?.addEventListener('click', () => void saveInlineProperty())

  function handleDataChanged() {
    void refreshTaxConfig()
    void refreshAccountOptions(true)
  }

  view?.addEventListener('beforeunload', handleBeforeUnload)
  view?.addEventListener('paynote:data-changed', handleDataChanged)
  view?.addEventListener(ACCOUNTS_CHANGED_EVENT, handleDataChanged)

  renderCategoryFields()
  statusOptions()
  updateReferenceLabel()

  return {
    openAdd,
    openEdit,
    openDuplicate,
    getEditingId: () => editingId,
    isOpen: () => open,
    readValues,
    totalPaise: currentTotal,
    refreshOptions,
    reset: resetForm,
    destroy() {
      if (draftTimer !== undefined) {
        clearTimeout(draftTimer)
      }

      view?.removeEventListener('beforeunload', handleBeforeUnload)
      view?.removeEventListener('paynote:data-changed', handleDataChanged)
      view?.removeEventListener(ACCOUNTS_CHANGED_EVENT, handleDataChanged)
    },
  }
}

function formatDateInput(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
