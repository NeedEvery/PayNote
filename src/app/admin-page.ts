import { getCurrentServerUser } from '../services/server-session.ts'
import { downloadTextFile, timestampedFilename, toCsv } from '../utils/csv.ts'

function serverBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
  return typeof env?.PAYNOTE_API_BASE === 'string' ? env.PAYNOTE_API_BASE : ''
}

type AdminEvent = { id: string; action: string; actorUserId: string | null; targetUserId: string | null; metadata: unknown; ip: string | null; createdAt: string }
type AdminUser = { id: string; email: string; name: string; role: string; status: string; passwordResetRequired: boolean; createdAt: string; updatedAt: string; lastLoginAt: string | null }
type RegistrationSettings = {
  publicSignupEnabled: boolean
  registrationOpen: boolean
  signupNotice: string
  allowedEmailDomains: string[]
  signupMaxUsers: number
  signupRateLimitPerHour: number
}

const ACTION_LABELS: Record<string, string> = {
  'admin.user.create': 'User created',
  'admin.user.status': 'Status changed',
  'admin.user.role': 'Role changed',
  'admin.user.password_reset': 'Password reset',
  'admin.user.delete': 'User deleted',
  'admin.settings.update': 'Signup changed',
  'admin.backup.snapshot': 'Backup snapshot',
  'user.password_changed': 'Password changed',
}

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action
}

function actionKind(action: string): string {
  if (action.includes('delete')) return 'delete'
  if (action.includes('create')) return 'create'
  if (action.includes('reset') || action.includes('password')) return 'security'
  if (action.includes('backup')) return 'backup'
  if (action.includes('settings')) return 'settings'
  if (action.includes('status') || action.includes('role')) return 'update'
  return 'default'
}

