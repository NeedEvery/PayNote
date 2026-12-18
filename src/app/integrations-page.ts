import { getActiveProfile } from '../db/profile.ts'
import { isSelfHostedMode } from '../services/app-mode.ts'
import * as drive from '../services/google-drive.ts'

export interface IntegrationsController {
  refresh(): Promise<void>
}

function statusLabel(status: string) {
  if (status === 'connected') return 'Connected'
  if (status === 'revoked') return 'Access revoked'
  if (status === 'error') return 'Needs attention'
  if (status === 'disconnected') return 'Not connected'
  return status
}

function statusClass(status: string) {
  if (status === 'connected') return 'status status-success'
  if (status === 'revoked' || status === 'error') return 'status status-danger'
  return 'status status-loading'
}

function notifyConnectionChanged(view: Window | null) {
  view?.dispatchEvent(new CustomEvent('paynote:drive-connection-changed'))
}

export function createIntegrationsPage(doc: Document): IntegrationsController {
  const root = doc.querySelector<HTMLElement>('[data-drive-root]')
  const navButton = doc.querySelector<HTMLElement>('[data-settings-nav="settings-integrations"]')
  const section = doc.querySelector<HTMLElement>('#settings-integrations')
  if (!root) return { refresh: async () => {} }

  const status = root.querySelector<HTMLElement>('[data-drive-status]')
  const message = root.querySelector<HTMLElement>('[data-drive-message]')
  const connect = root.querySelector<HTMLButtonElement>('[data-drive-connect]')
  const disconnect = root.querySelector<HTMLButtonElement>('[data-drive-disconnect]')
  const refreshButton = root.querySelector<HTMLButtonElement>('[data-drive-refresh]')
  const view = doc.defaultView

  function setVisible(visible: boolean) {
    if (navButton) navButton.hidden = !visible
    if (!visible && section && !section.hidden) {
      section.hidden = true
      section.classList.remove('is-active')
      navButton?.classList.remove('is-active')
      navButton?.setAttribute('aria-selected', 'false')
      navButton?.setAttribute('tabindex', '-1')
      const fallback = doc.querySelector<HTMLButtonElement>(
        '[data-settings-nav]:not([data-settings-nav="settings-integrations"])',
      )
      const fallbackSectionId = fallback?.dataset.settingsNav
      const fallbackSection = fallbackSectionId
        ? doc.querySelector<HTMLElement>(`#${fallbackSectionId}`)
        : null
      if (fallback && fallbackSection) {
        fallback.hidden = false
        fallback.classList.add('is-active')
        fallback.setAttribute('aria-selected', 'true')
        fallback.setAttribute('tabindex', '0')
        fallbackSection.hidden = false
        fallbackSection.classList.add('is-active')
      }
    }
    if (visible && navButton) navButton.hidden = false
  }

  function setMessage(text: string, error = false) {
    if (!message) return
    message.textContent = text
    message.hidden = text === ''
    message.classList.toggle('form-error', error)
  }

  function profile() {
    return getActiveProfile()
  }

  async function refresh() {
    if (!isSelfHostedMode()) {
      setVisible(false)
      setMessage('Google Drive is available in self-hosted mode only.', true)
      if (status) status.textContent = 'Unavailable in offline mode'
      if (connect) connect.disabled = true
      return
    }
    try {
      const data = await drive.getDriveStatus()
      setVisible(Boolean(data.configured))
      const conn = data.connection
      if (status) {
        status.className = statusClass(conn.status)
        status.replaceChildren()
        const text = doc.createElement('span')
        text.className = 'status-label'
        text.textContent = `${statusLabel(conn.status)}${conn.email ? ` · ${conn.email}` : ''}`
        status.append(text)
        if (conn.lastError) {
          const err = doc.createElement('span')
          err.className = 'status-schema'
          err.textContent = `· ${conn.lastError}`
          status.append(err)
        }
      }
      if (connect) {
        connect.disabled = !data.configured
        connect.textContent = conn.status === 'revoked' || conn.status === 'error' || (conn.status === 'disconnected' && conn.configured)
          ? 'Reconnect Google Drive'
          : 'Connect Google Drive'
      }
      if (disconnect) disconnect.hidden = !conn.connected
      if (!data.configured) setMessage('Google Drive is not configured on this server.', true)
      else if (conn.lastError) setMessage(conn.lastError, true)
      else setMessage('')
      notifyConnectionChanged(view)
    } catch (error) {
      setVisible(false)
      setMessage(error instanceof Error ? error.message : 'Could not load Google Drive status.', true)
    }
  }

  connect?.addEventListener('click', () => {
    void drive.startDriveConnect(profile()).catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : 'Could not start Google sign-in.', true)
    })
  })
  disconnect?.addEventListener('click', () => {
    if (!doc.defaultView?.confirm('Disconnect Google Drive? Uploaded documents remain in your Drive.')) return
    void drive.disconnectDrive()
      .then(async () => {
        setMessage('Google Drive disconnected.')
        await refresh()
      })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Disconnect failed.', true))
  })
  refreshButton?.addEventListener('click', () => { void refresh() })

  const result = { refresh }
  const location = doc.defaultView?.location
  const search = location?.search ? location.search.replace(/^\?/, '') : ''
  const hashQuery = location?.hash && location.hash.includes('?') ? location.hash.split('?')[1] ?? '' : ''
  const queryText = [search, hashQuery].filter(Boolean).join('&')
  if (queryText.includes('drive=connected')) setMessage('Google Drive connected.')
  if (queryText.includes('drive=error')) {
    const reason = new URLSearchParams(queryText).get('reason') ?? 'Google sign-in was cancelled.'
    setMessage(reason, true)
  }
  void refresh()
  return result
}
