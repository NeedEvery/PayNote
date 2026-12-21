import { createApp } from './app/app.ts'
import { createBackupPage } from './app/backup.ts'
import { createCustomerPage } from './app/customer-page.ts'
import { createDashboard } from './app/dashboard.ts'

import { createPropertyPage } from './app/property-page.ts'
import { createReceiptPage } from './app/receipt-page.ts'
import { openReceiptVerification } from './app/receipt-verification.ts'
import { createReports } from './app/reports.ts'
import { createTransactionsPage, createLoansPage, createAccountsPage } from './app/finance-page.ts'
import { applyTheme, createSettingsPage, readTheme } from './app/settings.ts'
import { installGlobalErrorHandling } from './app/error-handling.ts'
import { applyModeCopy } from './app/mode-copy.ts'
import { createAdminPage } from './app/admin-page.ts'
import { getCurrentServerUser, logoutServerSession, setCurrentServerUser, type ServerUser } from './services/server-session.ts'
import { setWorkspaceVisible } from './app/workspace-visibility.ts'
import { setupMobileNav } from './app/mobile-nav.ts'
import {
  clearSharedReceiptUrl,
  markSharedReceiptNoIndex,
  openSharedReceipt,
} from './app/shared-receipt.ts'
import { getDatabaseClient } from './services/database.ts'
import { applyServerProfilePreference, syncDatabaseClientProfile } from './services/profile.ts'
import { getAppMode } from './services/app-mode.ts'
import { eraseStoredDatabase } from './services/encrypted-store.ts'
import { DbError } from './db/errors.ts'
import { refreshAppPreferences } from './services/preferences.ts'
import { readReceiptShareToken } from './services/receipt-share.ts'
import { readVerificationToken } from './domain/verification.ts'

applyTheme(document, readTheme(document))
installGlobalErrorHandling(document)
applyModeCopy(document, getAppMode())
installMobileTableLabels(document)
registerServiceWorker()

let bootstrapped = false
const verificationToken = readVerificationToken(location.href)
const shareToken = readReceiptShareToken(location.href)

if (verificationToken) {
  setWorkspaceVisible(document, false)
  clearVerificationUrl(window)
  void openReceiptVerification(document, verificationToken)
} else if (shareToken) {
  markSharedReceiptNoIndex(document)
  void openSharedReceipt(document, shareToken).then((loaded) => {
    if (loaded) {
      clearSharedReceiptUrl(window)
    }
  })
} else if (getAppMode() === 'selfhosted') {
  setWorkspaceVisible(document, false)
  void bootstrapSelfHosted(document)
} else {
  void bootstrapOffline(document)
}


async function bootstrapOffline(root: Document): Promise<void> {
  setWorkspaceVisible(root, false)
  try {
    await getDatabaseClient().init()
    bootstrapWorkspace()
  } catch (error) {
    showWorkspaceUnavailable(root, error)
  }
}

function isRecoverableLocalDatabaseError(error: unknown): boolean {
  return (
    error instanceof DbError &&
    (error.code === 'DB_UNSUPPORTED' || error.code === 'DB_CORRUPT')
  )
}

function clearVerificationUrl(view: Window): void {
  const url = new URL(view.location.href)
  const hash = url.hash.replace(/^#/, '')
  if (!hash.startsWith('/verify?')) return

  url.hash = '#/verify'
  if (url.toString() === view.location.href) return
  view.history.replaceState(view.history.state, '', url.toString())
}

function showWorkspaceUnavailable(root: Document, error: unknown): void {
  const message =
    error instanceof Error
      ? error.message
      : 'The local workspace could not be opened.'
  const escapedMessage = message.replace(/</g, '&lt;')
  const recoverable = isRecoverableLocalDatabaseError(error)
  const action = recoverable
    ? '<button class="button button-danger" type="button" data-erase-local>Erase old local data and start fresh</button><p class="auth-description" data-erase-status hidden></p>'
    : ''

  root.body.innerHTML = `<main class="auth-screen"><div class="auth-card"><div class="auth-heading"><p class="auth-eyebrow">Workspace unavailable</p><h1 class="auth-title">PayNote could not open</h1><p class="auth-description">${escapedMessage}</p>${action}</div></div></main>`

  const button = root.querySelector<HTMLButtonElement>('[data-erase-local]')
  const status = root.querySelector<HTMLElement>('[data-erase-status]')

  button?.addEventListener('click', () => {
    button.disabled = true

    if (status) {
      status.hidden = false
      status.textContent = 'Erasing old local data…'
    }

    void eraseStoredDatabase()
      .then(() => {
        location.reload()
      })
      .catch((eraseError: unknown) => {
        button.disabled = false

        if (status) {
          status.textContent =
            eraseError instanceof Error
              ? eraseError.message
              : 'The old local data could not be erased.'
        }
      })
  })
}
function serverBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
  return typeof env?.PAYNOTE_API_BASE === 'string' ? env.PAYNOTE_API_BASE : ''
}

