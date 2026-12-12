import { createCipheriv, randomBytes, scryptSync } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ServerStore } from './store.ts'

export interface BackupSchedulerOptions {
  dir: string
  intervalMs: number
  retain: number
  passphrase?: string
}

const BACKUP_FORMAT_VERSION = 1
const PROFILES = ['business', 'individual'] as const

interface EncryptedEnvelope {
  version: number
  algorithm: 'aes-256-gcm'
  kdf: 'scrypt'
  salt: string
  iv: string
  tag: string
  ciphertext: string
}

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32)
}

function encryptJson(value: unknown, passphrase: string): EncryptedEnvelope {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv)
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8')
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  return {
    version: BACKUP_FORMAT_VERSION,
    algorithm: 'aes-256-gcm',
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  }
}

function safeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64)
}

export function startBackupScheduler(
  store: ServerStore,
  options: BackupSchedulerOptions,
): NodeJS.Timeout {
  const passphrase = options.passphrase ?? process.env.PAYNOTE_BACKUP_KEY ?? ''
  let running = false

  const run = async () => {
    if (running) return
    running = true
    try {
      await fs.mkdir(options.dir, { recursive: true })

      if (!passphrase) {
        console.warn('[backup] PAYNOTE_BACKUP_KEY is not set; skipping backup to avoid writing plaintext PII.')
        return
      }

      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      for (const userId of store.listUserIds()) {
        for (const profile of PROFILES) {
          const backup = store.exportBackup({ userId, profile })
          const envelope = encryptJson(backup, passphrase)
          const name = `paynote-backup-${stamp}-${safeSegment(userId)}-${profile}.json.enc`
          const file = path.join(options.dir, name)
          await fs.writeFile(file, JSON.stringify(envelope), 'utf8')
        }
      }

      await prune(options.dir, options.retain)
    } catch (error) {
      console.error('[backup] failed:', error)
    } finally {
      running = false
    }
  }

  void run()
  return setInterval(() => {
    void run()
  }, options.intervalMs)
}

async function prune(dir: string, retain: number): Promise<void> {
  const files = (await fs.readdir(dir))
    .filter((name) => name.startsWith('paynote-backup-') && name.endsWith('.json.enc'))
    .sort()
  const extra = files.length - retain
  for (let i = 0; i < extra; i += 1) {
    await fs.rm(path.join(dir, files[i]!), { force: true })
  }
}
