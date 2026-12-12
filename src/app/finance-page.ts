import { getDatabaseClient } from '../services/database.ts'
import { formatCurrency } from '../utils/format.ts'

type Kind = 'income' | 'expense'

function esc(s: unknown) { return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;') }
function paiseFromAmount(v: FormDataEntryValue | null) { const n = Math.round(Number(v || 0) * 100); return Number.isFinite(n) ? n : 0 }
function today() { return new Date().toISOString().slice(0,10) }
function showMessage(el: HTMLElement | null, text: string, bad = false) { if(!el) return; el.hidden=false; el.textContent=text; el.style.color = bad ? '#b91c1c' : '' }
function hideMessage(el: HTMLElement | null) { if(el){ el.hidden=true; el.textContent=''; el.style.color='' } }

export function createTransactionsPage(document: Document, kind: Kind) {
  const prefix = kind === 'income' ? 'income' : 'expense'
  const rowsEl = document.querySelector<HTMLElement>(`[data-${prefix}-rows]`)
  const msg = document.querySelector<HTMLElement>(`[data-${prefix}-msg]`)
  const formMsg = document.querySelector<HTMLElement>(`[data-${prefix}-form-msg]`)
  const dialog = document.querySelector<HTMLDialogElement>(`[data-${prefix}-dialog]`)
  const form = document.querySelector<HTMLFormElement>(`[data-${prefix}-form]`)
  const newBtn = document.querySelector<HTMLButtonElement>(`[data-${prefix}-new]`)
  const cancelBtns = Array.from(document.querySelectorAll<HTMLButtonElement>(`[data-${prefix}-cancel]`))
  const contactSelect = document.querySelector<HTMLSelectElement>(`[data-${prefix}-contact]`)
  const dateInput = document.querySelector<HTMLInputElement>(`[data-${prefix}-date]`)
  const searchInput = document.querySelector<HTMLInputElement>(`[data-${prefix}-search]`)
  const categoryFilter = document.querySelector<HTMLInputElement>(`[data-${prefix}-category-filter]`)
  const accountFilter = document.querySelector<HTMLInputElement>(`[data-${prefix}-account-filter]`)
  const accountInput = document.querySelector<HTMLInputElement>(`[data-${prefix}-account]`)
  const titleEl = document.querySelector<HTMLElement>(`[data-${prefix}-dialog-title]`)
  const totalEl = document.querySelector<HTMLElement>(`[data-${prefix}-total]`)
  const countEl = document.querySelector<HTMLElement>(`[data-${prefix}-count]`)
  const monthEl = document.querySelector<HTMLElement>(`[data-${prefix}-month]`)
  const submitBtn = document.querySelector<HTMLButtonElement>(`[data-${prefix}-submit]`)
  if (!rowsEl || !dialog || !form) return
  const rows = rowsEl
  const dlg = dialog
  let editingId: string | null = null

  async function loadContacts() {
    if (!contactSelect) return
    try {
      const res = await (getDatabaseClient() as any).listCustomers({ limit: 200, offset: 0 })
      const items = res.items ?? []
      contactSelect.innerHTML = '<option value="">None</option>' + items.map((c:any)=>`<option value="${esc(c.id)}">${esc(c.fullName)}</option>`).join('')
    } catch (e:any) { showMessage(msg, e?.message || 'Could not load contacts.', true) }
  }

  async function refresh() {
    try {
      const db = getDatabaseClient()
      const res = await (db as any).listTransactions({
        kind,
        limit: 200,
        offset: 0,
        search: searchInput?.value?.trim() || undefined,
        category: categoryFilter?.value?.trim() || undefined,
        account: accountFilter?.value?.trim() || undefined,
      })
      const items = (res.items ?? []).filter((t:any)=>t.kind===kind)
      const total = items.reduce((sum:number,t:any)=>sum + Number(t.amountPaise||0), 0)
      const month = today().slice(0,7)
      const monthTotal = items.filter((t:any)=>String(t.transactionDate||'').startsWith(month)).reduce((sum:number,t:any)=>sum + Number(t.amountPaise||0), 0)
      if (totalEl) totalEl.textContent = formatCurrency(total)
      if (countEl) countEl.textContent = String(items.length)
      if (monthEl) monthEl.textContent = formatCurrency(monthTotal)
      if (!items.length) { rows.innerHTML = `<tr class="table-empty-row"><td colspan="8">No ${kind} records yet.</td></tr>`; return }
      rows.innerHTML = items.map((t:any)=>{
        const source = t.receiptId ? `<span class="finance-source-pill">Receipt ${esc(t.receiptNumber||'')}</span>` : '<span class="finance-source-pill muted">Manual</span>'
        const desc = [t.description, t.notes].filter(Boolean).map((v:any)=>esc(v)).join(' · ')
        const actions = t.receiptId
          ? '<span class="muted">Auto-synced</span>'
          : `<div class="finance-row-actions"><button class="button button-secondary button-small" data-tx-edit="${esc(t.id)}">Edit</button><button class="button button-ghost button-small" data-tx-del="${esc(t.id)}">Delete</button></div>`
        return `<tr>
          <td><div class="finance-primary">${esc(t.transactionDate)}</div></td>
          <td><span class="finance-pill">${esc(t.category || 'Other')}</span></td>
          <td>${esc(t.contactName||'—')}</td>
          <td>${esc(t.account||'cash')}</td>
          <td class="align-right"><span class="finance-amount">${esc(formatCurrency(t.amountPaise))}</span></td>
          <td>${esc(String(t.paymentMethod||'cash').toUpperCase())}</td>
          <td><div class="finance-source-wrap">${source}${desc?`<span class="finance-subtext">${desc}</span>`:''}</div></td>
          <td class="align-right">${actions}</td>
        </tr>`
      }).join('')
    } catch (e:any) { showMessage(msg, e?.message || `Could not load ${kind}.`, true) }
  }

  rows.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement
    const editId = target.closest<HTMLElement>('[data-tx-edit]')?.getAttribute('data-tx-edit')
    const delId = target.closest<HTMLElement>('[data-tx-del]')?.getAttribute('data-tx-del')
    const db = getDatabaseClient() as any
    if (editId) {
      try {
        const t = await db.getTransaction(editId)
        editingId = editId
        setDialogMode(true)
        hideMessage(formMsg); hideMessage(msg)
        ;(form.elements.namedItem('transactionDate') as HTMLInputElement).value = t.transactionDate
        ;(form.elements.namedItem('category') as HTMLInputElement).value = t.category
        ;(form.elements.namedItem('amount') as HTMLInputElement).value = (t.amountPaise/100).toFixed(2)
        const acc = form.elements.namedItem('account') as HTMLInputElement | null
        if (acc) acc.value = t.account || 'cash'
        ;(form.elements.namedItem('paymentMethod') as HTMLSelectElement).value = t.paymentMethod || 'cash'
        ;(form.elements.namedItem('contactId') as HTMLSelectElement).value = t.contactId || ''
        ;(form.elements.namedItem('description') as HTMLInputElement).value = t.description || ''
        ;(form.elements.namedItem('notes') as HTMLTextAreaElement).value = t.notes || ''
        openDialog()
      } catch(e:any){ showMessage(msg, e?.message||'Could not load record.', true) }
    }
    if (delId) {
      if (!confirm(`Delete this ${kind} record?`)) return
      try { await db.deleteTransaction(delId); hideMessage(msg); await refresh() } catch(e:any){ showMessage(msg, e?.message||'Could not delete.', true) }
    }
  })

  function openDialog() {
    const d: any = dlg
    if (typeof d.showModal === 'function') {
      if (!d.open) {
        try { d.showModal(); return } catch (_e) { d.setAttribute('open', ''); return }
      }
      return
    }
    dlg.setAttribute('open', '')
  }
  function closeDialog() {
    const d: any = dlg
    if (typeof d.close === 'function') {
      try { d.close(); return } catch (_e) { dlg.removeAttribute('open'); return }
    }
    dlg.removeAttribute('open')
  }
  function setDialogMode(editing: boolean) {
    if (titleEl) titleEl.textContent = editing ? `Edit ${kind}` : `Add ${kind}`
    if (submitBtn) submitBtn.textContent = editing ? 'Save changes' : `Save ${kind}`
  }

  newBtn?.addEventListener('click', async ()=>{ editingId=null; form.reset(); setDialogMode(false); hideMessage(formMsg); hideMessage(msg); if(dateInput) dateInput.value=today(); if(accountInput) accountInput.value='Cash'; await loadContacts(); openDialog() })
  cancelBtns.forEach(btn => btn.addEventListener('click', ()=> closeDialog()))
  dlg.addEventListener('cancel', (e)=> { e.preventDefault(); closeDialog() })
  searchInput?.addEventListener('input', ()=> { void refresh() })
  categoryFilter?.addEventListener('input', ()=> { void refresh() })
  accountFilter?.addEventListener('input', ()=> { void refresh() })
  form.addEventListener('submit', async (ev)=>{
    ev.preventDefault(); hideMessage(msg); hideMessage(formMsg)
    const fd = new FormData(form)
    const amountPaise = paiseFromAmount(fd.get('amount'))
    if (amountPaise <= 0) { showMessage(formMsg, 'Amount must be greater than 0.', true); return }
    const input = {
      kind,
      category: String(fd.get('category')||'other').trim(),
      account: String(fd.get('account')||'cash').trim() || 'cash',
      amountPaise,
      transactionDate: String(fd.get('transactionDate')||''),
      paymentMethod: String(fd.get('paymentMethod')||'cash'),
      contactId: String(fd.get('contactId')||'') || null,
      description: String(fd.get('description')||'') || null,
      notes: String(fd.get('notes')||'') || null,
      status: 'active' as const,
    }
    try {
      const db = getDatabaseClient() as any
      if (editingId) await db.updateTransaction(editingId, input)
      else await db.createTransaction(input)
      closeDialog(); form.reset(); editingId=null; setDialogMode(false); await refresh()
    } catch(e:any){ showMessage(formMsg || msg, e?.message||'Could not save.', true) }
  })

  window.addEventListener('hashchange', ()=>{ const h=location.hash.replace('#',''); if(h===`/${prefix}`){ void loadContacts(); void refresh() } })
  // initial
  void loadContacts(); void refresh()
}

