export type DialogTone = 'default' | 'danger' | 'warning' | 'success'

interface DialogBaseOptions {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: DialogTone
}

export interface ConfirmDialogOptions extends DialogBaseOptions {
  dismissible?: boolean
}

export interface AlertDialogOptions extends Omit<DialogBaseOptions, 'cancelLabel'> {
  dismissible?: boolean
}

export interface PromptDialogOptions extends DialogBaseOptions {
  inputLabel: string
  inputPlaceholder?: string
  inputType?: string
  inputValue?: string
  required?: boolean
  validate?: (value: string) => string | null
  dismissible?: boolean
}

type DialogMode =
  | { kind: 'confirm'; options: ConfirmDialogOptions; resolve: (v: boolean) => void }
  | { kind: 'alert'; options: AlertDialogOptions; resolve: () => void }
  | { kind: 'prompt'; options: PromptDialogOptions; resolve: (v: string | null) => void }

let active: DialogMode | null = null
let queue: Array<() => void> = []
let dialogEl: HTMLDialogElement | null = null
let titleEl: HTMLElement | null = null
let messageEl: HTMLElement | null = null
let formEl: HTMLFormElement | null = null
let inputWrapEl: HTMLElement | null = null
let inputLabelEl: HTMLElement | null = null
let inputEl: HTMLInputElement | null = null
let inputErrorEl: HTMLElement | null = null
let confirmBtn: HTMLButtonElement | null = null
let cancelBtn: HTMLButtonElement | null = null
let lastFocus: HTMLElement | null = null

function ensureDialog(doc: Document): HTMLDialogElement {
  if (dialogEl && dialogEl.ownerDocument === doc) return dialogEl

  const dlg = doc.createElement('dialog')
  dlg.className = 'app-dialog'
  dlg.setAttribute('data-app-dialog', '')
  dlg.innerHTML = `
    <form class="app-dialog-panel" data-app-dialog-form method="dialog" novalidate>
      <h2 class="card-title" data-app-dialog-title id="app-dialog-title"></h2>
      <p class="card-description" data-app-dialog-message id="app-dialog-message"></p>
      <label class="field" data-app-dialog-input-wrap hidden>
        <span class="field-label" data-app-dialog-input-label></span>
        <input class="input" data-app-dialog-input />
        <span class="field-error" data-app-dialog-input-error hidden></span>
      </label>
      <div class="form-actions app-dialog-actions">
        <button class="button button-secondary" type="button" data-app-dialog-cancel>Cancel</button>
        <button class="button button-primary" type="submit" data-app-dialog-confirm>OK</button>
      </div>
    </form>`
  dlg.setAttribute('aria-labelledby', 'app-dialog-title')
  dlg.setAttribute('aria-describedby', 'app-dialog-message')
  doc.body.appendChild(dlg)

  dialogEl = dlg
  titleEl = dlg.querySelector('[data-app-dialog-title]')
  messageEl = dlg.querySelector('[data-app-dialog-message]')
  formEl = dlg.querySelector('[data-app-dialog-form]')
  inputWrapEl = dlg.querySelector('[data-app-dialog-input-wrap]')
  inputLabelEl = dlg.querySelector('[data-app-dialog-input-label]')
  inputEl = dlg.querySelector('[data-app-dialog-input]')
  inputErrorEl = dlg.querySelector('[data-app-dialog-input-error]')
  confirmBtn = dlg.querySelector('[data-app-dialog-confirm]')
  cancelBtn = dlg.querySelector('[data-app-dialog-cancel]')

  cancelBtn?.addEventListener('click', () => {
    closeWith('cancel')
  })

  dlg.addEventListener('cancel', (event) => {
    event.preventDefault()
    if (active?.kind === 'alert') closeWith('confirm')
    else closeWith('cancel')
  })

  dlg.addEventListener('click', (event) => {
    if (event.target === dlg) {
      if (active?.kind === 'alert') closeWith('confirm')
      else closeWith('cancel')
    }
  })

  formEl?.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!active) return
    if (active.kind === 'prompt') {
      const value = inputEl?.value ?? ''
      const err = active.options.validate?.(value) ?? (active.options.required !== false && !value.trim() ? 'This field is required.' : null)
      if (err) {
        if (inputErrorEl) { inputErrorEl.textContent = err; inputErrorEl.hidden = false }
        inputEl?.setAttribute('aria-invalid', 'true')
        inputEl?.focus()
        return
      }
    }
    closeWith('confirm')
  })

  return dlg
}

