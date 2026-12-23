import {
  getActiveProfile,
  setActiveProfile,
  type DbProfile,
} from '../db/profile.ts'

import { getAppMode } from './app-mode.ts'
import { getDatabaseClient } from './database.ts'
import { refreshAppPreferences } from './preferences.ts'
import {
  getCurrentServerUser,
  serverBaseUrl,
  setCurrentServerUser,
  type ServerUser,
} from './server-session.ts'

const SWITCH_TIMEOUT_MS = 20000

let pendingSwitch: Promise<void> | null = null

function withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      reject(new Error(message))
    }, SWITCH_TIMEOUT_MS)

    promise.then(
      (value) => {
        globalThis.clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        globalThis.clearTimeout(timer)
        reject(error)
      },
    )
  })
}

export function applyServerProfilePreference(user: ServerUser | null): void {
  if (!user?.activeProfile) return
  setActiveProfile(user.activeProfile)
}

export async function syncDatabaseClientProfile(profile: DbProfile): Promise<void> {
  const client = getDatabaseClient()
  if (client.getProfile() !== profile) {
    await client.switchProfile(profile)
  }
}

async function persistServerProfile(profile: DbProfile): Promise<void> {
  if (getAppMode() !== 'selfhosted' || !getCurrentServerUser()) return
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? globalThis.setTimeout(() => controller.abort(), 15000) : undefined
  try {
    const res = await fetch(`${serverBaseUrl()}/api/auth/profile`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profile }),
      signal: controller?.signal,
    })
    const payload = await res.json().catch(() => null) as
      | { ok?: boolean; error?: string; user?: ServerUser }
      | null
    if (!res.ok || !payload?.ok) {
      throw new Error(payload?.error ?? 'Could not save profile preference.')
    }
    if (payload.user) setCurrentServerUser(payload.user)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Profile switch timed out. Check your connection and try again.')
    }
    throw error
  } finally {
    if (timer !== undefined) globalThis.clearTimeout(timer)
  }
}

export function switchProfile(profile: DbProfile): Promise<void> {
  if (pendingSwitch) {
    return pendingSwitch
  }

  const operation = performSwitch(profile).finally(() => {
    pendingSwitch = null
  })
  pendingSwitch = operation
  return operation
}

async function performSwitch(profile: DbProfile): Promise<void> {
  const previousProfile = getActiveProfile()
  const client = getDatabaseClient()

  if (
    profile === previousProfile &&
    client.getProfile() === profile
  ) {
    return
  }

  let serverProfileUpdated = false

  try {
    await persistServerProfile(profile)
    serverProfileUpdated = true
    await withTimeout(
      client.switchProfile(profile),
      'Profile switch timed out. Check your connection and try again.',
    )
    setActiveProfile(profile)
  } catch (error) {
    await client.switchProfile(previousProfile).catch(() => undefined)
    setActiveProfile(previousProfile)
    if (serverProfileUpdated) {
      void persistServerProfile(previousProfile).catch(() => {})
    }
    void refreshAppPreferences().catch(() => {})
    throw error
  }

  void refreshAppPreferences().catch(() => {})
}