interface AuthConfig {
  ok?: boolean
  authenticated?: boolean
  user?: ServerUser | null
  publicSignupEnabled?: boolean
  registrationOpen?: boolean
  signupNotice?: string
  allowedEmailDomains?: string[]
  hasAdmin?: boolean
}

interface AuthRegistration {
  publicSignupEnabled: boolean
  registrationOpen: boolean
  signupNotice: string
  allowedEmailDomains: string[]
}

async function fetchAuthConfig(): Promise<AuthConfig> {
  try {
    const res = await fetch(`${serverBaseUrl()}/api/auth/session`, {
      credentials: 'include',
      headers: { accept: 'application/json' },
    })
    const payload = (await res.json().catch(() => null)) as AuthConfig | null
    if (!res.ok || !payload) return { authenticated: false, publicSignupEnabled: true, registrationOpen: true }
    return payload
  } catch {
    return { authenticated: false, publicSignupEnabled: true, registrationOpen: true }
  }
}

async function bootstrapSelfHosted(root: Document): Promise<void> {
  const session = await fetchAuthConfig()
  if (session.authenticated && session.user) {
    setCurrentServerUser(session.user)
    applyServerProfilePreference(session.user)
    if (session.user.passwordResetRequired) {
      renderPasswordReset(root, session.user)
      return
    }
    try {
      if (session.user.role !== 'admin') {
        await getDatabaseClient().init()
      }
      bootstrapWorkspace()
      return
    } catch (error) {
      void error
    }
  }
  renderServerAuth(root, async (user) => {
    setCurrentServerUser(user)
    applyServerProfilePreference(user)
    if (user.passwordResetRequired) {
      renderPasswordReset(root, user)
      return
    }
    if (user.role !== 'admin') {
      await getDatabaseClient().init()
    }
    bootstrapWorkspace()
  }, {
    publicSignupEnabled: session.publicSignupEnabled !== false,
    registrationOpen: session.registrationOpen ?? (session.publicSignupEnabled !== false),
    signupNotice: typeof session.signupNotice === 'string' ? session.signupNotice : '',
    allowedEmailDomains: Array.isArray(session.allowedEmailDomains)
      ? session.allowedEmailDomains.filter((domain): domain is string => typeof domain === 'string')
      : [],
  })
}