function setTone(btn: HTMLButtonElement | null, tone: DialogTone | undefined) {
  if (!btn) return
  btn.className = 'button ' + (tone === 'danger' ? 'button-danger' : tone === 'warning' ? 'button-primary' : 'button-primary')
}

function openDialog(mode: DialogMode) {
  const doc = document
  const dlg = ensureDialog(doc)
  active = mode
  lastFocus = (doc.activeElement instanceof HTMLElement ? doc.activeElement : null)

  const o = mode.options
  if (titleEl) titleEl.textContent = o.title
  if (messageEl) messageEl.textContent = o.message
  if (confirmBtn) {
    confirmBtn.textContent = o.confirmLabel ?? (mode.kind === 'alert' ? 'OK' : 'Confirm')
    setTone(confirmBtn, o.tone)
  }
  if (cancelBtn) {
    const cancelLabel = 'cancelLabel' in o ? o.cancelLabel : undefined
    cancelBtn.textContent = cancelLabel ?? 'Cancel'
    cancelBtn.hidden = mode.kind === 'alert'
  }

  const prompt = mode.kind === 'prompt'
  if (inputWrapEl) inputWrapEl.hidden = !prompt
  if (inputErrorEl) { inputErrorEl.textContent = ''; inputErrorEl.hidden = true }
  if (inputEl) {
    inputEl.value = prompt ? (mode.options.inputValue ?? '') : ''
    inputEl.placeholder = prompt ? (mode.options.inputPlaceholder ?? '') : ''
    inputEl.type = prompt ? (mode.options.inputType ?? 'text') : 'text'
    inputEl.removeAttribute('aria-invalid')
  }
  if (inputLabelEl) inputLabelEl.textContent = prompt ? mode.options.inputLabel : ''

  dlg.returnValue = ''
  if (typeof (dlg as any).showModal === 'function') {
    if (!(dlg as any).open) (dlg as any).showModal()
  } else {
    dlg.setAttribute('open', '')
  }

  const focusTarget = prompt ? inputEl : confirmBtn
  setTimeout(() => focusTarget?.focus(), 0)
}

function closeWith(action: 'confirm' | 'cancel') {
  if (!active) return
  const mode = active
  active = null
  if (dialogEl) {
    if (typeof (dialogEl as any).close === 'function') {
      try { (dialogEl as any).close() } catch { dialogEl.removeAttribute('open') }
    } else {
      dialogEl.removeAttribute('open')
    }
  }

  if (mode.kind === 'confirm') mode.resolve(action === 'confirm')
  else if (mode.kind === 'alert') mode.resolve()
  else mode.resolve(action === 'confirm' ? (inputEl?.value ?? '') : null)

  const focus = lastFocus
  lastFocus = null
  focus?.focus?.()
  const next = queue.shift()
  if (next) next()
}

function enqueue<T>(run: (resolve: (v: T) => void) => void): Promise<T> {
  return new Promise<T>((resolve) => {
    const start = () => run(resolve)
    if (active) queue.push(start)
    else start()
  })
}

export function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  return enqueue<boolean>((resolve) => openDialog({ kind: 'confirm', options, resolve }))
}

export function alertDialog(options: AlertDialogOptions): Promise<void> {
  return enqueue<void>((resolve) => openDialog({ kind: 'alert', options, resolve }))
}

export function promptDialog(options: PromptDialogOptions): Promise<string | null> {
  return enqueue<string | null>((resolve) => openDialog({ kind: 'prompt', options, resolve }))
}
