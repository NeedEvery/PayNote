import type { Database } from '@sqlite.org/sqlite-wasm'
import { getDatabaseProfile } from './context.ts'
import { DbNotFoundError, DbValidationError } from './errors.ts'
import { rowText, toNumber } from './rows.ts'
import type { ListResult } from './types.ts'
import { escapeLike, newId, normalizePage, normalizeSearch, nowIso, optionalId, requireDate, requireNonNegativeInteger, requireText } from './validation.ts'

export interface TransactionRecord { id:string; kind:'income'|'expense'|'transfer'; category:string; account:string; counterpartyAccount:string|null; amountPaise:number; transactionDate:string; paymentMethod:string; contactId:string|null; contactName:string|null; propertyId:string|null; propertyName:string|null; receiptId:string|null; receiptNumber:string|null; loanId:string|null; description:string|null; notes:string|null; status:'active'|'void'; createdAt:string; updatedAt:string }
export interface TransactionInput { kind:'income'|'expense'|'transfer'; category:string; account?:string|null; counterpartyAccount?:string|null; amountPaise:number; transactionDate:string; paymentMethod?:string; contactId?:string|null; propertyId?:string|null; description?:string|null; notes?:string|null; status?:'active'|'void' }
export interface TransactionListOptions { kind?:'income'|'expense'|'transfer'; status?:'active'|'void'; search?:string|null; contactId?:string|null; account?:string|null; category?:string|null; fromDate?:string|null; toDate?:string|null; limit?:number; offset?:number }

function map(row: any): TransactionRecord {
  return { id: rowText(row,'id'), kind: rowText(row,'kind') as any, category: rowText(row,'category'), account: rowText(row,'account') || 'cash', counterpartyAccount: (row.counterpartyAccount as string|null) ?? null, amountPaise: toNumber(row.amountPaise), transactionDate: rowText(row,'transactionDate'), paymentMethod: rowText(row,'paymentMethod'), contactId:(row.contactId as string|null)??null, contactName:(row.contactName as string|null)??null, propertyId:(row.propertyId as string|null)??null, propertyName:(row.propertyName as string|null)??null, receiptId:(row.receiptId as string|null)??null, receiptNumber:(row.receiptNumber as string|null)??null, loanId:(row.loanId as string|null)??null, description:(row.description as string|null)??null, notes:(row.notes as string|null)??null, status:(rowText(row,'status') as any)||'active', createdAt: rowText(row,'createdAt'), updatedAt: rowText(row,'updatedAt') }
}
const SELECT = `SELECT t.id,t.kind,t.category,t.account,t.counterparty_account as counterpartyAccount,t.amount_paise as amountPaise,t.transaction_date as transactionDate,t.payment_method as paymentMethod,t.contact_id as contactId,c.full_name as contactName,t.property_id as propertyId,p.name as propertyName,t.receipt_id as receiptId,r.receipt_number as receiptNumber,t.loan_id as loanId,t.description,t.notes,t.status,t.created_at as createdAt,t.updated_at as updatedAt FROM transactions t LEFT JOIN customers c ON c.id=t.contact_id AND c.profile=t.profile LEFT JOIN properties p ON p.id=t.property_id AND p.profile=t.profile LEFT JOIN receipts r ON r.id=t.receipt_id AND r.profile=t.profile`

function normalizeAccount(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return 'cash'
  if (text.length > 40) throw new DbValidationError('Account must be 40 characters or fewer.')
  return text
}
function normalizeCounterpartyAccount(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return null
  if (text.length > 40) throw new DbValidationError('Counterparty account must be 40 characters or fewer.')
  return text
}

