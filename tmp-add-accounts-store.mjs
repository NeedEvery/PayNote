import fs from 'node:fs'
const p = 'server/src/store.ts'
let s = fs.readFileSync(p, 'utf8')
if (s.includes('listAccounts(ctx: StoreContext')) { console.log('exists'); process.exit(0) }
const marker = "  getReportSummary(ctx: StoreContext, options: any = {}) {"
if (!s.includes(marker)) { console.error('marker not found'); process.exit(1) }
const block = `
  // -- accounts --
  private accountSelect() {
    return \`SELECT a.id,a.name,a.account_type as accountType,a.opening_balance_paise as openingBalancePaise,
      a.reconciled_balance_paise as reconciledBalancePaise,a.reconciled_at as reconciledAt,a.notes,a.created_at as createdAt,a.updated_at as updatedAt,
      COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.workspace_id=a.workspace_id AND t.profile=a.profile AND t.status='active' AND t.deleted_at IS NULL AND t.kind='income' AND lower(t.account)=lower(a.name)),0) as incomePaise,
      COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.workspace_id=a.workspace_id AND t.profile=a.profile AND t.status='active' AND t.deleted_at IS NULL AND t.kind='expense' AND lower(t.account)=lower(a.name)),0) as expensePaise,
      COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.workspace_id=a.workspace_id AND t.profile=a.profile AND t.status='active' AND t.deleted_at IS NULL AND t.kind='transfer' AND lower(t.account)=lower(a.name)),0) as transferInPaise,
      COALESCE((SELECT SUM(t.amount_paise) FROM transactions t WHERE t.workspace_id=a.workspace_id AND t.profile=a.profile AND t.status='active' AND t.deleted_at IS NULL AND t.kind='transfer' AND lower(t.counterparty_account)=lower(a.name)),0) as transferOutPaise
      FROM accounts a\`
  }
  private mapAccount(row: any) {
    const opening = Number(row?.openingBalancePaise ?? 0)
    const income = Number(row?.incomePaise ?? 0)
    const expense = Number(row?.expensePaise ?? 0)
    const tin = Number(row?.transferInPaise ?? 0)
    const tout = Number(row?.transferOutPaise ?? 0)
    return { ...row, openingBalancePaise: opening, incomePaise: income, expensePaise: expense, transferInPaise: tin, transferOutPaise: tout, currentBalancePaise: opening + income - expense + tin - tout }
  }
  listAccounts(ctx: StoreContext, options: any = {}) {
    const limit = Math.min(Math.max(Number(options.limit ?? 200), 1), 500)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const where = ['a.workspace_id=?','a.profile=?']
    const bind: unknown[] = [ctx.userId, ctx.profile]
    const search = String(options.search ?? '').trim().toLowerCase()
    if (search) { const p = \`%\${search}%\`; where.push("(lower(a.name) LIKE ? OR lower(a.account_type) LIKE ? OR lower(coalesce(a.notes,'')) LIKE ?)"); bind.push(p,p,p) }
    const whereSql = \`WHERE \${where.join(' AND ')}\`
    const total = Number(this.db.selectValue(\`SELECT COUNT(*) FROM accounts a \${whereSql}\`, bind) ?? 0)
    const items = (this.db.selectObjects(\`\${this.accountSelect()} \${whereSql} ORDER BY a.name COLLATE NOCASE ASC LIMIT ? OFFSET ?\`, [...bind, limit, offset]) as any[]).map(r=>this.mapAccount(r))
    return { items, total, limit, offset }
  }
  getAccount(ctx: StoreContext, id: string) {
    const row = this.db.selectObject(\`\${this.accountSelect()} WHERE a.workspace_id=? AND a.profile=? AND a.id=?\`, [ctx.userId, ctx.profile, id]) as any
    if (!row) throw new Error('Account not found.')
    return this.mapAccount(row)
  }
  createAccount(ctx: StoreContext, input: any) {
    const name = String(input?.name ?? '').trim(); if(!name) throw new Error('Account name is required.')
    const type = String(input?.accountType ?? 'cash').trim() || 'cash'
    const opening = Math.trunc(Number(input?.openingBalancePaise ?? 0)) || 0
    const now = nowIso(); const id = randomUUID()
    this.db.exec(\`INSERT INTO accounts (id,workspace_id,profile,name,account_type,opening_balance_paise,notes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)\`, { bind:[id,ctx.userId,ctx.profile,name,type,opening,input?.notes ?? null,now,now] })
    return this.getAccount(ctx, id)
  }
  updateAccount(ctx: StoreContext, id: string, input: any) {
    const existing = this.getAccount(ctx, id) as any
    const name = String(input?.name ?? existing.name).trim(); if(!name) throw new Error('Account name is required.')
    const type = String(input?.accountType ?? existing.accountType ?? 'cash').trim() || 'cash'
    const opening = Math.trunc(Number(input?.openingBalancePaise ?? existing.openingBalancePaise ?? 0)) || 0
    const now = nowIso()
    if (name.toLowerCase() !== String(existing.name).toLowerCase()) {
      this.db.exec(\`UPDATE transactions SET account=? WHERE workspace_id=? AND profile=? AND lower(account)=lower(?)\`, { bind:[name,ctx.userId,ctx.profile,existing.name] })
      this.db.exec(\`UPDATE transactions SET counterparty_account=? WHERE workspace_id=? AND profile=? AND lower(counterparty_account)=lower(?)\`, { bind:[name,ctx.userId,ctx.profile,existing.name] })
    }
    this.db.exec(\`UPDATE accounts SET name=?,account_type=?,opening_balance_paise=?,notes=?,updated_at=? WHERE workspace_id=? AND profile=? AND id=?\`, { bind:[name,type,opening,input?.notes ?? null,now,ctx.userId,ctx.profile,id] })
    return this.getAccount(ctx, id)
  }
  deleteAccount(ctx: StoreContext, id: string) {
    const existing = this.getAccount(ctx, id) as any
    const ref = Number(this.db.selectValue(\`SELECT COUNT(*) FROM transactions WHERE workspace_id=? AND profile=? AND deleted_at IS NULL AND (lower(account)=lower(?) OR lower(coalesce(counterparty_account,''))=lower(?))\`, [ctx.userId,ctx.profile,existing.name,existing.name]) ?? 0)
    if (ref > 0) throw new Error('Account has transaction history. Rename it or keep it for records.')
    this.db.exec(\`DELETE FROM accounts WHERE workspace_id=? AND profile=? AND id=?\`, { bind:[ctx.userId,ctx.profile,id] })
    return null
  }
  transferBetweenAccounts(ctx: StoreContext, input: any) {
    const from = String(input?.fromAccount ?? '').trim(); const to = String(input?.toAccount ?? '').trim()
    if (!from || !to) throw new Error('Both accounts are required.')
    if (from.toLowerCase()===to.toLowerCase()) throw new Error('Choose two different accounts.')
    const amountPaise = Math.trunc(Number(input?.amountPaise)); if(!Number.isFinite(amountPaise) || amountPaise<=0) throw new Error('Amount must be greater than zero.')
    const date = String(input?.transferDate ?? '').trim(); if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)) throw new Error('Transfer date is required.')
    const fromAcc = this.db.selectObject(\`SELECT id FROM accounts WHERE workspace_id=? AND profile=? AND lower(name)=lower(?)\`, [ctx.userId,ctx.profile,from])
    const toAcc = this.db.selectObject(\`SELECT id FROM accounts WHERE workspace_id=? AND profile=? AND lower(name)=lower(?)\`, [ctx.userId,ctx.profile,to])
    if (!fromAcc || !toAcc) throw new Error('Both accounts must exist.')
    const now = nowIso(); const id = randomUUID()
    this.db.exec(\`INSERT INTO transactions (id,workspace_id,profile,kind,category,account,counterparty_account,amount_paise,transaction_date,payment_method,contact_id,property_id,receipt_id,loan_id,description,notes,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)\`, { bind:[id,ctx.userId,ctx.profile,'transfer','transfer',to,from,amountPaise,date,'transfer',null,null,null,null,'Transfer from '+from+' to '+to,input?.notes ?? null,'active',now,now] })
    return { ok: true }
  }
  reconcileAccount(ctx: StoreContext, id: string, input: any) {
    const existing = this.getAccount(ctx, id) as any
    const bal = Math.trunc(Number(input?.reconciledBalancePaise ?? 0))
    const at = String(input?.reconciledAt ?? nowIso()).slice(0,19)
    const now = nowIso()
    this.db.exec(\`UPDATE accounts SET reconciled_balance_paise=?, reconciled_at=?, updated_at=? WHERE workspace_id=? AND profile=? AND id=?\`, { bind:[bal,at,now,ctx.userId,ctx.profile,existing.id] })
    return this.getAccount(ctx, id)
  }
  listAccountTransactions(ctx: StoreContext, id: string, options: any = {}) {
    const account = this.getAccount(ctx, id) as any
    const limit = Math.min(Math.max(Number(options.limit ?? 100), 1), 500)
    const offset = Math.max(Number(options.offset ?? 0), 0)
    const total = Number(this.db.selectValue(\`SELECT COUNT(*) FROM transactions t WHERE t.workspace_id=? AND t.profile=? AND t.deleted_at IS NULL AND (lower(t.account)=lower(?) OR lower(coalesce(t.counterparty_account,''))=lower(?))\`, [ctx.userId,ctx.profile,account.name,account.name]) ?? 0)
    const items = this.db.selectObjects(\`SELECT t.id,t.kind,t.category,t.account,t.counterparty_account as counterpartyAccount,t.amount_paise as amountPaise,t.transaction_date as transactionDate,t.payment_method as paymentMethod,t.description,t.notes,t.status FROM transactions t WHERE t.workspace_id=? AND t.profile=? AND t.deleted_at IS NULL AND (lower(t.account)=lower(?) OR lower(coalesce(t.counterparty_account,''))=lower(?)) ORDER BY t.transaction_date DESC, t.created_at DESC LIMIT ? OFFSET ?\`, [ctx.userId,ctx.profile,account.name,account.name,limit,offset])
    return { items, total, limit, offset, account }
  }
`
s = s.replace(marker, block + marker)
fs.writeFileSync(p, s)
console.log('ok')
