import {
  SECURE_DATABASE_KEY,
  SECURE_DATABASE_NAME,
  SECURE_DATABASE_STORE,
} from '../db/constants.ts'
import { DbError } from '../db/errors.ts'

export interface StoredDatabase {
  version: 1
  iv: Uint8Array<ArrayBuffer>
  ciphertext: Uint8Array<ArrayBuffer>
  updatedAt: string
}

/**
 * Thrown when an encrypted database exists but cannot be read or validated.
 * Callers must surface this instead of silently creating a new empty database.
 */
export class DatabaseCorruptError extends DbError {
  constructor(message: string) {
    super(message, 'DB_CORRUPT')
    this.name = 'DatabaseCorruptError'
  }
}

const OPFS_DIR = 'paynote-secure'
const OPFS_LEGACY_FILE = 'paynote.sqlite.enc'
const OPFS_SLOT_A = 'paynote.sqlite.enc.a'
const OPFS_SLOT_B = 'paynote.sqlite.enc.b'
const OPFS_MANIFEST = 'paynote.sqlite.manifest.json'

type Slot = 'a' | 'b'

interface OpfsManifest {
  version: 1
  current: Slot
}

function indexedDb(): IDBFactory | null {
  return globalThis.indexedDB ?? null
}

function canUseIndexedDb(): boolean {
  return indexedDb() !== null
}

async function openDatabase(): Promise<IDBDatabase> {
  const factory = indexedDb()

  if (!factory) {
    throw new Error(
      'This browser does not support IndexedDB, which PayNote uses to store the encrypted database.',
    )
  }

  return new Promise((resolve, reject) => {
    const request = factory.open(SECURE_DATABASE_NAME, 1)

    request.onupgradeneeded = () => {
      const database = request.result

      if (!database.objectStoreNames.contains(SECURE_DATABASE_STORE)) {
        database.createObjectStore(SECURE_DATABASE_STORE)
      }
    }

    request.onerror = () => {
      reject(
        request.error ??
          new Error('The encrypted database could not be opened.'),
      )
    }

    request.onsuccess = () => {
      resolve(request.result)
    }
  })
}

function readValue<T>(
  store: IDBObjectStore,
  key: IDBValidKey,
): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const request = store.get(key)

    request.onerror = () => {
      reject(request.error ?? new Error('The encrypted database could not be read.'))
    }

    request.onsuccess = () => {
      resolve((request.result as T | undefined) ?? null)
    }
  })
}

function writeValue(
  store: IDBObjectStore,
  key: IDBValidKey,
  value: StoredDatabase,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = store.put(value, key)

    request.onerror = () => {
      reject(
        request.error ?? new Error('The encrypted database could not be saved.'),
      )
    }

    request.onsuccess = () => {
      resolve()
    }
  })
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve()
    }
    transaction.onerror = () => {
      reject(
        transaction.error ??
          new Error('The encrypted database transaction failed.'),
      )
    }
    transaction.onabort = () => {
      reject(
        transaction.error ??
          new Error('The encrypted database transaction was aborted.'),
      )
    }
  })
}

async function readFromIndexedDb(): Promise<StoredDatabase | null> {
  if (!canUseIndexedDb()) {
    return null
  }

  const database = await openDatabase()

  try {
    const transaction = database.transaction(SECURE_DATABASE_STORE, 'readonly')
    const value = await readValue<unknown>(
      transaction.objectStore(SECURE_DATABASE_STORE),
      SECURE_DATABASE_KEY,
    )

    if (value === null) {
      return null
    }

    if (!isStoredDatabase(value)) {
      throw new Error(
        'The encrypted database is damaged or was created by an incompatible PayNote version.',
      )
    }

    return value
  } finally {
    database.close()
  }
}

async function hasIndexedDbRecord(): Promise<boolean> {
  if (!canUseIndexedDb()) {
    return false
  }

  const database = await openDatabase()

  try {
    const transaction = database.transaction(SECURE_DATABASE_STORE, 'readonly')
    const store = transaction.objectStore(SECURE_DATABASE_STORE)

    return await new Promise<boolean>((resolve, reject) => {
      const request = store.count(SECURE_DATABASE_KEY)

      request.onerror = () => {
        reject(
          request.error ??
            new Error('The encrypted database could not be read.'),
        )
      }

      request.onsuccess = () => {
        resolve(request.result > 0)
      }
    })
  } finally {
    database.close()
  }
}

