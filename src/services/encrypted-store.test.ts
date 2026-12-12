import { afterAll, beforeEach, describe, expect, it } from '@guchho/test'

import {
  DatabaseCorruptError,
  eraseStoredDatabase,
  readStoredDatabase,
  writeStoredDatabase,
} from './encrypted-store.ts'

const originalNavigator = globalThis.navigator
const OPFS_DIR = 'paynote-secure'
const SLOT_A = 'paynote.sqlite.enc.a'
const SLOT_B = 'paynote.sqlite.enc.b'
const LEGACY = 'paynote.sqlite.enc'

class MemoryFile {
  content = ''

  async getFile() {
    const content = this.content
    return { size: content.length, text: async () => content } as unknown as File
  }

  async createWritable() {
    let buffer = ''
    const file = this
    return {
      async write(data: unknown) {
        buffer += String(data)
      },
      async close() {
        file.content = buffer
      },
    }
  }
}

class MemoryDir {
  readonly files = new Map<string, MemoryFile>()
  readonly dirs = new Map<string, MemoryDir>()

  async getFileHandle(name: string, options?: { create?: boolean }) {
    let file = this.files.get(name)
    if (!file) {
      if (!options?.create) throw new Error(`NotFound: ${name}`)
      file = new MemoryFile()
      this.files.set(name, file)
    }
    return file
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    let dir = this.dirs.get(name)
    if (!dir) {
      if (!options?.create) throw new Error(`NotFound: ${name}`)
      dir = new MemoryDir()
      this.dirs.set(name, dir)
    }
    return dir
  }

  async removeEntry(name: string, options?: { recursive?: boolean }) {
    if (this.files.delete(name)) return

    const dir = this.dirs.get(name)
    if (dir) {
      if (options?.recursive || (dir.files.size === 0 && dir.dirs.size === 0)) {
        this.dirs.delete(name)
        return
      }
    }

    throw new Error(`NotFound: ${name}`)
  }
}

function installRoot(root: MemoryDir): void {
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      ...originalNavigator,
      storage: {
        estimate: async () => ({ usage: 0, quota: 1024 * 1024 }),
        getDirectory: async () => root,
      },
    },
    configurable: true,
    writable: true,
  })
}

async function ensureOpfsDir(root: MemoryDir): Promise<MemoryDir> {
  return (await root.getDirectoryHandle(OPFS_DIR, { create: true })) as unknown as MemoryDir
}

async function writeRaw(dir: MemoryDir, name: string, content: string): Promise<void> {
  const handle = (await dir.getFileHandle(name, { create: true })) as unknown as MemoryFile
  const writable = await handle.createWritable()
  await writable.write(content)
  await writable.close()
}

const iv = new Uint8Array([1, 2, 3, 4])
const ciphertext = new Uint8Array([9, 8, 7, 6])

beforeEach(() => {
  installRoot(new MemoryDir())
})

afterAll(() => {
  Object.defineProperty(globalThis, 'navigator', {
    value: originalNavigator,
    configurable: true,
    writable: true,
  })
})

describe('encrypted store durability', () => {
  it('round-trips an encrypted database through OPFS slots', async () => {
    await writeStoredDatabase(iv, ciphertext)
    const stored = await readStoredDatabase()
    expect(Array.from(stored?.iv ?? [])).toEqual([1, 2, 3, 4])
    expect(Array.from(stored?.ciphertext ?? [])).toEqual([9, 8, 7, 6])
  })

  it('recovers the last-known-good copy when the current slot is corrupt', async () => {
    const root = new MemoryDir()
    installRoot(root)

    await writeStoredDatabase(iv, ciphertext)
    await writeStoredDatabase(new Uint8Array([5, 5]), new Uint8Array([6, 6]))

    const dir = await ensureOpfsDir(root)
    // Corrupt the most recently committed slot (A after two writes).
    await writeRaw(dir, SLOT_A, '{not valid json')

    const stored = await readStoredDatabase()
    expect(Array.from(stored?.ciphertext ?? [])).toEqual([9, 8, 7, 6])
  })

  it('returns null when no database exists yet', async () => {
    const stored = await readStoredDatabase()
    expect(stored).toBe(null)
  })

  it('throws DatabaseCorruptError instead of treating a damaged legacy copy as new', async () => {
    const root = new MemoryDir()
    installRoot(root)
    const dir = await ensureOpfsDir(root)
    await writeRaw(dir, LEGACY, 'corrupted-on-disk')

    let error: unknown
    try {
      await readStoredDatabase()
    } catch (caught) {
      error = caught
    }
    expect(error instanceof DatabaseCorruptError).toBe(true)
    expect((error as DatabaseCorruptError).code).toBe('DB_CORRUPT')
  })

  it('erases every local copy so a fresh workspace can be created', async () => {
    const root = new MemoryDir()
    installRoot(root)
    await writeStoredDatabase(iv, ciphertext)
    await root.getDirectoryHandle('paynote', { create: true })

    const deleted: string[] = []
    const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB

    Object.defineProperty(globalThis, 'indexedDB', {
      value: {
        deleteDatabase(name: string) {
          deleted.push(name)
          const request: {
            error: unknown
            onsuccess?: () => void
            onerror?: () => void
            onblocked?: () => void
          } = { error: null }
          queueMicrotask(() => request.onsuccess?.())
          return request
        },
      },
      configurable: true,
      writable: true,
    })

    try {
      await eraseStoredDatabase()

      expect(deleted).toEqual(['paynote-secure'])
      expect(root.dirs.has(OPFS_DIR)).toBe(false)
      expect(root.dirs.has('paynote')).toBe(false)
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: originalIndexedDb,
        configurable: true,
        writable: true,
      })
    }

    expect(await readStoredDatabase()).toBe(null)
  })
})

void SLOT_B
