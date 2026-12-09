/**
 * Profit math (src/lib/margin.js) and the purchase-ticket / document helpers.
 * Run: ~/.local/node/bin/node scripts/test-margin.mjs
 */
import { unitMargin, splitEvenly, money } from '../src/lib/margin.js'
import { guessKind, mimeFor, safeName, fileSize } from '../src/lib/files.js'

let pass = 0, fail = 0
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) pass++; else { fail++; console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`) }
}

// Kat's sample packet, unit 998233: bought $400, invoiced $1,950, Ferguson
// freight $374.50. ROM's sheet: gross profit $1,550, after expenses $1,175.50.
const sample = {
  purchase_price: 400, invoice: { id: 1 }, invoice_lines: [{ amount: 1950 }],
  expenses: [{ amount: 374.5 }], sales_order: { price: 1950, price_unit: 'flat' },
}
const m = unitMargin(sample)
eq('sample sale', m.sale, 1950)
eq('sample gross', m.gross, 1550)
eq('sample net', m.net, 1175.5)
eq('sample basis', m.saleBasis, 'invoiced')
eq('sample pct', Math.round(m.pct * 1000), 603)

// Ferguson's bill: 3 trailers x $350 + $73.50 fuel = $1,123.50, split evenly.
eq('ferguson split', splitEvenly(1123.5, 3), [374.5, 374.5, 374.5])
eq('odd cents add back up', splitEvenly(100, 3), [33.34, 33.33, 33.33])
eq('odd cents total', Math.round(splitEvenly(100, 3).reduce((a, b) => a + b, 0) * 100), 10000)
eq('one trailer', splitEvenly(250.75, 1), [250.75])
eq('no trailers', splitEvenly(10, 0), [])
for (let i = 0; i < 2000; i++) {
  const total = Math.round(Math.random() * 500000) / 100, n = 1 + Math.floor(Math.random() * 40)
  const parts = splitEvenly(total, n)
  const back = Math.round(parts.reduce((a, b) => a + Math.round(b * 100), 0))
  if (back !== Math.round(total * 100) || parts.length !== n) { eq(`random split ${total}/${n}`, back, Math.round(total * 100)); break }
}
pass++

// Not invoiced: an estimate from the sales order.
const est = unitMargin({ purchase_price: 500, sales_order: { price: 351, price_unit: 'per_gt' }, confirmed_net: 14000, expenses: [] })
eq('estimate sale (14,000 lb at $351/GT)', est.sale, 2193.75)
eq('estimate basis', est.saleBasis, 'estimate')
eq('estimate net', est.net, 1693.75)

// Invoiced in ROM (no line items): falls back to the sales order estimate.
eq('legacy invoice falls back', unitMargin({ purchase_price: 100, invoice: { id: 9 }, invoice_lines: [], sales_order: { price: 900, price_unit: 'flat' } }).saleBasis, 'estimate')

// Invoice lines include the trailer's deductions.
eq('lines with deductions', unitMargin({ purchase_price: 400, invoice: { id: 2 }, invoice_lines: [{ amount: 2193.75 }, { amount: -143.75 }] }).net, 1650)

// Things that can't be worked out say why.
eq('not sold', unitMargin({ purchase_price: 400 }).missing, 'not sold yet')
eq('not sold net', unitMargin({ purchase_price: 400 }).net, null)
eq('no weight', unitMargin({ purchase_price: 400, sales_order: { price: 351, price_unit: 'per_gt' }, net_wt: 1 }).missing, 'no scale weight yet')
eq('no price', unitMargin({ sales_order: { price: 900, price_unit: 'flat' } }).missing, 'no purchase price')
eq('zero purchase price counts', unitMargin({ purchase_price: 0, sales_order: { price: 900, price_unit: 'flat' } }).net, 900)

// A loss is a negative number, not hidden.
eq('loss', unitMargin({ purchase_price: 50, sales_order: { price: 250, price_unit: 'flat' }, expenses: [{ amount: 300 }] }).net, -100)
eq('money', [money(1175.5), money(-100), money(null), money(0)], ['$1,175.50', '−$100.00', '—', '$0.00'])

// Document helpers.
eq('outlook msg', [guessKind('RE: Unit 998233 release.msg'), mimeFor({ name: 'x.msg', type: '' })], ['email', 'application/vnd.ms-outlook'])
eq('eml', mimeFor({ name: 'x.EML', type: '' }), 'message/rfc822')
eq('scale ticket', guessKind('Omni scale ticket 8-28.pdf'), 'scale_ticket')
eq('release', guessKind('Equipment Release Authorization.pdf'), 'release')
eq('hauler', guessKind('Ferguson freight 1560663.pdf'), 'hauler_invoice')
eq('title', guessKind('title-998233.jpg', 'image/jpeg'), 'title')
eq('photo', guessKind('IMG_2041.jpg', 'image/jpeg'), 'photo')
eq('other', guessKind('scan0001.pdf', 'application/pdf'), 'other')
eq('safe name', safeName('RE: Unit #998233 — release (signed).pdf'), 'RE_Unit_998233_release_signed_.pdf')
eq('size', [fileSize(900), fileSize(20480), fileSize(3 * 1048576)], ['900 B', '20 KB', '3.0 MB'])

console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