async function writeToIndexedDb(
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<void> {
  const database = await openDatabase()

  try {
    const transaction = database.transaction(SECURE_DATABASE_STORE, 'readwrite')
    const complete = transactionComplete(transaction)
    await writeValue(
      transaction.objectStore(SECURE_DATABASE_STORE),
      SECURE_DATABASE_KEY,
      {
        version: 1,
        iv: new Uint8Array(iv),
        ciphertext: new Uint8Array(ciphertext),
        updatedAt: new Date().toISOString(),
      },
    )
    await complete
  } finally {
    database.close()
  }
}

function opfsStorage(): StorageManager | null {
  return globalThis.navigator?.storage ?? null
}

async function getOpfsDir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  const storage = opfsStorage()

  if (!storage || typeof storage.getDirectory !== 'function') {
    return null
  }

  try {
    const root = await storage.getDirectory()
    return await root.getDirectoryHandle(OPFS_DIR, { create })
  } catch {
    return null
  }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false
  }
  return true
}

async function readSlotFile(
  dir: FileSystemDirectoryHandle,
  name: string,
): Promise<StoredDatabase | null> {
  let handle: FileSystemFileHandle
  try {
    handle = await dir.getFileHandle(name, { create: false })
  } catch {
    return null
  }

  const file = await handle.getFile()
  if (file.size === 0) {
    return null
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(await file.text())
  } catch {
    throw new DatabaseCorruptError(
      `The encrypted database copy "${name}" is unreadable.`,
    )
  }

  if (!isStoredDatabaseJson(parsed)) {
    throw new DatabaseCorruptError(
      `The encrypted database copy "${name}" is damaged or was created by an incompatible PayNote version.`,
    )
  }

  return {
    version: 1,
    iv: decodeBytes(parsed.iv),
    ciphertext: decodeBytes(parsed.ciphertext),
    updatedAt: parsed.updatedAt,
  }
}

async function readManifest(
  dir: FileSystemDirectoryHandle,
): Promise<OpfsManifest | null> {
  let handle: FileSystemFileHandle
  try {
    handle = await dir.getFileHandle(OPFS_MANIFEST, { create: false })
  } catch {
    return null
  }

  const file = await handle.getFile()
  if (file.size === 0) {
    return null
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(await file.text())
  } catch {
    throw new DatabaseCorruptError('The encrypted database manifest is unreadable.')
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    (parsed as Record<string, unknown>).version !== 1 ||
    ((parsed as Record<string, unknown>).current !== 'a' &&
      (parsed as Record<string, unknown>).current !== 'b')
  ) {
    throw new DatabaseCorruptError('The encrypted database manifest is damaged.')
  }

  return { version: 1, current: (parsed as { current: Slot }).current }
}

async function writeSlotFile(
  dir: FileSystemDirectoryHandle,
  name: string,
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<void> {
  const handle = await dir.getFileHandle(name, { create: true })
  const writable = await handle.createWritable()
  await writable.write(
    JSON.stringify({
      version: 1,
      iv: encodeBytes(iv),
      ciphertext: encodeBytes(ciphertext),
      updatedAt: new Date().toISOString(),
    }),
  )
  await writable.close()
}

async function writeManifest(
  dir: FileSystemDirectoryHandle,
  current: Slot,
): Promise<void> {
  const handle = await dir.getFileHandle(OPFS_MANIFEST, { create: true })
  const writable = await handle.createWritable()
  await writable.write(
    JSON.stringify({ version: 1, current, updatedAt: new Date().toISOString() }),
  )
  await writable.close()
}

async function resolveCurrentSlot(dir: FileSystemDirectoryHandle): Promise<Slot> {
  try {
    const manifest = await readManifest(dir)
    if (manifest) return manifest.current
  } catch (error) {
    // Fall through to slot probing when the manifest is unreadable.
    void error
  }

  for (const slot of ['a', 'b'] as const) {
    const name = slot === 'a' ? OPFS_SLOT_A : OPFS_SLOT_B
    try {
      if (await readSlotFile(dir, name)) return slot
    } catch (error) {
      // Ignore a corrupt slot; try the other one.
      void error
    }
  }

  return 'a'
}

function encodeBytes(bytes: Uint8Array): string {
  let binary = ''

  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }

  return btoa(binary)
}

function decodeBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }

  return bytes
}

function isStoredDatabaseJson(
  value: unknown,
): value is { version: 1; iv: string; ciphertext: string; updatedAt: string } {
  if (!value || typeof value !== 'object') {
    return false
  }

  const record = value as Record<string, unknown>
  return (
    record.version === 1 &&
    typeof record.iv === 'string' &&
    typeof record.ciphertext === 'string' &&
    typeof record.updatedAt === 'string'
  )
}

