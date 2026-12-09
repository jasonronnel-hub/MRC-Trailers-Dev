import { useEffect, useState } from 'react'
import Logo from './Logo'
import { can } from '../lib/api'
import { money } from '../lib/margin'
import { fetchPurchaseTicket, ticketTotal, markTicketPaid, unmarkTicketPaid } from '../lib/paperwork'

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const longDate = (iso) => (iso ? new Date(iso + 'T00:00:00').toLocaleDateString() : '—')
const PAID_BY_KEY = 'mrc.paidBy'

// One purchase ticket, laid out like the ROM ticket it replaces (Kat's sample
// #1034987): who it was bought from, terms, a line per trailer, credits, and
// who prepared and paid it. Prints through the browser, like the dispatch order.
export default function PurchaseTicketView({ ticketId, role, close, onChanged }) {
  const [t, setT] = useState(null)
  const [err, setErr] = useState('')
  const [paying, setPaying] = useState(false)
  const [busy, setBusy] = useState(false)
  const [paid, setPaid] = useState({ paid_date: today(), paid_method: 'ACH', paid_ref: '', paid_by_name: '' })
  const canPay = can(role, 'purchaseTicket')

  const load = () => fetchPurchaseTicket(ticketId).then(setT).catch((e) => setErr(e.message))
  useEffect(() => {
    setT(null); setPaying(false); load()
    try { setPaid((p) => ({ ...p, paid_by_name: localStorage.getItem(PAID_BY_KEY) || '' })) } catch { /* ignore */ }
  }, [ticketId])   // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn) => {
    setBusy(true); setErr('')
    try { await fn(); await load(); onChanged?.() } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const savePaid = () => act(async () => {
    try { localStorage.setItem(PAID_BY_KEY, paid.paid_by_name.trim()) } catch { /* ignore */ }
    await markTicketPaid(ticketId, paid); setPaying(false)
  })
  const undoPaid = () => { if (window.confirm(`Mark ${t.ticket_number} as not paid?`)) act(() => unmarkTicketPaid(ticketId)) }

  const units = t ? t.lines.filter((l) => l.kind === 'unit') : []
  const credits = t ? t.lines.filter((l) => l.kind === 'credit') : []
  const s = t?.supplier
  const cityLine = s ? [s.city, [s.state, s.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') : ''

  return (
    <div className="modal-wrap" onClick={(e) => { e.stopPropagation(); close() }}>
      <div className="modal" style={{ width: 'min(820px, 96vw)' }} onClick={(e) => e.stopPropagation()}>
        <div className="mhead no-print">
          <h3>Purchase ticket{t ? ` ${t.ticket_number}` : ''}</h3>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
            {t && canPay && !t.paid_date && !paying && <button className="btn sm" onClick={() => setPaying(true)}>Mark paid…</button>}
            {t && canPay && t.paid_date && <button className="btn ghost sm" disabled={busy} onClick={undoPaid}>Undo paid</button>}
            {t && <button className="btn ghost sm" onClick={() => window.print()}>Print</button>}
            <button className="x" onClick={close} aria-label="Close" style={{ marginLeft: 0 }}>×</button>
          </div>
        </div>

        {err && <div className="mbody no-print"><div className="auth-err" style={{ marginBottom: 0 }}>{err}</div></div>}
        {paying && (
          <div className="mbody no-print" style={{ borderBottom: '1px solid var(--line)', background: 'var(--panel)' }}>
            <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr 1fr 1fr' }}>
              <div className="field"><label>Paid on</label><input type="date" value={paid.paid_date} onChange={(e) => setPaid({ ...paid, paid_date: e.target.value })} /></div>
              <div className="field">
                <label>How</label>
                <select value={paid.paid_method} onChange={(e) => setPaid({ ...paid, paid_method: e.target.value })}>
                  {['ACH', 'Check', 'Wire', 'Other'].map((m) => <option key={m}>{m}</option>)}
                </select>
              </div>
              <div className="field"><label>Confirmation / check #</label><input value={paid.paid_ref} onChange={(e) => setPaid({ ...paid, paid_ref: e.target.value })} /></div>
              <div className="field"><label>Paid by</label><input value={paid.paid_by_name} onChange={(e) => setPaid({ ...paid, paid_by_name: e.target.value })} /></div>
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button className="btn ghost sm" onClick={() => setPaying(false)} disabled={busy}>Cancel</button>
              <button className="btn sm" onClick={savePaid} disabled={busy || !paid.paid_date}>{busy ? 'Saving…' : `Mark ${money(ticketTotal(t))} paid`}</button>
            </div>
          </div>
        )}

        {!t ? <div className="mbody muted">{err ? '' : 'Loading…'}</div> : (
          <div className="mbody print-area">
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 20 }}>
              <div>
                <Logo height={40} />
                <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>P.O. Box 628 · Little Rock, AR 72203 · (501) 374-9017</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 18, fontWeight: 700 }}>PURCHASE TICKET</div>
                <div className="mono" style={{ fontSize: 15 }}>{t.ticket_number}</div>
                <div className={'paidstamp' + (t.paid_date ? ' paid' : '')}>
                  {t.paid_date ? `PAID ${longDate(t.paid_date)}${t.paid_method ? ` · ${t.paid_method}` : ''}${t.paid_ref ? ` ${t.paid_ref}` : ''}` : 'NOT PAID'}
                </div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, marginBottom: 14 }}>
              <div>
                <div className="muted" style={{ fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Bought from</div>
                <div style={{ fontSize: 15, fontWeight: 600 }}>{s?.name || '—'}</div>
                {s?.billing_address && <div style={{ fontSize: 13, whiteSpace: 'pre-wrap' }}>{s.billing_address}</div>}
                {cityLine && !(s?.billing_address || '').includes(s.city || '\u0000') && <div style={{ fontSize: 13 }}>{cityLine}</div>}
              </div>
              <dl className="kv" style={{ gridTemplateColumns: '120px 1fr', margin: 0 }}>
                <dt>Purchase date</dt><dd>{longDate(t.purchase_date)}</dd>
                <dt>Terms</dt><dd>{t.terms || '—'}</dd>
                <dt>Payment due</dt><dd>{longDate(t.payment_due)}</dd>
                {t.reference && (<><dt>Their ref #</dt><dd className="mono">{t.reference}</dd></>)}
              </dl>
            </div>

            <table>
              <thead>
                <tr><th>#</th><th>Unit / type</th><th>VIN</th><th>Location</th><th style={{ textAlign: 'right' }}>Price</th></tr>
              </thead>
              <tbody>
                {units.map((l, i) => (
                  <tr key={l.id} style={{ cursor: 'default' }}>
                    <td className="muted">{i + 1}</td>
                    <td><b>{l.description}</b></td>
                    <td className="mono" style={{ fontSize: 12 }}>{l.unit?.vin || '—'}</td>
                    <td className="muted">{l.unit?.physical_location || '—'}</td>
                    <td style={{ textAlign: 'right' }}>{money(l.amount)}</td>
                  </tr>
                ))}
                {credits.map((l) => (
                  <tr key={l.id} style={{ cursor: 'default' }}>
                    <td className="muted">CR</td>
                    <td colSpan={3}>{l.description}</td>
                    <td style={{ textAlign: 'right' }}>{money(l.amount)}</td>
                  </tr>
                ))}
                <tr style={{ cursor: 'default' }}>
                  <td colSpan={4} style={{ textAlign: 'right', fontWeight: 700, borderBottom: 0 }}>
                    {units.length} trailer{units.length === 1 ? '' : 's'}{credits.length ? `, ${credits.length} credit${credits.length === 1 ? '' : 's'}` : ''} · Total
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 700, fontSize: 15, borderBottom: 0 }}>{money(ticketTotal(t))}</td>
                </tr>
              </tbody>
            </table>

            {t.notes && <p style={{ fontSize: 13, marginTop: 12 }}><b>Notes:</b> {t.notes}</p>}

            <dl className="kv" style={{ gridTemplateColumns: '120px 1fr', marginTop: 20, marginBottom: 0 }}>
              <dt>Prepared by</dt><dd>{t.prepared_by_name || '—'}</dd>
              <dt>Paid by</dt><dd>{t.paid_by_name || '—'}</dd>
            </dl>
          </div>
        )}
      </div>
    </div>
  )
}
