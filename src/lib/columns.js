// Inventory grid columns — a distinct default set per status view (Jason,
// Sept 2026), user-adjustable and remembered per browser.
//
// Column keys map to renderers in Inventory.jsx. Defaults are the business
// ruling; the user's own picks live in localStorage under one key per view.

export const COLUMNS = {
  bwt:            { label: 'BWT', sort: 'id' },
  unit_number:    { label: 'Unit #', sort: 'unit_number' },
  vin:            { label: 'VIN', sort: 'vin' },
  type:           { label: 'Type' },
  commodity:      { label: 'Commodity', sort: 'commodity_code' },
  make:           { label: 'Make' },
  model_year:     { label: 'Year', sort: 'model_year' },
  source:         { label: 'Bought from' },
  location:       { label: 'Location', sort: 'physical_location' },
  status:         { label: 'Status', sort: 'status' },
  purchase_date:  { label: 'Purchase date', sort: 'purchase_date' },
  purchase_price: { label: 'Purchase $' },
  ready_date:     { label: 'Ready date', sort: 'ready_date' },
  sold_to:        { label: 'Sold to' },
  sales_order:    { label: 'SO' },
  sale_date:      { label: 'Sale date', sort: 'sold_date' },
  title:          { label: 'Title' },
  title_rec_date: { label: 'Title rec’d', sort: 'title_received_date' },
  dispatch:       { label: 'Dispatch' },
  dispatch_date:  { label: 'Dispatch date', sort: 'dispatch_date' },
  delivery_eta:   { label: 'Sched. delivery' },
  delivered_date: { label: 'Delivered', sort: 'completion_date' },
  pickup_date:    { label: 'Pickup date', sort: 'pickup_date' },
  note:           { label: 'Note' },
  delivered_age:  { label: 'Days since delivered', sort: 'completion_date' },
  docs:           { label: 'Invoice docs' },
  invoice:        { label: 'Invoice' },
  purchase_ticket: { label: 'Purchase ticket' },
  profit:         { label: 'Profit' },
}

// View key → default column list. Keys match the status short names used
// by the rail plus the Inventory quick views.
export const DEFAULT_COLUMNS = {
  // Kat (Dec 8): VIN on the list so an upload can be checked without opening
  // each trailer. Anthony (Dec 9): who it was bought from must show, so
  // "Bought from" is back beside it.
  'Purchased Not Ready':            ['bwt', 'unit_number', 'vin', 'type', 'source', 'location', 'purchase_date', 'status'],
  'Ready — Sales Required':         ['bwt', 'unit_number', 'vin', 'type', 'source', 'location', 'ready_date', 'status'],
  'Sold — Dispatch Required':       ['bwt', 'unit_number', 'type', 'location', 'sold_to', 'sales_order', 'sale_date', 'title', 'note', 'status'],
  'Dispatched — Delivery Required': ['bwt', 'unit_number', 'type', 'location', 'sold_to', 'dispatch', 'dispatch_date', 'pickup_date', 'delivery_eta', 'note', 'status'],
  'Delivered — Invoice Required':   ['bwt', 'unit_number', 'type', 'sold_to', 'sales_order', 'delivered_date', 'delivered_age', 'docs', 'profit', 'status'],
  'Invoiced — Closed':              ['bwt', 'unit_number', 'type', 'sold_to', 'sales_order', 'invoice', 'delivered_date', 'profit', 'status'],
  'State Unknown':                  ['bwt', 'unit_number', 'type', 'source', 'location', 'status'],
  // quick views (mixed statuses)
  active:    ['bwt', 'unit_number', 'type', 'source', 'location', 'status', 'sold_to', 'sales_order'],
  attention: ['bwt', 'unit_number', 'type', 'source', 'location', 'status'],
  closed:    ['bwt', 'unit_number', 'type', 'sold_to', 'sales_order', 'invoice', 'status'],
  all:       ['bwt', 'unit_number', 'type', 'source', 'location', 'status', 'sold_to', 'sales_order'],
  // right after a spreadsheet upload: Kat's five things to check, plus who it was bought from
  upload:    ['unit_number', 'vin', 'type', 'location', 'purchase_price', 'source', 'status'],
}

// Columns added to a view's defaults after people had already saved their own
// picks. Each is slipped into a saved list once, then the person's choice
// (including taking it back off) is respected.
const ADDED = [
  { id: 'source-dec9', key: 'source', after: 'type', views: ['Purchased Not Ready', 'Ready — Sales Required'] },
  { id: 'profit-dec9', key: 'profit', after: 'delivered_date', views: ['Delivered — Invoice Required', 'Invoiced — Closed'] },
]
function withAdded(view, arr) {
  let out = arr, changed = false
  for (const a of ADDED) {
    if (!a.views.includes(view)) continue
    const flag = `mrc.columns.added.${a.id}.${view}`
    try {
      if (localStorage.getItem(flag)) continue
      localStorage.setItem(flag, '1')
    } catch { continue }
    if (out.includes(a.key)) continue
    const at = out.indexOf(a.after)
    out = at >= 0 ? [...out.slice(0, at + 1), a.key, ...out.slice(at + 1)] : [...out, a.key]
    changed = true
  }
  if (changed) saveColumns(view, out)
  return out
}

const KEY = (view) => `mrc.columns.${view}`

export function loadColumns(view) {
  try {
    const raw = localStorage.getItem(KEY(view))
    if (raw) {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr) && arr.every((k) => COLUMNS[k])) return withAdded(view, arr)
    }
  } catch { /* storage unavailable */ }
  return DEFAULT_COLUMNS[view] || DEFAULT_COLUMNS.all
}

export function saveColumns(view, cols) {
  try { localStorage.setItem(KEY(view), JSON.stringify(cols)) } catch { /* ignore */ }
}

export function resetColumns(view) {
  try { localStorage.removeItem(KEY(view)) } catch { /* ignore */ }
  return DEFAULT_COLUMNS[view] || DEFAULT_COLUMNS.all
}