export function createLoansPage(document: Document) {
  const rowsEl = document.querySelector<HTMLElement>('[data-loan-rows]')
  const msg = document.querySelector<HTMLElement>('[data-loan-msg]')
  const dialog = document.querySelector<HTMLDialogElement>('[data-loan-dialog]')
  const form = document.querySelector<HTMLFormElement>('[data-loan-form]')
  const newBtn = document.querySelector<HTMLButtonElement>('[data-loan-new]')
  const cancelBtn = document.querySelector<HTMLButtonElement>('[data-loan-cancel]')
  const contactSelect = document.querySelector<HTMLSelectElement>('[data-loan-contact]')
  const dateInput = document.querySelector<HTMLInputElement>('[data-loan-date]')
  if (!rowsEl || !dialog || !form) return
  const rows = rowsEl
  const dlg = dialog
  let editingId: string | null = null
  async function loadContacts(){ if(!contactSelect) return; try{ const res=await (getDatabaseClient() as any).listCustomers({limit:200,offset:0}); contactSelect.innerHTML='<option value="">None</option>'+(res.items??[]).map((c:any)=>`<option value="${esc(c.id)}">${esc(c.fullName)}</option>`).join('') }catch(e:any){ showMessage(msg, e?.message||'Could not load contacts.', true) } }
  async function refresh(){ try{ const res=await (getDatabaseClient() as any).listLoans({limit:100,offset:0}); const items=res.items??[]; if(!items.length){ rows.innerHTML='<tr class="table-empty-row"><td colspan="7">No loan records yet.</td></tr>'; return }
    rows.innerHTML=items.map((l:any)=>`<tr><td>${esc(l.startDate)}</td><td>${l.direction==='lent'?'Lent':'Borrowed'}</td><td>${esc(l.contactName||'—')}</td><td>${esc(formatCurrency(l.principalPaise))}</td><td>${esc(formatCurrency(Math.max(0,l.outstandingPaise)))}</td><td>${esc(l.status)}</td><td><button class="button button-secondary button-small" data-loan-edit="${esc(l.id)}">Edit</button> <button class="button button-secondary button-small" data-loan-pay="${esc(l.id)}">Repay</button> <button class="button button-secondary button-small" data-loan-del="${esc(l.id)}">Delete</button></td></tr>`).join('') } catch(e:any){ showMessage(msg, e?.message||'Could not load loans.', true) } }

  rows.addEventListener('click', async (ev)=>{
    const target = ev.target as HTMLElement
    const editId = target.closest<HTMLElement>('[data-loan-edit]')?.getAttribute('data-loan-edit')
    const delId = target.closest<HTMLElement>('[data-loan-del]')?.getAttribute('data-loan-del')
    const payId = target.closest<HTMLElement>('[data-loan-pay]')?.getAttribute('data-loan-pay')
    const db = getDatabaseClient() as any
    if (editId){ try{ const d=await db.getLoan(editId); const l=d.loan; editingId=editId; (form.elements.namedItem('direction') as HTMLSelectElement).value=l.direction; (form.elements.namedItem('contactId') as HTMLSelectElement).value=l.contactId||''; (form.elements.namedItem('startDate') as HTMLInputElement).value=l.startDate; (form.elements.namedItem('amount') as HTMLInputElement).value=(l.principalPaise/100).toFixed(2); (form.elements.namedItem('dueDate') as HTMLInputElement).value=l.dueDate||''; (form.elements.namedItem('notes') as HTMLTextAreaElement).value=l.notes||''; openDialog() } catch(e:any){ showMessage(msg, e?.message||'Could not load loan.', true) } }
    if (delId){ if(!confirm('Delete this loan and its payments?')) return; try{ await db.deleteLoan(delId); hideMessage(msg); await refresh() } catch(e:any){ showMessage(msg, e?.message||'Could not delete loan.', true) } }
    if (payId){ const amount = prompt('Repayment amount (₹):'); if(!amount) return; try{ await db.addLoanPayment(payId,{amountPaise:Math.round(Number(amount)*100),paymentDate:today(),paymentMethod:'cash'}); hideMessage(msg); await refresh() } catch(e:any){ showMessage(msg, e?.message||'Could not add repayment.', true) } }
  })

  function openDialog() {
    if (typeof (dlg as any).showModal === 'function') (dlg as any).showModal()
    else dlg.setAttribute('open', '')
  }
  function closeDialog() {
    if (typeof (dlg as any).close === 'function') (dlg as any).close()
    else dlg.removeAttribute('open')
  }

  newBtn?.addEventListener('click', async ()=>{ editingId=null; form.reset(); if(dateInput) dateInput.value=today(); await loadContacts(); openDialog() })
  cancelBtn?.addEventListener('click', ()=> closeDialog())
  form.addEventListener('submit', async (ev)=>{
    ev.preventDefault(); hideMessage(msg); const fd=new FormData(form)
    const input={ direction:String(fd.get('direction')||'lent') as any, contactId:String(fd.get('contactId')||'')||null, principalPaise:paiseFromAmount(fd.get('amount')), startDate:String(fd.get('startDate')||''), dueDate:String(fd.get('dueDate')||'')||null, notes:String(fd.get('notes')||'')||null, status:String(fd.get('status')||'active') as any }
    try{ const db=getDatabaseClient() as any; if(editingId) await db.updateLoan(editingId,input); else await db.createLoan(input); closeDialog(); form.reset(); editingId=null; await refresh() } catch(e:any){ showMessage(msg, e?.message||'Could not save loan.', true) }
  })

  window.addEventListener('hashchange', ()=>{ const h=location.hash.replace('#',''); if(h==='/loans'){ void loadContacts(); void refresh() } })
  void loadContacts(); void refresh()
}



