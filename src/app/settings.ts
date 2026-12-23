import { databaseConfigFor } from '../db/constants.ts'
import {
  getActiveProfile,
  isDbProfile,
  type DbProfile,
} from '../db/profile.ts'
import {
  DEFAULT_SETTINGS,
  SIGNATURE_MAX_LENGTH,
  formValuesToSettings,
  settingsToFormValues,
  validateSettings,
  type SettingsFormValues,
} from '../domain/settings.ts'
import {
  COUNTRY_PRESETS,
  DEFAULT_TAX_CONFIG,
  createTaxRule,
  findCountryPreset,
  parseTaxConfig,
  parseTaxRate,
  serializeTaxConfig,
  type CountryTaxConfig,
  type TaxApplicableDirection,
  type TaxPayerType,
  type TaxResidency,
  type TaxRule,
} from '../domain/tax.ts'
import { getAppMode } from '../services/app-mode.ts'
import { applyAppPreferences } from '../services/preferences.ts'
import { switchProfile } from '../services/profile.ts'
import * as settingsService from '../services/settings.ts'
import { setFormValues, clearFormErrors, focusFirstField } from './form-dom.ts'
import { confirmDialog } from './dialog.ts'

function serverBaseUrl(): string {
  return (window as unknown as { __PAYNOTE_SERVER_URL__?: string })
    .__PAYNOTE_SERVER_URL__ ?? ''
}

const THEME_KEY = 'paynote.theme'

export type ThemePreference = 'system' | 'light' | 'dark'

export interface SettingsDeps {
  readSettings?: typeof settingsService.readSettings
  setSettings?: typeof settingsService.setSettings
}

export interface SettingsController {
  refresh(): Promise<void>
  destroy(): void
}

interface SettingsElements {
  root: HTMLElement
  form: HTMLFormElement
  save: HTMLButtonElement
  reset: HTMLButtonElement
  theme: HTMLSelectElement
  notice: HTMLElement
  error: HTMLElement
  saveState: HTMLElement | null
  saveStateText: HTMLElement | null
  logoPreview: HTMLElement | null
  logoImage: HTMLImageElement | null
  previewName: HTMLElement | null
  previewAddress: HTMLElement | null
  previewPhone: HTMLElement | null
  previewEmail: HTMLElement | null
  previewFooter: HTMLElement | null
  previewType: HTMLElement | null
  signatureImage: HTMLImageElement | null
  businessNameInput: HTMLInputElement | null
  fullNameInput: HTMLInputElement | null
  businessFields: NodeListOf<HTMLElement>
  individualFields: NodeListOf<HTMLElement>
  signaturePreview: HTMLImageElement | null
  signaturePlaceholder: HTMLElement | null
  signatureDraw: HTMLButtonElement | null
  signatureClear: HTMLButtonElement | null
  signaturePad: HTMLElement | null
  signatureCanvas: HTMLCanvasElement | null
  signaturePadUndo: HTMLButtonElement | null
  signaturePadClear: HTMLButtonElement | null
  signaturePadSave: HTMLButtonElement | null
  signaturePadCancel: HTMLButtonElement | null
  profileDialog: HTMLDialogElement
  profileDialogMessage: HTMLElement
  profileDialogConfirm: HTMLButtonElement
  profileDialogCancel: HTMLButtonElement
  taxCountry: HTMLSelectElement | null
  taxEnabled: HTMLSelectElement | null
  taxName: HTMLInputElement | null
  taxRateLabel: HTMLInputElement | null
  taxAmountLabel: HTMLInputElement | null
  taxNetLabel: HTMLInputElement | null
  taxRules: HTMLElement | null
  taxAddRule: HTMLButtonElement | null
  taxPresetDialog: HTMLDialogElement | null
  taxPresetDialogMessage: HTMLElement | null
  taxPresetDialogConfirm: HTMLButtonElement | null
  taxPresetDialogCancel: HTMLButtonElement | null
  securityNav: HTMLButtonElement | null
  securitySection: HTMLElement | null
  passwordForm: HTMLFormElement | null
  passwordCurrent: HTMLInputElement | null
  passwordNew: HTMLInputElement | null
  passwordConfirm: HTMLInputElement | null
  passwordError: HTMLElement | null
  passwordNotice: HTMLElement | null
  passwordSubmit: HTMLButtonElement | null
}

const FIELD_MAP: Record<keyof SettingsFormValues, string> = {
  profileType: 'profileType',
  fullName: 'fullName',
  businessName: 'businessName',
  legalBusinessName: 'legalBusinessName',
  businessType: 'businessType',
  businessRegistrationNumber: 'businessRegistrationNumber',
  taxIdentificationNumber: 'taxIdentificationNumber',
  website: 'website',
  businessAddress: 'businessAddress',
  businessPhone: 'businessPhone',
  businessEmail: 'businessEmail',
  businessLogo: 'businessLogo',
  taxRegistrationDetails: 'taxRegistrationDetails',
  profilePhoto: 'profilePhoto',
  profileSignature: 'profileSignature',
  receiptPrefix: 'receiptPrefix',
  voucherPrefix: 'voucherPrefix',
  receiptCurrency: 'receiptCurrency',
  receiptTaxRate: 'receiptTaxRate',
  receiptNumberFormat: 'receiptNumberFormat',
  receiptFooterMessage: 'receiptFooterMessage',
  defaultPaymentMethod: 'defaultPaymentMethod',
  receiptTimezone: 'receiptTimezone',
  dateFormat: 'dateFormat',
  numberFormat: 'numberFormat',
  taxConfig: 'taxConfig',
}

class SignaturePad {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private drawing = false
  private strokes: Array<Array<{ x: number; y: number }>> = []
  private currentStroke: Array<{ x: number; y: number }> = []

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const context = canvas.getContext('2d')

    if (!context) {
    throw new Error('Signature pad not supported.')
  }