export function listTransactions(db: Database, options: TransactionListOptions = {}): ListResult<TransactionRecord> {
  const profile = getDatabaseProfile()
  const { limit, offset } = normalizePage(options)
  const where=['t.profile=?']
  const bind:any[]=[profile]
  if(options.kind){where.push('t.kind=?'); bind.push(options.kind)}
  if(options.status){where.push('t.status=?'); bind.push(options.status)}
  if(options.contactId){where.push('t.contact_id=?'); bind.push(options.contactId)}
  if(options.account){where.push('t.account=?'); bind.push(normalizeAccount(options.account))}
  if(options.category){where.push('t.category LIKE ?'); bind.push(`%${escapeLike(String(options.category).trim())}%`)}
  if(options.fromDate){where.push('t.transaction_date >= ?'); bind.push(options.fromDate)}
  if(options.toDate){where.push('t.transaction_date <= ?'); bind.push(options.toDate)}
  const search = normalizeSearch(options.search)
  if(search){const p=`%${escapeLike(search)}%`; where.push('(t.description LIKE ? ESCAPE \'\\\' OR t.notes LIKE ? ESCAPE \'\\\' OR t.category LIKE ? ESCAPE \'\\\' OR t.account LIKE ? ESCAPE \'\\\' OR c.full_name LIKE ? ESCAPE \'\\\' OR r.receipt_number LIKE ? ESCAPE \'\\\')'); bind.push(p,p,p,p,p,p)}
  const whereSql=`WHERE ${where.join(' AND ')}`
  const total=toNumber(db.selectValue(`SELECT COUNT(*) FROM transactions t LEFT JOIN customers c ON c.id=t.contact_id AND c.profile=t.profile LEFT JOIN receipts r ON r.id=t.receipt_id AND r.profile=t.profile ${whereSql}`, bind))
  const rows=db.selectObjects(`${SELECT} ${whereSql} ORDER BY t.transaction_date DESC, t.created_at DESC LIMIT ? OFFSET ?`, [...bind, limit, offset])
  return { items: rows.map(map), total, limit, offset }
}
export function getTransaction(db: Database, id: string): TransactionRecord {
  const row=db.selectObject(`${SELECT} WHERE t.profile=? AND t.id=?`, [getDatabaseProfile(), requireText(id,'Transaction id',100)])
  if(!row) throw new DbNotFoundError('Transaction not found.')
  return map(row)
}
export function createTransaction(db: Database, input: TransactionInput): TransactionRecord {
  const profile=getDatabaseProfile(); const id=newId(); const now=nowIso()
  if(!['income','expense','transfer'].includes(input.kind)) throw new DbValidationError('Transaction type is invalid.')
  const amountPaise=requireNonNegativeInteger(input.amountPaise,'Amount'); if(amountPaise<=0) throw new DbValidationError('Amount must be greater than zero.')
  const transactionDate=requireDate(input.transactionDate,'Date'); const category=requireText(input.category,'Category',80)
  const account = normalizeAccount(input.account)
  const counterpartyAccount = normalizeCounterpartyAccount(input.counterpartyAccount)
  db.exec(`INSERT INTO transactions (id,profile,kind,category,account,counterparty_account,amount_paise,transaction_date,payment_method,contact_id,property_id,receipt_id,loan_id,description,notes,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, {bind:[id,profile,input.kind,category,account,counterpartyAccount,amountPaise,transactionDate,input.paymentMethod??'cash',optionalId(input.contactId,'Contact'),optionalId(input.propertyId,'Property'),null,null,input.description??null,input.notes??null,input.status??'active',now,now]})
  return getTransaction(db,id)
}
export function updateTransaction(db: Database, id: string, input: TransactionInput): TransactionRecord {
  const existing=getTransaction(db,id); if(existing.receiptId) throw new DbValidationError('Receipt-linked income cannot be edited here. Edit the receipt instead.')
  if(!['income','expense','transfer'].includes(input.kind)) throw new DbValidationError('Transaction type is invalid.')
  const amountPaise=requireNonNegativeInteger(input.amountPaise,'Amount'); if(amountPaise<=0) throw new DbValidationError('Amount must be greater than zero.')
  const transactionDate=requireDate(input.transactionDate,'Date'); const category=requireText(input.category,'Category',80)
  const account = normalizeAccount(input.account ?? existing.account)
  const counterpartyAccount = normalizeCounterpartyAccount(input.counterpartyAccount ?? existing.counterpartyAccount)
  const now=nowIso()
  db.exec(`UPDATE transactions SET kind=?,category=?,account=?,counterparty_account=?,amount_paise=?,transaction_date=?,payment_method=?,contact_id=?,property_id=?,description=?,notes=?,status=?,updated_at=? WHERE profile=? AND id=?`, {bind:[input.kind,category,account,counterpartyAccount,amountPaise,transactionDate,input.paymentMethod??'cash',optionalId(input.contactId,'Contact'),optionalId(input.propertyId,'Property'),input.description??null,input.notes??null,input.status??existing.status,now,getDatabaseProfile(),id]})
  return getTransaction(db,id)
}
export function deleteTransaction(db: Database, id: string): void {
  const existing=getTransaction(db,id); if(existing.receiptId) throw new DbValidationError('Receipt-linked income cannot be deleted here. Delete/cancel the receipt instead.')
  db.exec(`DELETE FROM transactions WHERE profile=? AND id=?`, {bind:[getDatabaseProfile(),id]})
}
export function syncReceiptIncomeTransaction(db: Database, receipt: any): void {
  const profile=getDatabaseProfile(); const existing=db.selectObject(`SELECT id, account FROM transactions WHERE profile=? AND receipt_id=?`, [profile, receipt.id]) as any
  const status = receipt.status === 'cancelled' ? 'void' : 'active'; const now=nowIso()
  const account = rowText((existing ?? {}), 'account') || 'cash'
  if(existing?.id){ db.exec(`UPDATE transactions SET kind='income',category=?,account=?,amount_paise=?,transaction_date=?,payment_method=?,contact_id=?,property_id=?,description=?,notes=?,status=?,updated_at=? WHERE profile=? AND id=?`, {bind:[receipt.receiptType, account, Number(receipt.amountPaise||0), receipt.receiptDate, receipt.paymentMethod||'cash', receipt.customerId??null, receipt.propertyId??null, receipt.description??null, receipt.notes??null, status, now, profile, existing.id]}); return }
  db.exec(`INSERT INTO transactions (id,profile,kind,category,account,amount_paise,transaction_date,payment_method,contact_id,property_id,receipt_id,loan_id,description,notes,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, {bind:[newId(),profile,'income',receipt.receiptType,account,Number(receipt.amountPaise||0),receipt.receiptDate,receipt.paymentMethod||'cash',receipt.customerId??null,receipt.propertyId??null,receipt.id,null,receipt.description??null,receipt.notes??null,status,now,now]})
}