async function readFromOpfs(): Promise<StoredDatabase | null> {
  const dir = await getOpfsDir(false)

  if (!dir) {
    return null
  }

  let manifest: OpfsManifest | null = null
  let manifestDamaged = false
  try {
    manifest = await readManifest(dir)
  } catch {
    manifestDamaged = true
  }

  const slotOrder: Slot[] = manifest
    ? [manifest.current, manifest.current === 'a' ? 'b' : 'a']
    : ['a', 'b']

  for (const slot of slotOrder) {
    const name = slot === 'a' ? OPFS_SLOT_A : OPFS_SLOT_B
    try {
      const stored = await readSlotFile(dir, name)
      if (stored) return stored
    } catch (error) {
      // Corrupt slot: try the next (last-known-good) copy.
      void error
    }
  }

  try {
    const legacy = await readSlotFile(dir, OPFS_LEGACY_FILE)
    if (legacy) return legacy
  } catch {
    throw new DatabaseCorruptError(
      'The encrypted database is damaged and no valid backup copy is available.',
    )
  }

  if (manifestDamaged) {
    throw new DatabaseCorruptError(
      'The encrypted database manifest is damaged and no valid copy is available.',
    )
  }

  return null
}

async function hasOpfsRecord(): Promise<boolean> {
  const dir = await getOpfsDir(false)

  if (!dir) {
    return false
  }

  for (const name of [OPFS_MANIFEST, OPFS_LEGACY_FILE, OPFS_SLOT_A, OPFS_SLOT_B]) {
    try {
      const handle = await dir.getFileHandle(name, { create: false })
      const file = await handle.getFile()
      if (file.size > 0) return true
    } catch (error) {
      // Missing file: continue.
      void error
    }
  }

  return false
}

async function writeToOpfs(
  dir: FileSystemDirectoryHandle,
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<void> {
  const current = await resolveCurrentSlot(dir)
  const next: Slot = current === 'a' ? 'b' : 'a'
  const nextName = next === 'a' ? OPFS_SLOT_A : OPFS_SLOT_B

  // Write the new copy into the inactive slot, then verify before committing.
  await writeSlotFile(dir, nextName, iv, ciphertext)

  const readBack = await readSlotFile(dir, nextName)
  if (
    !readBack ||
    !bytesEqual(readBack.iv, iv) ||
    !bytesEqual(readBack.ciphertext, ciphertext)
  ) {
    throw new Error(
      'The encrypted database could not be verified after writing; the previous copy was kept.',
    )
  }

  // Commit atomically by flipping the manifest pointer. The previous slot stays
  // in place as the last-known-good recovery copy.
  await writeManifest(dir, next)

  try {
    await dir.removeEntry(OPFS_LEGACY_FILE)
  } catch (error) {
    // Legacy file may not exist; ignore.
    void error
  }
}

export async function readStoredDatabase(): Promise<StoredDatabase | null> {
  const dir = await getOpfsDir(false)

  if (dir) {
    // If OPFS holds a record, never fall back to a possibly-stale IndexedDB copy.
    // A corrupt record surfaces as DatabaseCorruptError instead of data loss.
    const opfs = await readFromOpfs()
    if (opfs) return opfs
  }

  return readFromIndexedDb()
}

export async function hasStoredDatabase(): Promise<boolean> {
  if (await hasOpfsRecord()) {
    return true
  }

  return hasIndexedDbRecord()
}

export async function writeStoredDatabase(
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<void> {
  const dir = await getOpfsDir(true)

  if (dir) {
    // Do not fall back to IndexedDB here: writing a newer copy to IndexedDB while
    // OPFS still holds the previous copy would cause silent data rollback on read.
    await writeToOpfs(dir, iv, ciphertext)
    return
  }

  await writeToIndexedDb(iv, ciphertext)
}

/**
 * Removes every local copy of the workspace so an incompatible or corrupt
 * database can be replaced with a fresh one. Covers both the secure OPFS
 * directory and the legacy SQLite OPFS directory, plus the IndexedDB record.
 */
export async function eraseStoredDatabase(): Promise<void> {
  const storage = opfsStorage()

  if (storage && typeof storage.getDirectory === 'function') {
    const root = await storage.getDirectory()

    for (const name of [OPFS_DIR, 'paynote']) {
      try {
        await root.removeEntry(name, { recursive: true })
      } catch (error) {
        // Missing directory: nothing to remove.
        void error
      }
    }
  }

  const factory = indexedDb()

  if (!factory) {
    return
  }

  await new Promise<void>((resolve, reject) => {
    const request = factory.deleteDatabase(SECURE_DATABASE_NAME)
    request.onsuccess = () => {
      resolve()
    }
    request.onerror = () => {
      reject(
        request.error ?? new Error('The encrypted database could not be erased.'),
      )
    }
    request.onblocked = () => {
      resolve()
    }
  })
}

function isStoredDatabase(value: unknown): value is StoredDatabase {
  if (!value || typeof value !== 'object') {
    return false
  }

  const record = value as Partial<StoredDatabase>
  return (
    record.version === 1 &&
    record.iv instanceof Uint8Array &&
    record.ciphertext instanceof Uint8Array &&
    typeof record.updatedAt === 'string'
  )
}