export function createAccountsPage(document: Document) {
  const rowsEl = document.querySelector<HTMLElement>('[data-account-rows]')
  const msg = document.querySelector<HTMLElement>('[data-account-msg]')
  const formMsg = document.querySelector<HTMLElement>('[data-account-form-msg]')
  const dialog = document.querySelector<HTMLDialogElement>('[data-account-dialog]')
  const form = document.querySelector<HTMLFormElement>('[data-account-form]')
  const newBtn = document.querySelector<HTMLButtonElement>('[data-account-new]')
  const cancelBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-account-cancel]'))
  const searchInput = document.querySelector<HTMLInputElement>('[data-account-search]')
  const titleEl = document.querySelector<HTMLElement>('[data-account-dialog-title]')
  const totalEl = document.querySelector<HTMLElement>('[data-account-total-balance]')
  const countEl = document.querySelector<HTMLElement>('[data-account-count]')
  const monthNetEl = document.querySelector<HTMLElement>('[data-account-month-net]')
  const transferDialog = document.querySelector<HTMLDialogElement>('[data-account-transfer-dialog]')
  const transferForm = document.querySelector<HTMLFormElement>('[data-account-transfer-form]')
  const transferNewBtn = document.querySelector<HTMLButtonElement>('[data-account-transfer-new]')
  const transferCancelBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-account-transfer-cancel]'))
  const transferMsg = document.querySelector<HTMLElement>('[data-account-transfer-msg]')
  const transferFrom = document.querySelector<HTMLSelectElement>('[data-transfer-from]')
  const transferTo = document.querySelector<HTMLSelectElement>('[data-transfer-to]')
  const transferDate = document.querySelector<HTMLInputElement>('[data-transfer-date]')
  const historyDialog = document.querySelector<HTMLDialogElement>('[data-account-history-dialog]')
  const historyTitle = document.querySelector<HTMLElement>('[data-account-history-title]')
  const historyMeta = document.querySelector<HTMLElement>('[data-account-history-meta]')
  const historyRows = document.querySelector<HTMLElement>('[data-account-history-rows]')
  const historyClose = document.querySelector<HTMLButtonElement>('[data-account-history-close]')
  if (!rowsEl || !dialog || !form) return
  const rows = rowsEl
  const dlg = dialog
  let editingId: string | null = null

  function openDialog(d: HTMLDialogElement) { const anyD:any=d; if (typeof anyD.showModal==='function'){ if(!anyD.open){ try{ anyD.showModal(); return } catch { d.setAttribute('open',''); return } } return } d.setAttribute('open','') }
  function closeDialog(d: HTMLDialogElement) { const anyD:any=d; if (typeof anyD.close==='function'){ try{ anyD.close(); return } catch { d.removeAttribute('open'); return } } d.removeAttribute('open') }
  function setMode(edit:boolean){ if(titleEl) titleEl.textContent = edit ? 'Edit account' : 'Add account' }

  async function refresh() {
    try {
      const db:any = getDatabaseClient()
      const res = await db.listAccounts({ limit: 200, offset: 0, search: searchInput?.value?.trim() || undefined })
      const items = (res.items ?? []) as any[]
      const total = items.reduce((s:number,a:any)=>s + Number(a.currentBalancePaise||0), 0)
      if (totalEl) totalEl.textContent = formatCurrency(total)
      if (countEl) countEl.textContent = String(items.length)
      try {
        const tx = await db.listTransactions({ limit: 500, offset: 0 })
        const month = today().slice(0,7)
        const monthNet = (tx.items||[]).filter((t:any)=>t.status==='active' && String(t.transactionDate||'').startsWith(month)).reduce((s:number,t:any)=> s + (t.kind==='income'?Number(t.amountPaise||0):t.kind==='expense'?-Number(t.amountPaise||0):0), 0)
        if (monthNetEl) monthNetEl.textContent = formatCurrency(monthNet)
      } catch {}
      if (!items.length) { rows.innerHTML = '<tr class="table-empty-row"><td colspan="7">No accounts yet. Add Cash/Bank accounts to start tracking balances.</td></tr>' }
      else {
        rows.innerHTML = items.map((a:any)=>{
          const rec = a.reconciledBalancePaise == null ? '—' : formatCurrency(a.reconciledBalancePaise)
          const type = String(a.accountType||'cash')
          return `<tr>
            <td><div class="finance-primary">${esc(a.name)}</div></td>
            <td><span class="finance-pill">${esc(type)}</span></td>
            <td class="align-right">${esc(formatCurrency(a.openingBalancePaise||0))}</td>
            <td class="align-right"><span class="finance-amount">${esc(formatCurrency(a.currentBalancePaise||0))}</span></td>
            <td class="align-right">${esc(rec)}</td>
            <td>${esc(a.notes||'—')}</td>
            <td class="align-right"><div class="finance-row-actions"><button class="button button-secondary button-small" data-account-history="${esc(a.id)}">History</button><button class="button button-secondary button-small" data-account-edit="${esc(a.id)}">Edit</button><button class="button button-ghost button-small" data-account-del="${esc(a.id)}">Delete</button></div></td>
          </tr>`
        }).join('')
      }
      const opts = '<option value="">Select account</option>' + items.map((a:any)=>`<option value="${esc(a.name)}">${esc(a.name)} (${esc(a.accountType)})</option>`).join('')
      if (transferFrom) transferFrom.innerHTML = opts
      if (transferTo) transferTo.innerHTML = opts
    } catch (e:any) { showMessage(msg, e?.message || 'Could not load accounts.', true) }
  }

  rows.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement
    const editId = target.closest<HTMLElement>('[data-account-edit]')?.getAttribute('data-account-edit')
    const delId = target.closest<HTMLElement>('[data-account-del]')?.getAttribute('data-account-del')
    const histId = target.closest<HTMLElement>('[data-account-history]')?.getAttribute('data-account-history')
    const db:any = getDatabaseClient()
    if (editId) {
      try {
        const a = await db.getAccount(editId)
        editingId = editId; setMode(true); hideMessage(formMsg); hideMessage(msg)
        ;(form.elements.namedItem('name') as HTMLInputElement).value = a.name || ''
        ;(form.elements.namedItem('accountType') as HTMLSelectElement).value = a.accountType || 'cash'
        ;(form.elements.namedItem('openingBalance') as HTMLInputElement).value = ((a.openingBalancePaise||0)/100).toFixed(2)
        ;(form.elements.namedItem('notes') as HTMLInputElement).value = a.notes || ''
        openDialog(dlg)
      } catch(e:any){ showMessage(msg, e?.message||'Could not load account.', true) }
    }
    if (delId) {
      if (!confirm('Delete this account?')) return
      try { await db.deleteAccount(delId); hideMessage(msg); await refresh() } catch(e:any){ showMessage(msg, e?.message||'Could not delete account.', true) }
    }
    if (histId) {
      try {
        const res = await db.listAccountTransactions(histId, { limit: 100, offset: 0 })
        const a = res.account
        if (historyTitle) historyTitle.textContent = a.name + ' history'
        if (historyMeta) historyMeta.textContent = 'Current balance: ' + formatCurrency(a.currentBalancePaise||0) + ' · Opening: ' + formatCurrency(a.openingBalancePaise||0)
        const items = res.items || []
        if (historyRows) historyRows.innerHTML = items.length ? items.map((t:any)=>{
          const detail = t.kind==='transfer' ? ('Transfer ' + esc(t.counterpartyAccount ? (String(t.counterpartyAccount).toLowerCase()===String(a.name).toLowerCase() ? 'to '+t.account : 'from '+t.counterpartyAccount) : '')) : esc(t.description || t.notes || '—')
          return `<tr><td>${esc(t.transactionDate||'')}</td><td>${esc(t.kind||'')}</td><td>${esc(t.category||'—')}</td><td>${detail}</td><td class="align-right">${esc(formatCurrency(t.amountPaise||0))}</td></tr>`
        }).join('') : '<tr class="table-empty-row"><td colspan="5">No transactions for this account.</td></tr>'
        if (historyDialog) openDialog(historyDialog)
      } catch(e:any){ showMessage(msg, e?.message||'Could not load account history.', true) }
    }
  })

  newBtn?.addEventListener('click', ()=>{ editingId=null; setMode(false); form.reset(); hideMessage(formMsg); hideMessage(msg); openDialog(dlg) })
  cancelBtns.forEach(btn=>btn.addEventListener('click', ()=> closeDialog(dlg)))
  dlg.addEventListener('cancel', (e)=>{ e.preventDefault(); closeDialog(dlg) })

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault(); hideMessage(formMsg); hideMessage(msg)
    const fd = new FormData(form)
    const name = String(fd.get('name')||'').trim()
    const accountType = String(fd.get('accountType')||'cash') as any
    const openingBalancePaise = paiseFromAmount(fd.get('openingBalance'))
    const notes = String(fd.get('notes')||'').trim() || null
    if (!name) { showMessage(formMsg,'Account name is required.', true); return }
    try {
      const db:any = getDatabaseClient()
      const input = { name, accountType, openingBalancePaise, notes }
      if (editingId) await db.updateAccount(editingId, input)
      else await db.createAccount(input)
      closeDialog(dlg); form.reset(); editingId=null; await refresh()
    } catch(e:any){ showMessage(formMsg, e?.message||'Could not save account.', true) }
  })

  searchInput?.addEventListener('input', ()=>{ void refresh() })

  transferNewBtn?.addEventListener('click', ()=>{ hideMessage(transferMsg); transferForm?.reset(); if(transferDate) transferDate.value=today(); if(transferDialog) openDialog(transferDialog) })
  transferCancelBtns.forEach(btn=>btn.addEventListener('click', ()=> transferDialog && closeDialog(transferDialog)))
  transferDialog?.addEventListener('cancel', (e)=>{ e.preventDefault(); closeDialog(transferDialog) })
  transferForm?.addEventListener('submit', async (ev)=>{
    ev.preventDefault(); hideMessage(transferMsg)
    const fd=new FormData(transferForm)
    try {
      const db:any = getDatabaseClient()
      await db.transferBetweenAccounts({ fromAccount: String(fd.get('fromAccount')||''), toAccount: String(fd.get('toAccount')||''), amountPaise: paiseFromAmount(fd.get('amount')), transferDate: String(fd.get('transferDate')||''), notes: String(fd.get('notes')||'') || null })
      if(transferDialog) closeDialog(transferDialog); transferForm.reset(); await refresh()
    } catch(e:any){ showMessage(transferMsg, e?.message||'Could not save transfer.', true) }
  })

  historyClose?.addEventListener('click', ()=> historyDialog && closeDialog(historyDialog))
  historyDialog?.addEventListener('cancel', (e)=>{ e.preventDefault(); closeDialog(historyDialog) })

  window.addEventListener('hashchange', ()=>{ const h=location.hash.replace('#',''); if(h==='/accounts') void refresh() })
  window.addEventListener('paynote:data-changed', ()=>{ if(location.hash.replace('#','')==='/accounts') void refresh() })
  void refresh()
}
