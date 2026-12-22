import { getDatabaseClient } from '../services/database.ts'

export interface AccountOption {
  id: string
  name: string
  accountType: string
  currentBalancePaise: number
}

export const ACCOUNTS_CHANGED_EVENT = 'paynote:accounts-changed'

export interface AccountEditorRequest {
  accountId?: string | null
  onSaved?: (account: AccountOption) => void
}

export interface AccountEditor {
  open(request?: AccountEditorRequest): void
}

let cached: AccountOption[] | null = null
let inflight: Promise<AccountOption[]> | null = null
let accountEditor: AccountEditor | null = null

export function registerAccountEditor(editor: AccountEditor | null): void {
  accountEditor = editor
}

export function openAccountEditor(request: AccountEditorRequest = {}): boolean {
  if (!accountEditor) return false
  accountEditor.open(request)
  return true
}

export function toAccountOption(value: unknown): AccountOption {
  return normalize(value)
}

export function findAccountOptionByName(
  accounts: AccountOption[],
  name: string,
): AccountOption | undefined {
  const target = name.trim().toLowerCase()
  return accounts.find((account) => account.name.toLowerCase() === target)
}

function normalize(value: unknown): AccountOption {
  const row = (value ?? {}) as Record<string, unknown>
  return {
    id: String(row.id ?? ''),
    name: String(row.name ?? '').trim(),
    accountType: String(row.accountType ?? 'cash').trim() || 'cash',
    currentBalancePaise: Number(row.currentBalancePaise ?? 0),
  }
}

export async function listAccountOptions(force = false): Promise<AccountOption[]> {
  if (!force && cached) return cached
  if (!force && inflight) return inflight
  inflight = (async () => {
    const db = getDatabaseClient() as any
    const res = await db.listAccounts({ limit: 200, offset: 0 })
    const items = ((res?.items ?? []) as unknown[]).map(normalize).filter((a) => a.name)
    cached = items
    return items
  })()
  try {
    return await inflight
  } finally {
    inflight = null
  }
}

export function invalidateAccountOptions(): void {
  cached = null
}

export function notifyAccountsChanged(target: EventTarget = window): void {
  invalidateAccountOptions()
  target.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT))
}

function accountLabel(account: AccountOption): string {
  const type = account.accountType || 'cash'
  return type && type.toLowerCase() !== 'cash' ? `${account.name} (${type})` : account.name
}

export function populateAccountSelect(
  select: HTMLSelectElement | null,
  accounts: AccountOption[],
  options: { includeEmpty?: string | null; selected?: string | null; allowCustom?: boolean } = {},
): void {
  if (!select) return
  const current = options.selected ?? select.value
  const emptyLabel = options.includeEmpty ?? null
  const rows: string[] = []
  if (emptyLabel !== null) {
    rows.push(`<option value="">${escapeHtml(emptyLabel)}</option>`)
  }
  for (const account of accounts) {
    rows.push(`<option value="${escapeAttr(account.name)}">${escapeHtml(accountLabel(account))}</option>`)
  }
  const hasCurrent = current && accounts.some((a) => a.name.toLowerCase() === current.toLowerCase())
  if (current && !hasCurrent && options.allowCustom) {
    rows.unshift(`<option value="${escapeAttr(current)}">${escapeHtml(current)} (current)</option>`)
  }
  if (!rows.length) {
    rows.push('<option value="Cash">Cash</option>')
  }
  select.innerHTML = rows.join('')
  if (current) {
    const match = Array.from(select.options).find((o) => o.value.toLowerCase() === current.toLowerCase())
    if (match) select.value = match.value
    else if (options.allowCustom) select.value = current
  }
  if (!select.value && select.options.length > 0) {
    const cash = Array.from(select.options).find((o) => o.value.toLowerCase() === 'cash')
    const first = select.options[0]
    select.value = cash ? cash.value : (first?.value ?? '')
  }
}

export function populateAccountDatalist(
  datalist: HTMLDataListElement | null,
  accounts: AccountOption[],
): void {
  if (!datalist) return
  datalist.innerHTML = accounts.map((a) => `<option value="${escapeAttr(a.name)}"></option>`).join('')
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
function escapeAttr(value: string): string {
  return escapeHtml(value)
}
