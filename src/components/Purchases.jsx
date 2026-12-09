import { useEffect, useMemo, useState } from 'react'
import PurchaseTicketView from './PurchaseTicketView'
import { money } from '../lib/margin'
import { fetchPurchaseTickets, ticketTotal } from '../lib/paperwork'

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

// Every purchase ticket, unpaid first: the list to pay from. A ticket is made
// from Inventory (select the trailers, or straight after a spreadsheet upload).
export default function Purchases({ role }) {
  const [tickets, setTickets] = useState(null)
  const [err, setErr] = useState('')
  const [show, setShow] = useState('unpaid')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(null)

  const load = () => fetchPurchaseTickets().then(setTickets).catch((e) => { setErr(e.message); setTickets([]) })
  useEffect(() => { load() }, [])

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (tickets || [])
      .filter((t) => show === 'all' || (show === 'paid' ? !!t.paid_date : !t.paid_date))
      .filter((t) => !needle || `${t.ticket_number} ${t.supplier?.name || ''} ${t.reference || ''}`.toLowerCase().includes(needle))
  }, [tickets, show, q])
  const unpaid = (tickets || []).filter((t) => !t.paid_date)
  const owed = unpaid.reduce((s, t) => s + ticketTotal(t), 0)

  return (
    <div>
      <div className="pagehead">
        <h2>Purchase Tickets</h2>
        <span className="sub">
          {tickets == null ? 'loading…' : unpaid.length ? `${unpaid.length} not paid · ${money(owed)} to pay` : 'nothing waiting to be paid'}
        </span>
      </div>
      {err && <div className="auth-err">{err}</div>}
      <div className="filters">
        {[['unpaid', 'Not paid'], ['paid', 'Paid'], ['all', 'All']].map(([k, label]) => (
          <span key={k} className={'chip' + (show === k ? ' on' : '')} onClick={() => setShow(k)}>{label}</span>
        ))}
        <span style={{ width: 10 }} />
        <input className="search" placeholder="Search ticket #, supplier, reference…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {rows.length ? (
        <div className="tablewrap">
          <table>
            <thead>
              <tr><th>Ticket</th><th>Bought from</th><th>Purchase date</th><th>Trailers</th><th style={{ textAlign: 'right' }}>Total</th><th>Payment due</th><th>Paid</th></tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const late = !t.paid_date && t.payment_due && t.payment_due < today()
                return (
                  <tr key={t.id} onClick={() => setOpen(t.id)}>
                    <td style={{ whiteSpace: 'nowrap' }}><span className="ticket">{t.ticket_number}</span></td>
                    <td>{t.supplier?.name || '—'}{t.reference && <span className="muted mono"> · {t.reference}</span>}</td>
                    <td className="mono muted" style={{ whiteSpace: 'nowrap' }}>{t.purchase_date}</td>
                    <td>{t.lines.filter((l) => l.kind === 'unit').length}</td>
                    <td style={{ textAlign: 'right' }}><b>{money(ticketTotal(t))}</b></td>
                    <td className="mono" style={{ color: late ? 'var(--error)' : 'var(--ink-soft)' }}>{t.payment_due || '—'}{late && ' · late'}</td>
                    <td>{t.paid_date ? <span className="mono muted">{t.paid_date}{t.paid_method ? ` · ${t.paid_method}` : ''}</span> : <span className="tag" style={{ color: 'var(--copper-deep)', borderColor: 'var(--copper)' }}>not paid</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty">
          {tickets == null ? 'Loading…' : tickets.length === 0
            ? <>No purchase tickets yet. In <b>Inventory</b>, tick the trailers from one purchase and choose <b>Purchase ticket</b>.</>
            : <>Nothing here. Try <b>All</b>.</>}
        </div>
      )}

      {open && <PurchaseTicketView ticketId={open} role={role} close={() => setOpen(null)} onChanged={load} />}
    </div>
  )
}
