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

let pendingSwitch: Promise<void> | null = null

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
  const res = await fetch(`${serverBaseUrl()}/api/auth/profile`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ profile }),
  })
  const payload = await res.json().catch(() => null) as
    | { ok?: boolean; error?: string; user?: ServerUser }
    | null
  if (!res.ok || !payload?.ok) {
    throw new Error(payload?.error ?? 'Could not save profile preference.')
  }
  if (payload.user) setCurrentServerUser(payload.user)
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

  try {
    await persistServerProfile(profile)
    await client.switchProfile(profile)
    setActiveProfile(profile)
    await refreshAppPreferences()
  } catch (error) {
    try {
      await client.switchProfile(previousProfile)
      setActiveProfile(previousProfile)
      await refreshAppPreferences()
    } catch {
      setActiveProfile(previousProfile)
    }

    throw error
  }
}
