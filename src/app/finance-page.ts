import { getDatabaseClient } from '../services/database.ts'
import { formatCurrency } from '../utils/format.ts'
import { confirmDialog, promptDialog } from './dialog.ts'

import {
  ACCOUNTS_CHANGED_EVENT,
  findAccountOptionByName,
  listAccountOptions,
  notifyAccountsChanged,
  openAccountEditor,
  populateAccountSelect,
  registerAccountEditor,
  toAccountOption,
  type AccountOption,
} from './account-options.ts'
import {
  formatFinancePreview,
  normalizeFinanceInput,
  parseAmountPaise,
  validateAccountForm,
  validateFinanceForm,
  validateTransferForm,
} from './finance-form.ts'

type Kind = 'income' | 'expense'

function esc(s: unknown) { return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;') }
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
  const accountFilter = document.querySelector<HTMLSelectElement>(`[data-${prefix}-account-filter]`)
  const accountInput = document.querySelector<HTMLSelectElement>(`[data-${prefix}-account]`)
  const accountNewBtn = document.querySelector<HTMLButtonElement>(`[data-${prefix}-account-new]`)
  const accountEditBtn = document.querySelector<HTMLButtonElement>(`[data-${prefix}-account-edit]`)
  const titleEl = document.querySelector<HTMLElement>(`[data-${prefix}-dialog-title]`)
  const totalEl = document.querySelector<HTMLElement>(`[data-${prefix}-total]`)
  const countEl = document.querySelector<HTMLElement>(`[data-${prefix}-count]`)
  const monthEl = document.querySelector<HTMLElement>(`[data-${prefix}-month]`)
  const submitBtn = document.querySelector<HTMLButtonElement>(`[data-${prefix}-submit]`)
  const fieldErrorEls = Array.from(document.querySelectorAll<HTMLElement>(`[data-${prefix}-field-error]`))
  const previewEl = document.querySelector<HTMLElement>(`[data-${prefix}-preview]`)
  const previewTextEl = document.querySelector<HTMLElement>(`[data-${prefix}-preview-text]`)
  if (!rowsEl || !dialog || !form) return
  const rows = rowsEl
  const dlg = dialog
  const formEl = form
  let editingId: string | null = null
  let saving = false
  let accountOptions: AccountOption[] = []

  function fieldErrorFor(name: string) {
    return fieldErrorEls.find((el) => el.dataset[`${prefix}FieldError`] === name) ?? null
  }

  function clearFieldErrors() {
    for (const el of fieldErrorEls) {
      el.hidden = true
      el.textContent = ''
    }
    for (const name of ['transactionDate', 'category', 'amount', 'account']) {
      ;(formEl.elements.namedItem(name) as HTMLElement | null)?.removeAttribute('aria-invalid')
    }
  }

  function showFieldErrors(errors: Partial<Record<string, string | undefined>>) {
    for (const [name, message] of Object.entries(errors)) {
      if (!message) continue
      const el = fieldErrorFor(name)
      if (el) {
        el.hidden = false
        el.textContent = message
      }
      ;(formEl.elements.namedItem(name) as HTMLElement | null)?.setAttribute('aria-invalid', 'true')
    }
  }

  function updatePreview() {
    if (!previewEl || !previewTextEl) return
    const fd = new FormData(formEl)
    const amountPaise = parseAmountPaise(fd.get('amount'))
    if (amountPaise <= 0) {
      previewEl.hidden = true
      previewTextEl.textContent = ''
      return
    }
    previewEl.hidden = false
    previewTextEl.textContent = formatFinancePreview({
      kind,
      transactionDate: String(fd.get('transactionDate') ?? ''),
      category: String(fd.get('category') ?? ''),
      account: String(fd.get('account') ?? ''),
      amount: fd.get('amount') as string | null,
    })
  }

  function setSaving(next: boolean) {
    saving = next
    if (submitBtn) {
      submitBtn.disabled = next
      submitBtn.textContent = next
        ? 'Saving…'
        : editingId
          ? 'Save changes'
          : `Save ${kind}`
    }
  }

  function resetForm() {
    editingId = null
    formEl.reset()
    setDialogMode(false)
    clearFieldErrors()
    hideMessage(formMsg)
    hideMessage(msg)
    if (dateInput) dateInput.value = today()
    populateAccountSelect(accountInput, accountOptions, { selected: accountInput?.value || 'Cash', allowCustom: true })
    if (previewEl) previewEl.hidden = true
  }

  function syncAccountEditButton() {
    if (accountEditBtn) {
      accountEditBtn.disabled = !findAccountOptionByName(accountOptions, accountInput?.value || '')
    }
  }

  function selectSavedAccount(account: AccountOption) {
    void loadAccountOptions(true).then(() => {
      populateAccountSelect(accountInput, accountOptions, { selected: account.name, allowCustom: true })
      syncAccountEditButton()
      updatePreview()
    })
  }

  function handleAccountEditor(edit: boolean) {
    const selected = edit && accountInput ? findAccountOptionByName(accountOptions, accountInput.value) : null
    if (edit && !selected) return
    openAccountEditor({
      accountId: selected?.id ?? null,
      onSaved: selectSavedAccount,
    })
  }

  async function loadAccountOptions(force = false) {
    try {
      accountOptions = await listAccountOptions(force)
      populateAccountSelect(accountFilter, accountOptions, { includeEmpty: 'Any account', selected: accountFilter?.value || '', allowCustom: true })
      populateAccountSelect(accountInput, accountOptions, { selected: accountInput?.value || 'Cash', allowCustom: true })
      syncAccountEditButton()
    } catch (e: any) {
      if (!accountOptions.length) {
        populateAccountSelect(accountFilter, [{ id: 'cash', name: 'Cash', accountType: 'cash', currentBalancePaise: 0 }], { includeEmpty: 'Any account', selected: accountFilter?.value || '' })
        populateAccountSelect(accountInput, [{ id: 'cash', name: 'Cash', accountType: 'cash', currentBalancePaise: 0 }], { selected: accountInput?.value || 'Cash' })
        syncAccountEditButton()
      }
      showMessage(msg, e?.message || 'Could not load accounts.', true)
    }
  }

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
        const source = t.receiptId ? `<span class="finance-source-pill">Transaction ${esc(t.receiptNumber||'')}</span>` : '<span class="finance-source-pill muted">Manual</span>'
        const desc = [t.description, t.notes].filter(Boolean).map((v:any)=>esc(v)).join(' · ')
        const actions = t.receiptId
          ? '<span class="muted">Auto-synced</span>'
          : `<div class="finance-row-actions"><button class="button button-secondary button-small" data-tx-edit="${esc(t.id)}">Edit</button><button class="button button-ghost button-small" data-tx-del="${esc(t.id)}">Delete</button></div>`
        const actionsClass = t.receiptId ? 'align-right finance-actions-cell finance-actions-cell-empty' : 'align-right finance-actions-cell table-cell-actions'
        return `<tr>
          <td data-label="Date"><div class="finance-primary">${esc(t.transactionDate)}</div></td>
          <td data-label="Category"><span class="finance-pill">${esc(t.category || 'Other')}</span></td>
          <td data-label="Contact">${esc(t.contactName||'—')}</td>
          <td data-label="Account">${esc(t.account||'cash')}</td>
          <td class="align-right" data-label="Amount"><span class="finance-amount">${esc(formatCurrency(t.amountPaise))}</span></td>
          <td data-label="Method">${esc(String(t.paymentMethod||'cash').toUpperCase())}</td>
          <td data-label="Source"><div class="finance-source-wrap">${source}${desc?`<span class="finance-subtext">${desc}</span>`:''}</div></td>
          <td class="${actionsClass}" data-label="Actions">${actions}</td>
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
        clearFieldErrors()
        hideMessage(formMsg); hideMessage(msg)
        await Promise.all([loadContacts(), loadAccountOptions(true)])
        ;(form.elements.namedItem('transactionDate') as HTMLInputElement).value = t.transactionDate
        ;(form.elements.namedItem('category') as HTMLInputElement).value = t.category
        ;(form.elements.namedItem('amount') as HTMLInputElement).value = (t.amountPaise/100).toFixed(2)
        populateAccountSelect(accountInput, accountOptions, { selected: t.account || 'Cash', allowCustom: true })
        syncAccountEditButton()
        ;(form.elements.namedItem('paymentMethod') as HTMLSelectElement).value = t.paymentMethod || 'cash'
        ;(form.elements.namedItem('contactId') as HTMLSelectElement).value = t.contactId || ''
        ;(form.elements.namedItem('description') as HTMLInputElement).value = t.description || ''
        ;(form.elements.namedItem('notes') as HTMLTextAreaElement).value = t.notes || ''
        updatePreview()
        openDialog()
      } catch(e:any){ showMessage(msg, e?.message||'Could not load record.', true) }
    }
    if (delId) {
      const ok = await confirmDialog({
        title: `Delete ${kind} record?`,
        message: `Delete this ${kind} record? This action cannot be undone.`,
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel',
        tone: 'danger',
      })
      if (!ok) return
      try { await db.deleteTransaction(delId); hideMessage(msg); await refresh() } catch(e:any){ showMessage(msg, e?.message||'Could not delete.', true) }
    }
  })

  function openDialog() {
    const d: any = dlg
    if (typeof d.showModal === 'function') {
      if (!d.open) {
        try { d.showModal() } catch { d.setAttribute('open', '') }
      }
    } else {
      dlg.setAttribute('open', '')
    }
    const focusFirst = () => {
      const target = formEl.querySelector<HTMLElement>(
        'input[name="transactionDate"], input[name="category"], input[name="amount"]',
      )
      target?.focus()
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focusFirst)
    else focusFirst()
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
    if (submitBtn && !saving) submitBtn.textContent = editing ? 'Save changes' : `Save ${kind}`
  }

  newBtn?.addEventListener('click', async () => {
    resetForm()
    await Promise.all([loadContacts(), loadAccountOptions()])
    openDialog()
  })
  cancelBtns.forEach(btn => btn.addEventListener('click', ()=> closeDialog()))
  dlg.addEventListener('cancel', (e)=> { e.preventDefault(); closeDialog() })
  dlg.addEventListener('close', () => {
    editingId = null
    clearFieldErrors()
    hideMessage(formMsg)
    if (previewEl) previewEl.hidden = true
  })
  searchInput?.addEventListener('input', ()=> { void refresh() })
  categoryFilter?.addEventListener('input', ()=> { void refresh() })
  accountFilter?.addEventListener('input', ()=> { void refresh() })
  accountInput?.addEventListener('change', syncAccountEditButton)
  accountNewBtn?.addEventListener('click', () => { handleAccountEditor(false) })
  accountEditBtn?.addEventListener('click', () => { handleAccountEditor(true) })
  form.addEventListener('input', () => {
    clearFieldErrors()
    updatePreview()
  })
  form.addEventListener('submit', async (ev)=>{
    ev.preventDefault()
    if (saving) return
    hideMessage(msg); hideMessage(formMsg); clearFieldErrors()
    const fd = new FormData(form)
    const values = {
      transactionDate: String(fd.get('transactionDate') || ''),
      category: String(fd.get('category') || ''),
      amount: fd.get('amount') as string | null,
      account: String(fd.get('account') || ''),
      paymentMethod: String(fd.get('paymentMethod') || ''),
      contactId: String(fd.get('contactId') || ''),
      description: String(fd.get('description') || ''),
      notes: String(fd.get('notes') || ''),
    }
    const { errors } = validateFinanceForm(values)
    if (Object.keys(errors).length > 0) {
      showFieldErrors(errors)
      showMessage(formMsg, 'Check the highlighted fields and try again.', true)
      return
    }
    const input = normalizeFinanceInput(kind, values)
    setSaving(true)
    try {
      const db = getDatabaseClient() as any
      if (editingId) await db.updateTransaction(editingId, input)
      else await db.createTransaction(input)
      closeDialog(); resetForm(); await refresh()
    } catch(e:any){
      showMessage(formMsg || msg, e?.message||'Could not save.', true)
    } finally {
      setSaving(false)
    }
  })

  window.addEventListener('hashchange', ()=>{ const h=location.hash.replace('#',''); if(h===`/${prefix}`){ void loadContacts(); void loadAccountOptions(); void refresh() } })
  window.addEventListener(ACCOUNTS_CHANGED_EVENT, ()=>{ void loadAccountOptions(true) })
  window.addEventListener('paynote:data-changed', ()=>{ void loadAccountOptions(true) })
  // initial
  void loadContacts(); void loadAccountOptions(); void refresh()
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
    if (delId){
      const ok = await confirmDialog({
        title: 'Delete loan?',
        message: 'Delete this loan and its payments? This action cannot be undone.',
        confirmLabel: 'Delete loan',
        cancelLabel: 'Cancel',
        tone: 'danger',
      })
      if(!ok) return
      try{ await db.deleteLoan(delId); hideMessage(msg); await refresh() } catch(e:any){ showMessage(msg, e?.message||'Could not delete loan.', true) }
    }
    if (payId){
      const amount = await promptDialog({
        title: 'Add repayment',
        message: 'Enter the repayment amount to record for this loan.',
        confirmLabel: 'Add repayment',
        cancelLabel: 'Cancel',
        inputLabel: 'Repayment amount (₹)',
        inputPlaceholder: '0.00',
        inputType: 'number',
        validate: (value) => {
          const n = Number(value)
          if (!value.trim() || !Number.isFinite(n) || n <= 0) return 'Enter a valid amount greater than zero.'
          return null
        },
      })
      if(amount === null) return
      try{ await db.addLoanPayment(payId,{amountPaise:Math.round(Number(amount)*100),paymentDate:today(),paymentMethod:'cash'}); hideMessage(msg); await refresh() } catch(e:any){ showMessage(msg, e?.message||'Could not add repayment.', true) }
    }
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
    const input={ direction:String(fd.get('direction')||'lent') as any, contactId:String(fd.get('contactId')||'')||null, principalPaise:parseAmountPaise(fd.get('amount')), startDate:String(fd.get('startDate')||''), dueDate:String(fd.get('dueDate')||'')||null, notes:String(fd.get('notes')||'')||null, status:String(fd.get('status')||'active') as any }
    try{ const db=getDatabaseClient() as any; if(editingId) await db.updateLoan(editingId,input); else await db.createLoan(input); closeDialog(); form.reset(); editingId=null; await refresh() } catch(e:any){ showMessage(msg, e?.message||'Could not save loan.', true) }
  })

  window.addEventListener('hashchange', ()=>{ const h=location.hash.replace('#',''); if(h==='/loans'){ void loadContacts(); void refresh() } })
  void loadContacts(); void refresh()
}



export function createAccountsPage(document: Document) {
  const gridEl = document.querySelector<HTMLElement>('[data-account-grid]')
  const emptyEl = document.querySelector<HTMLElement>('[data-account-empty]')
  const msg = document.querySelector<HTMLElement>('[data-account-msg]')
  const formMsg = document.querySelector<HTMLElement>('[data-account-form-msg]')
  const dialog = document.querySelector<HTMLDialogElement>('[data-account-dialog]')
  const form = document.querySelector<HTMLFormElement>('[data-account-form]')
  const newBtn = document.querySelector<HTMLButtonElement>('[data-account-new]')
  const cancelBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-account-cancel]'))
  const searchInput = document.querySelector<HTMLInputElement>('[data-account-search]')
  const titleEl = document.querySelector<HTMLElement>('[data-account-dialog-title]')
  const descriptionEl = document.querySelector<HTMLElement>('[data-account-dialog-description]')
  const typeOptionEls = Array.from(document.querySelectorAll<HTMLInputElement>('[data-account-type-option]'))
  const currentPreviewEl = document.querySelector<HTMLElement>('[data-account-current]')
  const currentBalanceEl = document.querySelector<HTMLElement>('[data-account-current-balance]')
  const totalEl = document.querySelector<HTMLElement>('[data-account-total-balance]')
  const totalMetaEl = document.querySelector<HTMLElement>('[data-account-total-meta]')
  const countEl = document.querySelector<HTMLElement>('[data-account-count]')
  const directoryCountEl = document.querySelector<HTMLElement>('[data-account-directory-count]')
  const monthNetEl = document.querySelector<HTMLElement>('[data-account-month-net]')
  const filterBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-account-type-filter]'))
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
  const historyMsg = document.querySelector<HTMLElement>('[data-account-history-msg]')
  const accountSubmit = document.querySelector<HTMLButtonElement>('[data-account-submit]')
  const transferSubmit = transferForm?.querySelector<HTMLButtonElement>('button[type="submit"]') ?? null
  const accountFieldErrorEls = Array.from(document.querySelectorAll<HTMLElement>('[data-account-field-error]'))
  const transferFieldErrorEls = Array.from(document.querySelectorAll<HTMLElement>('[data-account-transfer-field-error]'))
  if (!gridEl || !dialog || !form) return
  const grid = gridEl
  const dlg = dialog
  const formEl = form
  const nameInput = formEl.elements.namedItem('name') as HTMLInputElement | null
  let editingId: string | null = null
  let accounts: any[] = []
  let activeType = 'all'
  let accountSaving = false
  let transferSaving = false
  let onAccountSaved: ((account: AccountOption) => void) | null = null

  function accountFieldErrorFor(name: string) {
    return accountFieldErrorEls.find((el) => el.dataset.accountFieldError === name) ?? null
  }

  function transferFieldErrorFor(name: string) {
    return transferFieldErrorEls.find((el) => el.dataset.accountTransferFieldError === name) ?? null
  }

  function clearAccountErrors() {
    for (const el of accountFieldErrorEls) {
      el.hidden = true
      el.textContent = ''
    }
    nameInput?.removeAttribute('aria-invalid')
  }

  function showAccountErrors(errors: Partial<Record<string, string | undefined>>) {
    for (const [name, message] of Object.entries(errors)) {
      if (!message) continue
      const el = accountFieldErrorFor(name)
      if (el) {
        el.hidden = false
        el.textContent = message
      }
      ;(formEl.elements.namedItem(name) as HTMLElement | null)?.setAttribute('aria-invalid', 'true')
    }
  }

  function clearTransferErrors() {
    for (const el of transferFieldErrorEls) {
      el.hidden = true
      el.textContent = ''
    }
    for (const name of ['fromAccount', 'toAccount', 'amount', 'transferDate']) {
      ;(transferForm?.elements.namedItem(name) as HTMLElement | null)?.removeAttribute('aria-invalid')
    }
  }

  function showTransferErrors(errors: Partial<Record<string, string | undefined>>) {
    for (const [name, message] of Object.entries(errors)) {
      if (!message) continue
      const el = transferFieldErrorFor(name)
      if (el) {
        el.hidden = false
        el.textContent = message
      }
      ;(transferForm?.elements.namedItem(name) as HTMLElement | null)?.setAttribute('aria-invalid', 'true')
    }
  }

  function setAccountSaving(next: boolean) {
    accountSaving = next
    if (accountSubmit) {
      accountSubmit.disabled = next
      accountSubmit.textContent = next ? 'Saving…' : 'Save account'
    }
  }

  function setTransferSaving(next: boolean) {
    transferSaving = next
    if (transferSubmit) {
      transferSubmit.disabled = next
      transferSubmit.textContent = next ? 'Saving…' : 'Save transfer'
    }
  }

  function populateTransferOptions() {
    const opts = '<option value="">Select account</option>' + accounts.map((a:any)=>`<option value="${esc(a.name)}">${esc(a.name)} (${esc(a.accountType)})</option>`).join('')
    if (transferFrom) transferFrom.innerHTML = opts
    if (transferTo) transferTo.innerHTML = opts
  }

  const ACCOUNT_TYPES: Record<string, { label: string; icon: string }> = {
    cash: { label: 'Cash', icon: 'wallet' },
    bank: { label: 'Bank', icon: 'bank' },
    savings: { label: 'Savings', icon: 'layers' },
    wallet: { label: 'Wallet', icon: 'wallet' },
    other: { label: 'Other', icon: 'note' },
  }

  function openDialog(d: HTMLDialogElement) { const anyD:any=d; if (typeof anyD.showModal==='function'){ if(!anyD.open){ try{ anyD.showModal(); return } catch { d.setAttribute('open',''); return } } return } d.setAttribute('open','') }
  function closeDialog(d: HTMLDialogElement) { const anyD:any=d; if (typeof anyD.close==='function'){ try{ anyD.close(); return } catch { d.removeAttribute('open'); return } } d.removeAttribute('open') }
  function setMode(edit:boolean){
    if(titleEl) titleEl.textContent = edit ? 'Edit account' : 'Add account'
    if(descriptionEl) descriptionEl.textContent = edit ? 'Update account details, type, and opening balance.' : 'Create an account with an opening balance.'
  }
  function syncTypeOptions(){ typeOptionEls.forEach((input)=>{ const option = input.closest('.account-type-option'); if(option) option.classList.toggle('is-selected', input.checked) }) }
  function openCreateDialog(){ editingId=null; setMode(false); formEl.reset(); clearAccountErrors(); if(typeOptionEls[0]) typeOptionEls[0].checked = true; syncTypeOptions(); if(currentPreviewEl) currentPreviewEl.hidden = true; hideMessage(formMsg); hideMessage(msg); openDialog(dlg); nameInput?.focus() }

  async function openEditDialog(id: string) {
    try {
      const a = await (getDatabaseClient() as any).getAccount(id)
      editingId = id; setMode(true); hideMessage(formMsg); hideMessage(msg); clearAccountErrors()
      if (nameInput) nameInput.value = a.name || ''
      typeOptionEls.forEach((input)=>{ input.checked = input.value === (a.accountType || 'cash') })
      syncTypeOptions()
      ;(formEl.elements.namedItem('openingBalance') as HTMLInputElement).value = ((a.openingBalancePaise||0)/100).toFixed(2)
      ;(formEl.elements.namedItem('notes') as HTMLTextAreaElement).value = a.notes || ''
      if (currentPreviewEl) currentPreviewEl.hidden = false
      if (currentBalanceEl) currentBalanceEl.textContent = formatCurrency(a.currentBalancePaise || 0)
      openDialog(dlg)
    } catch(e:any){ showMessage(msg, e?.message||'Could not load account.', true) }
  }

  function accountTypeMeta(value: unknown) {
    const raw = String(value || 'other')
    const key = ACCOUNT_TYPES[raw] ? raw : 'other'
    return { key, label: ACCOUNT_TYPES[key]?.label ?? 'Other', icon: ACCOUNT_TYPES[key]?.icon ?? 'note' }
  }

  function matchesSearch(account: any, query: string) {
    if (!query) return true
    return [account.name, account.accountType, account.notes].some((value)=>String(value??'').toLowerCase().includes(query))
  }

  function renderAccountCard(account: any) {
    const type = accountTypeMeta(account.accountType)
    const current = Number(account.currentBalancePaise||0)
    const opening = Number(account.openingBalancePaise||0)
    const income = Number(account.incomePaise||0)
    const expense = Number(account.expensePaise||0)
    const transferIn = Number(account.transferInPaise||0)
    const transferOut = Number(account.transferOutPaise||0)
    const reconciledValue = account.reconciledBalancePaise
    const reconciled = reconciledValue === null || reconciledValue === undefined ? null : Number(reconciledValue)
    const difference = reconciled === null ? null : current - reconciled
    const reconcileClass = reconciled === null ? 'account-reconcile-neutral' : difference === 0 ? 'account-reconcile-success' : 'account-reconcile-warning'
    const reconcileLabel = reconciled === null ? 'Not reconciled' : difference === 0 ? 'Reconciled' : 'Off by ' + formatCurrency(Math.abs(difference || 0))
    return `<article class="account-card" data-account-card="${esc(account.id)}">
      <div class="account-card-head">
        <span class="account-type-icon account-type-${type.key}" aria-hidden="true"><svg class="icon"><use href="#icon-${type.icon}"></use></svg></span>
        <div class="account-card-title-wrap">
          <h3 class="account-card-name">${esc(account.name)}</h3>
          <span class="account-type-pill">${esc(type.label)}</span>
        </div>
      </div>
      <div class="account-card-balance">
        <p class="account-balance-label">Current balance</p>
        <p class="account-balance-value${current < 0 ? ' account-balance-negative' : ''}">${esc(formatCurrency(current))}</p>
        <p class="account-balance-meta">Opening balance ${esc(formatCurrency(opening))}</p>
      </div>
      <div class="account-movement-grid">
        <div><span>Income</span><strong class="${income > 0 ? 'account-amount-positive' : 'account-amount-neutral'}">${esc(formatCurrency(income))}</strong></div>
        <div><span>Expense</span><strong class="${expense > 0 ? 'account-amount-negative' : 'account-amount-neutral'}">${esc(formatCurrency(expense))}</strong></div>
        <div><span>Transfer in</span><strong class="${transferIn > 0 ? 'account-amount-positive' : 'account-amount-neutral'}">${esc(formatCurrency(transferIn))}</strong></div>
        <div><span>Transfer out</span><strong class="${transferOut > 0 ? 'account-amount-negative' : 'account-amount-neutral'}">${esc(formatCurrency(transferOut))}</strong></div>
      </div>
      <div class="account-card-meta">
        <span class="account-reconcile ${reconcileClass}"><span class="account-status-dot"></span>${esc(reconcileLabel)}</span>
        <p class="account-notes">${esc(account.notes || 'No notes added.')}</p>
      </div>
      <div class="account-card-actions">
        <button class="button button-secondary button-small" type="button" data-account-history="${esc(account.id)}">History</button>
        <button class="button button-secondary button-small" type="button" data-account-edit="${esc(account.id)}">Edit</button>
        <button class="button button-ghost button-small account-action-danger" type="button" data-account-del="${esc(account.id)}">Delete</button>
      </div>
    </article>`
  }

  function applyFilters() {
    const query = (searchInput?.value || '').trim().toLowerCase()
    const visible = accounts.filter((account)=> (activeType === 'all' || String(account.accountType||'cash') === activeType) && matchesSearch(account, query))
    filterBtns.forEach((btn)=>{ const active = btn.getAttribute('data-account-type-filter') === activeType; btn.classList.toggle('is-active', active); btn.setAttribute('aria-pressed', active ? 'true' : 'false') })
    if (directoryCountEl) directoryCountEl.textContent = visible.length === accounts.length ? `${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'}` : `${visible.length} of ${accounts.length} accounts`
    if (!accounts.length) {
      grid.innerHTML = ''
      if (emptyEl) { emptyEl.hidden = false; emptyEl.innerHTML = `<div class="accounts-empty-inner"><span class="accounts-empty-icon" aria-hidden="true"><svg class="icon"><use href="#icon-wallet"></use></svg></span><h3>No accounts yet</h3><p>Add your first cash, bank, or wallet account to start tracking balances.</p><button class="button button-primary button-small" type="button" data-account-empty-add><svg class="icon" aria-hidden="true"><use href="#icon-plus"></use></svg><span>Add account</span></button></div>` }
      return
    }
    if (!visible.length) {
      grid.innerHTML = ''
      if (emptyEl) { emptyEl.hidden = false; emptyEl.innerHTML = `<div class="accounts-empty-inner"><span class="accounts-empty-icon accounts-empty-icon-muted" aria-hidden="true"><svg class="icon"><use href="#icon-history"></use></svg></span><h3>No matching accounts</h3><p>Try a different search or account type filter.</p><button class="button button-secondary button-small" type="button" data-account-empty-reset>Clear filters</button></div>` }
      return
    }
    if (emptyEl) emptyEl.hidden = true
    grid.innerHTML = visible.map(renderAccountCard).join('')
  }

  async function refresh() {
    try {
      const db:any = getDatabaseClient()
      const res = await db.listAccounts({ limit: 200, offset: 0 })
      accounts = (res.items ?? []) as any[]
      const total = accounts.reduce((s:number,a:any)=>s + Number(a.currentBalancePaise||0), 0)
      if (totalEl) { totalEl.textContent = formatCurrency(total); totalEl.classList.toggle('account-value-negative', total < 0) }
      if (totalMetaEl) totalMetaEl.textContent = `Across ${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'}`
      if (countEl) countEl.textContent = String(accounts.length)
      try {
        const tx = await db.listTransactions({ limit: 500, offset: 0 })
        const month = today().slice(0,7)
        const monthNet = (tx.items||[]).filter((t:any)=>t.status==='active' && String(t.transactionDate||'').startsWith(month)).reduce((s:number,t:any)=> s + (t.kind==='income'?Number(t.amountPaise||0):t.kind==='expense'?-Number(t.amountPaise||0):0), 0)
        if (monthNetEl) { monthNetEl.textContent = formatCurrency(monthNet); monthNetEl.classList.toggle('account-value-positive', monthNet > 0); monthNetEl.classList.toggle('account-value-negative', monthNet < 0) }
      } catch (error) { void error }
      populateTransferOptions()
      applyFilters()
      notifyAccountsChanged()
    } catch (e:any) { showMessage(msg, e?.message || 'Could not load accounts.', true) }
  }

  grid.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement
    const editId = target.closest<HTMLElement>('[data-account-edit]')?.getAttribute('data-account-edit')
    const delId = target.closest<HTMLElement>('[data-account-del]')?.getAttribute('data-account-del')
    const histId = target.closest<HTMLElement>('[data-account-history]')?.getAttribute('data-account-history')
    const db:any = getDatabaseClient()
    if (editId) {
      await openEditDialog(editId)
    }
    if (delId) {
      const ok = await confirmDialog({
        title: 'Delete account?',
        message: 'Delete this account? This action cannot be undone.',
        confirmLabel: 'Delete account',
        cancelLabel: 'Cancel',
        tone: 'danger',
      })
      if (!ok) return
      try { await db.deleteAccount(delId); hideMessage(msg); await refresh(); notifyAccountsChanged() } catch(e:any){ showMessage(msg, e?.message||'Could not delete account.', true) }
    }
    if (histId) {
      try {
        hideMessage(historyMsg)
        if (historyRows) historyRows.innerHTML = '<tr class="table-empty-row"><td colspan="5">Loading account history…</td></tr>'
        if (historyDialog && !historyDialog.open) openDialog(historyDialog)
        const res = await db.listAccountTransactions(histId, { limit: 100, offset: 0 })
        const a = res.account
        if (historyTitle) historyTitle.textContent = a.name + ' history'
        if (historyMeta) historyMeta.textContent = 'Current balance: ' + formatCurrency(a.currentBalancePaise||0) + ' · Opening: ' + formatCurrency(a.openingBalancePaise||0)
        const items = res.items || []
        if (historyRows) historyRows.innerHTML = items.length ? items.map((t:any)=>{
          const detail = t.kind==='transfer' ? ('Transfer ' + esc(t.counterpartyAccount ? (String(t.counterpartyAccount).toLowerCase()===String(a.name).toLowerCase() ? 'to '+t.account : 'from '+t.counterpartyAccount) : '')) : esc(t.description || t.notes || '—')
          const amount = Number(t.amountPaise||0)
          const signed = t.kind === 'expense' ? -Math.abs(amount) : t.kind === 'income' ? Math.abs(amount) : amount
          return `<tr><td>${esc(t.transactionDate||'')}</td><td>${esc(t.kind||'')}</td><td>${esc(t.category||'—')}</td><td>${detail}</td><td class="align-right">${esc(formatCurrency(signed))}</td></tr>`
        }).join('') : '<tr class="table-empty-row"><td colspan="5">No transactions for this account.</td></tr>'
        if (historyDialog) openDialog(historyDialog)
      } catch(e:any){
        if (historyRows) historyRows.innerHTML = '<tr class="table-empty-row"><td colspan="5">Could not load account history.</td></tr>'
        showMessage(historyMsg, e?.message||'Could not load account history.', true)
        if (historyDialog) openDialog(historyDialog)
      }
    }
  })

  typeOptionEls.forEach((input)=>input.addEventListener('change', syncTypeOptions))

  filterBtns.forEach(btn=>btn.addEventListener('click', ()=>{
    activeType = btn.getAttribute('data-account-type-filter') || 'all'
    applyFilters()
  }))

  emptyEl?.addEventListener('click', (ev)=>{
    const target = ev.target as HTMLElement
    if (target.closest('[data-account-empty-add]')) { openCreateDialog(); return }
    if (target.closest('[data-account-empty-reset]')) { if (searchInput) searchInput.value=''; activeType='all'; applyFilters() }
  })

  newBtn?.addEventListener('click', openCreateDialog)
  cancelBtns.forEach(btn=>btn.addEventListener('click', ()=> closeDialog(dlg)))
  dlg.addEventListener('cancel', (e)=>{ e.preventDefault(); closeDialog(dlg) })
  dlg.addEventListener('close', () => {
    editingId = null
    setMode(false)
    clearAccountErrors()
    hideMessage(formMsg)
    if (currentPreviewEl) currentPreviewEl.hidden = true
    onAccountSaved = null
  })

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault()
    if (accountSaving) return
    hideMessage(formMsg); hideMessage(msg); clearAccountErrors()
    const fd = new FormData(form)
    const name = String(fd.get('name')||'').trim()
    const accountType = String(fd.get('accountType')||'cash') as any
    const openingBalancePaise = parseAmountPaise(fd.get('openingBalance'))
    const notes = String(fd.get('notes')||'').trim() || null
    const errors = validateAccountForm({ name, openingBalance: fd.get('openingBalance') as string | null })
    if (Object.keys(errors).length) {
      showAccountErrors(errors)
      showMessage(formMsg, 'Check the highlighted fields and try again.', true)
      return
    }
    setAccountSaving(true)
    try {
      const db:any = getDatabaseClient()
      const input = { name, accountType, openingBalancePaise, notes }
      const saved = toAccountOption(editingId ? await db.updateAccount(editingId, input) : await db.createAccount(input))
      const callback = onAccountSaved
      onAccountSaved = null
      closeDialog(dlg); form.reset(); editingId=null; setMode(false); await refresh(); notifyAccountsChanged()
      callback?.(saved)
    } catch(e:any){
      showMessage(formMsg, e?.message||'Could not save account.', true)
    } finally {
      setAccountSaving(false)
    }
  })

  searchInput?.addEventListener('input', ()=>{ applyFilters() })
  form.addEventListener('input', ()=>{ clearAccountErrors() })

  transferNewBtn?.addEventListener('click', ()=>{
    hideMessage(transferMsg); clearTransferErrors()
    populateTransferOptions()
    transferForm?.reset()
    if(transferDate) transferDate.value=today()
    if (accounts.length) {
      if (transferFrom) transferFrom.value = accounts[0].name
      if (transferTo && accounts[1]) transferTo.value = accounts[1].name
    }
    if(transferDialog) openDialog(transferDialog)
  })
  transferCancelBtns.forEach(btn=>btn.addEventListener('click', ()=> transferDialog && closeDialog(transferDialog)))
  transferDialog?.addEventListener('cancel', (e)=>{ e.preventDefault(); closeDialog(transferDialog) })
  transferDialog?.addEventListener('close', ()=>{ clearTransferErrors(); hideMessage(transferMsg) })
  transferForm?.addEventListener('input', ()=>{ clearTransferErrors() })
  transferForm?.addEventListener('submit', async (ev)=>{
    ev.preventDefault()
    if (transferSaving) return
    hideMessage(transferMsg); clearTransferErrors()
    const fd=new FormData(transferForm)
    const values = {
      fromAccount: String(fd.get('fromAccount')||''),
      toAccount: String(fd.get('toAccount')||''),
      amount: fd.get('amount') as string | null,
      transferDate: String(fd.get('transferDate')||''),
      notes: String(fd.get('notes')||''),
    }
    const errors = validateTransferForm(values)
    if (Object.keys(errors).length) {
      showTransferErrors(errors)
      showMessage(transferMsg, 'Check the highlighted fields and try again.', true)
      return
    }
    setTransferSaving(true)
    try {
      const db:any = getDatabaseClient()
      await db.transferBetweenAccounts({ fromAccount: values.fromAccount, toAccount: values.toAccount, amountPaise: parseAmountPaise(values.amount), transferDate: values.transferDate, notes: values.notes || null })
      if(transferDialog) closeDialog(transferDialog); transferForm.reset(); await refresh(); notifyAccountsChanged()
    } catch(e:any){
      showMessage(transferMsg, e?.message||'Could not save transfer.', true)
    } finally {
      setTransferSaving(false)
    }
  })

  historyClose?.addEventListener('click', ()=>{ hideMessage(historyMsg); historyDialog && closeDialog(historyDialog) })
  historyDialog?.addEventListener('cancel', (e)=>{ e.preventDefault(); closeDialog(historyDialog) })
  historyDialog?.addEventListener('close', ()=>{ hideMessage(historyMsg) })

  window.addEventListener('hashchange', ()=>{ const h=location.hash.replace('#',''); if(h==='/accounts') void refresh() })
  window.addEventListener('paynote:data-changed', ()=>{ if(location.hash.replace('#','')==='/accounts') void refresh() })
  registerAccountEditor({
    open(request = {}) {
      onAccountSaved = request.onSaved ?? null
      if (request.accountId) void openEditDialog(request.accountId)
      else openCreateDialog()
    },
  })
  void refresh()
}
