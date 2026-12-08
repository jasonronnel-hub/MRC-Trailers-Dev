import { useMemo, useState } from 'react'
import Modal from './Modal'
import DeductionsEditor, { categoryLabel } from './DeductionsEditor'
import {
  saveUnit, invoiceUnits, nextInvoiceNumber, unitInvoiceBreakdown, breakdownsToLines, linesTotal,
  formatPrice, unitLocation, LB_PER, realLbs, billableLbs, needsWeight, unitDeductions,
} from '../lib/api'
import { dueDate, money } from '../lib/ar'
import { DOC_KEYS, docRequirements, docGate } from '../lib/docs'

const F = (v) => (v == null ? '' : String(v))
const num = (v) => (v === '' || v == null ? null : Number(v))
const name = (u) => u.unit_number || `W${u.legacy_bwt_id ?? u.id}`
const DOC_TITLES = { doc_scale_ticket: 'Scale ticket', doc_hauler_invoice: 'Hauler invoice', doc_release: 'Release (signed by the fleet)' }
const WEIGHTS = ['gross_wt', 'tare_wt', 'net_wt', 'confirmed_gross', 'confirmed_tare', 'confirmed_net']
const plainDeduction = (d) => ({ description: d.description || '', kind: d.kind, basis: d.basis, rate: d.rate, category: d.category || '', direction: d.direction || 'deduct' })

// What the form starts from. ROM's "1 EA" placeholder shows as blank, because
// it isn't a weight; untouched fields are never written back.
function initial(u, buyer) {
  const wt = (net, v) => (realLbs(u[net]) == null ? '' : F(v))
  return {
    gross_wt: wt('net_wt', u.gross_wt), tare_wt: wt('net_wt', u.tare_wt), net_wt: wt('net_wt', u.net_wt),
    confirmed_gross: wt('confirmed_net', u.confirmed_gross), confirmed_tare: wt('confirmed_net', u.confirmed_tare), confirmed_net: wt('confirmed_net', u.confirmed_net),
    tire_count: F(u.tire_count),
    doc_scale_ticket: F(u.doc_scale_ticket), doc_hauler_invoice: F(u.doc_hauler_invoice), doc_release: F(u.doc_release),
    doc_scale_ticket_reason: F(u.doc_scale_ticket_reason), doc_hauler_invoice_reason: F(u.doc_hauler_invoice_reason),
    deds: unitDeductions(u, buyer).rows.map(plainDeduction),
  }
}

// A row nobody filled in is ignored; a half-filled one is an error, never
// silently dropped, because it is money.
const blankRow = (d) => !String(d.description || '').trim() && !d.category && (d.rate === '' || d.rate == null)
const cleanDeds = (rows) => rows.filter((d) => !blankRow(d)).map((d) => ({
  ...d, rate: Number(d.rate), category: d.category || null,
  description: String(d.description || '').trim() || categoryLabel(d.category) || (d.direction === 'add' ? 'Addition' : 'Deduction'),
}))

function problems(f) {
  const out = []
  if (Number(f.net_wt) < 0 || Number(f.confirmed_net) < 0) out.push('Tare is heavier than gross.')
  for (const k of ['net_wt', 'confirmed_net']) if (f[k] !== '' && Number(f[k]) >= 0 && realLbs(f[k]) == null) out.push('Net weight is under 500 lb. Enter pounds, not tons.')
  for (const d of f.deds) if (!blankRow(d) && !(Number(d.rate) > 0)) out.push(`Enter an amount for the “${d.description || categoryLabel(d.category) || 'new'}” deduction, or remove it.`)
  return [...new Set(out)]
}

// The unit as it would be if the form were saved. Every number on screen comes
// from this, so the total moves as she types.
function draft(u, f) {
  const d = { ...u, billing_deductions: cleanDeds(f.deds), tire_count: f.tire_count === '' ? null : parseInt(f.tire_count, 10) }
  for (const k of WEIGHTS) d[k] = num(f[k])
  for (const k of DOC_KEYS) d[k] = f[k] || null
  return d
}

// Only the fields that changed.
function changes(u, f, init) {
  const out = {}
  for (const k of WEIGHTS) if (f[k] !== init[k]) out[k] = num(f[k])
  if ((realLbs(out.net_wt) ?? realLbs(out.confirmed_net)) != null) out.wt_um = 'LB'
  if (f.tire_count !== init.tire_count) out.tire_count = f.tire_count === '' ? null : parseInt(f.tire_count, 10)
  const req = docRequirements(u)
  for (const k of DOC_KEYS) {
    const r = `${k}_reason`
    if (f[k] === init[k] && (!(r in init) || f[r] === init[r])) continue
    out[k] = f[k] || null
    if (r in init) out[r] = f[k] === 'na' ? (f[r].trim() || req[k].exception || 'exception recorded') : null
  }
  if (JSON.stringify(f.deds) !== JSON.stringify(init.deds)) out.billing_deductions = cleanDeds(f.deds)
  return out
}

