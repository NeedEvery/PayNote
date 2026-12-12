import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createPaynoteServer } from './index.ts'

const dbPath = './.tmp-api-integration.sqlite'
for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) {
  try { fs.rmSync(f, { force: true }) } catch {}
}

const app = createPaynoteServer({ port: 0, dbPath })
await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', () => resolve()))
const addr = app.server.address()
const port = typeof addr === 'object' && addr ? addr.port : 0
const base = `http://127.0.0.1:${port}`

let cookie = ''
function captureCookie(res: Response) {
  const set = res.headers.get('set-cookie')
  if (set) cookie = set.split(';')[0] ?? cookie
}

async function post(path: string, body: unknown, auth = true) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(auth && cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  })
  captureCookie(res)
  return res
}

async function get(path: string, auth = true) {
  const res = await fetch(`${base}${path}`, {
    headers: { ...(auth && cookie ? { cookie } : {}) },
  })
  captureCookie(res)
  return res
}

try {
  const health = await get('/api/health', false)
  assert.equal(health.status, 200)

  const anonymousSession = await get('/api/auth/session', false)
  assert.equal(anonymousSession.status, 200)
  assert.equal(((await anonymousSession.json()) as any).authenticated, false)

  const reg = await post('/api/auth/register', { email: 'owner@example.com', password: 'pass12345' }, false)
  assert.equal(reg.status, 201)
  assert.ok(cookie.includes('paynote_session='))
  const regPayload = await reg.json() as any
  assert.equal(regPayload.user.role, 'user')
  assert.equal(regPayload.user.status, 'active')

  const session = await get('/api/auth/session')
  assert.equal(((await session.json()) as any).authenticated, true)

  const duplicate = await post('/api/auth/register', { email: 'owner@example.com', password: 'pass12345' }, false)
  assert.equal(duplicate.status, 400)
  assert.equal(
    ((await duplicate.json()) as any).error.message,
    'An account with this email already exists.',
  )

  const me = await get('/api/auth/me')
  assert.equal(me.status, 200)

  const initRes = await post('/api/db', { method: 'init', params: { profile: 'business' } })
  assert.equal(initRes.status, 200)
  const initPayload = await initRes.json() as any
  assert.equal(initPayload.ok, true)

  const createCustomer = await post('/api/db', { method: 'customers.create', params: { fullName: 'Asha', phone: '999', contactType: 'supplier' } })
  const customerPayload = await createCustomer.json() as any
  assert.equal(customerPayload.ok, true)
  assert.equal(customerPayload.result.contactType, 'supplier')
  const customerId = customerPayload.result.id
  assert.ok(customerId)

  const suppliers = await post('/api/db', { method: 'customers.list', params: { contactType: 'supplier', sortBy: 'name', sortDirection: 'desc' } })
  assert.equal(((await suppliers.json()) as any).result.total, 1)
  const customersOnly = await post('/api/db', { method: 'customers.list', params: { contactType: 'customer' } })
  assert.equal(((await customersOnly.json()) as any).result.total, 0)

  const duplicateCustomer = await post('/api/db', { method: 'customers.create', params: { fullName: 'asha', phone: '1' }, profile: 'business' })
  assert.equal(((await duplicateCustomer.json()) as any).ok, false, 'duplicate customer names must be rejected')

  const createReceipt = await post('/api/db', { method: 'receipts.create', params: { receiptType: 'rent', customerId, amountPaise: 1200, paymentMethod: 'cash', receiptDate: '2026-01-03' } })
  const receiptPayload = await createReceipt.json() as any
  assert.equal(receiptPayload.ok, true)
  assert.match(receiptPayload.result.receiptNumber, /^REC-\d{4}-\d{4}$/)

  const createVoucher = await post('/api/db', { method: 'receipts.create', params: { receiptType: 'rent', direction: 'paid', amountPaise: 500, paymentMethod: 'cash', receiptDate: '2026-01-03' } })
  const voucherPayload = await createVoucher.json() as any
  assert.equal(voucherPayload.ok, true)
  assert.equal(voucherPayload.result.direction, 'paid')
  assert.match(voucherPayload.result.receiptNumber, /^PV-\d{4}-0001$/)

  const createSecondReceipt = await post('/api/db', { method: 'receipts.create', params: { receiptType: 'rent', amountPaise: 700, paymentMethod: 'cash', receiptDate: '2026-01-03' } })
  const secondReceiptPayload = await createSecondReceipt.json() as any
  assert.match(secondReceiptPayload.result.receiptNumber, /^REC-\d{4}-0002$/)

  await post('/api/db', { method: 'receipts.delete', params: { id: voucherPayload.result.id } })
  await post('/api/db', { method: 'receipts.delete', params: { id: secondReceiptPayload.result.id } })

  const contactDetail = await post('/api/db', { method: 'customers.detail', params: { id: customerId } })
  const contactDetailPayload = await contactDetail.json() as any
  assert.equal(contactDetailPayload.result.customer.contactType, 'supplier')
  assert.equal(contactDetailPayload.result.receivedPaise, 0)
  assert.equal(contactDetailPayload.result.receivablePaise, 1200)

  const exportRes = await post('/api/db', { method: 'backup.export', params: undefined })
  const backupPayload = await exportRes.json() as any
  assert.equal(backupPayload.ok, true)
  assert.equal(backupPayload.result.manifest.counts.receipts, 1)
  assert.equal(backupPayload.result.customers[0].contactType, 'supplier')

  const del = await post('/api/db', { method: 'backup.deleteAll', params: undefined })
  assert.equal((await del.json() as any).ok, true)

  const restore = await post('/api/db', { method: 'backup.restore', params: { backup: backupPayload.result, mode: 'replace' } })
  const restorePayload = await restore.json() as any
  assert.equal(restorePayload.ok, true)
  assert.equal(restorePayload.result.receipts, 1)

  const restoredContact = await post('/api/db', { method: 'customers.detail', params: { id: customerId } })
  assert.equal(((await restoredContact.json()) as any).result.customer.contactType, 'supplier')

  const ownerCookie = cookie

  async function rpcAs(cookieValue: string, body: unknown) {
    const res = await fetch(`${base}/api/db`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieValue },
      body: JSON.stringify(body),
    })
    return (await res.json()) as any
  }

  const regB = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'second@example.com', password: 'pass12345' }),
  })
  assert.equal(regB.status, 201)
  const cookieB = (regB.headers.get('set-cookie') ?? '').split(';')[0] ?? ''

  await rpcAs(cookieB, { method: 'init', params: { profile: 'business' }, profile: 'business' })

  const listB = await rpcAs(cookieB, { method: 'customers.list', params: {}, profile: 'business' })
  assert.equal(listB.ok, true)
  assert.equal(listB.result.total, 0, 'user B must not see user A customers')

  const getForeign = await rpcAs(cookieB, { method: 'customers.get', params: { id: customerId }, profile: 'business' })
  assert.equal(getForeign.ok, false, 'user B must not read user A records by id')

  const deleteForeign = await rpcAs(cookieB, { method: 'customers.delete', params: { id: customerId }, profile: 'business' })
  assert.equal(deleteForeign.ok, false, 'user B must not delete user A records by id')

  const exportB = await rpcAs(cookieB, { method: 'backup.export', params: undefined, profile: 'business' })
  assert.equal(exportB.result.manifest.counts.customers, 0, 'user B export must be empty')

  const individualList = await rpcAs(ownerCookie, { method: 'customers.list', params: {}, profile: 'individual' })
  assert.equal(individualList.result.total, 0, 'profiles must be isolated within a workspace')

  const stillBusiness = await rpcAs(ownerCookie, { method: 'customers.list', params: {}, profile: 'business' })
  assert.equal(stillBusiness.result.total, 1, 'owner business data must persist')

  // Admin bootstrap + controls
  const { hashPassword } = await import('./auth.ts')
  const now = new Date().toISOString()
  app.db.prepare(`INSERT INTO users (id,email,name,role,status,password_hash,password_reset_required,created_by_user_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run('usr_admin_test', 'admin@example.com', 'Admin', 'admin', 'active', hashPassword('admin12345'), 0, null, now, now)
  const adminLogin = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com', password: 'admin12345' }) })
  assert.equal(adminLogin.status, 200)
  const adminCookie = (adminLogin.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  const adminMe = await (await fetch(`${base}/api/auth/me`, { headers: { cookie: adminCookie } })).json() as any
  assert.equal(adminMe.user.role, 'admin')
  const nonAdminSettings = await fetch(`${base}/api/admin/settings`, { headers: { cookie: ownerCookie } })
  assert.equal(nonAdminSettings.status, 403)
  const disableSignup = await fetch(`${base}/api/admin/settings`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ publicSignupEnabled: false }) })
  assert.equal(disableSignup.status, 200)
  const blockedReg = await post('/api/auth/register', { email: 'blocked@example.com', password: 'pass12345' }, false)
  assert.equal(blockedReg.status, 403)
  const adminCreate = await fetch(`${base}/api/admin/users`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ email: 'staff@example.com', password: 'pass12345', name: 'Staff', role: 'user', status: 'active', passwordResetRequired: false }) })
  assert.equal(adminCreate.status, 201)
  const staff = ((await adminCreate.json()) as any).user
  const disableUser = await fetch(`${base}/api/admin/users/${staff.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ status: 'disabled' }) })
  assert.equal(disableUser.status, 200)
  const disabledLogin = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'staff@example.com', password: 'pass12345' }) })
  assert.equal(disabledLogin.status, 403)
  await fetch(`${base}/api/admin/settings`, { method: 'PUT', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ publicSignupEnabled: true }) })
  const sessionReg = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'session@example.com', password: 'pass12345' }) })
  assert.equal(sessionReg.status, 201)
  const sessionCookie = (sessionReg.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  const sessionUser = ((await sessionReg.json()) as any).user
  const disableSessionUser = await fetch(`${base}/api/admin/users/${sessionUser.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ status: 'disabled' }) })
  assert.equal(disableSessionUser.status, 200)
  const blockedDb = await rpcAs(sessionCookie, { method: 'customers.list', params: {}, profile: 'business' })
  assert.equal(blockedDb.ok, false)
  const sneaky = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'sneaky@example.com', password: 'pass12345', role: 'admin' }) })
  assert.equal(sneaky.status, 201)
  const sneakyPayload = await sneaky.json() as any
  assert.equal(sneakyPayload.user.role, 'user')
  const selfDisable = await fetch(`${base}/api/admin/users/usr_admin_test`, { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ status: 'disabled' }) })
  assert.equal(selfDisable.status, 400)

  // Registration policy settings
  const defaultSettingsRes = await fetch(`${base}/api/admin/settings`, { headers: { cookie: adminCookie } })
  assert.equal(defaultSettingsRes.status, 200)
  const defaults = ((await defaultSettingsRes.json()) as any).settings
  assert.equal(defaults.signupNotice, '')
  assert.deepEqual(defaults.allowedEmailDomains, [])
  assert.equal(defaults.signupMaxUsers, 0)
  assert.equal(defaults.signupRateLimitPerHour, 10)
  assert.equal(defaults.registrationOpen, true)

  const policyUpdate = await fetch(`${base}/api/admin/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie: adminCookie },
    body: JSON.stringify({
      signupNotice: ' Accounts are reviewed before activation. ',
      allowedEmailDomains: ['Example.com', '@partner.org', 'example.com'],
      signupMaxUsers: 100,
      signupRateLimitPerHour: 25,
    }),
  })
  assert.equal(policyUpdate.status, 200)
  const policy = ((await policyUpdate.json()) as any).settings
  assert.equal(policy.signupNotice, 'Accounts are reviewed before activation.')
  assert.deepEqual(policy.allowedEmailDomains, ['example.com', 'partner.org'])
  assert.equal(policy.signupMaxUsers, 100)
  assert.equal(policy.signupRateLimitPerHour, 25)

  const publicConfig = (await (await fetch(`${base}/api/auth/config`)).json()) as any
  assert.equal(publicConfig.signupNotice, 'Accounts are reviewed before activation.')
  assert.deepEqual(publicConfig.allowedEmailDomains, ['example.com', 'partner.org'])
  assert.equal(publicConfig.registrationOpen, true)
  assert.equal(publicConfig.signupMaxUsers, undefined)
  assert.equal(publicConfig.signupRateLimitPerHour, undefined)

  const blockedDomain = await post('/api/auth/register', { email: 'blocked@gmail.com', password: 'pass12345' }, false)
  assert.equal(blockedDomain.status, 403)
  const allowedDomain = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'teammate@example.com', password: 'pass12345' }),
  })
  assert.equal(allowedDomain.status, 201)

  const capped = await fetch(`${base}/api/admin/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie: adminCookie },
    body: JSON.stringify({ signupMaxUsers: 1 }),
  })
  assert.equal(capped.status, 200)
  const cappedConfig = (await (await fetch(`${base}/api/auth/config`)).json()) as any
  assert.equal(cappedConfig.registrationOpen, false)
  const cappedReg = await post('/api/auth/register', { email: 'cap@example.com', password: 'pass12345' }, false)
  assert.equal(cappedReg.status, 403)

  const invalidDomain = await fetch(`${base}/api/admin/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie: adminCookie },
    body: JSON.stringify({ allowedEmailDomains: ['not a domain'] }),
  })
  assert.equal(invalidDomain.status, 400)

  const resetSettings = await fetch(`${base}/api/admin/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie: adminCookie },
    body: JSON.stringify({ signupNotice: '', allowedEmailDomains: [], signupMaxUsers: 0, signupRateLimitPerHour: 1000 }),
  })
  assert.equal(resetSettings.status, 200)
  const reopened = ((await resetSettings.json()) as any).settings
  assert.equal(reopened.registrationOpen, true)
  assert.deepEqual(reopened.allowedEmailDomains, [])

  const adminDbRes = await fetch(`${base}/api/db`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: adminCookie }, body: JSON.stringify({ method: 'customers.list', params: {}, profile: 'business' }) })
  assert.equal(adminDbRes.status, 403)
  const adminDb = await adminDbRes.json() as any
  assert.equal(adminDb.ok, false)
  assert.equal(typeof adminDb.error === 'string' ? adminDb.error : adminDb.error?.message, 'Admin accounts cannot access user workspace data.')

  const audit = await fetch(`${base}/api/admin/audit?limit=10`, { headers: { cookie: adminCookie } })
  assert.equal(audit.status, 200)
  const auditPayload = await audit.json() as any
  assert.equal(Array.isArray(auditPayload.events), true)
  assert.equal(auditPayload.events.length > 0, true)

  const adminSystem = await fetch(`${base}/api/admin/system`, { headers: { cookie: adminCookie } })
  assert.equal(adminSystem.status, 200)
  const systemPayload = (await adminSystem.json()) as any
  assert.equal(typeof systemPayload.app.version, 'string')
  assert.equal(typeof systemPayload.runtime.node, 'string')
  assert.equal(typeof systemPayload.runtime.uptimeSec, 'number')
  assert.equal(typeof systemPayload.database.schemaVersion, 'number')
  assert.equal(typeof systemPayload.database.fileBytes, 'number')
  assert.equal(typeof systemPayload.database.counts.users, 'number')
  assert.equal(typeof systemPayload.security.sessionCookie.httpOnly, 'boolean')
  assert.equal(typeof systemPayload.security.backupKeySet, 'boolean')
  assert.equal(typeof systemPayload.security.backupDirSet, 'boolean')
  assert.equal(typeof systemPayload.security.adminEmailCount, 'number')
  assert.equal(systemPayload.security.passwordHashing, 'scrypt')
  assert.equal(systemPayload.security.sessionTtlDays, 30)
  assert.equal(JSON.stringify(systemPayload).includes('@'), false, 'must not leak secrets')
  const nonAdminSystem = await fetch(`${base}/api/admin/system`, { headers: { cookie: ownerCookie } })
  assert.equal(nonAdminSystem.status, 403)

  process.env.PAYNOTE_CORS_ORIGIN = 'https://app.example'
  const sameOriginRegister = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ email: 'same-origin@example.com', password: 'pass12345' }),
  })
  assert.equal(sameOriginRegister.status, 201)
  const sameOriginCookie = sameOriginRegister.headers.get('set-cookie') ?? ''
  assert.match(sameOriginCookie, /SameSite=Lax/)
  assert.ok(!/Secure/.test(sameOriginCookie))

  const crossOriginRegister = await fetch(`${base}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://app.example' },
    body: JSON.stringify({ email: 'cross-origin2@example.com', password: 'pass12345' }),
  })
  assert.equal(crossOriginRegister.status, 201)
  const crossOriginCookie = crossOriginRegister.headers.get('set-cookie') ?? ''
  assert.match(crossOriginCookie, /SameSite=None/)
  assert.match(crossOriginCookie, /Secure/)
  delete process.env.PAYNOTE_CORS_ORIGIN

  console.log('api integration ok')
} finally {
  await new Promise<void>((resolve) => app.server.close(() => resolve()))
  app.db.close()
  for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) {
    try { fs.rmSync(f, { force: true }) } catch {}
  }
}
