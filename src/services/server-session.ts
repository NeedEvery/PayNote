import type { DbProfile } from '../db/profile.ts'

export interface ServerUser {
  id: string
  email: string
  name?: string
  role?: 'admin' | 'user'
  status?: 'active' | 'disabled'
  passwordResetRequired?: boolean
  activeProfile?: DbProfile
}

let currentServerUser: ServerUser | null = null

export function getCurrentServerUser(): ServerUser | null {
  return currentServerUser
}

export function setCurrentServerUser(user: ServerUser | null): void {
  currentServerUser = user
}

export function serverBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
  return typeof env?.PAYNOTE_API_BASE === 'string' ? env.PAYNOTE_API_BASE : ''
}

export async function logoutServerSession(): Promise<void> {
  await fetch(`${serverBaseUrl()}/api/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => {})
  currentServerUser = null
  location.reload()
}
