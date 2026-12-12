import type { Database } from '@sqlite.org/sqlite-wasm'
import { getDatabaseProfile } from './context.ts'
import { DbNotFoundError, DbValidationError } from './errors.ts'
import { rowText, toNumber } from './rows.ts'
import type { ListResult } from './types.ts'
import { newId, nowIso, optionalId, requireDate, requireNonNegativeInteger } from './validation.ts'

export interface LoanRecord { id:string; direction:'lent'|'borrowed'; contactId:string|null; contactName:string|null; principalPaise:number; outstandingPaise:number; interestRate:number|null; startDate:string; dueDate:string|null; status:'active'|'repaid'|'defaulted'; description:string|null; notes:string|null; createdAt:string; updatedAt:string }
export interface LoanPaymentRecord { id:string; loanId:string; amountPaise:number; paymentDate:string; paymentMethod:string; referenceNumber:string|null; notes:string|null; createdAt:string }
export interface LoanDetail { loan: LoanRecord; payments: LoanPaymentRecord[]; totalPaidPaise:number }
export interface LoanInput { direction:'lent'|'borrowed'; contactId?:string|null; principalPaise:number; interestRate?:number|null; startDate:string; dueDate?:string|null; status?:'active'|'repaid'|'defaulted'; description?:string|null; notes?:string|null }
export interface LoanPaymentInput { amountPaise:number; paymentDate:string; paymentMethod?:string; referenceNumber?:string|null; notes?:string|null }

function mapLoan(row:any): LoanRecord { return { id:rowText(row,'id'), direction:rowText(row,'direction') as any, contactId:(row.contactId as string|null)??null, contactName:(row.contactName as string|null)??null, principalPaise:toNumber(row.principalPaise), outstandingPaise:toNumber(row.outstandingPaise), interestRate: row.interestRate===null||row.interestRate===undefined?null:Number(row.interestRate), startDate:rowText(row,'startDate'), dueDate:(row.dueDate as string|null)??null, status:rowText(row,'status') as any, description:(row.description as string|null)??null, notes:(row.notes as string|null)??null, createdAt:rowText(row,'createdAt'), updatedAt:rowText(row,'updatedAt') } }
function mapPayment(row:any): LoanPaymentRecord { return { id:rowText(row,'id'), loanId:rowText(row,'loanId'), amountPaise:toNumber(row.amountPaise), paymentDate:rowText(row,'paymentDate'), paymentMethod:rowText(row,'paymentMethod'), referenceNumber:(row.referenceNumber as string|null)??null, notes:(row.notes as string|null)??null, createdAt:rowText(row,'createdAt') } }
const SELECT = `SELECT l.id,l.direction,l.contact_id as contactId,c.full_name as contactName,l.principal_paise as principalPaise,(l.principal_paise - COALESCE((SELECT SUM(amount_paise) FROM loan_payments lp WHERE lp.loan_id=l.id),0)) as outstandingPaise,l.interest_rate as interestRate,l.start_date as startDate,l.due_date as dueDate,l.status,l.description,l.notes,l.created_at as createdAt,l.updated_at as updatedAt FROM loans l LEFT JOIN customers c ON c.id=l.contact_id AND c.profile=l.profile`

