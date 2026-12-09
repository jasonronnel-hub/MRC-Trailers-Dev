// What a trailer made. Pure math, no database client, so it can be tested.
//
// The shape follows ROM's "Brokerage Weight Ticket Detail Report", the sheet
// Steve reads: purchase, sale, gross profit, an expense list, then profit
// after expenses.
//
//   sale     — what the invoice says for this trailer when it has been
//              invoiced with line items; otherwise an ESTIMATE from the sales
//              order price (and scale weight, when sold by weight).
//   cost     — the purchase price.
//   expenses — everything in unit_expenses (hauling, mostly).
import { suggestedUnitAmount, unitDeductions } from './pricing.js'

const cents = (n) => Math.round(Number(n) * 100) / 100
const sum = (rows) => cents((rows || []).reduce((t, r) => t + Number(r.amount || 0), 0))

export function unitMargin(u, buyer = null) {
  const cost = u.purchase_price != null ? cents(u.purchase_price) : null
  const expenses = sum(u.expenses)

  let sale = null, saleBasis = null
  if (u.invoice && u.invoice_lines?.length) { sale = sum(u.invoice_lines); saleBasis = 'invoiced' }
  else {
    const est = suggestedUnitAmount(u, unitDeductions(u, buyer).rows)
    if (est != null) { sale = cents(est); saleBasis = 'estimate' }
  }

  const gross = sale != null && cost != null ? cents(sale - cost) : null
  const net = gross != null ? cents(gross - expenses) : null
  return {
    cost, sale, saleBasis, expenses, gross, net,
    pct: net != null && sale ? net / sale : null,
    // Why there is no number yet, in the order someone would fix it.
    missing: cost == null ? 'no purchase price' : sale == null ? (u.sales_order ? 'no scale weight yet' : 'not sold yet') : null,
  }
}

// Split one bill across several trailers in whole cents. The odd cents go to
// the first trailers so the parts always add back up to the bill.
export function splitEvenly(total, n) {
  if (!n) return []
  const c = Math.round(Number(total) * 100)
  const base = Math.trunc(c / n), extra = c - base * n
  return Array.from({ length: n }, (_, i) => (base + (i < Math.abs(extra) ? Math.sign(extra) : 0)) / 100)
}

export const money = (n, { sign = false } = {}) => {
  if (n == null) return '—'
  const v = Number(n)
  const s = Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return (v < 0 ? '−' : sign && v > 0 ? '+' : '') + '$' + s
}