// Kat's one screen (Jason, Dec 8): scale weights, documents and deduction
// lines, then create the invoice from what was just entered. Opens at any
// stage to log paperwork as it trickles in; the invoice part appears once
// every trailer on it is delivered and the role may invoice.
export default function WeightsModal({ units, data, canInvoice = false, close, onSaved, onInvoiced }) {
  const { parties, invoices } = data
  const buyerIds = [...new Set(units.map((u) => u.sold_to?.id).filter(Boolean))]
  const oneBuyer = buyerIds.length === 1 && units.every((u) => u.sold_to)
  // By id, not by group: plenty of ROM buyers are filed under "Other".
  const buyer = oneBuyer ? (parties.find((p) => p.id === buyerIds[0]) ?? units[0].sold_to) : null
  const buyerOf = (u) => parties.find((p) => p.id === u.sold_to?.id)

  const [init] = useState(() => Object.fromEntries(units.map((u) => [u.id, initial(u, buyerOf(u))])))
  const [forms, setForms] = useState(init)
  const [openId, setOpenId] = useState(units[0].id)
  const today = new Date().toLocaleDateString('en-CA')
  const termsName = buyer?.payment_terms?.name || ''
  const [inv, setInv] = useState({
    existing_id: '', invoice_date: today, terms: termsName,
    due_date: dueDate({ invoice_date: today, terms: termsName }, termsName) || '', notes: '',
  })
  const [typed, setTyped] = useState(null)   // null = follow the computed total
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const n = units.length
  const invoicing = canInvoice && units.every((u) => u.status?.name === 'Delivered — Invoice Required' && !u.invoice && !u.voided)
  const rows = units.map((unit) => {
    const f = forms[unit.id]
    const u = draft(unit, f)
    const todo = [
      ...problems(f),
      ...(needsWeight(u) ? ['Enter the scale weight. This one is sold by weight.'] : []),
      ...docGate(u).blockers.map((b) => `${DOC_TITLES[b.key]} ${u[b.key] === 'missing' ? 'is missing' : 'not checked off'}.`),
      ...docGate(u).pending.map((p) => `${DOC_TITLES[p.key]}: mark it received, or “not needed”.`),
    ]
    return { unit, u, f, todo, b: unitInvoiceBreakdown(u, u.billing_deductions) }
  })
  const priced = rows.every((r) => r.b)
  const computed = priced ? linesTotal(rows) : null
  const total = typed ?? (computed != null ? computed.toFixed(2) : '')
  const waiting = rows.filter((r) => r.todo.length).length

  const openForBuyer = useMemo(() => buyer
    ? invoices.filter((i) => i.open && !i.lost && !i.voided && i.buyer?.id === buyer.id).slice(0, 10)
    : [], [invoices, buyer])
  const existing = openForBuyer.find((i) => String(i.id) === String(inv.existing_id))

  const pendingChanges = rows.map((r) => ({ id: r.unit.id, fields: changes(r.unit, r.f, init[r.unit.id]) })).filter((c) => Object.keys(c.fields).length)
  const dirty = pendingChanges.length > 0 || typed != null || !!inv.notes
  const safeClose = () => { if (!busy && (!dirty || window.confirm('Close without saving what you entered?'))) close() }

  const run = async (invoiceToo) => {
    const bad = rows.find((r) => problems(r.f).length)
    if (bad) { setOpenId(bad.unit.id); setErr(`${name(bad.unit)}: ${problems(bad.f)[0]}`); return }
    setBusy(true); setErr('')
    try {
      for (const c of pendingChanges) await saveUnit(c.fields, c.id)
      if (!invoiceToo) { onSaved(); return }
      const r = await invoiceUnits({
        invoiceId: existing?.id ?? null,
        invoice: existing ? null : {
          buyer_party_id: buyer.id,
          invoice_date: inv.invoice_date || today, due_date: inv.due_date || null, terms: inv.terms || null,
          amount: Number(total), notes: inv.notes || null, open: true,
        },
        unitIds: units.map((u) => u.id),
        // A hand-typed total becomes one more line, so the lines always add up.
        lines: breakdownsToLines(rows, existing ? null : Number(total)),
      })
      onInvoiced({ invoiceNumber: existing?.invoice_number ?? r.invoice_number, buyerName: buyer.name, count: n })
    } catch (ex) { setErr(ex.message); setBusy(false) }
  }

  const ready = invoicing && buyer && !waiting && (existing ? priced : total !== '' && Number(total) >= 0)
  return (
    <Modal title={`${invoicing ? 'Weights & invoice' : 'Weights'} — ${n === 1 ? name(units[0]) : `${n} trailers`}`} close={safeClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (invoicing) { if (ready) run(true) } else run(false) }}>
        {rows.map((r) => n === 1
          ? <UnitSection key={r.unit.id} {...r} buyer={buyerOf(r.unit)} invoicing={invoicing} onChange={(f) => setForms({ ...forms, [r.unit.id]: f })} />
          : (
            <div key={r.unit.id} className="wt-card">
              <button type="button" className="wt-head" aria-expanded={openId === r.unit.id} onClick={() => setOpenId(openId === r.unit.id ? null : r.unit.id)}>
                <span>{openId === r.unit.id ? '▾' : '▸'}</span><b>{name(r.unit)}</b>
                <span className="muted">{unitLocation(r.unit) || ''}</span>
                <span style={{ marginLeft: 'auto' }} className="mono">{r.b ? money(r.b.total) : ''}</span>
                {invoicing && <span className="tag" style={r.todo.length ? { color: 'var(--error)', borderColor: 'var(--error)' } : undefined}>{r.todo.length ? `${r.todo.length} to do` : 'ready'}</span>}
              </button>
              {openId === r.unit.id && <div className="wt-body"><UnitSection {...r} buyer={buyerOf(r.unit)} invoicing={invoicing} onChange={(f) => setForms({ ...forms, [r.unit.id]: f })} /></div>}
            </div>
          ))}

        {invoicing && (<>
          <div className="wt-step">Invoice</div>
          {!buyer ? (
            <div className="banner bad">{buyerIds.length > 1 ? <>These trailers went to <b>{buyerIds.length} different buyers</b>. Invoice one buyer at a time.</> : <>No buyer on record, so this can’t be invoiced yet.</>}</div>
          ) : (<>
            <div style={{ fontSize: 13.5, marginBottom: 10 }}><b>{buyer.name}</b><span className="muted"> · {termsName || 'terms not set'}</span></div>
            {openForBuyer.length > 0 && (
              <div className="field">
                <label>Put it on</label>
                <select value={inv.existing_id} onChange={(e) => setInv({ ...inv, existing_id: e.target.value })}>
                  <option value="">A new invoice ({nextInvoiceNumber(invoices)})</option>
                  {openForBuyer.map((i) => <option key={i.id} value={i.id}>{i.invoice_number} · {i.invoice_date || 'undated'} · {i.amount != null ? money(i.amount) : 'no amount'}</option>)}
                </select>
              </div>
            )}
            {existing ? (
              <div className="banner">{priced ? <>Adds <b>{money(computed)}</b> to <b>{existing.invoice_number}</b>.</> : <>No price on the sales order, so there’s nothing to add to {existing.invoice_number}. Use a new invoice and type the total.</>}</div>
            ) : (
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="inv-date">Invoice date</label>
                  <input id="inv-date" type="date" value={inv.invoice_date} onChange={(e) => setInv({ ...inv, invoice_date: e.target.value, due_date: dueDate({ invoice_date: e.target.value, terms: inv.terms }, termsName) || inv.due_date })} />
                </div>
                <div className="field">
                  <label htmlFor="inv-due">Due date</label>
                  <input id="inv-due" type="date" value={inv.due_date} onChange={(e) => setInv({ ...inv, due_date: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="inv-terms">Terms</label>
                  <input id="inv-terms" value={inv.terms} onChange={(e) => setInv({ ...inv, terms: e.target.value })} placeholder="Net 30 Days" />
                </div>
                <div className="field">
                  <label htmlFor="inv-total">Invoice total ($)</label>
                  <input id="inv-total" type="number" step="0.01" min="0" value={total} onChange={(e) => setTyped(e.target.value)} />
                  <div className="fieldnote">
                    {typed != null && computed != null && Number(typed) !== computed
                      ? <>Calculated {money(computed)}; the difference shows as its own line. <button type="button" className="textlink" onClick={() => setTyped(null)}>Use calculated</button></>
                      : priced ? 'Calculated from everything above.' : rows.some((r) => needsWeight(r.u)) ? 'Fills in once the weight is entered.' : 'No price on the sales order. Type the total.'}
                  </div>
                </div>
                <div className="field full">
                  <label htmlFor="inv-notes">Notes</label>
                  <textarea id="inv-notes" value={inv.notes} onChange={(e) => setInv({ ...inv, notes: e.target.value })} />
                </div>
              </div>
            )}
          </>)}
          {waiting > 0 && (
            <div className="banner bad" role="status">
              <b>Before you can invoice:</b>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {n === 1 ? rows[0].todo.map((t) => <li key={t}>{t}</li>) : rows.filter((r) => r.todo.length).map((r) => <li key={r.unit.id}><b>{name(r.unit)}:</b> {r.todo.join(' ')}</li>)}
              </ul>
            </div>
          )}
        </>)}

        {err && <div className="auth-err" role="alert">{err}</div>}
        <div className="form-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={safeClose}>Cancel</button>
          <button type="button" className={invoicing ? 'btn ghost' : 'btn'} disabled={busy} onClick={() => run(false)}>{busy ? 'Saving…' : invoicing ? 'Save for later' : 'Save'}</button>
          {invoicing && <button className="btn" disabled={busy || !ready}>{busy ? 'Saving…' : existing ? `Add to ${existing.invoice_number}` : 'Create invoice'}</button>}
        </div>
      </form>
    </Modal>
  )
}

// The sale worked out in words, so it can be checked against ROM at a glance:
// "14,000 lb = 6.25 gross tons × $190 = $1,187.50". She always types pounds;
// the kind of ton comes from the sales order's price.
const TON_NAMES = { per_nt: 'net tons', per_ton: 'net tons', per_gt: 'gross tons', per_mt: 'metric tons' }
function saleMath(lbs, price, priceUnit, b) {
  if (priceUnit === 'flat') return <>Flat price, so weight doesn’t change it: <b>{money(price)}</b></>
  const ton = TON_NAMES[priceUnit]
  const each = `$${Number(price).toLocaleString(undefined, { maximumFractionDigits: 4 })}`
  if (lbs == null || !b) return <>Sold at <b>{each} per {ton ? ton.slice(0, -1) : 'pound'}</b></>
  const tons = ton ? (lbs / LB_PER[priceUnit]).toLocaleString(undefined, { maximumFractionDigits: 3 }) : null
  return (<>
    {lbs.toLocaleString()} lb {ton ? `= ${tons} ${ton} × ${each}` : `× ${each} per lb`} = <b>{money(b.sale.amount)}</b>
    {b.adjustments.length > 0 && <span className="muted"> before deductions</span>}
  </>)
}

function UnitSection({ unit, u, f, b, buyer, onChange }) {
  const req = docRequirements(unit)
  const source = unitDeductions(unit, buyer).from
  // Gross and tare fill in the net (still editable: some tickets only give a net).
  const setWt = (k) => (e) => {
    const next = { ...f, [k]: e.target.value }
    for (const [g, t, net] of [['gross_wt', 'tare_wt', 'net_wt'], ['confirmed_gross', 'confirmed_tare', 'confirmed_net']]) {
      if ((k === g || k === t) && next[g] !== '' && next[t] !== '') next[net] = String(Number(next[g]) - Number(next[t]))
    }
    onChange(next)
  }
  const wtRow = (label, hint, g, t, net, extra) => (
    <div className="wt-row" role="group" aria-label={label}>
      <div><b>{label}</b><div className="fieldnote">{hint}{extra}</div></div>
      {[[g, 'gross'], [t, 'tare'], [net, 'net']].map(([k, col]) => (
        <input key={k} type="number" step="any" min="0" aria-label={`${label} ${col}`} value={f[k]} onChange={setWt(k)} />
      ))}
    </div>
  )
  const lbs = billableLbs(u)
  const ref = unit.ref_weight_lbs
  const delta = ref && lbs != null ? ((lbs - ref) / ref) * 100 : null
  const price = unit.sales_order?.price

  return (<>
    <div className="wt-step">Scale weights (type pounds)</div>
    <div className="wt-row wt-cols" aria-hidden="true"><span /><span>Gross (loaded)</span><span>Tare (empty)</span><span>Net (trailer)</span></div>
    {wtRow('Scale ticket', 'The invoice uses this.', 'confirmed_gross', 'confirmed_tare', 'confirmed_net',
      realLbs(f.net_wt) != null && f.confirmed_net === '' && (
        <> <button type="button" className="textlink" onClick={() => onChange({ ...f, confirmed_gross: f.gross_wt, confirmed_tare: f.tare_wt, confirmed_net: f.net_wt })}>Same as ours</button></>
      ))}
    {wtRow('Our weight', 'Optional, to compare.', 'gross_wt', 'tare_wt', 'net_wt')}
    {price != null && <div style={{ fontSize: 13.5, margin: '4px 0 2px' }}>{saleMath(lbs, price, unit.sales_order.price_unit, b)}</div>}
    <div className="fieldnote" style={{ margin: '2px 0 14px' }}>
      {lbs == null ? 'No weight yet.' : realLbs(u.confirmed_net) == null ? 'Using our weight until the scale ticket is entered.' : ''}
      {delta != null && <span style={Math.abs(delta) >= 10 ? { color: 'var(--error)' } : undefined}> Expected about {Number(ref).toLocaleString()} lb ({delta >= 0 ? '+' : ''}{delta.toFixed(1)}%).</span>}
    </div>

    <div className="wt-step">Documents</div>
    <div className="wt-docs">
      {DOC_KEYS.map((k) => (
        <div className="field" key={k}>
          <label htmlFor={`${k}-${unit.id}`}>{DOC_TITLES[k]}</label>
          <select id={`${k}-${unit.id}`} value={f[k]} onChange={(e) => onChange({ ...f, [k]: e.target.value })}>
            <option value="">Not recorded</option>
            <option value="received">Received</option>
            <option value="missing">Missing</option>
            {(req[k].exception || f[k] === 'na') && <option value="na">Not needed</option>}
          </select>
          {f[k] === 'na' && req[k].exception && <input style={{ marginTop: 4 }} aria-label={`${DOC_TITLES[k]} reason`} value={f[`${k}_reason`]} onChange={(e) => onChange({ ...f, [`${k}_reason`]: e.target.value })} placeholder={req[k].exception} />}
        </div>
      ))}
    </div>

    <div className="wt-step">Deductions</div>
    {unit.invoice ? (
      <div className="fieldnote" style={{ marginBottom: 12 }}>Already on {unit.invoice.invoice_number}. Changes here don’t alter that invoice; edit it on the Invoices tab.</div>
    ) : (<>
      {f.deds.length > 0 && source !== 'none' && source !== 'unit' && (
        <div className="fieldnote" style={{ marginBottom: 6 }}>Started from {source === 'order' ? `sales order ${unit.sales_order.order_number}` : `${unit.sold_to?.name || 'the buyer'}’s standard deductions`}. Changes here affect this trailer only.</div>
      )}
      <div className="wt-tires">
        <label htmlFor={`tires-${unit.id}`}>Number of tires</label>
        <input id={`tires-${unit.id}`} type="number" min="0" step="1" value={f.tire_count} onChange={(e) => onChange({ ...f, tire_count: e.target.value })} />
        <span className="fieldnote">Only matters for “per tire” deductions.</span>
      </div>
      <DeductionsEditor rows={f.deds} onChange={(deds) => onChange({ ...f, deds })} addLabel="+ Add deduction line" />
      {b ? (
        <div className="est-list" style={{ marginTop: 10 }}>
          <div className="est-row"><span>Sale · {b.sale.detail}{price != null && unit.sales_order.price_unit !== 'flat' ? ` at ${formatPrice(price, unit.sales_order.price_unit)}` : ''}</span><span className="amt">{money(b.sale.amount)}</span></div>
          {b.adjustments.map((a, i) => (
            <div key={i} className="est-row">
              <span>{a.direction === 'add' ? '+' : '−'} {a.description}{a.detail && <span className="muted"> · {a.detail}</span>}</span>
              <span className="amt" style={a.amount < 0 ? { color: 'var(--error)' } : undefined}>{a.amount < 0 ? '−' : '+'}{money(Math.abs(a.amount))}</span>
            </div>
          ))}
          {b.skipped.length > 0 && <div className="est-row" style={{ color: 'var(--error)' }}>Not applied, enter the number of tires: {[...new Set(b.skipped)].join(', ')}</div>}
          {b.noEffect.length > 0 && <div className="est-row" style={{ color: 'var(--error)' }}>Not applied, this is a flat price so pounds don’t change it. Use dollars: {[...new Set(b.noEffect)].join(', ')}</div>}
          <div className="est-row" style={{ background: 'var(--panel)' }}><b>{name(unit)} total</b><span className="amt"><b>{money(b.total)}</b></span></div>
        </div>
      ) : (
        <div className="fieldnote" style={{ margin: '8px 0 12px' }}>{price == null ? 'The amount shows here once there’s a price on the sales order.' : 'The amount shows here once the weight is in.'}</div>
      )}
    </>)}
  </>)
}
