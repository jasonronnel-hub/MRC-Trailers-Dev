import { useEffect, useMemo, useState } from 'react'
import SearchSelect from './SearchSelect'
import { can } from '../lib/api'
import { unitMargin, splitEvenly, money } from '../lib/margin'
import { EXPENSE_TYPES, expenseLabel, fetchUnitExpenses, addExpenses, deleteExpense, fetchDispatchUnitIds } from '../lib/paperwork'

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const unitName = (u) => u.unit_number || `W${u.legacy_bwt_id ?? u.id}`

// What this trailer made, top to bottom the way ROM's profit sheet reads:
// sold for, bought for, gross profit, each expense, profit after expenses.
// (Anthony, Dec 9: Steve and Scott look at margins first.)
export default function UnitMoney({ unit, role, parties, onChanged, onOpenTicket }) {
  const [expenses, setExpenses] = useState(null)
  const [adding, setAdding] = useState(false)
  const [err, setErr] = useState('')
  const canAdd = can(role, 'addExpense')
  const canRemove = can(role, 'removeExpense')

  const load = () => fetchUnitExpenses(unit.id).then(setExpenses).catch((e) => { setErr(e.message); setExpenses([]) })
  useEffect(() => { setExpenses(null); setAdding(false); load() }, [unit.id])   // eslint-disable-line react-hooks/exhaustive-deps

  const buyer = useMemo(() => parties.find((p) => p.id === unit.sold_to?.id) || null, [parties, unit.sold_to?.id])
  // The list just loaded is fresher than the copy that rode in with the unit.
  const m = unitMargin({ ...unit, expenses: expenses ?? unit.expenses }, buyer)

  const remove = async (e) => {
    if (!window.confirm(`Remove the ${money(e.amount)} ${expenseLabel(e.expense_type).toLowerCase()} expense?`)) return
    setErr('')
    try { await deleteExpense(e.id); await load(); onChanged?.() } catch (ex) { setErr(ex.message) }
  }

  const tone = m.net == null ? '' : m.net < 0 ? ' loss' : ''
  return (
    <div>
      {err && <div className="auth-err">{err}</div>}

      <div className={'profitcard' + tone}>
        <div className="lbl">{m.saleBasis === 'invoiced' ? 'Profit after expenses' : 'Expected profit after expenses'}</div>
        <div className="big">{m.net != null ? money(m.net) : '—'}</div>
        <div className="sub">
          {m.net != null
            ? <>{m.pct != null && <>{Math.round(m.pct * 100)}% of the sale · </>}{m.saleBasis === 'invoiced' ? 'from the invoice' : 'estimate until it is invoiced'}</>
            : <>Can’t be worked out yet: {m.missing}.</>}
        </div>
      </div>

      <div className="ledger">
        <div className="lrow">
          <div>
            <b>Sold</b>
            <div className="muted">
              {unit.sold_to?.name || 'not sold yet'}
              {unit.invoice ? <> · <span className="mono">{unit.invoice.invoice_number}</span></> : unit.sales_order ? <> · <span className="mono">{unit.sales_order.order_number}</span></> : null}
              {m.saleBasis === 'estimate' && <> · estimate</>}
            </div>
          </div>
          <div className="amt">{money(m.sale)}</div>
        </div>
        <div className="lrow">
          <div>
            <b>Bought</b>
            <div className="muted">
              {unit.source?.name || <span className="warnrow">no supplier on this trailer</span>}
              {unit.purchase_ticket && (<> · <button className="textbtn mono" onClick={() => onOpenTicket?.(unit.purchase_ticket.id)}>{unit.purchase_ticket.ticket_number}</button>{unit.purchase_ticket.paid_date ? ' · paid' : ' · not paid yet'}</>)}
            </div>
          </div>
          <div className="amt">{m.cost != null ? money(-m.cost) : '—'}</div>
        </div>
        <div className="lrow total">
          <div><b>Gross profit</b></div>
          <div className="amt">{money(m.gross)}</div>
        </div>

        <div className="lhead">Expenses</div>
        {expenses == null ? <div className="lrow muted">Loading…</div> : expenses.length === 0 && !adding ? (
          <div className="lrow muted" style={{ fontSize: 12.5 }}>None entered. The hauler’s bill goes here.</div>
        ) : expenses.map((e) => (
          <div key={e.id} className="lrow">
            <div>
              {expenseLabel(e.expense_type)}
              <div className="muted">
                {[e.vendor?.name || e.vendor_name, e.bill_ref && `bill ${e.bill_ref}`, e.bill_date, e.note].filter(Boolean).join(' · ') || 'no details'}
                {canRemove && <> · <button className="textbtn danger" onClick={() => remove(e)}>Remove</button></>}
              </div>
            </div>
            <div className="amt">{money(-Number(e.amount))}</div>
          </div>
        ))}
        {adding
          ? <ExpenseForm unit={unit} parties={parties} close={() => setAdding(false)} onSaved={async () => { setAdding(false); await load(); onChanged?.() }} />
          : canAdd && <div className="lrow"><button className="btn ghost sm" onClick={() => setAdding(true)}>+ Add expense</button></div>}

        <div className="lrow total">
          <div><b>{m.saleBasis === 'invoiced' ? 'Profit after expenses' : 'Expected profit after expenses'}</b></div>
          <div className="amt">{money(m.net)}</div>
        </div>
      </div>
    </div>
  )
}

