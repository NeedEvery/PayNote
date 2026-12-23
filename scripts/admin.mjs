import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { openServerDb } from '../server/src/db.ts'
import { countAdmins, createUser, getUserByEmail, validateEmail, validatePassword } from '../server/src/auth.ts'
import { logAdminAction, setPublicSignupEnabled } from '../server/src/admin.ts'

import { chmodSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

function arg(name) {
  const prefix = `--${name}=`
  const hit = process.argv.find((a) => a.startsWith(prefix))
  return hit ? hit.slice(prefix.length) : ''
}

function generatePassword() {
  return `Pn-${randomBytes(12).toString('base64url')}-9a`
}

function writePasswordFile(file, password) {
  const out = path.resolve(file)
  mkdirSync(path.dirname(out), { recursive: true })
  const tmp = `${out}.tmp-${process.pid}`
  writeFileSync(tmp, password + '\n', { mode: 0o600 })
  try { chmodSync(tmp, 0o600) } catch {}
  renameSync(tmp, out)
  try { chmodSync(out, 0o600) } catch {}
}

async function main() {
  const emailArg = arg('email')
  const nameArg = arg('name')
  const passwordArg = arg('password')
  const passwordFile = arg('password-file')
  const force = process.argv.includes('--force')
  const quiet = process.argv.includes('--quiet')
  const disablePublicSignup = process.argv.includes('--disable-public-signup')
  const positionals = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  if (positionals.length > 1) {
    throw new Error('Usage: npm run admin:bootstrap -- [persistent-data-directory] [--email=...] [--password=...] [--password-file=...] [--name=...] [--disable-public-signup] [--force] [--quiet]')
  }
  const dataDirArg = positionals[0]
  if (dataDirArg !== undefined && !dataDirArg.trim()) {
    throw new Error('Persistent data directory cannot be empty.')
  }

  const email = validateEmail(emailArg || process.env.PAYNOTE_ADMIN_EMAIL || 'admin@paynote.local')
  const name = nameArg || process.env.PAYNOTE_ADMIN_NAME || 'Admin'
  const generated = !passwordArg
  const password = passwordArg || generatePassword()
  validatePassword(password)

  const { db, path: dbPath } = openServerDb(dataDirArg ? { dataDir: resolve(dataDirArg) } : undefined)
  try {
    const existing = getUserByEmail(db, email)
    if (existing) {
      if (existing.role !== 'admin') {
        throw new Error('User exists but is not an admin. Use a different email or promote via DB/admin tools.')
      }
      if (!force) {
        if (!quiet) console.log(`Admin already exists for ${email}. Use --force to create another admin.`)
        if (disablePublicSignup) setPublicSignupEnabled(db, false)
        return
      }
    }
    const admins = countAdmins(db)
    if (admins > 0 && !force) {
      if (!quiet) console.log('An admin already exists. Use --force to create another admin account.')
      if (disablePublicSignup) setPublicSignupEnabled(db, false)
      return
    }

    if (passwordFile) writePasswordFile(passwordFile, password)

    const user = createUser(db, {
      email,
      password,
      name,
      role: 'admin',
      status: 'active',
      passwordResetRequired: false,
      createdByUserId: null,
    })
    if (disablePublicSignup) setPublicSignupEnabled(db, false)
    logAdminAction(db, { actorUserId: user.id, action: 'admin.bootstrap', targetUserId: user.id, metadata: { email: user.email, passwordFile: Boolean(passwordFile), disablePublicSignup }, ip: 'cli' })
    if (!quiet) {
      console.log(`Admin ready: ${user.email} (${user.id})`)
      if (generated && !passwordFile) console.log(`Password: ${password}`)
      if (passwordFile) console.log(`Password file: ${path.resolve(passwordFile)}`)
      console.log(`Database: ${dbPath}`)
    }
  } finally {
    db.close()
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
