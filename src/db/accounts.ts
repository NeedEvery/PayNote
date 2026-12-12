import type { Database } from '@sqlite.org/sqlite-wasm'
import { getDatabaseProfile } from './context.ts'
import { DbNotFoundError, DbValidationError } from './errors.ts'
import { rowText, toNumber, toNullableNumber } from './rows.ts'
import type { ListResult } from './types.ts'
import { escapeLike, newId, normalizePage, normalizeSearch, nowIso, requireText } from './validation.ts'
import type { AccountType } from '../domain/accounts.ts'
import { isAccountType } from '../domain/accounts.ts'

export interface AccountRecord {
  id: string
  name: string
  accountType: AccountType
  openingBalancePaise: number
  currentBalancePaise: number
  incomePaise: number
  expensePaise: number
  transferInPaise: number
  transferOutPaise: number
  reconciledBalancePaise: number | null
  reconciledAt: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

export interface AccountInput {
  name: string
  accountType: AccountType
  openingBalancePaise?: number
  notes?: string | null
}

export interface AccountListOptions { search?: string | null; limit?: number; offset?: number }
export interface AccountTransferInput {
  fromAccount: string
  toAccount: string
  amountPaise: number
  transferDate: string
  notes?: string | null
}
export interface AccountReconcileInput { reconciledBalancePaise: number; reconciledAt?: string | null }

function normalizeAccountType(value: unknown): AccountType {
  return isAccountType(value) ? value : 'cash'
}
function normalizeMoney(value: unknown, field: string): number {
  const n = Number(value ?? 0)
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw new DbValidationError(`${field} must be a whole number (paise).`)
  return n
}
function normalizeAmount(value: unknown): number {
  const n = normalizeMoney(value, 'Amount')
  if (n <= 0) throw new DbValidationError('Amount must be greater than zero.')
  return n
}

function map(row: any): AccountRecord {
  const opening = toNumber(row.openingBalancePaise)
  const income = toNumber(row.incomePaise)
  const expense = toNumber(row.expensePaise)
  const tin = toNumber(row.transferInPaise)
  const tout = toNumber(row.transferOutPaise)
  return {
    id: rowText(row, 'id'),
    name: rowText(row, 'name'),
    accountType: normalizeAccountType(row.accountType),
    openingBalancePaise: opening,
    currentBalancePaise: opening + income - expense + tin - tout,
    incomePaise: income,
    expensePaise: expense,
    transferInPaise: tin,
    transferOutPaise: tout,
    reconciledBalancePaise: toNullableNumber(row.reconciledBalancePaise),
    reconciledAt: (row.reconciledAt as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    createdAt: rowText(row, 'createdAt'),
    updatedAt: rowText(row, 'updatedAt'),
  }
}

const SELECT = `SELECT
  a.id, a.name, a.account_type as accountType, a.opening_balance_paise as openingBalancePaise,
  a.reconciled_balance_paise as reconciledBalancePaise, a.reconciled_at as reconciledAt, a.notes, a.created_at as createdAt, a.updated_at as updatedAt,
  COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.profile=a.profile AND t.status='active' AND t.kind='income' AND lower(t.account)=lower(a.name)),0) as incomePaise,
  COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.profile=a.profile AND t.status='active' AND t.kind='expense' AND lower(t.account)=lower(a.name)),0) as expensePaise,
  COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.profile=a.profile AND t.status='active' AND t.kind='transfer' AND lower(t.account)=lower(a.name)),0) as transferInPaise,
  COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.profile=a.profile AND t.status='active' AND t.kind='transfer' AND lower(t.counterparty_account)=lower(a.name)),0) as transferOutPaise
FROM accounts a`

export function listAccounts(db: Database, options: AccountListOptions = {}): ListResult<AccountRecord> {
  const profile = getDatabaseProfile()
  const { limit, offset } = normalizePage(options)
  const where = ['a.profile=?']
  const bind: any[] = [profile]
  const search = normalizeSearch(options.search)
  if (search) {
    const p = `%${escapeLike(search)}%`
    where.push("(a.name LIKE ? ESCAPE '\\' OR a.account_type LIKE ? ESCAPE '\\' OR a.notes LIKE ? ESCAPE '\\')")
    bind.push(p, p, p)
  }
  const whereSql = `WHERE ${where.join(' AND ')}`
  const total = toNumber(db.selectValue(`SELECT COUNT(*) FROM accounts a ${whereSql}`, bind))
  const rows = db.selectObjects(`${SELECT} ${whereSql} ORDER BY a.name COLLATE NOCASE ASC LIMIT ? OFFSET ?`, [...bind, limit, offset])
  return { items: rows.map(map), total, limit, offset }
}

export function getAccount(db: Database, id: string): AccountRecord {
  const row = db.selectObject(`${SELECT} WHERE a.profile=? AND a.id=?`, [getDatabaseProfile(), requireText(id, 'Account id', 100)])
  if (!row) throw new DbNotFoundError('Account not found.')
  return map(row)
}

export function createAccount(db: Database, input: AccountInput): AccountRecord {
  const profile = getDatabaseProfile(); const id = newId(); const now = nowIso()
  const name = requireText(input.name, 'Account name', 60)
  const accountType = normalizeAccountType(input.accountType)
  const opening = normalizeMoney(input.openingBalancePaise ?? 0, 'Opening balance')
  db.exec(`INSERT INTO accounts (id,profile,name,account_type,opening_balance_paise,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`,
    { bind: [id, profile, name, accountType, opening, input.notes ?? null, now, now] })
  return getAccount(db, id)
}

export function updateAccount(db: Database, id: string, input: AccountInput): AccountRecord {
  const existing = getAccount(db, id)
  const profile = getDatabaseProfile(); const now = nowIso()
  const name = requireText(input.name, 'Account name', 60)
  const accountType = normalizeAccountType(input.accountType)
  const opening = normalizeMoney(input.openingBalancePaise ?? existing.openingBalancePaise, 'Opening balance')
  if (name.toLowerCase() !== existing.name.toLowerCase()) {
    // keep transaction history attached by account name
    db.exec(`UPDATE transactions SET account=? WHERE profile=? AND lower(account)=lower(?)`, { bind: [name, profile, existing.name] })
    db.exec(`UPDATE transactions SET counterparty_account=? WHERE profile=? AND lower(counterparty_account)=lower(?)`, { bind: [name, profile, existing.name] })
  }
  db.exec(`UPDATE accounts SET name=?,account_type=?,opening_balance_paise=?,notes=?,updated_at=? WHERE profile=? AND id=?`,
    { bind: [name, accountType, opening, input.notes ?? null, now, profile, id] })
  return getAccount(db, id)
}

export function deleteAccount(db: Database, id: string): void {
  const existing = getAccount(db, id)
  const profile = getDatabaseProfile()
  const ref = toNumber(db.selectValue(`SELECT COUNT(*) FROM transactions WHERE profile=? AND (lower(account)=lower(?) OR lower(coalesce(counterparty_account,''))=lower(?))`, [profile, existing.name, existing.name]))
  if (ref > 0) throw new DbValidationError('Account has transaction history. Rename it or keep it for records.')
  db.exec(`DELETE FROM accounts WHERE profile=? AND id=?`, { bind: [profile, id] })
}

export function transferBetweenAccounts(db: Database, input: AccountTransferInput): { ok: true } {
  const profile = getDatabaseProfile(); const now = nowIso()
  const from = requireText(input.fromAccount, 'From account', 60)
  const to = requireText(input.toAccount, 'To account', 60)
  if (from.toLowerCase() === to.toLowerCase()) throw new DbValidationError('Choose two different accounts.')
  const amountPaise = normalizeAmount(input.amountPaise)
  const date = requireText(input.transferDate, 'Transfer date', 30).slice(0,10)
  const fromAcc = db.selectObject(`SELECT id FROM accounts WHERE profile=? AND lower(name)=lower(?)`, [profile, from])
  const toAcc = db.selectObject(`SELECT id FROM accounts WHERE profile=? AND lower(name)=lower(?)`, [profile, to])
  if (!fromAcc || !toAcc) throw new DbValidationError('Both accounts must exist.')
  db.exec(`INSERT INTO transactions (id,profile,kind,category,accoun
