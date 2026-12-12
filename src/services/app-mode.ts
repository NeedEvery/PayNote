export const APP_MODES = ['offline', 'selfhosted'] as const

export type AppMode = (typeof APP_MODES)[number]

const DEFAULT_APP_MODE: AppMode = 'offline'

function normalizeMode(value: unknown): AppMode | null {
  return typeof value === 'string' &&
    (APP_MODES as readonly string[]).includes(value)
    ? (value as AppMode)
    : null
}

export function getAppMode(): AppMode {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
  const configured = normalizeMode(env?.PAYNOTE_MODE)

  return configured ?? DEFAULT_APP_MODE
}

export function isSelfHostedMode(): boolean {
  return getAppMode() === 'selfhosted'
}
