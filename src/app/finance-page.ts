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