  this.ctx = context
  this.bindEvents()
  this.resize()
}

  resize() {
    const rect = this.canvas.getBoundingClientRect()
    const ratio = window.devicePixelRatio || 1
    const width = Math.max(1, rect.width)
    const height = Math.max(1, rect.height)
    this.canvas.width = width * ratio
    this.canvas.height = height * ratio
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    this.ctx.lineWidth = 2
    this.ctx.lineCap = 'round'
    this.ctx.lineJoin = 'round'
    this.ctx.strokeStyle = '#111827'
    this.redraw()
  }

  private bindEvents() {
    const getPos = (event: MouseEvent | TouchEvent) => {
      const rect = this.canvas.getBoundingClientRect()

      if ('touches' in event) {
        const touch = event.touches[0]
        if (touch) {
          return {
            x: touch.clientX - rect.left,
            y: touch.clientY - rect.top,
          }
        }
      }

      const mouse = event as MouseEvent
      return { x: mouse.clientX - rect.left, y: mouse.clientY - rect.top }
    }

    const start = (event: MouseEvent | TouchEvent) => {
      event.preventDefault()
      this.drawing = true
      this.currentStroke = [getPos(event)]
      this.strokes.push(this.currentStroke)
    }

    const move = (event: MouseEvent | TouchEvent) => {
      if (!this.drawing) {
        return
      }

      event.preventDefault()
      const pos = getPos(event)
      this.currentStroke.push(pos)
      this.redraw()
    }

    const end = (event: MouseEvent | TouchEvent) => {
      if (!this.drawing) {
        return
      }

      event.preventDefault()
      this.drawing = false
      this.currentStroke = []
    }

    this.canvas.addEventListener('mousedown', start as EventListener)
    this.canvas.addEventListener('mousemove', move as EventListener)
    window.addEventListener('mouseup', end as EventListener)
    this.canvas.addEventListener('touchstart', start as EventListener, { passive: false })
    this.canvas.addEventListener('touchmove', move as EventListener, { passive: false })
    window.addEventListener('touchend', end as EventListener, { passive: false })
  }

  clear() {
    this.strokes = []
    this.currentStroke = []
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
  }

  undo() {
    if (this.strokes.length === 0) {
      return
    }

    this.strokes.pop()
    this.currentStroke = []
    this.redraw()
  }

  private redraw() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)

    for (const stroke of this.strokes) {
      if (stroke.length === 0) {
        continue
      }

      const first = stroke[0]
      if (!first) {
        continue
      }

      this.ctx.beginPath()
      this.ctx.moveTo(first.x, first.y)

      for (let i = 1; i < stroke.length; i += 1) {
        const point = stroke[i]
        if (point) {
          this.ctx.lineTo(point.x, point.y)
        }
      }

      this.ctx.stroke()
    }
  }

  isEmpty() {
    return this.strokes.length === 0
  }

  toDataUrl(maxLength = SIGNATURE_MAX_LENGTH) {
    const exportCanvas = document.createElement('canvas')
    const sourceWidth = Math.max(1, this.canvas.width)
    const sourceHeight = Math.max(1, this.canvas.height)
    const exportScale = Math.min(1, 1600 / Math.max(sourceWidth, sourceHeight))
    exportCanvas.width = Math.max(1, Math.round(sourceWidth * exportScale))
    exportCanvas.height = Math.max(1, Math.round(sourceHeight * exportScale))
    const exportCtx = exportCanvas.getContext('2d')

    if (!exportCtx) {
      throw new Error('Could not export signature.')
    }

    exportCtx.fillStyle = '#ffffff'
    exportCtx.fillRect(0, 0, exportCanvas.width, exportCanvas.height)
    exportCtx.imageSmoothingEnabled = true
    exportCtx.imageSmoothingQuality = 'high'
    exportCtx.drawImage(this.canvas, 0, 0, exportCanvas.width, exportCanvas.height)

    const png = exportCanvas.toDataURL('image/png')
    if (png.length <= maxLength) {
      return png
    }

    const attempts: Array<{
      scale: number
      type: 'image/png' | 'image/webp' | 'image/jpeg'
      quality?: number
    }> = [
      { scale: 0.9, type: 'image/png' },
      { scale: 0.75, type: 'image/png' },
      { scale: 0.5, type: 'image/png' },
      { scale: 0.9, type: 'image/webp', quality: 0.95 },
      { scale: 0.75, type: 'image/webp', quality: 0.9 },
      { scale: 0.5, type: 'image/webp', quality: 0.85 },
      { scale: 0.75, type: 'image/jpeg', quality: 0.92 },
      { scale: 0.5, type: 'image/jpeg', quality: 0.85 },
      { scale: 0.35, type: 'image/jpeg', quality: 0.75 },
    ]

    let smallest = png

    for (const attempt of attempts) {
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(
        1,
        Math.round(exportCanvas.width * attempt.scale),
      )
      canvas.height = Math.max(
        1,
        Math.round(exportCanvas.height * attempt.scale),
      )
      const context = canvas.getContext('2d')

      if (!context) {
        continue
      }

      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = 'high'
      context.drawImage(exportCanvas, 0, 0, canvas.width, canvas.height)

      const dataUrl =
        attempt.type === 'image/png'
          ? canvas.toDataURL('image/png')
          : canvas.toDataURL(attempt.type, attempt.quality)

      if (dataUrl.length < smallest.length) {
        smallest = dataUrl
      }

      if (dataUrl.length <= maxLength) {
        return dataUrl
      }
    }

    return smallest
  }

  destroy() {
    this.clear()
  }
}

function queryElements(doc: Document): SettingsElements {
  const elements: SettingsElements = {
    root: doc.querySelector<HTMLElement>('[data-settings]')!,
    form: doc.querySelector<HTMLFormElement>('[data-settings-form]')!,
    save: doc.querySelector<HTMLButtonElement>('[data-settings-save]')!,
    reset: doc.querySelector<HTMLButtonElement>('[data-settings-reset]')!,
    theme: doc.querySelector<HTMLSelectElement>('[data-settings-theme]')!,
    notice: doc.querySelector<HTMLElement>('[data-settings-notice]')!,
    error: doc.querySelector<HTMLElement>('[data-settings-error]')!,
    saveState: doc.querySelector<HTMLElement>('[data-settings-save-state]'),
    saveStateText: doc.querySelector<HTMLElement>(
      '[data-settings-save-state-text]',
    ),
    logoPreview: doc.querySelector<HTMLElement>('[data-settings-logo-preview]'),
    logoImage: doc.querySelector<HTMLImageElement>('[data-settings-logo-image]'),
    previewName: doc.querySelector<HTMLElement>('[data-settings-preview-name]'),
    previewAddress: doc.querySelector<HTMLElement>('[data-settings-preview-address]'),
    previewPhone: doc.querySelector<HTMLElement>('[data-settings-preview-phone]'),
    previewEmail: doc.querySelector<HTMLElement>('[data-settings-preview-email]'),
    previewFooter: doc.querySelector<HTMLElement>('[data-settings-preview-footer]'),
    previewType: doc.querySelector<HTMLElement>('[data-settings-preview-type]'),
    signatureImage: doc.querySelector<HTMLImageElement>(
      '[data-settings-signature-image]',
    ),
    businessNameInput: doc.querySelector<HTMLInputElement>(
      '[data-settings-input="businessName"]',
    ),
    fullNameInput: doc.querySelector<HTMLInputElement>(
      '[data-settings-input="fullName"]',
    ),
    businessFields: doc.querySelectorAll<HTMLElement>(
      '[data-settings-business-field]',
    ),
    individualFields: doc.querySelectorAll<HTMLElement>(
      '[data-settings-individual-field]',
    ),
    signaturePreview: doc.querySelector<HTMLImageElement>(
      '[data-settings-signature-preview]',
    ),
    signaturePlaceholder: doc.querySelector<HTMLElement>(
      '[data-settings-signature-placeholder]',
    ),
    signatureDraw: doc.querySelector<HTMLButtonElement>(
      '[data-settings-signature-draw]',
    ),
    signatureClear: doc.querySelector<HTMLButtonElement>(
      '[data-settings-signature-clear]',
    ),
    signaturePad: doc.querySelector<HTMLElement>(
      '[data-settings-signature-pad]',
    ),
    signatureCanvas: doc.querySelector<HTMLCanvasElement>(
      '[data-settings-signature-canvas]',
    ),
    signaturePadUndo: doc.querySelector<HTMLButtonElement>(
      '[data-settings-signature-pad-undo]',
    ),
    signaturePadClear: doc.querySelector<HTMLButtonElement>(
      '[data-settings-signature-pad-clear]',
    ),
    signaturePadSave: doc.querySelector<HTMLButtonElement>(
      '[data-settings-signature-pad-save]',
    ),
    signaturePadCancel: doc.querySelector<HTMLButtonElement>(
      '[data-settings-signature-pad-cancel]',
    ),
    profileDialog: doc.querySelector<HTMLDialogElement>(
      '[data-settings-profile-dialog]',
    )!,
    profileDialogMessage: doc.querySelector<HTMLElement>(
      '[data-settings-profile-dialog-message]',
    )!,
    profileDialogConfirm: doc.querySelector<HTMLButtonElement>(
      '[data-settings-profile-dialog-confirm]',
    )!,
    profileDialogCancel: doc.querySelector<HTMLButtonElement>(
      '[data-settings-profile-dialog-cancel]',
    )!,
    taxCountry: doc.querySelector<HTMLSelectElement>(
      '[data-settings-tax-country]',
    ),
    taxEnabled: doc.querySelector<HTMLSelectElement>(
      '[data-settings-tax-enabled]',
    ),
    taxName: doc.querySelector<HTMLInputElement>('[data-settings-tax-name]'),
    taxRateLabel: doc.querySelector<HTMLInputElement>(
      '[data-settings-tax-rate-label]',
    ),
    taxAmountLabel: doc.querySelector<HTMLInputElement>(
      '[data-settings-tax-amount-label]',
    ),
    taxNetLabel: doc.querySelector<HTMLInputElement>(
      '[data-settings-tax-net-label]',
    ),
    taxRules: doc.querySelector<HTMLElement>('[data-settings-tax-rules]'),
    taxAddRule: doc.querySelector<HTMLButtonElement>(
      '[data-settings-tax-add-rule]',
    ),
    taxPresetDialog: doc.querySelector<HTMLDialogElement>(
      '[data-settings-tax-preset-dialog]',
    ),
    taxPresetDialogMessage: doc.querySelector<HTMLElement>(
      '[data-settings-tax-preset-dialog-message]',
    ),
    taxPresetDialogConfirm: doc.querySelector<HTMLButtonElement>(
      '[data-settings-tax-preset-dialog-confirm]',
    ),
    taxPresetDialogCancel: doc.querySelector<HTMLButtonElement>(
      '[data-settings-tax-preset-dialog-cancel]',
    ),
    securityNav: doc.querySelector<HTMLButtonElement>('[data-settings-security-nav]'),
    securitySection: doc.querySelector<HTMLElement>('[data-settings-security-section]'),
    passwordForm: doc.querySelector<HTMLFormElement>('[data-settings-password-form]'),
    passwordCurrent: doc.querySelector<HTMLInputElement>('[data-settings-password-current]'),
    passwordNew: doc.querySelector<HTMLInputElement>('[data-settings-password-new]'),
    passwordConfirm: doc.querySelector<HTMLInputElement>('[data-settings-password-confirm]'),
    passwordError: doc.querySelector<HTMLElement>('[data-settings-password-error]'),
    passwordNotice: doc.querySelector<HTMLElement>('[data-settings-password-notice]'),
    passwordSubmit: doc.querySelector<HTMLButtonElement>('[data-settings-password-submit]'),
  }

  for (const [name, value] of Object.entries(elements)) {
    if (!value && !name.startsWith('tax') && !name.startsWith('security') && !name.startsWith('password')) {
      throw new Error(`Settings markup is incomplete: ${name}.`)
    }
  }

  return elements
}