function renderServerAuth(root: Document, onReady: (user: ServerUser) => Promise<void>, registration: AuthRegistration): void {
  const publicSignupEnabled = registration.publicSignupEnabled
  const signupAvailable = registration.registrationOpen
  root.querySelector('[data-server-auth]')?.remove()
  setWorkspaceVisible(root, false)
  root.title = 'Sign in · PayNote'

  const main = root.createElement('main')
  main.setAttribute('data-server-auth', '')
  main.className = 'auth-screen'
  main.innerHTML = `
    <div class="auth-card">
      <div class="auth-brand">
        <span class="brand-mark" aria-hidden="true">
          <svg class="icon" viewBox="0 0 24 24"><path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z"/><path d="M14 2v5h5"/><path d="M9 13h6"/><path d="M9 17h4"/></svg>
        </span>
        <span class="brand-copy">
          <strong>PayNote</strong>
          <small>Self-hosted workspace</small>
        </span>
      </div>

      <div class="auth-heading">
        <p class="auth-eyebrow">Secure access</p>
        <h1 class="auth-title" id="auth-title">Sign in to PayNote</h1>
        <p class="auth-description" id="auth-desc">Use your workspace account to access transactions and settings.</p>
        <p class="auth-notice" data-auth-notice hidden></p>
      </div>

      <form class="form auth-form" data-auth-form novalidate>
        <label class="field" data-auth-name-field hidden>
          <span class="field-label">Full name</span>
          <input id="pn-name" class="input" type="text" autocomplete="name" name="name" placeholder="Your name" />
        </label>
        <label class="field">
          <span class="field-label">Email address</span>
          <input id="pn-email" class="input" type="email" autocomplete="username" name="email" placeholder="you@example.com" spellcheck="false" />
        </label>
        <label class="field">
          <span class="field-label">Password</span>
          <span class="password-field">
            <input id="pn-pass" class="input" type="password" autocomplete="current-password" name="password" placeholder="Enter your password" />
            <button class="password-toggle" type="button" data-password-toggle aria-label="Show password" aria-pressed="false">
              <svg class="icon" aria-hidden="true"><use href="#icon-eye"></use></svg>
            </button>
          </span>
        </label>
        <p class="form-error" id="pn-auth-msg" role="status" aria-live="polite" hidden></p>
        <button id="pn-login" class="button button-primary auth-submit" type="submit">Sign in</button>
        <div class="auth-divider" data-auth-divider aria-hidden="true"><span>New to this workspace?</span></div>
        <button id="pn-register" class="button button-secondary auth-submit" type="button">Create account</button>
        <p class="field-hint auth-hint" data-auth-register-hint hidden>New accounts need at least 8 characters, including a letter and a number.</p>
        <p class="field-hint auth-hint" data-auth-register-disabled hidden>Public signup is disabled. Contact an administrator for access.</p>
      </form>
    </div>
  `
  root.body.appendChild(main)

  const authNotice = main.querySelector<HTMLElement>('[data-auth-notice]')
  if (authNotice && registration.signupNotice) {
    authNotice.textContent = registration.signupNotice
    authNotice.hidden = false
  }

  const form = main.querySelector<HTMLFormElement>('[data-auth-form]')
  const email = main.querySelector<HTMLInputElement>('#pn-email')
  const pass = main.querySelector<HTMLInputElement>('#pn-pass')
  const passToggle = main.querySelector<HTMLButtonElement>('[data-password-toggle]')
  passToggle?.addEventListener('click', () => {
    if (!pass) return
    const show = pass.type === 'password'
    pass.type = show ? 'text' : 'password'
    passToggle.setAttribute('aria-pressed', String(show))
    passToggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password')
    passToggle.querySelector('use')?.setAttribute('href', show ? '#icon-eye-off' : '#icon-eye')
    pass.focus()
  })
  const nameInput = main.querySelector<HTMLInputElement>('#pn-name')
  const nameField = main.querySelector<HTMLElement>('[data-auth-name-field]')
  const msg = main.querySelector<HTMLParagraphElement>('#pn-auth-msg')
  const login = main.querySelector<HTMLButtonElement>('#pn-login')
  const register = main.querySelector<HTMLButtonElement>('#pn-register')
  const registerHint = main.querySelector<HTMLElement>('[data-auth-register-hint]')
  const registerDisabled = main.querySelector<HTMLElement>('[data-auth-register-disabled]')
  const title = main.querySelector<HTMLElement>('#auth-title')
  const desc = main.querySelector<HTMLElement>('#auth-desc')
  const divider = main.querySelector<HTMLElement>('[data-auth-divider]')
  let registerMode = false

  const setMessage = (text: string, tone: 'error' | 'info' = 'error') => {
    if (!msg) return
    msg.textContent = text
    msg.hidden = text === ''
    msg.classList.toggle('auth-message-info', tone === 'info')
  }

  const setBusy = (busy: boolean) => {
    if (login) login.disabled = busy
    if (register) register.disabled = busy
    if (email) email.disabled = busy
    if (pass) pass.disabled = busy
    if (passToggle) passToggle.disabled = busy
    if (nameInput) nameInput.disabled = busy
  }

  const syncMode = () => {
    if (nameField) nameField.hidden = !registerMode
    if (login) login.textContent = registerMode ? 'Create account' : 'Sign in'
    if (register) register.textContent = registerMode ? 'Back to sign in' : 'Create account'
    if (title) title.textContent = registerMode ? 'Create your account' : 'Sign in to PayNote'
    if (desc) desc.textContent = registerMode ? 'Create a private workspace account.' : 'Use your workspace account to access transactions and settings.'
    if (divider) divider.hidden = registerMode
    if (registerHint) {
      registerHint.hidden = registerMode ? false : !signupAvailable
      registerHint.textContent = registration.allowedEmailDomains.length > 0
        ? `New accounts are limited to ${registration.allowedEmailDomains.join(', ')}.`
        : 'New accounts need at least 8 characters, including a letter and a number.'
    }
    if (registerDisabled) {
      registerDisabled.hidden = signupAvailable
      registerDisabled.textContent = publicSignupEnabled
        ? 'Registration is currently closed.'
        : 'Public signup is disabled. Contact an administrator for access.'
    }
    if (registerMode && !signupAvailable) {
      setMessage(publicSignupEnabled ? 'Registration is currently closed.' : 'Public signup is disabled. Contact an administrator for access.')
    } else {
      setMessage('')
    }
  }

  const run = async (path: '/api/auth/login' | '/api/auth/register') => {
    if (!email || !pass) return

    const emailValue = email.value.trim()
    const passwordValue = pass.value
    const isRegister = path === '/api/auth/register'

    if (isRegister && !signupAvailable) {
      setMessage(publicSignupEnabled ? 'Registration is currently closed.' : 'Public signup is disabled. Contact an administrator for access.')
      return
    }

    if (!emailValue || !emailValue.includes('@')) {
      setMessage('Enter a valid email address.')
      email.focus()
      return
    }

    if (!passwordValue) {
      setMessage('Enter your password.')
      pass.focus()
      return
    }

    if (
      isRegister &&
      (passwordValue.length < 8 || !/[A-Za-z]/.test(passwordValue) || !/[0-9]/.test(passwordValue))
    ) {
      setMessage('Password must be at least 8 characters and include a letter and a number.')
      pass.focus()
      return
    }

    setMessage(isRegister ? 'Creating your account…' : 'Signing in…', 'info')
    setBusy(true)
    try {
      const res = await fetch(`${serverBaseUrl()}${path}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: emailValue, password: passwordValue, name: nameInput?.value?.trim() ?? '' }),
      })
      const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string | { message?: string }; user?: ServerUser }
      if (!res.ok || !payload.ok || !payload.user) {
        const err = payload.error
        setMessage(typeof err === 'string' ? err : err?.message ?? 'Unable to sign in. Please try again.')
        return
      }
      await onReady(payload.user)
      main.remove()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to sign in. Please try again.')
    } finally {
      if (root.contains(main)) {
        setBusy(false)
      }
    }
  }

  form?.addEventListener('submit', (event) => {
    event.preventDefault()
    void run(registerMode ? '/api/auth/register' : '/api/auth/login')
  })
  register?.addEventListener('click', () => {
    if (!signupAvailable && !registerMode) {
      registerMode = true
      syncMode()
      return
    }
    registerMode = !registerMode
    syncMode()
  })
  syncMode()
}

function renderPasswordReset(root: Document, user: ServerUser): void {
  root.querySelector('[data-server-auth]')?.remove()
  setWorkspaceVisible(root, false)
  root.title = 'Reset password · PayNote'
  const main = root.createElement('main')
  main.setAttribute('data-server-auth', '')
  main.className = 'auth-screen'
  main.innerHTML = `
    <div class="auth-card">
      <div class="auth-heading">
        <p class="auth-eyebrow">Password reset required</p>
        <h1 class="auth-title">Set a new password</h1>
        <p class="auth-description">Your administrator requires a password change before you can continue.</p>
      </div>
      <form class="form auth-form" data-reset-form novalidate>
        <label class="field"><span class="field-label">Temporary password</span><input id="pn-current" class="input" type="password" autocomplete="current-password" placeholder="Enter temporary password" /></label>
        <label class="field"><span class="field-label">New Password</span><input id="pn-newpass" class="input" type="password" autocomplete="new-password" placeholder="Enter new password" /></label>
        <label class="field"><span class="field-label">Confirm New Password</span><input id="pn-confirm" class="input" type="password" autocomplete="new-password" placeholder="Re-enter new password" /></label>
        <p class="auth-notice">Use at least 8 characters, including a letter and a number.</p>
        <p class="form-error" id="pn-reset-msg" role="status" aria-live="polite" hidden></p>
        <button class="button button-primary auth-submit" type="submit">Update password</button>
        <button class="button button-secondary auth-submit" type="button" id="pn-reset-logout">Sign out</button>
      </form>
    </div>`
  root.body.appendChild(main)
  const form = main.querySelector<HTMLFormElement>('[data-reset-form]')
  const current = main.querySelector<HTMLInputElement>('#pn-current')
  const next = main.querySelector<HTMLInputElement>('#pn-newpass')
  const confirm = main.querySelector<HTMLInputElement>('#pn-confirm')
  const msg = main.querySelector<HTMLParagraphElement>('#pn-reset-msg')
  const logout = main.querySelector<HTMLButtonElement>('#pn-reset-logout')
  const setMessage = (text: string) => { if (!msg) return; msg.textContent = text; msg.hidden = !text }
  logout?.addEventListener('click', async () => {
    await fetch(`${serverBaseUrl()}/api/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => {})
    setCurrentServerUser(null)
    main.remove()
    void bootstrapSelfHosted(root)
  })
  form?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const currentPassword = current?.value ?? ''
    const newPassword = next?.value ?? ''
    const confirmPassword = confirm?.value ?? ''
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setMessage('Password must be at least 8 characters and include a letter and a number.')
      return
    }
    if (newPassword !== confirmPassword) {
      setMessage('Passwords do not match.')
      return
    }
    setMessage('')
    const res = await fetch(`${serverBaseUrl()}/api/auth/change-password`, {
      method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    })
    const payload = await res.json().catch(() => ({})) as any
    if (!res.ok || !payload.ok) { setMessage(payload?.error?.message ?? payload?.error ?? 'Could not update password.'); return }
    const nextUser = (payload.user ?? { ...user, passwordResetRequired: false }) as ServerUser
    setCurrentServerUser(nextUser)
    applyServerProfilePreference(nextUser)
    main.remove()
    if (nextUser.role !== 'admin') {
      if (nextUser.activeProfile) await syncDatabaseClientProfile(nextUser.activeProfile)
      await getDatabaseClient().init()
    }
    bootstrapWorkspace()
  })
}

