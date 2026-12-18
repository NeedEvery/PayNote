import { randomBytes } from 'node:crypto'
import { openServerDb } from '../server/src/db.ts'
import { countAdmins, createUser, getUserByEmail, validateEmail, validatePassword } from '../server/src/auth.ts'
import { logAdminAction } from '../server/src/admin.ts'

function arg(name) {
  const prefix = `--${name}=`
  const hit = process.argv.find((a) => a.startsWith(prefix))
  return hit ? hit.slice(prefix.length) : ''
}

function generatePassword() {
  return `Pn-${randomBytes(12).toString('base64url')}-9a`
}

async function main() {
  const emailArg = arg('email')
  const nameArg = arg('name')
  const passwordArg = arg('password')
  const force = process.argv.includes('--force')

  const email = validateEmail(emailArg || process.env.PAYNOTE_ADMIN_EMAIL || 'admin@paynote.local')
  const name = nameArg || process.env.PAYNOTE_ADMIN_NAME || 'Admin'
  const generated = !passwordArg
  const password = passwordArg || generatePassword()
  validatePassword(password)

  const { db, path } = openServerDb()
  try {
    const existing = getUserByEmail(db, email)
    if (existing) {
      if (existing.role !== 'admin') {
        throw new Error('User exists but is not an admin. Use a different email or promote via DB/admin tools.')
      }
      if (!force) {
        console.log(`Admin already exists for ${email}. Use --force to create another admin.`)
        return
      }
    }
    const admins = countAdmins(db)
    if (admins > 0 && !force) {
      console.log('An admin already exists. Use --force to create another admin account.')
      return
    }

    const user = createUser(db, {
      email,
      password,
      name,
      role: 'admin',
      status: 'active',
      passwordResetRequired: false,
      createdByUserId: null,
    })
    logAdminAction(db, { actorUserId: user.id, action: 'admin.bootstrap', targetUserId: user.id, metadata: { email: user.email }, ip: 'cli' })
    console.log(`Admin ready: ${user.email} (${user.id})`)
    if (generated) console.log(`Password: ${password}`)
    console.log(`Database: ${path}`)
  } finally {
    db.close()
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
