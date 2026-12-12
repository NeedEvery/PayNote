import type { AppMode } from '../services/app-mode.ts'

interface ModeCopy {
  offline: string
  selfhosted: string
}

const MODE_COPY: Record<string, ModeCopy> = {
  'sidebar-note': {
    offline:
      'Offline-first. Your records stay on this computer and are never uploaded.',
    selfhosted:
      'Self-hosted. Your records are stored on your own server and linked to your account.',
  },
  'dashboard-recent': {
    offline: 'The latest transactions saved in this browser.',
    selfhosted: 'The latest transactions in your workspace.',
  },
  'storage-title': {
    offline: 'Local storage',
    selfhosted: 'Server storage',
  },
  'storage-description': {
    offline: 'Browser storage health and usage.',
    selfhosted: 'Server database health and usage.',
  },
  'storage-quota-label': {
    offline: 'Browser quota',
    selfhosted: 'Server quota',
  },
  'storage-location-description': {
    offline:
      'Data is kept in this browser profile. Clearing site data removes your records.',
    selfhosted:
      'Data is kept in your self-hosted server database and linked to your account.',
  },
  'foundation-storage': {
    offline: 'Browser storage available',
    selfhosted: 'Server database available',
  },
  'foundation-service': {
    offline: 'Typed local data service ready',
    selfhosted: 'Typed data service ready',
  },
  'settings-profile-description': {
    offline:
      'Personal or business details that appear on printed documents. Everything is stored only in this browser.',
    selfhosted:
      'Personal or business details that appear on printed documents. Everything is stored in your server account.',
  },
}

export function applyModeCopy(doc: Document, mode: AppMode): void {
  const elements = doc.querySelectorAll<HTMLElement>('[data-mode-copy]')

  for (const element of elements) {
    const key = element.dataset.modeCopy
    const copy = key ? MODE_COPY[key] : undefined

    if (copy) {
      element.textContent = copy[mode]
    }
  }
}