function relativeTime(iso: string): string {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return iso
  const diff = Date.now() - time
  const seconds = Math.round(diff / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d ago`
  return String(iso).slice(0, 10)
}

export async function createAdminPage(root: Document): Promise<void> {
  const shell = root.querySelector<HTMLElement>('[data-admin-shell]')
  if (!shell) return
  const user = getCurrentServerUser()
  if (user?.role !== 'admin') {
    shell.hidden = true
    return
  }

  const status = root.querySelector<HTMLElement>('[data-admin-status]')
  const usersHost = root.querySelector<HTMLElement>('[data-admin-users]')
  const accessHost = root.querySelector<HTMLElement>('[data-admin-access-users]')
  const signupToggle = root.querySelector<HTMLInputElement>('[data-admin-signup]')
  const createForm = root.querySelector<HTMLFormElement>('[data-admin-create-form]')
  const msg = root.querySelector<HTMLElement>('[data-admin-msg]')
  const auditBody = root.querySelector<HTMLElement>('[data-admin-audit-body]')
  const auditEmpty = root.querySelector<HTMLElement>('[data-admin-audit-empty]')
  const auditRefresh = root.querySelector<HTMLButtonElement>('[data-admin-audit-refresh]')
  const signupStatus = root.querySelector<HTMLElement>('[data-admin-signup-status]')
  const systemSignup = root.querySelector<HTMLElement>('[data-admin-system-signup]')
  const sectionTitle = root.querySelector<HTMLElement>('[data-admin-section-title]')
  const badge = root.querySelector<HTMLElement>('[data-admin-user-badge]')
  const statUsers = root.querySelector<HTMLElement>('[data-admin-stat-users]')
  const statActive = root.querySelector<HTMLElement>('[data-admin-stat-active]')
  const statDisabled = root.querySelector<HTMLElement>('[data-admin-stat-disabled]')
  const statAdmins = root.querySelector<HTMLElement>('[data-admin-stat-admins]')
  const statUsersDetail = root.querySelector<HTMLElement>('[data-admin-stat-users-detail]')
  const statActiveDetail = root.querySelector<HTMLElement>('[data-admin-stat-active-detail]')
  const statDisabledDetail = root.querySelector<HTMLElement>('[data-admin-stat-disabled-detail]')
  const statAdminsDetail = root.querySelector<HTMLElement>('[data-admin-stat-admins-detail]')
  const recentHost = root.querySelector<HTMLElement>('[data-admin-recent]')
  const recentEmpty = root.querySelector<HTMLElement>('[data-admin-recent-empty]')
  const signupBadge = root.querySelector<HTMLElement>('[data-admin-signup-badge]')
  const resetModal = root.querySelector<HTMLElement>('[data-admin-reset-modal]')
  const resetForm = root.querySelector<HTMLFormElement>('[data-admin-reset-form]')
  const resetInput = root.querySelector<HTMLInputElement>('[data-admin-reset-input]')
  const resetError = root.querySelector<HTMLElement>('[data-admin-reset-error]')
  const resetDescription = root.querySelector<HTMLElement>('[data-admin-reset-description]')
  const resetEmail = root.querySelector<HTMLElement>('[data-admin-reset-email]')
  const resetGenerate = root.querySelector<HTMLButtonElement>('[data-admin-reset-generate]')
  const resetSubmit = root.querySelector<HTMLButtonElement>('[data-admin-reset-submit]')
  const resetCancelButtons = Array.from(root.querySelectorAll<HTMLElement>('[data-admin-reset-cancel]'))
  const nameModal = root.querySelector<HTMLElement>('[data-admin-name-modal]')
  const nameForm = root.querySelector<HTMLFormElement>('[data-admin-name-form]')
  const nameInput = root.querySelector<HTMLInputElement>('[data-admin-name-input]')
  const nameError = root.querySelector<HTMLElement>('[data-admin-name-error]')
  const nameDescription = root.querySelector<HTMLElement>('[data-admin-name-description]')
  const nameSubmit = root.querySelector<HTMLButtonElement>('[data-admin-name-submit]')
  const nameCancelButtons = Array.from(root.querySelectorAll<HTMLElement>('[data-admin-name-cancel]'))
  const deleteModal = root.querySelector<HTMLElement>('[data-admin-delete-modal]')
  const deleteError = root.querySelector<HTMLElement>('[data-admin-delete-error]')
  const deleteDescription = root.querySelector<HTMLElement>('[data-admin-delete-description]')
  const deleteConfirm = root.querySelector<HTMLButtonElement>('[data-admin-delete-confirm]')
  const deleteCancelButtons = Array.from(root.querySelectorAll<HTMLElement>('[data-admin-delete-cancel]'))
  const userSearch = root.querySelector<HTMLInputElement>('[data-admin-user-search]')
  const userRole = root.querySelector<HTMLSelectElement>('[data-admin-user-role]')
  const userStatus = root.querySelector<HTMLSelectElement>('[data-admin-user-status]')
  const userReset = root.querySelector<HTMLSelectElement>('[data-admin-user-reset]')
  const userSort = root.querySelector<HTMLSelectElement>('[data-admin-user-sort]')
  const userCount = root.querySelector<HTMLElement>('[data-admin-user-count]')
  const signupChart = root.querySelector<HTMLElement>('[data-admin-signup-chart]')
  const signupSummary = root.querySelector<HTMLElement>('[data-admin-signup-summary]')
  const healthReset = root.querySelector<HTMLElement>('[data-admin-health-reset]')
  const healthNever = root.querySelector<HTMLElement>('[data-admin-health-never]')
  const healthDormant = root.querySelector<HTMLElement>('[data-admin-health-dormant]')
  const statusActive = root.querySelector<HTMLElement>('[data-admin-status-active]')
  const statusDisabled = root.querySelector<HTMLElement>('[data-admin-status-disabled]')
  const statusSuspended = root.querySelector<HTMLElement>('[data-admin-status-suspended]')
  const statusActiveBar = root.querySelector<HTMLElement>('[data-admin-status-active-bar]')
  const statusDisabledBar = root.querySelector<HTMLElement>('[data-admin-status-disabled-bar]')
  const statusSuspendedBar = root.querySelector<HTMLElement>('[data-admin-status-suspended-bar]')
  const lastActivity = root.querySelector<HTMLElement>('[data-admin-last-activity]')
  const refreshButton = root.querySelector<HTMLButtonElement>('[data-admin-refresh]')
  const backupButton = root.querySelector<HTMLButtonElement>('[data-admin-backup]')
  const backupLast = root.querySelector<HTMLElement>('[data-admin-backup-last]')
  const backupStatus = root.querySelector<HTMLElement>('[data-admin-backup-status]')
  const auditSearch = root.querySelector<HTMLInputElement>('[data-admin-audit-search]')
  const auditAction = root.querySelector<HTMLSelectElement>('[data-admin-audit-action]')
  const auditActor = root.querySelector<HTMLInputElement>('[data-admin-audit-actor]')
  const auditCount = root.querySelector<HTMLElement>('[data-admin-audit-count]')
  const auditExport = root.querySelector<HTMLButtonElement>('[data-admin-audit-export]')
  const auditLoadMore = root.querySelector<HTMLButtonElement>('[data-admin-audit-loadmore]')
  const signupState = root.querySelector<HTMLElement>('[data-admin-signup-state]')
  const signupOpen = root.querySelector<HTMLElement>('[data-admin-signup-open]')
  const signupLink = root.querySelector<HTMLInputElement>('[data-admin-signup-link]')
  const signupCopy = root.querySelector<HTMLButtonElement>('[data-admin-signup-copy]')
  const signupCopyStatus = root.querySelector<HTMLElement>('[data-admin-signup-copy-status]')
  const signupForm = root.querySelector<HTMLFormElement>('[data-admin-signup-form]')
  const signupNotice = root.querySelector<HTMLTextAreaElement>('[data-admin-signup-notice]')
  const signupDomains = root.querySelector<HTMLInputElement>('[data-admin-signup-domains]')
  const signupMaxUsers = root.querySelector<HTMLInputElement>('[data-admin-signup-max-users]')
  const signupRateLimit = root.querySelector<HTMLInputElement>('[data-admin-signup-rate-limit]')
  const signupError = root.querySelector<HTMLElement>('[data-admin-signup-error]')
  const signupRecentHost = root.querySelector<HTMLElement>('[data-admin-signup-recent]')
  const signupRecentEmpty = root.querySelector<HTMLElement>('[data-admin-signup-recent-empty]')
  const signupRecentCount = root.querySelector<HTMLElement>('[data-admin-signup-recent-count]')
  const signupRecentRefresh = root.querySelector<HTMLButtonElement>('[data-admin-signup-recent-refresh]')
  const signupPreview = root.querySelector<HTMLElement>('[data-admin-signup-preview]')
  const signupStatStatus = root.querySelector<HTMLElement>('[data-admin-signup-stat-status]')
  const signupStatCapacity = root.querySelector<HTMLElement>('[data-admin-signup-stat-capacity]')
  const signupStatMax = root.querySelector<HTMLElement>('[data-admin-signup-stat-max]')
  const signupStatRate = root.querySelector<HTMLElement>('[data-admin-signup-stat-rate]')
  const signupStatDomains = root.querySelector<HTMLElement>('[data-admin-signup-stat-domains]')
  const systemError = root.querySelector<HTMLElement>('[data-admin-system-error]')
  const systemHealth = root.querySelector<HTMLElement>('[data-admin-system-health]')
  const systemRefresh = root.querySelector<HTMLButtonElement>('[data-admin-system-refresh]')
  const sysAppVersion = root.querySelector<HTMLElement>('[data-admin-system-app-version]')
  const sysMode = root.querySelector<HTMLElement>('[data-admin-system-mode]')
  const sysBuilt = root.querySelector<HTMLElement>('[data-admin-system-built]')
  const sysNode = root.querySelector<HTMLElement>('[data-admin-system-node]')
  const sysPlatform = root.querySelector<HTMLElement>('[data-admin-system-platform]')
  const sysUptime = root.querySelector<HTMLElement>('[data-admin-system-uptime]')
  const sysMemory = root.querySelector<HTMLElement>('[data-admin-system-memory]')
  const sysServerTime = root.querySelector<HTMLElement>('[data-admin-system-server-time]')
  const sysDbPath = root.querySelector<HTMLElement>('[data-admin-system-db-path]')
  const sysSchema = root.querySelector<HTMLElement>('[data-admin-system-schema]')
  const sysJournal = root.querySelector<HTMLElement>('[data-admin-system-journal]')
  const sysSize = root.querySelector<HTMLElement>('[data-admin-system-size]')
  const sysCountUsers = root.querySelector<HTMLElement>('[data-admin-system-count-users]')
  const sysCountCustomers = root.querySelector<HTMLElement>('[data-admin-system-count-customers]')
  const sysCountProperties = root.querySelector<HTMLElement>('[data-admin-system-count-properties]')
  const sysCountReceipts = root.querySelector<HTMLElement>('[data-admin-system-count-receipts]')
  const sysCountSessions = root.querySelector<HTMLElement>('[data-admin-system-count-sessions]')
  const sysCountAudit = root.querySelector<HTMLElement>('[data-admin-system-count-audit]')
  const secCookies = root.querySelector<HTMLElement>('[data-admin-sec-cookies]')
  const secSecure = root.querySelector<HTMLElement>('[data-admin-sec-secure]')
  const secProxy = root.querySelector<HTMLElement>('[data-admin-sec-proxy]')
  const secCors = root.querySelector<HTMLElement>('[data-admin-sec-cors]')
  const secBackupKey = root.querySelector<HTMLElement>('[data-admin-sec-backup-key]')
  const secBackupDir = root.querySelector<HTMLElement>('[data-admin-sec-backup-dir]')
  const secAdminEmails = root.querySelector<HTMLElement>('[data-admin-sec-admin-emails]')
  const secPassword = root.querySelector<HTMLElement>('[data-admin-sec-password]')
  const secSession = root.querySelector<HTMLElement>('[data-admin-sec-session]')
  const secRateLogin = root.querySelector<HTMLElement>('[data-admin-sec-rate-login]')
  const secRateRegister = root.querySelector<HTMLElement>('[data-admin-sec-rate-register]')

  let allUsers: AdminUser[] = []
  let auditEvents: AdminEvent[] = []
  let auditLimit = 100
  let signupSettings: RegistrationSettings | null = null

  if (badge) badge.textContent = user.name || user.email

  const say = (text: string, ok = true) => {
    if (!msg) return
    msg.textContent = text
    msg.className = ok ? 'form-hint' : 'form-error'
    msg.hidden = !text
  }

  const api = async (path: string, init?: RequestInit) => {
    const res = await fetch(`${serverBaseUrl()}${path}`, {
      credentials: 'include',
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
      ...init,
    })
    const payload = (await res.json().catch(() => ({}))) as any
    if (!res.ok || payload?.ok === false) {
      throw new Error(payload?.error?.message ?? payload?.error ?? `Request failed (${res.status})`)
    }
    return payload
  }

  let resetTarget: any | null = null

  const closeResetModal = () => {
    if (resetModal) resetModal.hidden = true
    resetTarget = null
    if (resetError) { resetError.hidden = true; resetError.textContent = '' }
    if (resetInput) resetInput.value = ''
    if (resetEmail) resetEmail.textContent = '—'
    if (resetSubmit) resetSubmit.disabled = false
  }

  const openResetModal = (account: any) => {
    if (!resetModal) return
    resetTarget = account
    if (resetInput) resetInput.value = ''
    if (resetError) { resetError.hidden = true; resetError.textContent = '' }
    if (resetEmail) resetEmail.textContent = account.email
    if (resetDescription) resetDescription.textContent = 'Set a temporary password for this account. The user must change it after signing in.'
    if (resetGenerate) resetGenerate.disabled = false
    if (resetSubmit) resetSubmit.disabled = false
    resetModal.hidden = false
    resetInput?.focus()
  }

  let deleteTarget: AdminUser | null = null

  const closeDeleteModal = () => {
    if (deleteModal) deleteModal.hidden = true
    deleteTarget = null
    if (deleteError) { deleteError.hidden = true; deleteError.textContent = '' }
    if (deleteConfirm) deleteConfirm.disabled = false
  }

  const openDeleteModal = (account: AdminUser) => {
    if (!deleteModal) return
    deleteTarget = account
    if (deleteError) { deleteError.hidden = true; deleteError.textContent = '' }
    if (deleteDescription) deleteDescription.textContent = `Delete ${account.email}? This removes the account and its workspace data.`
    if (deleteConfirm) deleteConfirm.disabled = false
    deleteModal.hidden = false
    deleteConfirm?.focus()
  }

  const resetPasswordAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const resetPasswordDigits = '23456789'
  const randomChar = (chars: string) => {
    const buffer = new Uint32Array(1)
    globalThis.crypto.getRandomValues(buffer)
    const index = (buffer[0] ?? 0) % chars.length
    return chars.charAt(index)
  }
  resetGenerate?.addEventListener('click', () => {
    if (!resetInput) return
    let value = ''
    for (let i = 0; i < 10; i += 1) value += randomChar(resetPasswordAlphabet)
    value += randomChar(resetPasswordDigits) + randomChar(resetPasswordDigits)
    resetInput.value = `Pn-${value}`
    resetInput.focus()
    if (resetError) { resetError.hidden = true; resetError.textContent = '' }
  })

  for (const btn of resetCancelButtons) btn.addEventListener('click', closeResetModal)
  for (const btn of deleteCancelButtons) btn.addEventListener('click', closeDeleteModal)
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    const gdriveGuideModal = root.querySelector<HTMLElement>('[data-admin-gdrive-guide-modal]')
    if (resetModal && !resetModal.hidden) {
      e.preventDefault()
      closeResetModal()
    } else if (nameModal && !nameModal.hidden) {
      e.preventDefault()
      closeNameModal()
    } else if (deleteModal && !deleteModal.hidden) {
      e.preventDefault()
      closeDeleteModal()
    } else if (gdriveGuideModal && !gdriveGuideModal.hidden) {
      e.preventDefault()
      gdriveGuideModal.hidden = true
    }
  })

  resetForm?.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (!resetTarget) return
    const target = resetTarget
    const password = resetInput?.value ?? ''
    if (password.length < 8) {
      if (resetError) { resetError.hidden = false; resetError.textContent = 'Use at least 8 characters.' }
      return
    }
    if (resetSubmit) resetSubmit.disabled = true
    try {
      await api(`/api/admin/users/${encodeURIComponent(target.id)}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ password, requireReset: true }),
      })
      closeResetModal()
      await load()
      say('Password reset. Share the temporary password securely with the user.')
    } catch (e2) {
      if (resetSubmit) resetSubmit.disabled = false
      if (resetError) {
        resetError.hidden = false
        resetError.textContent = e2 instanceof Error ? e2.message : 'Failed to reset password.'
      }
    }
  })

  deleteConfirm?.addEventListener('click', async () => {
    if (!deleteTarget) return
    const target = deleteTarget
    if (deleteConfirm) deleteConfirm.disabled = true
    try {
      await api(`/api/admin/users/${encodeURIComponent(target.id)}`, { method: 'DELETE' })
      closeDeleteModal()
      await load()
      say('User deleted.')
    } catch (e2) {
      if (deleteConfirm) deleteConfirm.disabled = false
      if (deleteError) {
        deleteError.hidden = false
        deleteError.textContent = e2 instanceof Error ? e2.message : 'Failed to delete user.'
      }
    }
  })

  let nameTarget: AdminUser | null = null

  const closeNameModal = () => {
    if (nameModal) nameModal.hidden = true
    nameTarget = null
    if (nameError) { nameError.hidden = true; nameError.textContent = '' }
    if (nameInput) nameInput.value = ''
    if (nameSubmit) nameSubmit.disabled = false
  }

  const openNameModal = (account: AdminUser) => {
    if (!nameModal) return
    nameTarget = account
    if (nameInput) nameInput.value = account.name ?? ''
    if (nameError) { nameError.hidden = true; nameError.textContent = '' }
    if (nameDescription) nameDescription.textContent = `Update the display name for ${account.email}.`
    if (nameSubmit) nameSubmit.disabled = false
    nameModal.hidden = false
    nameInput?.focus()
  }

  for (const btn of nameCancelButtons) btn.addEventListener('click', closeNameModal)

  nameForm?.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (!nameTarget) return
    const target = nameTarget
    const name = (nameInput?.value ?? '').trim()
    if (!name) {
      if (nameError) { nameError.hidden = false; nameError.textContent = 'Enter a display name.' }
      return
    }
    if (nameSubmit) nameSubmit.disabled = true
    try {
      await api(`/api/admin/users/${encodeURIComponent(target.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      })
      closeNameModal()
      await load()
      say('Name updated.')
    } catch (e2) {
      if (nameSubmit) nameSubmit.disabled = false
      if (nameError) {
        nameError.hidden = false
        nameError.textContent = e2 instanceof Error ? e2.message : 'Failed to update name.'
      }
    }
  })

  const renderUsers = (users: AdminUser[], host: HTMLElement | null, mode: 'manage' | 'access') => {
    if (!host) return
    host.innerHTML = ''
    for (const u of users) {
      const row = root.createElement('div')
      row.className = 'admin-user-row'
      const meta = root.createElement('div')
      meta.className = 'admin-user-meta'
      const title = root.createElement('strong')
      title.textContent = u.name || u.email
      const line1 = root.createElement('div')
      line1.className = 'field-hint'
      line1.textContent = `${u.email} · ${u.role} · ${u.status}${u.passwordResetRequired ? ' · reset required' : ''}`
      const line2 = root.createElement('div')
      line2.className = 'field-hint'
      line2.textContent = `Created ${String(u.createdAt).slice(0, 10)}${u.lastLoginAt ? ` · Last login ${String(u.lastLoginAt).slice(0, 16).replace('T', ' ')}` : ''}`
      meta.append(title, line1, line2)

      const actions = root.createElement('div')
      actions.className = 'admin-user-actions'

      const toggle = root.createElement('button')
      toggle.className = 'button button-secondary button-small'
      toggle.type = 'button'
      toggle.textContent = u.status === 'active' ? 'Disable' : 'Enable'
      toggle.addEventListener('click', async () => {
        try {
          await api(`/api/admin/users/${encodeURIComponent(u.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: u.status === 'active' ? 'disabled' : 'active' }),
          })
          await load()
          say('User updated.')
        } catch (e) { say(e instanceof Error ? e.message : 'Failed.', false) }
      })

      const reset = root.createElement('button')
      reset.className = 'button button-secondary button-small'
      reset.type = 'button'
      reset.textContent = 'Reset password'
      reset.addEventListener('click', () => {
        openResetModal(u)
      })

      actions.append(toggle, reset)
      if (mode === 'manage') {
        const role = root.createElement('button')
        role.className = 'button button-secondary button-small'
        role.type = 'button'
        role.textContent = u.role === 'admin' ? 'Demote' : 'Make admin'
        role.addEventListener('click', async () => {
          try {
            await api(`/api/admin/users/${encodeURIComponent(u.id)}`, {
              method: 'PATCH',
              body: JSON.stringify({ role: u.role === 'admin' ? 'user' : 'admin' }),
            })
            await load()
            say('Role updated.')
          } catch (e) { say(e instanceof Error ? e.message : 'Failed.', false) }
        })

        const editName = root.createElement('button')
        editName.className = 'button button-secondary button-small'
        editName.type = 'button'
        editName.textContent = 'Edit name'
        editName.addEventListener('click', () => { openNameModal(u) })

        const del = root.createElement('button')
        del.className = 'button button-danger button-small'
        del.type = 'button'
        del.textContent = 'Delete'
        del.addEventListener('click', () => { openDeleteModal(u) })
        actions.append(role, editName, del)
      }
      row.append(meta, actions)
      host.append(row)
    }
  }

  const cell = (text: string) => {
    const td = root.createElement('td')
    td.textContent = text
    return td
  }

  const filteredUsers = (): AdminUser[] => {
    const query = (userSearch?.value ?? '').trim().toLowerCase()
    const role = userRole?.value ?? ''
    const state = userStatus?.value ?? ''
    const reset = userReset?.value ?? ''
    const sort = userSort?.value ?? 'newest'
    let list = allUsers.filter((u) => {
      if (query && !`${u.name} ${u.email}`.toLowerCase().includes(query)) return false
      if (role && u.role !== role) return false
      if (state && u.status !== state) return false
      if (reset === 'required' && !u.passwordResetRequired) return false
      if (reset === 'ok' && u.passwordResetRequired) return false
      return true
    })
    const lastLogin = (u: AdminUser) => (u.lastLoginAt ? Date.parse(u.lastLoginAt) : 0)
    list = [...list].sort((a, b) => {
      if (sort === 'oldest') return Date.parse(a.createdAt) - Date.parse(b.createdAt)
      if (sort === 'name') return (a.name || a.email).localeCompare(b.name || b.email)
      if (sort === 'login') return lastLogin(b) - lastLogin(a)
      return Date.parse(b.createdAt) - Date.parse(a.createdAt)
    })
    return list
  }

  const applyUserFilters = () => {
    const list = filteredUsers()
    renderUsers(list, usersHost, 'manage')
    if (userCount) userCount.textContent = `${list.length} of ${allUsers.length} users`
  }

  const renderSignupChart = (users: AdminUser[]) => {
    if (!signupChart) return
    const now = new Date()
    const buckets: { key: string; label: string; count: number }[] = []
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      buckets.push({ key, label: d.toLocaleString('en', { month: 'short' }), count: 0 })
    }
    const index = new Map(buckets.map((b) => [b.key, b]))
    for (const u of users) {
      const bucket = index.get(String(u.createdAt).slice(0, 7))
      if (bucket) bucket.count += 1
    }
    const max = Math.max(1, ...buckets.map((b) => b.count))
    signupChart.replaceChildren()
    for (const b of buckets) {
      const col = root.createElement('div')
      col.className = 'chart-row admin-chart-col'
      const value = root.createElement('span')
      value.className = 'chart-value admin-chart-value'
      value.textContent = String(b.count)
      const bars = root.createElement('div')
      bars.className = 'chart-bars admin-chart-bars'
      const bar = root.createElement('span')
      bar.className = 'chart-series-bar chart-series-brand admin-chart-bar'
      const fill = root.createElement('span')
      fill.className = 'chart-series-fill'
      fill.style.height = b.count === 0 ? '0%' : `${Math.max(4, Math.round((b.count / max) * 100))}%`
      bar.title = `${b.label}: ${b.count}`
      bar.append(fill)
      bars.append(bar)
      const label = root.createElement('span')
      label.className = 'chart-label admin-chart-label'
      label.textContent = b.label
      col.append(value, bars, label)
      signupChart.append(col)
    }
    const monthCount = buckets[buckets.length - 1]?.count ?? 0
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
    const weekCount = users.filter((u) => Date.parse(u.createdAt) >= weekAgo).length
    if (signupSummary) signupSummary.textContent = `${monthCount} new this month · ${weekCount} in the last 7 days`
  }

  const renderStatusBreakdown = (users: AdminUser[]) => {
    const counts = { active: 0, disabled: 0, suspended: 0 }
    for (const u of users) {
      if (u.status === 'active') counts.active += 1
      else if (u.status === 'suspended') counts.suspended += 1
      else counts.disabled += 1
    }
    const total = users.length || 1
    if (statusActive) statusActive.textContent = String(counts.active)
    if (statusDisabled) statusDisabled.textContent = String(counts.disabled)
    if (statusSuspended) statusSuspended.textContent = String(counts.suspended)
    if (statusActiveBar) statusActiveBar.style.width = `${(counts.active / total) * 100}%`
    if (statusDisabledBar) statusDisabledBar.style.width = `${(counts.disabled / total) * 100}%`
    if (statusSuspendedBar) statusSuspendedBar.style.width = `${(counts.suspended / total) * 100}%`
  }

  const renderDashboard = (users: AdminUser[]) => {
    renderSignupChart(users)
    renderStatusBreakdown(users)
    const now = Date.now()
    const dormantThreshold = 90 * 24 * 60 * 60 * 1000
    const resetCount = users.filter((u) => u.passwordResetRequired).length
    const neverCount = users.filter((u) => !u.lastLoginAt).length
    const dormantCount = users.filter((u) => u.lastLoginAt && now - Date.parse(u.lastLoginAt) > dormantThreshold).length
    if (healthReset) healthReset.textContent = String(resetCount)
    if (healthNever) healthNever.textContent = String(neverCount)
    if (healthDormant) healthDormant.textContent = String(dormantCount)
  }

  const renderLastBackup = (events: AdminEvent[]) => {
    if (!backupLast) return
    const snapshot = events.find((ev) => ev.action === 'admin.backup.snapshot')
    if (!snapshot) {
      backupLast.textContent = 'No snapshot yet'
      backupLast.className = 'badge badge-neutral'
      backupLast.removeAttribute('title')
      return
    }
    backupLast.textContent = relativeTime(snapshot.createdAt)
    backupLast.className = 'badge badge-success'
    backupLast.title = String(snapshot.createdAt).replace('T', ' ').slice(0, 19)
  }

  const loadActivity = async () => {
    try {
      const payload = await api('/api/admin/audit?limit=100')
      const events = (payload.events ?? []) as AdminEvent[]
      if (recentHost) {
        recentHost.innerHTML = ''
        for (const ev of events.slice(0, 5)) {
          const row = root.createElement('div')
          row.className = 'admin-recent-row'
          const action = root.createElement('span')
          action.className = 'admin-recent-action'
          action.textContent = actionLabel(ev.action)
          const meta = root.createElement('span')
          meta.className = 'admin-recent-meta'
          meta.textContent = `${relativeTime(ev.createdAt)}${ev.actorUserId ? ` · ${ev.actorUserId}` : ''}`
          row.append(action, meta)
          recentHost.append(row)
        }
      }
      if (recentEmpty) recentEmpty.hidden = events.length > 0
      if (lastActivity) lastActivity.textContent = events[0] ? `Last activity ${relativeTime(events[0].createdAt)}` : 'No activity yet'
      renderLastBackup(events)
    } catch (e) {
      if (recentEmpty) {
        recentEmpty.hidden = false
        recentEmpty.textContent = e instanceof Error ? e.message : 'Failed to load recent activity.'
      }
    }
  }

  const syncAuditActions = () => {
    if (!auditAction) return
    const current = auditAction.value
    const actions = Array.from(new Set(auditEvents.map((ev) => ev.action))).sort()
    auditAction.innerHTML = ''
    const all = root.createElement('option')
    all.value = ''
    all.textContent = 'All actions'
    auditAction.append(all)
    for (const action of actions) {
      const option = root.createElement('option')
      option.value = action
      option.textContent = actionLabel(action)
      auditAction.append(option)
    }
    if (actions.includes(current)) auditAction.value = current
  }

  const filteredAudit = (): AdminEvent[] => {
    const query = (auditSearch?.value ?? '').trim().toLowerCase()
    const action = auditAction?.value ?? ''
    const actor = (auditActor?.value ?? '').trim().toLowerCase()
    return auditEvents.filter((ev) => {
      if (action && ev.action !== action) return false
      if (actor && !(ev.actorUserId ?? '').toLowerCase().includes(actor)) return false
      if (query) {
        const haystack = `${ev.action} ${ev.actorUserId ?? ''} ${ev.targetUserId ?? ''} ${ev.ip ?? ''} ${ev.metadata ? JSON.stringify(ev.metadata) : ''}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
  }

  const renderAudit = () => {
    if (!auditBody) return
    const list = filteredAudit()
    auditBody.innerHTML = ''
    for (const ev of list) {
      const tr = root.createElement('tr')
      const time = cell(relativeTime(ev.createdAt))
      time.title = String(ev.createdAt).replace('T', ' ').slice(0, 19)
      const actionCell = root.createElement('td')
      const actionBadge = root.createElement('span')
      actionBadge.className = `audit-action audit-action-${actionKind(ev.action)}`
      actionBadge.textContent = actionLabel(ev.action)
      actionCell.append(actionBadge)
      tr.append(
        time,
        actionCell,
        cell(ev.actorUserId ?? '—'),
        cell(ev.targetUserId ?? '—'),
        cell(ev.metadata ? JSON.stringify(ev.metadata) : ''),
      )
      auditBody.append(tr)
    }
    if (auditEmpty) {
      auditEmpty.hidden = list.length > 0
      auditEmpty.textContent = list.length === 0 && auditEvents.length > 0
        ? 'No events match these filters.'
        : 'No audit events yet.'
    }
    if (auditCount) auditCount.textContent = `${list.length} of ${auditEvents.length} events`
    if (auditLoadMore) auditLoadMore.hidden = auditEvents.length < auditLimit || auditLimit >= 500
  }

  const loadAudit = async () => {
    if (!auditBody) return
    try {
      const payload = await api(`/api/admin/audit?limit=${auditLimit}`)
      auditEvents = (payload.events ?? []) as AdminEvent[]
      if (auditEmpty) { auditEmpty.hidden = true; auditEmpty.textContent = 'No audit events yet.' }
      syncAuditActions()
      renderAudit()
    } catch (e) {
      if (auditEmpty) { auditEmpty.hidden = false; auditEmpty.textContent = e instanceof Error ? e.message : 'Failed to load audit logs.' }
    }
  }

  const signupLinkValue = () => `${window.location.origin}${window.location.pathname}`

  const renderSignupStats = (settings: RegistrationSettings) => {
    if (signupStatStatus) {
      signupStatStatus.textContent = settings.publicSignupEnabled ? 'Enabled' : 'Disabled'
      signupStatStatus.classList.toggle('is-success', settings.publicSignupEnabled)
      signupStatStatus.classList.toggle('is-danger', !settings.publicSignupEnabled)
    }
    if (signupStatCapacity) {
      const open = settings.publicSignupEnabled && settings.registrationOpen
      signupStatCapacity.textContent = !settings.publicSignupEnabled ? 'Closed' : open ? 'Open' : 'Full'
      signupStatCapacity.classList.toggle('is-success', open)
      signupStatCapacity.classList.toggle('is-danger', !open)
    }
    if (signupStatMax) signupStatMax.textContent = settings.signupMaxUsers === 0 ? 'Unlimited' : String(settings.signupMaxUsers)
    if (signupStatRate) signupStatRate.textContent = `${settings.signupRateLimitPerHour}/hr`
    if (signupStatDomains) signupStatDomains.textContent = settings.allowedEmailDomains.length === 0 ? 'Any' : String(settings.allowedEmailDomains.length)
  }

  const renderSignupPreview = (settings: RegistrationSettings) => {
    if (!signupPreview) return
    const lines: string[] = []
    if (!settings.publicSignupEnabled) {
      lines.push('Public signup is disabled. Contact an administrator for access.')
    } else {
      lines.push('Create your account')
      if (settings.signupNotice) lines.push(settings.signupNotice)
      if (settings.allowedEmailDomains.length > 0) {
        lines.push(`Accounts are limited to ${settings.allowedEmailDomains.join(', ')}.`)
      }
      if (settings.registrationOpen) {
        lines.push('New accounts need at least 8 characters, including a letter and a number.')
      } else {
        lines.push('Registration is currently closed because the account limit has been reached.')
      }
    }
    signupPreview.textContent = lines.join('\n')
  }

  const populateSignupSettings = (settings: RegistrationSettings) => {
    signupSettings = settings
    if (signupToggle) signupToggle.checked = settings.publicSignupEnabled
    if (signupState) {
      signupState.textContent = settings.publicSignupEnabled ? 'Enabled' : 'Disabled'
      signupState.className = settings.publicSignupEnabled ? 'badge badge-success' : 'badge badge-danger'
    }
    if (signupOpen) {
      signupOpen.textContent = !settings.publicSignupEnabled
        ? 'Public signup is disabled.'
        : settings.registrationOpen
          ? 'Public signup is open.'
          : 'Public signup is closed because the account limit has been reached.'
    }
    if (signupLink) signupLink.value = signupLinkValue()
    if (signupNotice) signupNotice.value = settings.signupNotice
    if (signupDomains) signupDomains.value = settings.allowedEmailDomains.join(', ')
    if (signupMaxUsers) signupMaxUsers.value = String(settings.signupMaxUsers)
    if (signupRateLimit) signupRateLimit.value = String(settings.signupRateLimitPerHour)
    renderSignupPreview(settings)
    renderSignupStats(settings)
  }

  const renderSignupFormPreview = () => {
    if (!signupSettings) return
    const allowedEmailDomains = (signupDomains?.value ?? '')
      .split(/[\s,]+/)
      .map((entry) => entry.trim().toLowerCase().replace(/^@+/, ''))
      .filter(Boolean)
    const rawMax = Number(signupMaxUsers?.value ?? signupSettings.signupMaxUsers)
    const maxUsers = Number.isFinite(rawMax) ? rawMax : 0
    const next = {
      ...signupSettings,
      signupNotice: (signupNotice?.value ?? '').trim(),
      allowedEmailDomains,
      signupMaxUsers: maxUsers,
      registrationOpen: signupSettings.publicSignupEnabled && (maxUsers === 0 || allUsers.length < maxUsers),
    }
    renderSignupPreview(next)
    renderSignupStats(next)
  }

  const loadSignupActivity = async () => {
    if (!signupRecentHost) return
    try {
      const payload = await api('/api/admin/audit?limit=500')
      const events = ((payload.events ?? []) as AdminEvent[]).filter((ev) => ev.action === 'user.self_register')
      const emails = new Map(allUsers.map((account) => [account.id, account.email]))
      const startOfToday = new Date()
      startOfToday.setHours(0, 0, 0, 0)
      const weekStart = Date.now() - 7 * 24 * 60 * 60 * 1000
      const todayCount = events.filter((ev) => Date.parse(ev.createdAt) >= startOfToday.getTime()).length
      const weekCount = events.filter((ev) => Date.parse(ev.createdAt) >= weekStart).length
      if (signupRecentCount) {
        signupRecentCount.textContent = `${events.length} total · ${todayCount} today · ${weekCount} in the last 7 days`
      }
      signupRecentHost.innerHTML = ''
      for (const ev of events.slice(0, 10)) {
        const row = document.createElement('div')
        row.className = 'admin-recent-row'
        const action = document.createElement('span')
        action.className = 'admin-recent-action'
        action.textContent = (ev.targetUserId && emails.get(ev.targetUserId)) || 'Self-registered account'
        const meta = document.createElement('span')
        meta.className = 'admin-recent-meta'
        meta.textContent = relativeTime(ev.createdAt)
        row.append(action, meta)
        signupRecentHost.append(row)
      }
      if (signupRecentEmpty) signupRecentEmpty.hidden = events.length > 0
    } catch (e) {
      if (signupRecentCount) signupRecentCount.textContent = e instanceof Error ? e.message : 'Failed to load self-registrations.'
    }
  }

  const load = async () => {
    const [settings, usersPayload] = await Promise.all([api('/api/admin/settings'), api('/api/admin/users')])
    const users = (usersPayload.users ?? []) as AdminUser[]
    allUsers = users
    const rawSettings = settings.settings ?? {}
    const publicSignupEnabled = Boolean(rawSettings.publicSignupEnabled)
    const registration: RegistrationSettings = {
      publicSignupEnabled,
      registrationOpen: Boolean(rawSettings.registrationOpen ?? publicSignupEnabled),
      signupNotice: typeof rawSettings.signupNotice === 'string' ? rawSettings.signupNotice : '',
      allowedEmailDomains: Array.isArray(rawSettings.allowedEmailDomains)
        ? rawSettings.allowedEmailDomains.filter((domain: unknown): domain is string => typeof domain === 'string')
        : [],
      signupMaxUsers: Number.isFinite(Number(rawSettings.signupMaxUsers)) ? Number(rawSettings.signupMaxUsers) : 0,
      signupRateLimitPerHour: Number.isFinite(Number(rawSettings.signupRateLimitPerHour)) ? Number(rawSettings.signupRateLimitPerHour) : 10,
    }
    populateSignupSettings(registration)
    if (signupStatus) signupStatus.textContent = publicSignupEnabled ? 'Public signup is ENABLED.' : 'Public signup is DISABLED.'
    if (signupBadge) {
      signupBadge.textContent = publicSignupEnabled ? 'Enabled' : 'Disabled'
      signupBadge.className = publicSignupEnabled ? 'badge badge-success' : 'badge badge-danger'
    }
    if (systemSignup) systemSignup.textContent = publicSignupEnabled ? 'Enabled' : 'Disabled'
    if (status) status.textContent = `${users.length} users`

    const activeCount = users.filter((u) => u.status === 'active').length
    const disabledCount = users.length - activeCount
    const adminCount = users.filter((u) => u.role === 'admin').length

    if (statUsers) statUsers.textContent = String(users.length)
    if (statActive) statActive.textContent = String(activeCount)
    if (statDisabled) statDisabled.textContent = String(disabledCount)
    if (statAdmins) statAdmins.textContent = String(adminCount)
    if (statUsersDetail) statUsersDetail.textContent = users.length === 1 ? '1 account' : `${users.length} accounts`
    if (statActiveDetail) statActiveDetail.textContent = users.length ? `${Math.round((activeCount / users.length) * 100)}% of accounts` : 'no accounts yet'
    if (statDisabledDetail) statDisabledDetail.textContent = disabledCount === 0 ? 'none blocked' : disabledCount === 1 ? '1 account blocked' : `${disabledCount} accounts blocked`
    if (statAdminsDetail) statAdminsDetail.textContent = adminCount === 1 ? '1 admin' : `${adminCount} admins`

    renderDashboard(users)
    applyUserFilters()
    renderUsers(users, accessHost, 'access')
    void loadActivity()
  }

  const formatBytes = (bytes: number): string => {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
    const value = bytes / 1024 ** exponent
    return `${exponent === 0 ? value : value.toFixed(value >= 10 ? 0 : 1)} ${units[exponent]}`
  }

  const formatUptime = (seconds: number): string => {
    if (!Number.isFinite(seconds) || seconds < 0) return '—'
    const days = Math.floor(seconds / 86400)
    const hours = Math.floor((seconds % 86400) / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    if (days > 0) return `${days}d ${hours}h`
    if (hours > 0) return `${hours}h ${minutes}m`
    return `${minutes}m`
  }

  const setBadge = (el: HTMLElement | null, text: string, tone: 'success' | 'danger' | 'neutral') => {
    if (!el) return
    el.textContent = text
    el.className = `badge badge-${tone}`
  }

  const setText = (el: HTMLElement | null, text: string) => {
    if (el) el.textContent = text
  }

  // Google Drive integration admin
  const gOverall = root.querySelector<HTMLElement>('[data-admin-gdrive-overall]')
  const gRefresh = root.querySelector<HTMLButtonElement>('[data-admin-gdrive-refresh]')
  const gForm = root.querySelector<HTMLFormElement>('[data-admin-gdrive-form]')
  const gClientId = root.querySelector<HTMLInputElement>('[data-admin-gdrive-client-id]')
  const gClientSecret = root.querySelector<HTMLInputElement>('[data-admin-gdrive-client-secret]')
  const gRedirect = root.querySelector<HTMLInputElement>('[data-admin-gdrive-redirect-uri]')
  const gScope = root.querySelector<HTMLInputElement>('[data-admin-gdrive-scope]')
  const gClientIdMask = root.querySelector<HTMLElement>('[data-admin-gdrive-client-id-mask]')
  const gSecretMask = root.querySelector<HTMLElement>('[data-admin-gdrive-client-secret-mask]')
  const gError = root.querySelector<HTMLElement>('[data-admin-gdrive-error]')
  const gMsg = root.querySelector<HTMLElement>('[data-admin-gdrive-msg]')
  const gSave = root.querySelector<HTMLButtonElement>('[data-admin-gdrive-save]')
  const gValidate = root.querySelector<HTMLButtonElement>('[data-admin-gdrive-validate]')
  const gTest = root.querySelector<HTMLButtonElement>('[data-admin-gdrive-test]')
  const gClear = root.querySelector<HTMLButtonElement>('[data-admin-gdrive-clear]')
  const gCopy = root.querySelector<HTMLButtonElement>('[data-admin-gdrive-copy-uri]')
  const gCopy2 = root.querySelector<HTMLButtonElement>('[data-admin-gdrive-copy-uri-2]')
  const gUseSuggested = root.querySelector<HTMLButtonElement>('[data-admin-gdrive-use-suggested]')
  const gStatConfig = root.querySelector<HTMLElement>('[data-admin-gdrive-stat-config]')
  const gStatKey = root.querySelector<HTMLElement>('[data-admin-gdrive-stat-key]')
  const gStatCallback = root.querySelector<HTMLElement>('[data-admin-gdrive-stat-callback]')
  const gStatConnections = root.querySelector<HTMLElement>('[data-admin-gdrive-stat-connections]')
  const gSource = root.querySelector<HTMLElement>('[data-admin-gdrive-source]')
  const gStatusClientId = root.querySelector<HTMLElement>('[data-admin-gdrive-status-client-id]')
  const gStatusSecret = root.querySelector<HTMLElement>('[data-admin-gdrive-status-secret]')
  const gStatusRedirect = root.querySelector<HTMLElement>('[data-admin-gdrive-status-redirect]')
  const gStatusKey = root.querySelector<HTMLElement>('[data-admin-gdrive-status-key]')
  const gUpdated = root.querySelector<HTMLElement>('[data-admin-gdrive-updated]')
  const gGuideUri = root.querySelector<HTMLElement>('[data-admin-gdrive-guide-uri]')
  const gConnectedCount = root.querySelector<HTMLElement>('[data-admin-gdrive-connected-count]')
  const gGuideModal = root.querySelector<HTMLElement>('[data-admin-gdrive-guide-modal]')
  const gGuideOpenButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-admin-gdrive-setup-guide]'))
  const gGuideCloseButtons = Array.from(root.querySelectorAll<HTMLElement>('[data-admin-gdrive-guide-close]'))

  const gSuggestedRedirect = () => `${window.location.origin}/api/integrations/google/callback`
  const gSetMsg = (text: string, ok = true) => {
    if (gMsg) { gMsg.textContent = text; gMsg.className = ok ? 'field-hint' : 'form-error'; gMsg.hidden = !text }
    if (gError) { gError.hidden = ok || !text; gError.textContent = ok ? '' : text }
  }
  const gPayload = () => ({ clientId: gClientId?.value.trim() ?? '', clientSecret: gClientSecret?.value ?? '', redirectUri: gRedirect?.value.trim() ?? '', scope: gScope?.value.trim() ?? '' })

  const renderGDrive = (status: any, connections?: any) => {
    const configured = Boolean(status?.configured)
    const keyOk = Boolean(status?.encryptionKeyConfigured)
    setBadge(gOverall, configured ? 'Configured' : 'Not configured', configured ? 'success' : 'neutral')
    setText(gStatConfig, configured ? 'Ready' : 'Incomplete')
    setText(gStatKey, keyOk ? 'Set' : 'Missing')
    setText(gStatCallback, status?.redirectUri ? 'Set' : 'Missing')
    setText(gStatConnections, String(connections?.connected ?? '—'))
    setText(gSource, status?.source === 'db' ? 'Admin config (database)' : status?.source === 'env' ? 'Environment variables' : 'Not configured')
    setText(gStatusClientId, status?.clientIdMasked ?? 'Not set')
    setText(gStatusSecret, status?.clientSecretConfigured ? 'Configured (hidden)' : 'Not set')
    setText(gStatusRedirect, status?.redirectUri ?? 'Not set')
    setText(gStatusKey, keyOk ? 'Configured on server' : 'Missing (PAYNOTE_INTEGRATION_KEY)')
    setText(gUpdated, status?.updatedAt ? String(status.updatedAt).replace('T', ' ').slice(0, 19) : '—')
    setText(gClientIdMask, status?.clientIdMasked ? `Current: ${status.clientIdMasked}` : 'Not configured.')
    setText(gSecretMask, status?.clientSecretConfigured ? 'A client secret is stored (hidden). Leave blank to keep it.' : 'No client secret stored.')
    if (gClientId && !gClientId.dataset.touched) gClientId.value = status?.clientId ?? ''
    if (gRedirect && !gRedirect.dataset.touched) gRedirect.value = status?.redirectUri ?? gSuggestedRedirect()
    if (gScope && !gScope.dataset.touched) gScope.value = status?.scope ?? 'https://www.googleapis.com/auth/drive.file'
    if (gGuideUri) gGuideUri.textContent = gRedirect?.value || gSuggestedRedirect()
    if (gConnectedCount) gConnectedCount.textContent = String(connections?.connected ?? 0)
  }

  const loadGDrive = async () => {
    try { const payload = await api('/api/admin/integrations/google'); renderGDrive(payload.status, payload.connections); gSetMsg('', true) }
    catch (error) { gSetMsg(error instanceof Error ? error.message : 'Failed to load Google Drive configuration.', false) }
  }

  gRedirect?.addEventListener('input', () => { gRedirect.dataset.touched = '1'; if (gGuideUri) gGuideUri.textContent = gRedirect.value || gSuggestedRedirect() })
  gScope?.addEventListener('input', () => { gScope.dataset.touched = '1' })
  gClientId?.addEventListener('input', () => { gClientId.dataset.touched = '1' })
  gUseSuggested?.addEventListener('click', () => { if (gRedirect) { gRedirect.value = gSuggestedRedirect(); gRedirect.dataset.touched = '1'; if (gGuideUri) gGuideUri.textContent = gRedirect.value } })
  const copyText = async (value: string) => { try { await navigator.clipboard.writeText(value); gSetMsg('Copied redirect URI.', true) } catch { gSetMsg('Could not copy. Copy the URI manually.', false) } }
  gCopy?.addEventListener('click', () => { void copyText(gRedirect?.value || gSuggestedRedirect()) })
  gCopy2?.addEventListener('click', () => { void copyText(gRedirect?.value || gSuggestedRedirect()) })
  const openGGuideModal = () => { if (gGuideModal) gGuideModal.hidden = false }
  const closeGGuideModal = () => { if (gGuideModal) gGuideModal.hidden = true }
  for (const btn of gGuideOpenButtons) btn.addEventListener('click', openGGuideModal)
  for (const btn of gGuideCloseButtons) btn.addEventListener('click', closeGGuideModal)
  gRefresh?.addEventListener('click', () => { void loadGDrive() })
  gForm?.addEventListener('submit', (e) => { e.preventDefault(); void (async () => { gSetMsg(''); if (gSave) gSave.disabled = true; try { const payload = await api('/api/admin/integrations/google', { method: 'PUT', body: JSON.stringify(gPayload()) }); if (gClientSecret) gClientSecret.value = ''; renderGDrive(payload.status); gSetMsg('Google Drive configuration saved.', true) } catch (error) { gSetMsg(error instanceof Error ? error.message : 'Failed to save configuration.', false) } finally { if (gSave) gSave.disabled = false } })() })
  gValidate?.addEventListener('click', () => { void (async () => { gSetMsg(''); try { const payload = await api('/api/admin/integrations/google/validate', { method: 'POST', body: JSON.stringify(gPayload()) }); gSetMsg(payload.ok ? 'Configuration looks valid.' : (payload.issues?.[0] ?? 'Configuration is invalid.'), Boolean(payload.ok)) } catch (error) { gSetMsg(error instanceof Error ? error.message : 'Validation failed.', false) } })() })
  gTest?.addEventListener('click', () => { void (async () => { gSetMsg(''); try { const payload = await api('/api/admin/integrations/google/test', { method: 'POST', body: JSON.stringify(gPayload()) }); const r = payload.result ?? {}; const ok = Boolean(r.configValid && r.oauthUrlBuildOk); gSetMsg(ok ? `Configuration test passed. ${r.note ?? ''}` : (r.issues?.[0] || r.oauthUrlError || 'Configuration test failed.'), ok) } catch (error) { gSetMsg(error instanceof Error ? error.message : 'Test failed.', false) } })() })
  gClear?.addEventListener('click', () => { void (async () => { if (!window.confirm('Clear stored Google OAuth configuration? Existing user Google Drive connections will remain, but new connections will fail until reconfigured.')) return; gSetMsg(''); try { const payload = await api('/api/admin/integrations/google', { method: 'DELETE' }); if (gClientSecret) gClientSecret.value = ''; if (gClientId) { gClientId.value = ''; delete gClientId.dataset.touched } if (gRedirect) { gRedirect.value = gSuggestedRedirect(); delete gRedirect.dataset.touched } if (gScope) { gScope.value = 'https://www.googleapis.com/auth/drive.file'; delete gScope.dataset.touched } renderGDrive(payload.status); gSetMsg('Stored configuration cleared. Environment fallback (if any) is now used.', true) } catch (error) { gSetMsg(error instanceof Error ? error.message : 'Failed to clear configuration.', false) } })() })

  const loadSystem = async () => {
    try {
      const payload = await api('/api/admin/system')
      const app = (payload.app ?? {}) as any
      const runtime = (payload.runtime ?? {}) as any
      const database = (payload.database ?? {}) as any
      const security = (payload.security ?? {}) as any
      const counts = (database.counts ?? {}) as Record<string, number>

      setText(sysAppVersion, app.version ? String(app.version) : '—')
      setText(sysMode, app.mode ? String(app.mode) : '—')
      setText(sysBuilt, typeof app.builtAt === 'string' ? String(app.builtAt).replace('T', ' ').slice(0, 19) : 'Unknown')
      setText(sysNode, runtime.node ? String(runtime.node) : '—')
      setText(sysPlatform, runtime.platform ? String(runtime.platform) : '—')
      setText(sysUptime, formatUptime(Number(runtime.uptimeSec)))
      const rss = formatBytes(Number(runtime.rssBytes))
      const heap = formatBytes(Number(runtime.heapUsedBytes))
      setText(sysMemory, rss)
      if (sysMemory) sysMemory.title = `Resident ${rss} · Heap ${heap}`
      setText(sysServerTime, typeof runtime.serverTime === 'string' ? `${String(runtime.serverTime).replace('T', ' ').slice(0, 19)} UTC` : '—')

      setText(sysDbPath, database.path ? String(database.path) : '—')
      setText(sysSchema, Number.isFinite(database.schemaVersion) ? String(database.schemaVersion) : '—')
      setText(sysJournal, database.journalMode ? String(database.journalMode).toUpperCase() : '—')
      setText(sysSize, formatBytes(Number(database.fileBytes)))
      setText(sysCountUsers, String(counts.users ?? 0))
      setText(sysCountCustomers, String(counts.customers ?? 0))
      setText(sysCountProperties, String(counts.properties ?? 0))
      setText(sysCountReceipts, String(counts.receipts ?? 0))
      setText(sysCountSessions, String(counts.sessions ?? 0))
      setText(sysCountAudit, String(counts.audit ?? 0))

      const cookie = (security.sessionCookie ?? {}) as any
      setBadge(secCookies, cookie.httpOnly ? `HttpOnly · SameSite=${cookie.sameSite ?? 'Lax'}` : 'Missing HttpOnly', cookie.httpOnly ? 'success' : 'danger')
      setBadge(secSecure, cookie.secure ? 'Secure' : 'Not secure (HTTP)', cookie.secure ? 'success' : 'danger')
      setBadge(secProxy, security.trustProxy ? 'Enabled' : 'Disabled', security.trustProxy ? 'success' : 'neutral')
      setBadge(secCors, security.corsConfigured ? 'Configured' : 'Same-origin only', security.corsConfigured ? 'success' : 'neutral')
      const backupKeySet = Boolean(security.backupKeySet)
      const backupDirSet = Boolean(security.backupDirSet)
      setBadge(secBackupKey, backupKeySet ? 'Set' : 'Not set', backupKeySet ? 'success' : backupDirSet ? 'danger' : 'neutral')
      setBadge(secBackupDir, backupDirSet ? 'Set' : 'Not set', backupDirSet ? 'success' : 'neutral')
      const adminEmailCount = Number(security.adminEmailCount ?? 0)
      setText(secAdminEmails, adminEmailCount > 0 ? `${adminEmailCount} configured` : 'Not set')
      setText(secPassword, security.passwordHashing ? String(security.passwordHashing) : '—')
      setText(secSession, security.sessionTtlDays ? `${security.sessionTtlDays} days` : '—')
      const rates = (security.rateLimits ?? {}) as any
      setText(secRateLogin, rates.login ? String(rates.login) : '—')
      setText(secRateRegister, rates.register ? String(rates.register) : '—')

      const issues: string[] = []
      if (backupDirSet && !backupKeySet) issues.push('Backup encryption key is not set while a backup directory is configured.')
      if (systemHealth) {
        if (issues.length > 0) {
          systemHealth.textContent = `${issues.length} warning${issues.length > 1 ? 's' : ''}`
          systemHealth.className = 'badge badge-danger'
          systemHealth.title = issues.join(' ')
        } else {
          systemHealth.textContent = 'All systems nominal'
          systemHealth.className = 'badge badge-success'
          systemHealth.removeAttribute('title')
        }
      }

      if (systemError) {
        systemError.hidden = true
        systemError.textContent = ''
      }
    } catch (e) {
      if (systemHealth) {
        systemHealth.textContent = 'Unavailable'
        systemHealth.className = 'badge badge-danger'
      }
      if (systemError) {
        systemError.hidden = false
        systemError.textContent = e instanceof Error ? e.message : 'Failed to load system diagnostics.'
      }
    }
  }

  systemRefresh?.addEventListener('click', async () => {
    if (!systemRefresh) return
    systemRefresh.disabled = true
    systemRefresh.textContent = 'Refreshing…'
    try {
      await loadSystem()
    } finally {
      systemRefresh.disabled = false
      systemRefresh.textContent = 'Refresh'
    }
  })

  signupToggle?.addEventListener('change', async () => {
    const next = signupToggle.checked
    if (!next && !window.confirm('Disable public account creation? Existing users are not affected.')) {
      signupToggle.checked = true
      return
    }
    try {
      await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ publicSignupEnabled: next }) })
      await load()
      say('Signup setting updated.')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed.', false)
      await load().catch(() => {})
    }
  })

  signupForm?.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (signupError) { signupError.hidden = true; signupError.textContent = '' }
    const domains = (signupDomains?.value ?? '')
      .split(/[\s,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean)
    try {
      await api('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({
          signupNotice: signupNotice?.value ?? '',
          allowedEmailDomains: domains,
          signupMaxUsers: Number(signupMaxUsers?.value ?? 0),
          signupRateLimitPerHour: Number(signupRateLimit?.value ?? 10),
        }),
      })
      await load()
      say('Registration policy updated.')
    } catch (e2) {
      if (signupError) {
        signupError.hidden = false
        signupError.textContent = e2 instanceof Error ? e2.message : 'Failed to update registration policy.'
      }
    }
  })

  signupCopy?.addEventListener('click', async () => {
    const value = signupLink?.value || signupLinkValue()
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable.')
      await navigator.clipboard.writeText(value)
      if (signupCopyStatus) signupCopyStatus.textContent = 'Signup link copied.'
    } catch {
      signupLink?.focus()
      signupLink?.select()
      if (signupCopyStatus) signupCopyStatus.textContent = 'Press Ctrl+C to copy the selected link.'
    }
  })

  signupRecentRefresh?.addEventListener('click', () => { void loadSignupActivity() })

  for (const el of [signupNotice, signupDomains, signupMaxUsers]) {
    el?.addEventListener('input', renderSignupFormPreview)
  }

  createForm?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const fd = new FormData(createForm)
    try {
      await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: String(fd.get('name') ?? ''),
          email: String(fd.get('email') ?? ''),
          password: String(fd.get('password') ?? ''),
          role: String(fd.get('role') ?? 'user'),
          status: 'active',
          passwordResetRequired: true,
        }),
      })
      createForm.reset()
      await load()
      say('User created. Share the temporary password securely.')
    } catch (e2) {
      say(e2 instanceof Error ? e2.message : 'Failed.', false)
    }
  })

  auditRefresh?.addEventListener('click', () => { void loadAudit() })

  for (const el of [userSearch, userRole, userStatus, userReset, userSort]) {
    el?.addEventListener('input', applyUserFilters)
    el?.addEventListener('change', applyUserFilters)
  }

  for (const el of [auditSearch, auditAction, auditActor]) {
    el?.addEventListener('input', renderAudit)
    el?.addEventListener('change', renderAudit)
  }

  auditLoadMore?.addEventListener('click', () => {
    if (auditLimit >= 500) return
    auditLimit = Math.min(500, auditLimit + 100)
    void loadAudit()
  })

  auditExport?.addEventListener('click', () => {
    const rows = filteredAudit().map((ev) => [
      String(ev.createdAt).replace('T', ' ').slice(0, 19),
      ev.action,
      ev.actorUserId ?? '',
      ev.targetUserId ?? '',
      ev.ip ?? '',
      ev.metadata ? JSON.stringify(ev.metadata) : '',
    ])
    const csv = toCsv(['Time', 'Action', 'Actor', 'Target', 'IP', 'Details'], rows)
    downloadTextFile(timestampedFilename('paynote-audit', 'csv'), csv, 'text/csv')
  })

  backupButton?.addEventListener('click', async () => {
    const button = backupButton
    if (!button || button.disabled) return
    button.disabled = true
    if (backupStatus) {
      backupStatus.className = 'field-hint'
      backupStatus.textContent = 'Creating snapshot…'
    }
    try {
      const payload = await api('/api/admin/backup', { method: 'POST' })
      const file = payload?.path ? String(payload.path).split(/[\\/]/).pop() : 'snapshot'
      if (backupStatus) backupStatus.textContent = `Snapshot created: ${file}`
      await loadActivity()
      say('Backup snapshot created.')
    } catch (e) {
      if (backupStatus) {
        backupStatus.className = 'form-error'
        backupStatus.textContent = e instanceof Error ? e.message : 'Backup failed.'
      }
    } finally {
      button.disabled = false
    }
  })

  refreshButton?.addEventListener('click', async () => {
    const button = refreshButton
    if (!button) return
    button.disabled = true
    try {
      await load()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed to refresh.', false)
    } finally {
      button.disabled = false
    }
  })

  const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('[data-nav-role="admin"][data-nav]'))
  const pages = Array.from(root.querySelectorAll<HTMLElement>('[data-admin-shell] [data-route]'))
  const syncRoute = () => {
    const hash = window.location.hash.replace(/^#/, '') || '/admin'
    const path = hash.startsWith('/admin') ? hash : '/admin'
    if (path !== hash) { window.location.hash = '#/admin'; return }
    for (const p of pages) p.hidden = p.getAttribute('data-route') !== path
    for (const a of links) {
      const href = (a.getAttribute('href') || '').replace(/^#/, '')
      const active = href === path
      a.classList.toggle('active', active)
      if (active) a.setAttribute('aria-current', 'page')
      else a.removeAttribute('aria-current')
    }
    const active = links.find((a) => a.classList.contains('active'))
    if (sectionTitle) sectionTitle.textContent = active?.textContent?.trim() || 'Admin Dashboard'
    if (path === '/admin/audit') void loadAudit()
    if (path === '/admin/signup') void loadSignupActivity()
    if (path === '/admin/system') void loadSystem()
    if (path === '/admin/google-drive') void loadGDrive()
  }
  window.addEventListener('hashchange', syncRoute)

  try {
    await load()
    syncRoute()
  } catch (e) {
    say(e instanceof Error ? e.message : 'Failed to load admin data.', false)
    syncRoute()
  }
}
