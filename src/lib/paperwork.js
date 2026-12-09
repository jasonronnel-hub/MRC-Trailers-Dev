// Data access for the paper trail around a trailer: its documents, what it
// cost beyond the purchase price, and the purchase ticket it was bought on.
// (Anthony, Dec 9: one place that shows the complete picture of a deal.)
import { supabase } from './supabase'
import { GATE_FIELD, mimeFor, safeName, MAX_FILE_BYTES } from './files'

const BUCKET = 'unit-docs'

// ---- documents --------------------------------------------------------------

const DOC_COLS = 'id, storage_path, file_name, mime_type, size_bytes, kind, note, created_at, links:document_units ( unit_id )'

// Every document attached to one trailer, newest first.
export async function fetchUnitDocuments(unitId) {
  const { data, error } = await supabase.from('document_units')
    .select(`linked_at, document:documents ( ${DOC_COLS} )`)
    .eq('unit_id', unitId)
  if (error) throw error
  return data.map((r) => r.document).filter(Boolean)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
}

// Store one file and attach it to an EXPLICIT list of trailers. A document
// that is one of the three the invoice step asks for (release, scale ticket,
// hauler invoice) also marks that one received on each trailer.
export async function uploadDocument(file, unitIds, kind) {
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is over 25 MB. Scan it at a lower quality or split it.`)
  if (!file.size) throw new Error(`${file.name} is empty.`)
  const path = `${crypto.randomUUID()}/${safeName(file.name)}`
  const mime = mimeFor(file)
  const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: mime, upsert: false })
  if (up.error) throw new Error(`${file.name}: ${up.error.message}`)
  const { data, error } = await supabase.from('documents')
    .insert({ storage_path: path, file_name: file.name, mime_type: mime, size_bytes: file.size, kind })
    .select('id').single()
  if (error) {
    await supabase.storage.from(BUCKET).remove([path]).catch(() => {})   // don't leave a file nothing points to
    throw error
  }
  await linkDocument(data.id, unitIds, kind)
  return data.id
}

export async function linkDocument(documentId, unitIds, kind = null) {
  if (!unitIds.length) return
  const { error } = await supabase.from('document_units')
    .upsert(unitIds.map((unit_id) => ({ document_id: documentId, unit_id })), { onConflict: 'document_id,unit_id', ignoreDuplicates: true })
  if (error) throw error
  if (kind) await markGateReceived(kind, unitIds)
}

export async function setDocumentKind(documentId, kind, unitIds = []) {
  const { error } = await supabase.from('documents').update({ kind }).eq('id', documentId)
  if (error) throw error
  await markGateReceived(kind, unitIds)
}

// Having the file IS having the document: tick it off for the invoice step.
// Returns the units column it set, or null.
async function markGateReceived(kind, unitIds) {
  const field = GATE_FIELD[kind]
  if (!field || !unitIds.length) return null
  const { error } = await supabase.from('units').update({ [field]: 'received' }).in('id', unitIds).or(`${field}.is.null,${field}.neq.received`)
  if (error) throw error
  return field
}

// Take a document off ONE trailer. When that was the last trailer it was
// attached to, the file itself is deleted.
export async function detachDocument(doc, unitId) {
  const { error } = await supabase.from('document_units').delete().eq('document_id', doc.id).eq('unit_id', unitId)
  if (error) throw error
  const { count, error: ce } = await supabase.from('document_units').select('unit_id', { count: 'exact', head: true }).eq('document_id', doc.id)
  if (ce) throw ce
  if (count === 0) {
    const { error: de } = await supabase.from('documents').delete().eq('id', doc.id)
    if (de) throw de
    await supabase.storage.from(BUCKET).remove([doc.storage_path])
  }
}

// A link that works for five minutes. Emails and other files a browser can't
// show are downloaded under their real name.
export async function documentUrl(doc, { download = false } = {}) {
  const { data, error } = await supabase.storage.from(BUCKET)
    .createSignedUrl(doc.storage_path, 300, download ? { download: doc.file_name } : undefined)
  if (error) throw error
  return data.signedUrl
}

export const opensInBrowser = (doc) => /^(application\/pdf|image\/|text\/plain)/.test(doc.mime_type || '')

// The other trailers a document probably also covers: the ones on the same
// dispatch, sales order, invoice or purchase ticket. Returns groups with ids.
export async function fetchDocumentCompanions(unit) {
  const groups = [
    unit.dispatch && { key: 'dispatch_id', id: unit.dispatch.id, label: `dispatch ${unit.dispatch.dispatch_number}` },
    unit.sales_order && { key: 'sales_order_id', id: unit.sales_order.id, label: `sales order ${unit.sales_order.order_number}` },
    unit.invoice && { key: 'invoice_id', id: unit.invoice.id, label: `invoice ${unit.invoice.invoice_number}` },
    unit.purchase_ticket && { key: 'purchase_ticket_id', id: unit.purchase_ticket.id, label: `purchase ticket ${unit.purchase_ticket.ticket_number}` },
  ].filter(Boolean)
  const out = []
  for (const g of groups) {
    const { data, error } = await supabase.from('units').select('id').eq(g.key, g.id).eq('voided', false).limit(1000)
    if (error) throw error
    if (data.length > 1) out.push({ ...g, unitIds: data.map((u) => u.id) })
  }
  return out
}

// ---- expenses ---------------------------------------------------------------

export const EXPENSE_TYPES = [['freight', 'Freight / hauling'], ['storage', 'Storage'], ['repair', 'Repair'], ['title', 'Title fee'], ['other', 'Other']]
export const expenseLabel = (t) => EXPENSE_TYPES.find(([k]) => k === t)?.[1] || 'Other'

export async function fetchUnitExpenses(unitId) {
  const { data, error } = await supabase.from('unit_expenses')
    .select('id, expense_type, vendor_name, amount, bill_ref, bill_date, note, created_at, vendor:parties ( id, name )')
    .eq('unit_id', unitId).order('id')
  if (error) throw error
  return data
}

// rows: [{ unit_id, expense_type, vendor_party_id, vendor_name, amount, bill_ref, bill_date, note }]
export async function addExpenses(rows) {
  if (!rows.length) return
  const { error } = await supabase.from('unit_expenses').insert(rows)
  if (error) throw error
}

export async function deleteExpense(id) {
  const { error } = await supabase.from('unit_expenses').delete().eq('id', id)
  if (error) throw error
}

// Ids of every trailer on a dispatch, for splitting one hauler bill across them.
export async function fetchDispatchUnitIds(dispatchId) {
  const { data, error } = await supabase.from('units').select('id, unit_number, legacy_bwt_id').eq('dispatch_id', dispatchId).eq('voided', false).order('id').limit(1000)
  if (error) throw error
  return data
}

// ---- purchase tickets -------------------------------------------------------

const TICKET_COLS = `
  id, ticket_number, purchase_date, terms, payment_due, reference, notes,
  prepared_by_name, paid_date, paid_method, paid_ref, paid_by_name, voided, created_at,
  supplier:parties ( id, name, billing_address, city, state, zip )`

export async function fetchPurchaseTickets() {
  const { data, error } = await supabase.from('purchase_tickets')
    .select(`${TICKET_COLS}, lines:purchase_ticket_lines ( kind, amount )`)
    .eq('voided', false).order('id', { ascending: false }).limit(500)
  if (error) throw error
  return data
}

export async function fetchPurchaseTicket(id) {
  const { data, error } = await supabase.from('purchase_tickets')
    .select(`${TICKET_COLS}, lines:purchase_ticket_lines ( id, kind, description, amount, sort,
      unit:units ( id, legacy_bwt_id, unit_number, vin, commodity_code, physical_location, equipment_type:equipment_types ( name ) ) )`)
    .eq('id', id).single()
  if (error) throw error
  data.lines.sort((a, b) => a.sort - b.sort)
  return data
}

export const ticketTotal = (t) => Math.round((t.lines || []).reduce((s, l) => s + Number(l.amount || 0), 0) * 100) / 100

const nextTicketNumber = (rows) => {
  const max = rows.reduce((m, r) => { const n = /^PT-(\d+)$/.exec(r.ticket_number || ''); return n && Number(n[1]) > m ? Number(n[1]) : m }, 1000)
  return `PT-${max + 1}`
}

// Create a ticket for an EXPLICIT list of trailers.
//   ticket:  { supplier_party_id, purchase_date, terms, payment_due, reference, notes, prepared_by_name }
//   units:   [{ id, amount, description, priceChanged }]
//   credits: [{ description, amount }]   — amount typed positive, stored negative
export async function createPurchaseTicket({ ticket, units, credits = [] }) {
  // Numbered from the database at save time, like invoices.
  const { data: latest, error: le } = await supabase.from('purchase_tickets').select('ticket_number').order('id', { ascending: false }).limit(50)
  if (le) throw le
  const { data: made, error } = await supabase.from('purchase_tickets')
    .insert({ ...ticket, ticket_number: nextTicketNumber(latest) }).select('id, ticket_number').single()
  if (error) throw error
  try {
    let sort = 0
    const lines = [
      ...units.map((u) => ({ ticket_id: made.id, unit_id: u.id, kind: 'unit', description: u.description, amount: Number(u.amount), sort: sort++ })),
      ...credits.map((c) => ({ ticket_id: made.id, unit_id: null, kind: 'credit', description: c.description.trim(), amount: -Math.abs(Number(c.amount)), sort: sort++ })),
    ]
    const li = await supabase.from('purchase_ticket_lines').insert(lines)
    if (li.error) throw li.error
    const up = await supabase.from('units').update({ purchase_ticket_id: made.id }).in('id', units.map((u) => u.id))
    if (up.error) throw up.error
    // A price typed on the ticket becomes the trailer's purchase price.
    for (const u of units.filter((x) => x.priceChanged)) {
      const pr = await supabase.from('units').update({ purchase_price: Number(u.amount) }).eq('id', u.id)
      if (pr.error) throw pr.error
    }
  } catch (e) {
    // Half a ticket is worse than none: take it back out and report.
    await supabase.from('purchase_tickets').delete().eq('id', made.id)
    throw e
  }
  return made
}

export async function markTicketPaid(id, { paid_date, paid_method, paid_ref, paid_by_name }) {
  const { error } = await supabase.from('purchase_tickets')
    .update({ paid_date, paid_method: paid_method || null, paid_ref: paid_ref || null, paid_by_name: paid_by_name || null }).eq('id', id)
  if (error) throw error
}

export async function unmarkTicketPaid(id) {
  const { error } = await supabase.from('purchase_tickets')
    .update({ paid_date: null, paid_method: null, paid_ref: null, paid_by_name: null }).eq('id', id)
  if (error) throw error
}

// "Net 30 Days" → 30 days after the purchase date; COD and anything without
// a number → the purchase date itself.
export function dueDateFor(terms, purchaseDate) {
  if (!purchaseDate) return ''
  const m = /(\d+)\s*day/i.exec(terms || '') || /net\s*(\d+)/i.exec(terms || '')
  const d = new Date(purchaseDate + 'T00:00:00')
  if (m) d.setDate(d.getDate() + Number(m[1]))
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
