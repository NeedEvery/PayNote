import { SqliteClient } from '../db/client.ts'
import type { DataStore } from '../db/data-store.ts'
import { RemoteDataStore } from '../db/remote-client.ts'

import { getAppMode } from './app-mode.ts'

let client: DataStore | null = null
let databaseKey: Uint8Array | null = null

export function setDatabaseKey(key: Uint8Array): void {
  databaseKey = new Uint8Array(key)

  if (client) {
    client.setKey(databaseKey)
  }
}

function createDataStore(): DataStore {
  const mode = getAppMode()

  if (mode === 'selfhosted') {
    const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
    const baseUrl = typeof env?.PAYNOTE_API_BASE === 'string' ? env.PAYNOTE_API_BASE : ''
    return new RemoteDataStore({ baseUrl })
  }

  return new SqliteClient({ key: databaseKey ?? undefined })
}

export function getDatabaseClient(): DataStore {
  if (!client) {
    client = createDataStore()
  } else if (databaseKey) {
    client.setKey(databaseKey)
  }

  return client
}

export async function closeDatabase(): Promise<void> {
  const current = client
  client = null
  databaseKey = null

  if (current) {
    await current.close()
  }
}