export function applyTheme(
  doc: Document,
  preference: ThemePreference,
): void {
  const root = doc.documentElement
  root.dataset.theme = preference
  root.style.colorScheme =
    preference === 'dark'
      ? 'dark'
      : preference === 'light'
        ? 'light'
        : 'light dark'
}

export function readTheme(doc: Document): ThemePreference {
  try {
    const stored = doc.defaultView?.localStorage?.getItem(THEME_KEY)

    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      return stored
    }
  } catch {
    return 'system'
  }

  return 'system'
}

export function createSettingsPage(
  doc: Document,
  deps: SettingsDeps = {},
): SettingsController {
  const elements = queryElements(doc)
  const read = deps.readSettings ?? settingsService.readSettings
  const write = deps.setSettings ?? settingsService.setSettings
  const view = doc.defaultView
  let formDirty = false
  let pendingProfile: DbProfile | null = null
  let pendingTaxPreset: CountryTaxConfig | null = null
  let switchingProfile = false
  let refreshRequestId = 0
  let taxConfig: CountryTaxConfig = DEFAULT_TAX_CONFIG
  const settingsNavLinks = Array.from(
    doc.querySelectorAll<HTMLButtonElement>('[data-settings-nav]'),
  )
  const settingsSections = Array.from(
    doc.querySelectorAll<HTMLElement>('[data-settings-section]'),
  )
  let activeSettingsSection = settingsSections[0]?.id ?? ''

  function splitList(value: string): string[] {
    return value
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry !== '')
  }

  function joinList(values: string[] | undefined): string {
    return (values ?? []).join(', ')
  }

  function paiseToMajor(paise: number | null): string {
    return Number.isFinite(paise) && (paise as number) > 0
      ? ((paise as number) / 100).toFixed(2)
      : ''
  }

  function majorToPaise(value: string): number {
    const amount = Number(value.trim())

    return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : 0
  }

  function taxField(
    labelText: string,
    control: HTMLElement,
    className = 'field',
  ): HTMLElement {
    const label = doc.createElement('label')
    label.className = className
    const span = doc.createElement('span')
    span.className = 'field-label'
    span.textContent = labelText
    label.append(span, control)

    return label
  }

  function taxInput(
    field: string,
    type: string,
    value: string,
    options: { min?: string; step?: string; placeholder?: string } = {},
  ): HTMLInputElement {
    const input = doc.createElement('input')
    input.className = 'input'
    input.type = type
    input.value = value
    input.dataset.taxRuleField = field

    if (options.min) {
      input.min = options.min
    }

    if (options.step) {
      input.step = options.step
    }

    if (options.placeholder) {
      input.placeholder = options.placeholder
    }

    return input
  }

  function taxTextArea(field: string, value: string): HTMLTextAreaElement {
    const textarea = doc.createElement('textarea')
    textarea.className = 'input input-textarea'
    textarea.rows = 2
    textarea.value = value
    textarea.dataset.taxRuleField = field

    return textarea
  }

  function taxSelect(
    field: string,
    value: string,
    options: Array<{ value: string; label: string }>,
  ): HTMLSelectElement {
    const select = doc.createElement('select')
    select.className = 'input'
    select.dataset.taxRuleField = field

    for (const entry of options) {
      const option = doc.createElement('option')
      option.value = entry.value
      option.textContent = entry.label
      select.append(option)
    }

    select.value = value

    return select
  }

  function taxCheckbox(field: string, labelText: string, checked: boolean): HTMLElement {
    const label = doc.createElement('label')
    label.className = 'checkbox-field'
    const input = doc.createElement('input')
    input.type = 'checkbox'
    input.checked = checked
    input.dataset.taxRuleField = field
    const span = doc.createElement('span')
    span.textContent = labelText
    label.append(input, span)

    return label
  }

  function syncTaxRuleStatus(card: HTMLElement, rule: TaxRule) {
    const status = card.querySelector<HTMLElement>('[data-tax-rule-status]')

    if (!status) {
      return
    }

    status.textContent = !rule.enabled
      ? 'Disabled'
      : rule.exempt
        ? 'Exempt'
        : 'Enabled'
    status.dataset.state = !rule.enabled
      ? 'off'
      : rule.exempt
        ? 'exempt'
        : 'on'
  }

  function updateTaxRuleFromCard(card: HTMLElement) {
    const index = Number(card.dataset.taxRuleIndex)
    const rule = taxConfig.rules[index]

    if (!rule) {
      return
    }

    const field = (name: string) =>
      card.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        `[data-tax-rule-field="${name}"]`,
      )
    const text = (name: string) => field(name)?.value.trim() ?? ''
    const checked = (name: string) =>
      (field(name) as HTMLInputElement | null)?.checked ?? false
    const method = text('method')
    const direction = text('direction')
    const residency = text('payeeResidency')
    const basis = text('basis')

    rule.id = text('id') || rule.id
    rule.name = text('name') || 'Tax rule'
    rule.version = Math.max(1, Math.trunc(Number(text('version')) || 1))
    rule.enabled = checked('enabled')
    rule.exempt = checked('exempt')
    rule.taxName = taxConfig.terminology.taxName
    rule.sectionReference = text('sectionReference')
    rule.notes = text('notes')
    rule.thresholdPaise = majorToPaise(text('threshold'))
    rule.manualOverrideAllowed = checked('manualOverrideAllowed')
    rule.effectiveFrom = text('effectiveFrom') || '2000-01-01'
    rule.effectiveUntil = text('effectiveUntil') || null
    rule.conditions = {
      categories: splitList(text('categories')),
      propertyTypes: splitList(text('propertyTypes')),
      directions:
        direction === 'received' || direction === 'paid'
          ? ([direction] as TaxApplicableDirection[])
          : direction === 'both'
            ? (['both'] as TaxApplicableDirection[])
            : [],
      payerTypes: splitList(text('payerTypes')) as TaxPayerType[],
      payeeResidency:
        residency === 'resident' || residency === 'non-resident'
          ? ([residency] as TaxResidency[])
          : [],
      panAvailable: null,
    }
    rule.calculation = {
      method:
        method === 'fixed' || method === 'slab'
          ? method
          : 'percentage',
      basis: basis === 'net' ? 'net' : 'gross',
      ratePercent: parseTaxRate(text('ratePercent')),
      fixedAmountPaise:
        method === 'fixed' ? majorToPaise(text('fixedAmount')) : null,
      slabs: rule.calculation.slabs,
    }
    rule.updatedAt = new Date().toISOString()

    const title = card.querySelector<HTMLElement>('[data-tax-rule-title]')

    if (title) {
      title.textContent = rule.name
    }

    syncTaxRuleStatus(card, rule)
    markDirty()
  }

  function createTaxRuleCard(rule: TaxRule, index: number): HTMLElement {
    const card = doc.createElement('div')
    card.className = 'settings-tax-rule'
    card.dataset.taxRuleIndex = String(index)

    const header = doc.createElement('div')
    header.className = 'settings-tax-rule-header'
    const heading = doc.createElement('div')
    heading.className = 'settings-tax-rule-heading'
    const title = doc.createElement('h4')
    title.className = 'section-heading'
    title.dataset.taxRuleTitle = ''
    title.textContent = rule.name
    const status = doc.createElement('span')
    status.className = 'settings-rule-status'
    status.dataset.taxRuleStatus = ''
    heading.append(title, status)
    const remove = doc.createElement('button')
    remove.className = 'button button-small button-ghost'
    remove.type = 'button'
    remove.dataset.taxRuleRemove = String(index)
    remove.textContent = 'Remove'
    header.append(heading, remove)
    syncTaxRuleStatus(header, rule)

    const grid = doc.createElement('div')
    grid.className = 'form-grid'
    const direction =
      rule.conditions.directions?.find((entry) => entry !== 'both') ??
      (rule.conditions.directions?.includes('both') ? 'both' : 'both')
    const residency = rule.conditions.payeeResidency?.[0] ?? 'any'

    grid.append(
      taxField('Rule name', taxInput('name', 'text', rule.name), 'field span-2'),
      taxField('Rule ID', taxInput('id', 'text', rule.id)),
      taxField('Version', taxInput('version', 'number', String(rule.version), { min: '1', step: '1' })),
      taxField(
        'Method',
        taxSelect('method', rule.calculation.method, [
          { value: 'percentage', label: 'Percentage' },
          { value: 'fixed', label: 'Fixed amount' },
        ]),
      ),
      taxField(
        'Rate (%)',
        taxInput('ratePercent', 'number', rule.calculation.ratePercent === null ? '' : String(rule.calculation.ratePercent), { min: '0', step: '0.01' }),
      ),
      taxField(
        'Fixed amount',
        taxInput('fixedAmount', 'number', paiseToMajor(rule.calculation.fixedAmountPaise), { min: '0', step: '0.01' }),
      ),
      taxField(
        'Basis',
        taxSelect('basis', rule.calculation.basis, [
          { value: 'gross', label: 'Gross amount' },
          { value: 'net', label: 'Net amount' },
        ]),
      ),
      taxField(
        'Threshold',
        taxInput('threshold', 'number', paiseToMajor(rule.thresholdPaise), { min: '0', step: '0.01' }),
      ),
      taxField(
        'Direction',
        taxSelect('direction', direction, [
          { value: 'both', label: 'Received or paid' },
          { value: 'received', label: 'Money received' },
          { value: 'paid', label: 'Money paid' },
        ]),
      ),
      taxField(
        'Categories',
        taxInput('categories', 'text', joinList(rule.conditions.categories), { placeholder: 'rent, professional-services' }),
      ),
      taxField(
        'Property types',
        taxInput('propertyTypes', 'text', joinList(rule.conditions.propertyTypes), { placeholder: 'residential, commercial' }),
      ),
      taxField(
        'Payer types',
        taxInput('payerTypes', 'text', joinList(rule.conditions.payerTypes), { placeholder: 'company, firm' }),
      ),
      taxField(
        'Payee residency',
        taxSelect('payeeResidency', residency, [
          { value: 'any', label: 'Any' },
          { value: 'resident', label: 'Resident' },
          { value: 'non-resident', label: 'Non-resident' },
        ]),
      ),
      taxField(
        'Section reference',
        taxInput('sectionReference', 'text', rule.sectionReference),
      ),
      taxField(
        'Effective from',
        taxInput('effectiveFrom', 'date', rule.effectiveFrom),
      ),
      taxField(
        'Effective until',
        taxInput('effectiveUntil', 'date', rule.effectiveUntil ?? ''),
      ),
      taxCheckbox('enabled', 'Enabled', rule.enabled),
      taxCheckbox('exempt', 'Exempt rule', rule.exempt),
      taxCheckbox(
        'manualOverrideAllowed',
        'Allow manual rate override',
        rule.manualOverrideAllowed,
      ),
      taxField('Notes', taxTextArea('notes', rule.notes), 'field span-2'),
    )

    card.append(header, grid)
    card.addEventListener('input', () => updateTaxRuleFromCard(card))
    card.addEventListener('change', () => updateTaxRuleFromCard(card))

    return card
  }

  function renderTaxRules() {
    if (!elements.taxRules) {
      return
    }

    elements.taxRules.replaceChildren(
      ...taxConfig.rules.map((rule, index) => createTaxRuleCard(rule, index)),
    )
  }

  function syncTaxControls() {
    if (elements.taxCountry) {
      elements.taxCountry.replaceChildren()
      const custom = doc.createElement('option')
      custom.value = ''
      custom.textContent = 'Custom configuration'
      elements.taxCountry.append(custom)

      for (const preset of COUNTRY_PRESETS) {
        const option = doc.createElement('option')
        option.value = preset.code
        option.textContent = `${preset.name} (${preset.currency})`
        elements.taxCountry.append(option)
      }

      elements.taxCountry.value = elements.taxCountry.querySelector(
        `option[value="${taxConfig.countryCode}"]`,
      )
        ? taxConfig.countryCode
        : ''
    }

    if (elements.taxEnabled) {
      elements.taxEnabled.value = taxConfig.taxEnabled ? 'true' : 'false'
    }

    if (elements.taxName) {
      elements.taxName.value = taxConfig.terminology.taxName
    }

    if (elements.taxRateLabel) {
      elements.taxRateLabel.value = taxConfig.terminology.rateLabel
    }

    if (elements.taxAmountLabel) {
      elements.taxAmountLabel.value = taxConfig.terminology.amountLabel
    }

    if (elements.taxNetLabel) {
      elements.taxNetLabel.value = taxConfig.terminology.netLabel
    }
  }

  function setTaxConfig(config: CountryTaxConfig) {
    taxConfig = config
    syncTaxControls()
    renderTaxRules()
  }

  function handleCountryChange() {
    const code = elements.taxCountry?.value ?? ''

    if (code === '') {
      return
    }

    const preset = findCountryPreset(code)

    if (!preset) {
      return
    }

    showTaxPresetDialog(preset)
  }

  function showTaxPresetDialog(preset: CountryTaxConfig) {
    pendingTaxPreset = preset

    if (elements.taxPresetDialogMessage) {
      elements.taxPresetDialogMessage.textContent =
        `Replace the current tax configuration with the ${preset.countryName} (${preset.currency}) preset? Existing transactions keep the tax details saved with them.`
    }

    if (elements.taxPresetDialogConfirm) {
      elements.taxPresetDialogConfirm.disabled = false
    }

    if (elements.taxPresetDialogCancel) {
      elements.taxPresetDialogCancel.disabled = false
    }

    const dialog = elements.taxPresetDialog

    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal()
      } else {
        dialog.setAttribute('open', '')
      }
    }

    elements.taxPresetDialogConfirm?.focus()
  }

  function closeTaxPresetDialog() {
    const dialog = elements.taxPresetDialog

    if (!dialog) {
      return
    }

    if (dialog.open) {
      dialog.close()
    } else {
      dialog.removeAttribute('open')
    }
  }

  function cancelTaxPresetChange() {
    pendingTaxPreset = null
    closeTaxPresetDialog()
    syncTaxControls()
  }

  function applyTaxPreset(preset: CountryTaxConfig) {
    setTaxConfig(preset)
    const currency = doc.querySelector<HTMLSelectElement>(
      '[data-settings-input="receiptCurrency"]',
    )

    if (currency) {
      currency.value = preset.currency
    }

    markDirty()
  }

  function confirmTaxPresetChange() {
    const preset = pendingTaxPreset
    pendingTaxPreset = null
    closeTaxPresetDialog()

    if (!preset) {
      syncTaxControls()
      return
    }

    applyTaxPreset(preset)
  }

  function handleTaxPresetDialogCancel(event: Event) {
    event.preventDefault()
    cancelTaxPresetChange()
  }

  function handleTaxEnabledChange() {
    if (!elements.taxEnabled) {
      return
    }

    taxConfig = {
      ...taxConfig,
      taxEnabled: elements.taxEnabled.value === 'true',
    }
    markDirty()
  }

  function handleTaxTerminologyChange() {
    const current = taxConfig.terminology

    const terminology = {
      ...current,
      taxName: elements.taxName?.value.trim() || current.taxName,
      rateLabel: elements.taxRateLabel?.value.trim() || current.rateLabel,
      amountLabel:
        elements.taxAmountLabel?.value.trim() || current.amountLabel,
      netLabel: elements.taxNetLabel?.value.trim() || current.netLabel,
    }

    taxConfig = {
      ...taxConfig,
      terminology,
      rules: taxConfig.rules.map((rule) => ({
        ...rule,
        taxName: terminology.taxName,
      })),
    }

    markDirty()
  }

  function addTaxRule() {
    const today = new Date().toISOString().slice(0, 10)
    const id = `rule-${Date.now().toString(36)}`
    const rule = createTaxRule(id, {
      name: 'New tax rule',
      taxName: taxConfig.terminology.taxName,
      effectiveFrom: today,
    })

    taxConfig = { ...taxConfig, rules: [...taxConfig.rules, rule] }
    markDirty()
    renderTaxRules()
  }

  function handleTaxRulesClick(event: Event) {
    const target = event.target as HTMLElement | null
    const remove = target?.closest<HTMLElement>('[data-tax-rule-remove]')

    if (!remove) {
      return
    }

    const index = Number(remove.dataset.taxRuleRemove)

    if (!Number.isInteger(index) || !taxConfig.rules[index]) {
      return
    }

    taxConfig = {
      ...taxConfig,
      rules: taxConfig.rules.filter((_, current) => current !== index),
    }
    markDirty()
    renderTaxRules()
  }

  function setNotice(message: string) {
    elements.notice.textContent = message
    elements.notice.hidden = message === ''
  }

  function setError(message: string) {
    elements.error.hidden = message === ''
    elements.error.textContent = message
  }

  function setSaveState(
    state: 'saved' | 'dirty' | 'saving' | 'error',
    label: string,
  ) {
    if (elements.saveState) {
      elements.saveState.dataset.state = state
    }

    if (elements.saveStateText) {
      elements.saveStateText.textContent = label
    }
  }

  function markDirty() {
    formDirty = true
    setNotice('')
    setSaveState('dirty', 'Unsaved changes')
  }

  function readThemeSelect(): ThemePreference {
    const value = elements.theme.value
    return value === 'light' || value === 'dark' ? value : 'system'
  }

  function storeTheme(preference: ThemePreference) {
    try {
      view?.localStorage?.setItem(THEME_KEY, preference)
    } catch {
      return
    }
  }

  function readForm(): SettingsFormValues {
    const values = DEFAULT_SETTINGS
    const result = { ...values }

    for (const [field, key] of Object.entries(FIELD_MAP)) {
      if (field === 'taxConfig') {
        continue
      }

      if (field === 'profileType') {
        const checked = doc.querySelector<HTMLInputElement>(
          `[data-settings-input="profileType"]:checked`,
        )
        result.profileType = checked?.value ?? ''
        continue
      }

      const element = doc.querySelector<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >(`[data-settings-input="${key}"]`)
      result[field as keyof SettingsFormValues] = element?.value ?? ''
    }

    result.taxConfig = serializeTaxConfig(taxConfig)

    return result
  }

  function syncProfileType(values: SettingsFormValues) {
    const isIndividual = values.profileType === 'individual'

    for (const field of elements.businessFields) {
      field.hidden = isIndividual
    }

    for (const field of elements.individualFields) {
      field.hidden = !isIndividual
    }

    if (elements.businessNameInput) {
      if (isIndividual) {
        elements.businessNameInput.removeAttribute('required')
        elements.businessNameInput.removeAttribute('aria-required')
      } else {
        elements.businessNameInput.setAttribute('required', '')
        elements.businessNameInput.setAttribute('aria-required', 'true')
      }
    }

    if (elements.fullNameInput) {
      if (isIndividual) {
        elements.fullNameInput.setAttribute('required', '')
        elements.fullNameInput.setAttribute('aria-required', 'true')
      } else {
        elements.fullNameInput.removeAttribute('required')
        elements.fullNameInput.removeAttribute('aria-required')
      }
    }
  }

  function updatePreview(values: SettingsFormValues) {
    syncProfileType(values)

    if (elements.previewName) {
      const name =
        values.profileType === 'individual'
          ? values.fullName
          : values.businessName

      elements.previewName.textContent =
        name ||
        (values.profileType === 'individual' ? 'Your name' : 'Your business name')
    }

    if (elements.previewAddress) {
      elements.previewAddress.textContent =
        values.businessAddress ||
        (values.profileType === 'individual' ? 'Address' : 'Business address')
    }

    if (elements.previewPhone) {
      elements.previewPhone.textContent = values.businessPhone || 'Phone number'
    }

    if (elements.previewEmail) {
      elements.previewEmail.textContent =
        values.businessEmail || 'Email address'
    }

    if (elements.previewFooter) {
      elements.previewFooter.textContent =
        values.receiptFooterMessage || 'Thank you for your payment.'
    }

    if (elements.previewType) {
      elements.previewType.textContent =
        values.profileType === 'individual'
          ? 'Individual profile'
          : 'Business profile'
    }

    const logo =
      values.profileType === 'individual'
        ? values.profilePhoto.trim()
        : values.businessLogo.trim()

    if (elements.logoImage && elements.logoPreview) {
      if (logo) {
        elements.logoImage.src = logo
        elements.logoImage.hidden = false
      } else {
        elements.logoImage.removeAttribute('src')
        elements.logoImage.hidden = true
      }
    }

    if (elements.signatureImage) {
      const signature = values.profileSignature.trim()

      if (signature) {
        elements.signatureImage.src = signature
        elements.signatureImage.hidden = false
      } else {
        elements.signatureImage.removeAttribute('src')
        elements.signatureImage.hidden = true
      }
    }

    if (elements.signaturePreview) {
      const signature = values.profileSignature.trim()

      if (signature) {
        elements.signaturePreview.src = signature
        elements.signaturePreview.hidden = false
        if (elements.signaturePlaceholder) {
          elements.signaturePlaceholder.hidden = true
        }
      } else {
        elements.signaturePreview.removeAttribute('src')
        elements.signaturePreview.hidden = true
        if (elements.signaturePlaceholder) {
          elements.signaturePlaceholder.hidden = false
        }
      }
    }
  }

  function clearSignature() {
    setError('')
    setNotice('')
    const input = doc.querySelector<HTMLInputElement>(
      '[data-settings-input="profileSignature"]',
    )
    if (input) {
      input.value = ''
      handleInput()
    }
    if (elements.signaturePad) {
      elements.signaturePad.hidden = true
    }
  }

  function applyValues(values: SettingsFormValues) {
    setFormValues(doc, 'settings', {
      fullName: values.fullName,
      businessName: values.businessName,
      legalBusinessName: values.legalBusinessName,
      businessType: values.businessType,
      businessRegistrationNumber: values.businessRegistrationNumber,
      taxIdentificationNumber: values.taxIdentificationNumber,
      website: values.website,
      businessAddress: values.businessAddress,
      businessPhone: values.businessPhone,
      businessEmail: values.businessEmail,
      businessLogo: values.businessLogo,
      taxRegistrationDetails: values.taxRegistrationDetails,
      profilePhoto: values.profilePhoto,
      profileSignature: values.profileSignature,
      receiptPrefix: values.receiptPrefix,
      voucherPrefix: values.voucherPrefix,
      receiptCurrency: values.receiptCurrency,
      receiptTaxRate: values.receiptTaxRate,
      receiptNumberFormat: values.receiptNumberFormat,
      receiptFooterMessage: values.receiptFooterMessage,
      defaultPaymentMethod: values.defaultPaymentMethod,
      receiptTimezone: values.receiptTimezone,
      dateFormat: values.dateFormat,
      numberFormat: values.numberFormat,
    })

    for (const radio of doc.querySelectorAll<HTMLInputElement>(
      '[data-settings-input="profileType"]',
    )) {
      radio.checked = radio.value === values.profileType
    }

    setTaxConfig(
      parseTaxConfig(values.taxConfig) ??
        parseTaxConfig(serializeTaxConfig(DEFAULT_TAX_CONFIG)) ??
        DEFAULT_TAX_CONFIG,
    )
    updatePreview(values)
  }

  async function refresh(): Promise<void> {
    const current = ++refreshRequestId
    setError('')

    try {
      const settings = await read()

      if (current !== refreshRequestId) {
        return
      }

      const values = settingsToFormValues(settings)
      values.profileType = getActiveProfile()
      applyAppPreferences(values)

      if (!formDirty) {
        applyValues(values)
        setSaveState('saved', 'All changes saved')
      }
      elements.theme.value = readTheme(doc)
    } catch (error) {
      if (current !== refreshRequestId) {
        return
      }

      setSaveState('error', 'Settings could not be loaded')
      setError(
        error instanceof Error ? error.message : 'Settings could not be loaded.',
      )
    }
  }

  let signaturePad: SignaturePad | null = null

  function ensureSignaturePad(): SignaturePad | null {
    if (signaturePad) {
      return signaturePad
    }

    if (!elements.signatureCanvas) {
      return null
    }

    try {
      signaturePad = new SignaturePad(elements.signatureCanvas)
      return signaturePad
    } catch {
      setError('Signature pad is not supported in this browser.')
      return null
    }
  }

  function openSignaturePad() {
    setError('')
    setNotice('')
    const pad = ensureSignaturePad()

    if (!pad) {
      return
    }

    if (elements.signaturePad) {
      elements.signaturePad.hidden = false
    }

    window.setTimeout(() => {
      pad.resize()
    }, 0)
  }

  function closeSignaturePad() {
    if (elements.signaturePad) {
      elements.signaturePad.hidden = true
    }
  }

  function saveSignatureFromPad() {
    const pad = ensureSignaturePad()

    if (!pad) {
      return
    }

    if (pad.isEmpty()) {
      setError('Draw your signature before using it.')
      return
    }

    try {
      const dataUrl = pad.toDataUrl(SIGNATURE_MAX_LENGTH)

      if (dataUrl.length > SIGNATURE_MAX_LENGTH) {
        setError('Signature is too large. Draw a smaller signature.')
        return
      }

      const input = doc.querySelector<HTMLInputElement>(
        '[data-settings-input="profileSignature"]',
      )
      if (input) {
        input.value = dataUrl
        handleInput()
      }
      closeSignaturePad()
      setNotice('Signature applied.')
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Could not save the signature.',
      )
    }
  }

  async function handleSubmit(event?: Event) {
    event?.preventDefault()
    setError('')
    setNotice('')
    clearFormErrors(doc, 'settings')

    const values = readForm()
    values.profileType = getActiveProfile()
    const errors = validateSettings(values)

    if (Object.keys(errors).length > 0) {
      for (const [field, message] of Object.entries(errors)) {
        const element = doc.querySelector<HTMLElement>(
          `[data-settings-field-error="${field}"]`,
        )

        if (element) {
          element.textContent = message
          element.hidden = false
        }

        if (field !== 'profileType') {
          const input = doc.querySelector<HTMLElement>(
            `[data-settings-input="${field}"]`,
          )
          input?.setAttribute('aria-invalid', 'true')
        }
      }

      setSaveState('error', 'Fix the highlighted fields before saving')
      const firstField = Object.keys(errors)[0] ?? 'businessName'
      revealSettingsSectionForField(firstField)
      focusFirstField(doc, firstField, 'settings')
      return
    }

    elements.save.disabled = true
    setSaveState('saving', 'Saving changes…')

    try {
      await write(formValuesToSettings(values))
      applyAppPreferences(values)
      const theme = readThemeSelect()
      storeTheme(theme)
      applyTheme(doc, theme)
      formDirty = false
      setSaveState('saved', 'All changes saved')
      updatePreview(values)
      view?.dispatchEvent(new CustomEvent('paynote:data-changed'))
    } catch (error) {
      setSaveState('error', 'Save failed')
      setError(
        error instanceof Error ? error.message : 'Settings could not be saved.',
      )
    } finally {
      elements.save.disabled = false
    }
  }

  async function handleReset() {
    const ok = await confirmDialog({
      title: 'Load default settings?',
      message: 'Reset the form to default settings? Nothing is saved until you click Save.',
      confirmLabel: 'Load defaults',
      cancelLabel: 'Cancel',
      tone: 'warning',
    })
    if (!ok) {
      return
    }

    markDirty()
    applyValues(DEFAULT_SETTINGS)
    elements.theme.value = 'system'
    setNotice('Default values loaded. Click Save to apply them.')
  }

  function handleThemeChange() {
    const theme = readThemeSelect()
    applyTheme(doc, theme)
  }

  function handleInput() {
    markDirty()
    updatePreview(readForm())
  }

  function setPasswordMessage(text: string, kind: 'error' | 'notice') {
    if (elements.passwordError) {
      elements.passwordError.textContent = kind === 'error' ? text : ''
      elements.passwordError.hidden = kind !== 'error' || !text
    }
    if (elements.passwordNotice) {
      elements.passwordNotice.textContent = kind === 'notice' ? text : ''
      elements.passwordNotice.hidden = kind !== 'notice' || !text
    }
  }

  async function handlePasswordSubmit(event: Event) {
    event.preventDefault()
    if (!elements.passwordForm || !elements.passwordCurrent || !elements.passwordNew || !elements.passwordConfirm) {
      return
    }

    const currentPassword = elements.passwordCurrent.value
    const newPassword = elements.passwordNew.value
    const confirmPassword = elements.passwordConfirm.value

    if (!currentPassword) {
      setPasswordMessage('Enter your current password.', 'error')
      elements.passwordCurrent.focus()
      return
    }

    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setPasswordMessage('Password must be at least 8 characters and include a letter and a number.', 'error')
      elements.passwordNew.focus()
      return
    }

    if (newPassword !== confirmPassword) {
      setPasswordMessage('Passwords do not match.', 'error')
      elements.passwordConfirm.focus()
      return
    }

    setPasswordMessage('', 'error')
    if (elements.passwordSubmit) {
      elements.passwordSubmit.disabled = true
    }

    try {
      const res = await fetch(`${serverBaseUrl()}/api/auth/change-password`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: { message?: string } | string
      }

      if (!res.ok || !payload.ok) {
        const message =
          typeof payload.error === 'string'
            ? payload.error
            : payload.error?.message ?? 'Could not update password.'
        setPasswordMessage(message, 'error')
        return
      }

      elements.passwordForm.reset()
      setPasswordMessage('Password updated.', 'notice')
    } catch (error) {
      setPasswordMessage(
        error instanceof Error ? error.message : 'Could not update password.',
        'error',
      )
    } finally {
      if (elements.passwordSubmit) {
        elements.passwordSubmit.disabled = false
      }
    }
  }

  function closeProfileDialog() {
    if (elements.profileDialog.open) {
      elements.profileDialog.close()
    } else {
      elements.profileDialog.removeAttribute('open')
    }
  }

  function showProfileDialog(next: DbProfile) {
    const active = getActiveProfile()
    const nextLabel = databaseConfigFor(next).label
    const activeLabel = databaseConfigFor(active).label

    pendingProfile = next
    elements.profileDialogMessage.textContent = `Switch to the ${nextLabel} workspace? ${activeLabel} and ${nextLabel} keep separate records. The current view will refresh in place.`
    elements.profileDialogConfirm.disabled = false
    elements.profileDialogCancel.disabled = false

    if (!elements.profileDialog.open) {
      if (typeof elements.profileDialog.showModal === 'function') {
        elements.profileDialog.showModal()
      } else {
        elements.profileDialog.setAttribute('open', '')
      }
    }

    elements.profileDialogConfirm.focus()
  }

  function cancelProfileSwitch() {
    if (switchingProfile) {
      return
    }

    pendingProfile = null
    elements.profileDialogConfirm.disabled = false
    elements.profileDialogCancel.disabled = false
    closeProfileDialog()

    const active = getActiveProfile()

    for (const radio of doc.querySelectorAll<HTMLInputElement>(
      '[data-settings-input="profileType"]',
    )) {
      radio.checked = radio.value === active
    }

    updatePreview({ ...readForm(), profileType: active })
  }

  function handleProfileDialogCancel(event: Event) {
    event.preventDefault()
    cancelProfileSwitch()
  }

  async function confirmProfileSwitch() {
    if (!pendingProfile || switchingProfile) {
      return
    }

    const next = pendingProfile
    const nextLabel = databaseConfigFor(next).label
    pendingProfile = null
    switchingProfile = true
    formDirty = false
    setError('')
    setNotice('')
    elements.profileDialogMessage.textContent = `Switching to the ${nextLabel} workspace…`
    elements.profileDialogConfirm.disabled = true
    elements.profileDialogCancel.disabled = true

    try {
      await switchProfile(next)
      view?.dispatchEvent(
        new CustomEvent<DbProfile>('paynote:profile-changed', { detail: next }),
      )
      closeProfileDialog()
      switchingProfile = false
      await refresh().catch(() => {})
      setNotice(`Switched to the ${nextLabel} workspace.`)
    } catch (error) {
      const active = getActiveProfile()

      for (const radio of doc.querySelectorAll<HTMLInputElement>(
        '[data-settings-input="profileType"]',
      )) {
        radio.checked = radio.value === active
      }

      updatePreview({ ...readForm(), profileType: active })
      pendingProfile = next
      elements.profileDialogMessage.textContent = `Could not switch to the ${nextLabel} workspace. ${error instanceof Error ? error.message : 'Try again.'}`
      elements.profileDialogConfirm.disabled = false
      elements.profileDialogCancel.disabled = false
      switchingProfile = false
      setError(
        error instanceof Error
          ? error.message
          : 'The workspace could not be switched.',
      )
    }
  }

  function handleProfileTypeChange() {
    const values = readForm()
    const active = getActiveProfile()
    const next = values.profileType

    if (!isDbProfile(next) || next === active) {
      updatePreview(values)
      return
    }

    showProfileDialog(next)
  }

  elements.form.addEventListener('submit', handleSubmit)
  elements.reset.addEventListener('click', () => { void handleReset() })
  elements.theme.addEventListener('change', handleThemeChange)
  elements.form.addEventListener('input', handleInput)
  elements.form.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement | null

    if (target?.dataset.settingsInput === 'profileType') {
      handleProfileTypeChange()
    }
  })
  elements.profileDialog.addEventListener('cancel', handleProfileDialogCancel)
  elements.profileDialogConfirm.addEventListener('click', confirmProfileSwitch)
  elements.profileDialogCancel.addEventListener('click', cancelProfileSwitch)
  elements.passwordForm?.addEventListener('submit', handlePasswordSubmit)
  elements.signatureDraw?.addEventListener('click', openSignaturePad)
  elements.signatureClear?.addEventListener('click', clearSignature)
  elements.signaturePadUndo?.addEventListener('click', () => {
    ensureSignaturePad()?.undo()
    setError('')
  })
  elements.signaturePadClear?.addEventListener('click', () => {
    ensureSignaturePad()?.clear()
    setError('')
  })
  elements.signaturePadSave?.addEventListener('click', saveSignatureFromPad)
  elements.signaturePadCancel?.addEventListener('click', closeSignaturePad)
  for (const link of settingsNavLinks) {
    link.addEventListener('click', handleSettingsNavClick)
  }

  const securityAvailable = getAppMode() === 'selfhosted'
  if (elements.securityNav) {
    elements.securityNav.hidden = !securityAvailable
  }
  if (elements.securitySection) {
    elements.securitySection.hidden = !securityAvailable
  }
  elements.taxCountry?.addEventListener('change', handleCountryChange)
  elements.taxPresetDialog?.addEventListener(
    'cancel',
    handleTaxPresetDialogCancel,
  )
  elements.taxPresetDialogConfirm?.addEventListener(
    'click',
    confirmTaxPresetChange,
  )
  elements.taxPresetDialogCancel?.addEventListener(
    'click',
    cancelTaxPresetChange,
  )
  elements.taxEnabled?.addEventListener('change', handleTaxEnabledChange)
  elements.taxName?.addEventListener('input', handleTaxTerminologyChange)
  elements.taxRateLabel?.addEventListener('input', handleTaxTerminologyChange)
  elements.taxAmountLabel?.addEventListener('input', handleTaxTerminologyChange)
  elements.taxNetLabel?.addEventListener('input', handleTaxTerminologyChange)
  elements.taxAddRule?.addEventListener('click', addTaxRule)
  elements.taxRules?.addEventListener('click', handleTaxRulesClick)

  function revealSettingsNavLink(link: HTMLButtonElement) {
    const nav = link.closest<HTMLElement>('.settings-nav')

    if (!nav || nav.scrollWidth <= nav.clientWidth) {
      return
    }

    const navRect = nav.getBoundingClientRect()
    const linkRect = link.getBoundingClientRect()
    const left =
      nav.scrollLeft +
      (linkRect.left - navRect.left) -
      (nav.clientWidth - linkRect.width) / 2

    nav.scrollTo?.({ left: Math.max(0, left), behavior: 'smooth' })
  }

  function setActiveSettingsSection(id: string, scroll = false) {
    const section = settingsSections.find((item) => item.id === id)

    if (!section) {
      return
    }

    activeSettingsSection = id
    let activeLink: HTMLButtonElement | null = null

    for (const link of settingsNavLinks) {
      const active = link.dataset.settingsNav === id
      link.classList.toggle('is-active', active)

      if (active) {
        activeLink = link
        link.setAttribute('aria-current', 'true')
      } else {
        link.removeAttribute('aria-current')
      }
    }

    for (const item of settingsSections) {
      if (item.id === 'settings-security') {
        item.hidden = !securityAvailable || item !== section
      } else {
        item.hidden = item !== section
      }
    }

    if (activeLink) {
      revealSettingsNavLink(activeLink)
    }

    if (scroll) {
      section.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    }
  }

  function handleSettingsNavClick(event: Event) {
    const link = event.currentTarget as HTMLButtonElement
    const id = link.dataset.settingsNav

    if (id) {
      setActiveSettingsSection(id, true)
    }
  }

  function revealSettingsSectionForField(field: string) {
    const target =
      doc.querySelector<HTMLElement>(
        `[data-settings-field-error="${field}"]`,
      ) ??
      doc.querySelector<HTMLElement>(`[data-settings-input="${field}"]`)
    const section = target?.closest<HTMLElement>('[data-settings-section]')

    if (section?.id) {
      setActiveSettingsSection(section.id)
    }
  }

  function handleDataChanged() {
    formDirty = false
    void refresh()
  }

  const handleResize = () => {
    signaturePad?.resize()
  }
  view?.addEventListener('resize', handleResize)
  view?.addEventListener('paynote:data-changed', handleDataChanged)

  applyTheme(doc, readTheme(doc))
  elements.theme.value = readTheme(doc)
  setActiveSettingsSection(activeSettingsSection)

  void refresh()

  return {
    refresh,
    destroy() {
      elements.form.removeEventListener('submit', handleSubmit)
      elements.form.removeEventListener('input', handleInput)
      elements.profileDialog.removeEventListener(
        'cancel',
        handleProfileDialogCancel,
      )
      elements.profileDialogConfirm.removeEventListener(
        'click',
        confirmProfileSwitch,
      )
      elements.profileDialogCancel.removeEventListener(
        'click',
        cancelProfileSwitch,
      )
      elements.passwordForm?.removeEventListener('submit', handlePasswordSubmit)
      elements.signatureDraw?.removeEventListener('click', openSignaturePad)
      elements.signatureClear?.removeEventListener('click', clearSignature)
      elements.signaturePadUndo?.removeEventListener('click', () => ensureSignaturePad()?.undo())
      elements.signaturePadClear?.removeEventListener('click', () => {
        ensureSignaturePad()?.clear()
        setError('')
      })
      elements.signaturePadSave?.removeEventListener('click', saveSignatureFromPad)
      elements.signaturePadCancel?.removeEventListener('click', closeSignaturePad)
      for (const link of settingsNavLinks) {
        link.removeEventListener('click', handleSettingsNavClick)
      }
      elements.taxCountry?.removeEventListener('change', handleCountryChange)
      elements.taxPresetDialog?.removeEventListener(
        'cancel',
        handleTaxPresetDialogCancel,
      )
      elements.taxPresetDialogConfirm?.removeEventListener(
        'click',
        confirmTaxPresetChange,
      )
      elements.taxPresetDialogCancel?.removeEventListener(
        'click',
        cancelTaxPresetChange,
      )
      elements.taxEnabled?.removeEventListener('change', handleTaxEnabledChange)
      elements.taxName?.removeEventListener('input', handleTaxTerminologyChange)
      elements.taxRateLabel?.removeEventListener(
        'input',
        handleTaxTerminologyChange,
      )
      elements.taxAmountLabel?.removeEventListener(
        'input',
        handleTaxTerminologyChange,
      )
      elements.taxNetLabel?.removeEventListener(
        'input',
        handleTaxTerminologyChange,
      )
      elements.taxAddRule?.removeEventListener('click', addTaxRule)
      elements.taxRules?.removeEventListener('click', handleTaxRulesClick)
      view?.removeEventListener('resize', handleResize)
      view?.removeEventListener('paynote:data-changed', handleDataChanged)
      signaturePad?.destroy()
      signaturePad = null
    },
  }
}