export function listLoans(db: Database, options:any={}): ListResult<LoanRecord> {
  const profile=getDatabaseProfile(); const limit=Math.min(Math.max(Number(options.limit??50),1),200); const offset=Math.max(Number(options.offset??0),0);
  const where=['l.profile=?']; const bind:any[]=[profile];
  if(options.direction){where.push('l.direction=?'); bind.push(options.direction)}
  if(options.status){where.push('l.status=?'); bind.push(options.status)}
  if(options.search){const p=`%${String(options.search).trim()}%`; where.push('(l.description LIKE ? OR l.notes LIKE ? OR c.full_name LIKE ?)'); bind.push(p,p,p)}
  const whereSql=`WHERE ${where.join(' AND ')}`;
  const total=toNumber(db.selectValue(`SELECT COUNT(*) FROM loans l LEFT JOIN customers c ON c.id=l.contact_id AND c.profile=l.profile ${whereSql}`, bind));
  const rows=db.selectObjects(`${SELECT} ${whereSql} ORDER BY l.start_date DESC, l.created_at DESC LIMIT ? OFFSET ?`, [...bind, limit, offset]);
  return { items: rows.map(mapLoan), total, limit, offset }
}
export function getLoan(db: Database, id: string): LoanDetail {
  const profile=getDatabaseProfile(); const row=db.selectObject(`${SELECT} WHERE l.profile=? AND l.id=?`, [profile, id]);
  if(!row) throw new DbNotFoundError('Loan not found.');
  const payments=db.selectObjects(`SELECT id, loan_id as loanId, amount_paise as amountPaise, payment_date as paymentDate, payment_method as paymentMethod, reference_number as referenceNumber, notes, created_at as createdAt FROM loan_payments WHERE profile=? AND loan_id=? ORDER BY payment_date DESC, created_at DESC`, [profile,id]).map(mapPayment);
  return { loan: mapLoan(row), payments, totalPaidPaise: payments.reduce((s,p)=>s+p.amountPaise,0) }
}
export function createLoan(db: Database, input: LoanInput): LoanDetail {
  const profile=getDatabaseProfile(); const id=newId(); const now=nowIso();
  if(!['lent','borrowed'].includes(input.direction)) throw new DbValidationError('Loan direction is invalid.');
  const principalPaise=requireNonNegativeInteger(input.principalPaise,'Principal'); if(principalPaise<=0) throw new DbValidationError('Principal must be greater than zero.');
  const startDate=requireDate(input.startDate,'Start date');
  db.exec(`INSERT INTO loans (id,profile,direction,contact_id,principal_paise,interest_rate,start_date,due_date,status,description,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, {bind:[id,profile,input.direction,optionalId(input.contactId,'Contact'),principalPaise,input.interestRate??null,startDate,input.dueDate??null,input.status??'active',input.description??null,input.notes??null,now,now]});
  return getLoan(db,id)
}
export function updateLoan(db: Database, id:string, input:LoanInput): LoanDetail {
  const profile=getDatabaseProfile(); const existing=getLoan(db,id).loan;
  if(!['lent','borrowed'].includes(input.direction)) throw new DbValidationError('Loan direction is invalid.');
  const principalPaise=requireNonNegativeInteger(input.principalPaise,'Principal'); if(principalPaise<=0) throw new DbValidationError('Principal must be greater than zero.');
  const startDate=requireDate(input.startDate,'Start date'); const now=nowIso();
  db.exec(`UPDATE loans SET direction=?,contact_id=?,principal_paise=?,interest_rate=?,start_date=?,due_date=?,status=?,description=?,notes=?,updated_at=? WHERE profile=? AND id=?`, {bind:[input.direction,optionalId(input.contactId,'Contact'),principalPaise,input.interestRate??null,startDate,input.dueDate??null,input.status??existing.status,input.description??null,input.notes??null,now,profile,id]});
  return getLoan(db,id)
}
export function deleteLoan(db: Database, id:string): void { const profile=getDatabaseProfile(); getLoan(db,id); db.exec(`DELETE FROM loan_payments WHERE profile=? AND loan_id=?`,{bind:[profile,id]}); db.exec(`DELETE FROM loans WHERE profile=? AND id=?`,{bind:[profile,id]}); }
export function addLoanPayment(db: Database, loanId:string, input:LoanPaymentInput): LoanDetail {
  const profile=getDatabaseProfile(); getLoan(db,loanId);
  const amountPaise=requireNonNegativeInteger(input.amountPaise,'Payment amount'); if(amountPaise<=0) throw new DbValidationError('Payment amount must be greater than zero.');
  const paymentDate=requireDate(input.paymentDate,'Payment date'); const now=nowIso();
  db.exec(`INSERT INTO loan_payments (id,profile,loan_id,amount_paise,payment_date,payment_method,reference_number,notes,created_at) VALUES (?,?,?,?,?,?,?,?,?)`, {bind:[newId(),profile,loanId,amountPaise,paymentDate,input.paymentMethod??'cash',input.referenceNumber??null,input.notes??null,now]});
  const detail=getLoan(db,loanId); if(detail.loan.outstandingPaise<=0){ db.exec(`UPDATE loans SET status='repaid', updated_at=? WHERE profile=? AND id=?`, {bind:[now,profile,loanId]}); return getLoan(db,loanId) } return detail
}