function ExpenseForm({ unit, parties, close, onSaved }) {
  const [type, setType] = useState('freight')
  const [vendorId, setVendorId] = useState(unit.hauler_party_id || '')
  const [amount, setAmount] = useState('')
  const [billRef, setBillRef] = useState('')
  const [billDate, setBillDate] = useState(today())
  const [note, setNote] = useState('')
  const [mates, setMates] = useState(null)      // every trailer on the same dispatch
  const [split, setSplit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!unit.dispatch?.id) return
    fetchDispatchUnitIds(unit.dispatch.id).then((rows) => setMates(rows.length > 1 ? rows : null)).catch(() => {})
  }, [unit.dispatch?.id])

  const options = useMemo(() => parties.map((p) => ({ id: p.id, label: p.name })), [parties])
  const n = Number(amount)
  const valid = amount !== '' && Number.isFinite(n) && n !== 0
  const shares = split && mates && valid ? splitEvenly(n, mates.length) : null

  const save = async () => {
    setBusy(true); setErr('')
    const base = {
      expense_type: type, vendor_party_id: vendorId || null,
      bill_ref: billRef.trim() || null, bill_date: billDate || null, note: note.trim() || null,
    }
    try {
      if (shares) await addExpenses(mates.map((u, i) => ({ ...base, unit_id: u.id, amount: shares[i], note: [base.note, `1 of ${mates.length} on ${unit.dispatch.dispatch_number}, bill total ${money(n)}`].filter(Boolean).join(' · ') })))
      else await addExpenses([{ ...base, unit_id: unit.id, amount: n }])
      await onSaved()
    } catch (e) { setErr(e.message); setBusy(false) }
  }

  return (
    <div className="expform">
      {err && <div className="auth-err">{err}</div>}
      <div className="form-grid">
        <div className="field">
          <label>What for</label>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {EXPENSE_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div className="field">
          <label>{split ? 'Bill total ($)' : 'Amount ($)'}</label>
          <input type="number" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </div>
        <div className="field full">
          <label>Who billed us</label>
          <SearchSelect options={options} value={vendorId} onChange={setVendorId} placeholder="Type a hauler or vendor name" style={{ width: '100%' }} />
        </div>
        <div className="field">
          <label>Their bill #</label>
          <input value={billRef} onChange={(e) => setBillRef(e.target.value)} />
        </div>
        <div className="field">
          <label>Bill date</label>
          <input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} />
        </div>
        <div className="field full">
          <label>Note (optional)</label>
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
      {mates && (
        <label className="checkline">
          <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />
          <span>
            This bill covers all <b>{mates.length} trailers</b> on {unit.dispatch.dispatch_number}. Split it evenly.
            {shares && <span className="muted"> {money(shares[0])} on {unitName(unit)}{shares.some((s) => s !== shares[0]) ? ' (cents rounded)' : ' and each of the others'}.</span>}
          </span>
        </label>
      )}
      <div className="form-actions" style={{ marginTop: 6 }}>
        <button className="btn ghost sm" onClick={close} disabled={busy}>Cancel</button>
        <button className="btn sm" onClick={save} disabled={busy || !valid}>{busy ? 'Saving…' : shares ? `Add to ${mates.length} trailers` : 'Add expense'}</button>
      </div>
    </div>
  )
}
