import { useEffect, useMemo, useState } from 'react'
import Modal from './Modal'
import { supabase } from '../lib/supabase'
import { unitLocation } from '../lib/api'
import { money } from '../lib/margin'
import { createPurchaseTicket, dueDateFor } from '../lib/paperwork'

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const unitName = (u) => u.unit_number || `W${u.legacy_bwt_id ?? u.id}`
const typeOf = (u) => u.commodity_code || u.equipment_type?.name || ''
const PREPARED_KEY = 'mrc.preparedBy'

// Purchase ticket (Anthony, Dec 9): the moment a bid is won, the trailers go
// on one ticket tied to the supplier and its terms, so the ACH can go out.
// One line per trailer at its purchase price, plus credit lines for anything
// the supplier owes back (ROM sample #1034987 carries two).
export default function PurchaseTicketModal({ units, parties, paymentTerms = [], close, onSaved }) {
  const suppliers = [...new Map(units.filter((u) => u.source).map((u) => [u.source.id, u.source])).values()]
  const noSupplier = units.filter((u) => !u.source)
  const already = units.filter((u) => u.purchase_ticket)
  const supplier = suppliers.length === 1 ? parties.find((p) => p.id === suppliers[0].id) || suppliers[0] : null
  const blocked = noSupplier.length ? `${noSupplier.length} of these trailers ${noSupplier.length === 1 ? 'has' : 'have'} no supplier (${noSupplier.slice(0, 5).map(unitName).join(', ')}${noSupplier.length > 5 ? ', …' : ''}). Open each one, choose Edit, and set who it was bought from.`
    : suppliers.length > 1 ? `These trailers come from ${suppliers.length} suppliers (${suppliers.map((s) => s.name).join(', ')}). A purchase ticket is for one supplier. Select one supplier's trailers at a time.`
    : already.length ? `${already.length} of these trailers ${already.length === 1 ? 'is' : 'are'} already on a purchase ticket (${already.slice(0, 5).map((u) => `${unitName(u)} on ${u.purchase_ticket.ticket_number}`).join(', ')}).`
    : ''

  const dates = [...new Set(units.map((u) => u.purchase_date).filter(Boolean))]
  const [purchaseDate, setPurchaseDate] = useState(dates.length === 1 ? dates[0] : today())
  const [terms, setTerms] = useState(supplier?.payment_terms?.name || '')
  const [due, setDue] = useState('')
  const [dueTouched, setDueTouched] = useState(false)
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [preparedBy, setPreparedBy] = useState(() => { try { return localStorage.getItem(PREPARED_KEY) || '' } catch { return '' } })
  const [prices, setPrices] = useState(() => Object.fromEntries(units.map((u) => [u.id, u.purchase_price != null ? String(u.purchase_price) : ''])))
  const [credits, setCredits] = useState([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  // Payment due follows the terms until someone types a date of their own.
  useEffect(() => { if (!dueTouched) setDue(dueDateFor(terms, purchaseDate)) }, [terms, purchaseDate, dueTouched])
  useEffect(() => {
    if (preparedBy) return
    supabase.auth.getUser().then(({ data }) => { if (data?.user?.email) setPreparedBy((v) => v || data.user.email) })
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const priced = (u) => prices[u.id] !== '' && Number.isFinite(Number(prices[u.id]))
  const unpriced = units.filter((u) => !priced(u))
  const cleanCredits = credits.filter((c) => c.description.trim() || c.amount !== '')
  const badCredit = cleanCredits.find((c) => !c.description.trim() || !(Number(c.amount) > 0))
  const unitTotal = units.reduce((t, u) => t + (priced(u) ? Number(prices[u.id]) : 0), 0)
  const creditTotal = cleanCredits.reduce((t, c) => t + (Number(c.amount) > 0 ? Number(c.amount) : 0), 0)
  const total = useMemo(() => Math.round((unitTotal - creditTotal) * 100) / 100, [unitTotal, creditTotal])
  const ready = !blocked && !unpriced.length && !badCredit && purchaseDate

  const save = async () => {
    setBusy(true); setErr('')
    try {
      try { localStorage.setItem(PREPARED_KEY, preparedBy.trim()) } catch { /* ignore */ }
      const made = await createPurchaseTicket({
        ticket: {
          supplier_party_id: supplier.id, purchase_date: purchaseDate, terms: terms.trim() || null,
          payment_due: due || null, reference: reference.trim() || null, notes: notes.trim() || null,
          prepared_by_name: preparedBy.trim() || null,
        },
        units: units.map((u) => ({
          id: u.id, amount: Number(prices[u.id]),
          description: [unitName(u), typeOf(u)].filter(Boolean).join(' / '),
          priceChanged: u.purchase_price == null || Number(u.purchase_price) !== Number(prices[u.id]),
        })),
        credits: cleanCredits,
      })
      onSaved({ id: made.id, ticketNumber: made.ticket_number, supplierName: supplier.name, count: units.length, total })
    } catch (e) { setErr(e.message); setBusy(false) }
  }

  return (
    <Modal title={`Purchase ticket · ${units.length} trailer${units.length === 1 ? '' : 's'}`} close={close}>
      {err && <div className="auth-err">{err}</div>}
      {blocked ? (<>
        <div className="auth-err">{blocked}</div>
        <div className="form-actions"><button className="btn ghost" onClick={close}>Close</button></div>
      </>) : (<>
        <div className="form-grid">
          <div className="field full">
            <label>Bought from</label>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{supplier.name}</div>
          </div>
          <div className="field">
            <label>Purchase date</label>
            <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Their bid / reference # (optional)</label>
            <input value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
          <div className="field">
            <label>Payment terms</label>
            <input list="pt-terms" value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="COD, Net 30 Days…" />
            <datalist id="pt-terms">{paymentTerms.filter((t) => t.active !== false).map((t) => <option key={t.id} value={t.name} />)}</datalist>
          </div>
          <div className="field">
            <label>Payment due</label>
            <input type="date" value={due} onChange={(e) => { setDue(e.target.value); setDueTouched(true) }} />
          </div>
        </div>

        <div className="tablewrap" style={{ maxHeight: 280, marginTop: 4 }}>
          <table>
            <thead><tr><th>Unit #</th><th>Type</th><th>Location</th><th style={{ textAlign: 'right' }}>Price</th></tr></thead>
            <tbody>
              {units.map((u) => (
                <tr key={u.id} style={{ cursor: 'default' }}>
                  <td><b>{unitName(u)}</b></td>
                  <td className="mono">{typeOf(u) || '—'}</td>
                  <td className="muted">{unitLocation(u) || '—'}</td>
                  <td style={{ textAlign: 'right' }}>
                    <input className="search" type="number" step="0.01" inputMode="decimal" value={prices[u.id]}
                      onChange={(e) => setPrices((p) => ({ ...p, [u.id]: e.target.value }))}
                      style={{ minWidth: 0, width: 110, textAlign: 'right', borderColor: priced(u) ? undefined : 'var(--error)' }}
                      aria-label={`Price for ${unitName(u)}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {unpriced.length > 0 && <div className="warnrow" style={{ marginTop: 6 }}>{unpriced.length} trailer{unpriced.length === 1 ? ' has' : 's have'} no price. Type it in the red box.</div>}

        <div style={{ marginTop: 14 }}>
          <b style={{ fontSize: 13 }}>Credits</b>
          <span className="muted" style={{ fontSize: 12.5 }}> · money the supplier owes back, taken off this ticket</span>
          {credits.map((c, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, marginTop: 6, alignItems: 'center' }}>
              <input className="search" style={{ flex: 1, minWidth: 0 }} placeholder="What for, e.g. Credit 35205 / 28SR" value={c.description}
                onChange={(e) => setCredits((cs) => cs.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
              <input className="search" type="number" step="0.01" min="0" inputMode="decimal" placeholder="Amount" value={c.amount}
                style={{ minWidth: 0, width: 110, textAlign: 'right' }}
                onChange={(e) => setCredits((cs) => cs.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
              <button className="x" style={{ marginLeft: 0 }} aria-label="Remove credit" onClick={() => setCredits((cs) => cs.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <div style={{ marginTop: 6 }}>
            <button className="btn ghost sm" onClick={() => setCredits((cs) => [...cs, { description: '', amount: '' }])}>+ Add credit line</button>
          </div>
          {badCredit && <div className="warnrow" style={{ marginTop: 6 }}>Each credit needs a description and an amount above zero.</div>}
        </div>

        <div className="form-grid" style={{ marginTop: 14 }}>
          <div className="field">
            <label>Prepared by</label>
            <input value={preparedBy} onChange={(e) => setPreparedBy(e.target.value)} />
          </div>
          <div className="field">
            <label>Notes (optional)</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>

        <div className="ticket-total">
          <span>{units.length} trailer{units.length === 1 ? '' : 's'} {money(unitTotal)}{creditTotal > 0 && <> · credits {money(-creditTotal)}</>}</span>
          <b>Amount to pay {money(total)}</b>
        </div>
        <div className="form-actions">
          <button className="btn ghost" onClick={close} disabled={busy}>Cancel</button>
          <button className="btn" onClick={save} disabled={busy || !ready}>{busy ? 'Creating…' : 'Create purchase ticket'}</button>
        </div>
      </>)}
    </Modal>
  )
}