function bootstrapWorkspace() {
  if (bootstrapped) {
    window.dispatchEvent(new CustomEvent('paynote:data-changed'))
    return
  }

  const role = getCurrentServerUser()?.role === 'admin' ? 'admin' : 'user'
  const mode = getAppMode()
  bootstrapped = true
  setWorkspaceVisible(document, role)

  const userLogout = document.querySelector<HTMLButtonElement>('[data-server-logout]')
  if (userLogout) {
    userLogout.hidden = mode !== 'selfhosted' || role !== 'user'
    userLogout.onclick = () => { void logoutServerSession() }
  }
  const adminLogout = document.querySelector<HTMLButtonElement>('[data-admin-logout]')
  if (adminLogout) adminLogout.onclick = () => { void logoutServerSession() }

  if (role === 'admin') {
    if (!window.location.hash.startsWith('#/admin')) window.location.hash = '#/admin'
    void createAdminPage(document)
    return
  }

  if (window.location.hash.startsWith('#/admin')) window.location.hash = '#/'

  setupMobileNav(document)
  void refreshAppPreferences().catch(() => {})
  createApp(document, undefined, 'user')
  createDashboard(document)
  createReceiptPage(document)
  createCustomerPage(document)
  createPropertyPage(document)
  createReports(document)
  createBackupPage(document)
  createSettingsPage(document)
  createTransactionsPage(document, 'income')
  createTransactionsPage(document, 'expense')
  createAccountsPage(document)
  createLoansPage(document)
}

function installMobileTableLabels(root: Document): void {
  const labelTables = () => {
    for (const table of root.querySelectorAll<HTMLTableElement>('[data-mobile-table] table')) {
      const headers = Array.from(
        table.querySelectorAll<HTMLTableCellElement>('thead th'),
      ).map((header, index, all) => {
        const text = header.textContent?.trim() ?? ''
        return text || (index === all.length - 1 ? 'Actions' : '')
      })

      for (const cell of table.querySelectorAll<HTMLTableCellElement>('tbody td')) {
        const label = headers[cell.cellIndex]
        if (label) cell.dataset.label = label
      }
    }
  }

  labelTables()

  if (typeof MutationObserver === 'undefined') return

  const observer = new MutationObserver(labelTables)
  for (const table of root.querySelectorAll('[data-mobile-table] table')) {
    observer.observe(table, { childList: true, subtree: true })
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.port === '5173') {
    return
  }

  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => {
      // Offline support is optional; the app works without it.
    })
  })
}
