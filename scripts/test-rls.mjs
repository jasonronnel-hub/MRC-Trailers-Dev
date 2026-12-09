/**
 * RLS verification (Build Spec §7.3): proves party_banking is invisible to
 * non-accounting roles, division-read works, and the attach-to-SO status
 * trigger fires and logs.
 *
 * Run against the DEV project only:  npm run test:rls
 * Needs .env with VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
 *
 * Creates throwaway rls-test-* users and rows, and deletes them at the end.
 */
import { createClient } from '@supabase/supabase-js'

try { process.loadEnvFile('.env') } catch { /* env may already be set */ }

const URL = process.env.VITE_SUPABASE_URL
const ANON = process.env.VITE_SUPABASE_ANON_KEY
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!URL || !ANON || !SERVICE) {
  console.error('Missing env — need VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY in .env')
  process.exit(1)
}

const admin = createClient(URL, SERVICE, { auth: { persistSession: false } })
const PASSWORD = 'rls-test-' + Math.random().toString(36).slice(2) + 'A1!'
const ROLES = ['admin', 'sales', 'logistics', 'accounting', 'office', 'readonly', null] // null = authenticated but roleless

let pass = 0, fail = 0
const check = (ok, label) => {
  console.log(`  ${ok ? '✅' : '❌'} ${label}`)
  ok ? pass++ : fail++
}

const users = []        // { role, id, email }
let partyId, soId, unitId

async function setup() {
  console.log('Setting up test users and data…')
  for (const role of ROLES) {
    const email = `rls-test-${role ?? 'norole'}@mrc-test.invalid`
    const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
    if (error) throw new Error(`createUser ${email}: ${error.message}`)
    users.push({ role, id: data.user.id, email })
    if (role) {
      const { error: e2 } = await admin.from('user_roles').insert({ user_id: data.user.id, role })
      if (e2) throw new Error(`user_roles ${role}: ${e2.message}`)
    }
  }

  const { data: party, error: pe } = await admin.from('parties')
    .insert({ name: 'RLS Test Buyer (delete me)' }).select().single()
  if (pe) throw new Error('seed party: ' + pe.message)
  partyId = party.id

  const { error: be } = await admin.from('party_banking')
    .insert({ party_id: partyId, wire_details: { bank: 'Test Bank', account: '000111222' }, federal_id: '12-3456789' })
  if (be) throw new Error('seed banking: ' + be.message)

  const { data: so, error: se } = await admin.from('sales_orders')
    .insert({ order_number: 'SO-RLS-TEST', buyer_party_id: partyId, price: 0.05, price_unit: 'per_lb' })
    .select().single()
  if (se) throw new Error('seed SO: ' + se.message)
  soId = so.id

  const { data: unit, error: ue } = await admin.from('units')
    .insert({ unit_number: 'RLS-TEST-1' }).select().single()
  if (ue) throw new Error('seed unit: ' + ue.message)
  unitId = unit.id
}

async function signedInClient(email) {
  const c = createClient(URL, ANON, { auth: { persistSession: false } })
  // The suite performs ~20 sign-ins per run; back off and retry when
  // Supabase Auth rate-limits instead of failing the whole run.
  for (let attempt = 0; ; attempt++) {
    const { error } = await c.auth.signInWithPassword({ email, password: PASSWORD })
    if (!error) return c
    if (/rate limit/i.test(error.message) && attempt < 5) {
      console.log(`  … auth rate-limited, waiting 25s (retry ${attempt + 1}/5)`)
      await new Promise((r) => setTimeout(r, 25000))
      continue
    }
    throw new Error(`sign-in ${email}: ${error.message}`)
  }
}

async function testBankingVisibility() {
  console.log('\nparty_banking visibility (§3: deny by default, accounting/admin only):')
  for (const u of users) {
    const c = await signedInClient(u.email)
    const { data, error } = await c.from('party_banking').select('*')
    const visible = !error && (data?.length ?? 0) > 0
    const shouldSee = u.role === 'accounting' || u.role === 'admin'
    check(visible === shouldSee,
      `${(u.role ?? 'no-role').padEnd(10)} ${shouldSee ? 'CAN see banking' : 'sees NOTHING'} (rows: ${data?.length ?? 0}${error ? ', err: ' + error.message : ''})`)

    // write attempt: only accounting/admin may update
    const { data: upd } = await c.from('party_banking')
      .update({ federal_id: 'HACKED-' + (u.role ?? 'norole') }).eq('party_id', partyId).select()
    const wrote = (upd?.length ?? 0) > 0
    check(wrote === shouldSee, `${(u.role ?? 'no-role').padEnd(10)} update ${shouldSee ? 'allowed' : 'blocked'}`)
    await c.auth.signOut()
  }

  // anon (never signed in) must see nothing
  const anonClient = createClient(URL, ANON, { auth: { persistSession: false } })
  const { data: anonData } = await anonClient.from('party_banking').select('*')
  check((anonData?.length ?? 0) === 0, 'anon (signed out) sees NOTHING')
}

async function testDivisionRead() {
  console.log('\nDivision read (roled users see parties/units; roleless see nothing):')
  const sales = await signedInClient('rls-test-sales@mrc-test.invalid')
  const { data: p } = await sales.from('parties').select('id').eq('id', partyId)
  check((p?.length ?? 0) === 1, 'sales can read parties')
  const { data: un } = await sales.from('units').select('id').eq('id', unitId)
  check((un?.length ?? 0) === 1, 'sales can read units')
  await sales.auth.signOut()

  const norole = await signedInClient('rls-test-norole@mrc-test.invalid')
  const { data: p2 } = await norole.from('parties').select('id')
  check((p2?.length ?? 0) === 0, 'authenticated-but-roleless user sees no parties')
  await norole.auth.signOut()
}

async function testStatusAutomation() {
  console.log('\nStatus automation (attach to SO → Sold — Dispatch Required + log):')
  const sales = await signedInClient('rls-test-sales@mrc-test.invalid')
  const { data: upd, error } = await sales.from('units')
    .update({ sales_order_id: soId }).eq('id', unitId).select('status_id, sold_to_party_id').single()
  check(!error, `sales can attach unit to SO${error ? ' (err: ' + error.message + ')' : ''}`)
  if (!error) {
    check(upd.sold_to_party_id === partyId, 'sold_to_party_id auto-filled from SO buyer')
    const { data: st } = await sales.from('unit_statuses').select('name').eq('id', upd.status_id).single()
    check(st?.name === 'Sold — Dispatch Required', `status flipped to "${st?.name}"`)
    const { data: log } = await sales.from('status_log').select('*').eq('unit_id', unitId).order('id', { ascending: false })
    check((log?.length ?? 0) >= 2 && log[0].context?.includes('SO-RLS-TEST'),
      `status_log written with context "${log?.[0]?.context}"`)
  }
  await sales.auth.signOut()
}

async function testDispatchPolicies() {
  console.log('\nDispatch (business-continuity coverage: office/sales/logistics/admin write; accounting/readonly cannot):')
  const logistics = await signedInClient('rls-test-logistics@mrc-test.invalid')
  const { data: d, error } = await logistics.from('dispatches')
    .insert({ dispatch_number: 'D-RLS-TEST', hauler_party_id: partyId }).select().single()
  check(!error, `logistics can create a dispatch${error ? ' (err: ' + error.message + ')' : ''}`)
  await logistics.auth.signOut()

  // Kim being out sick shouldn't stop dispatch — sales and office cover.
  const sales = await signedInClient('rls-test-sales@mrc-test.invalid')
  const { data: d2, error: se } = await sales.from('dispatches')
    .insert({ dispatch_number: 'D-RLS-SALES', hauler_party_id: partyId }).select().single()
  check(!se, `sales CAN create a dispatch (backup coverage)${se ? ' (err: ' + se.message + ')' : ''}`)
  const { data: read } = await sales.from('dispatches').select('id').eq('dispatch_number', 'D-RLS-TEST')
  check((read?.length ?? 0) === 1, 'sales can read dispatches (division read)')
  await sales.auth.signOut()

  const office = await signedInClient('rls-test-office@mrc-test.invalid')
  const { data: d3, error: oe } = await office.from('dispatches')
    .insert({ dispatch_number: 'D-RLS-OFFICE', hauler_party_id: partyId }).select().single()
  check(!oe, `office CAN create a dispatch (backup coverage)${oe ? ' (err: ' + oe.message + ')' : ''}`)
  await office.auth.signOut()

  const acct = await signedInClient('rls-test-accounting@mrc-test.invalid')
  const { error: ae } = await acct.from('dispatches')
    .insert({ dispatch_number: 'D-RLS-ACCT-NOPE', hauler_party_id: partyId })
  check(!!ae, 'accounting still CANNOT create a dispatch')
  await acct.auth.signOut()

  for (const row of [d, d2, d3]) if (row?.id) await admin.from('dispatches').delete().eq('id', row.id)
}

async function testInvoicePolicies() {
  console.log('\nInvoices (Spec §3: accounting/admin write; sales cannot; paid state guarded):')
  const acct = await signedInClient('rls-test-accounting@mrc-test.invalid')
  const { data: v, error } = await acct.from('invoices')
    .insert({ invoice_number: 'INV-RLS-TEST', buyer_party_id: partyId, amount: 100, open: true }).select().single()
  check(!error, `accounting can create an invoice${error ? ' (err: ' + error.message + ')' : ''}`)
  // Kathryn uploads the purchase spreadsheets (Jason, Dec 8).
  const { data: nu, error: nue } = await acct.from('units').insert({ unit_number: 'RLS-ACCT-UNIT' }).select('id').single()
  check(!nue, `accounting can add units${nue ? ' (err: ' + nue.message + ')' : ''}`)
  if (nu?.id) {
    await admin.from('status_log').delete().eq('unit_id', nu.id)
    await admin.from('units').delete().eq('id', nu.id)
  }
  await acct.auth.signOut()
  const ro = await signedInClient('rls-test-readonly@mrc-test.invalid')
  const { error: roe } = await ro.from('units').insert({ unit_number: 'RLS-RO-UNIT' })
  check(!!roe, 'readonly CANNOT add units')
  await ro.auth.signOut()

  const sales = await signedInClient('rls-test-sales@mrc-test.invalid')
  const { error: se } = await sales.from('invoices')
    .insert({ invoice_number: 'INV-RLS-NOPE', buyer_party_id: partyId })
  check(!!se, 'sales CANNOT create an invoice')
  const { data: upd } = await sales.from('invoices').update({ open: false }).eq('id', v?.id ?? -1).select()
  check((upd?.length ?? 0) === 0, 'sales CANNOT mark an invoice paid')
  const { data: disp } = await sales.from('invoices').update({ disputed: true }).eq('id', v?.id ?? -1).select()
  check((disp?.length ?? 0) === 0, 'sales CANNOT flag a dispute (Katherine/admin only)')
  const { data: read } = await sales.from('invoices').select('id').eq('invoice_number', 'INV-RLS-TEST')
  check((read?.length ?? 0) === 1, 'sales can read invoices (division read)')
  const { data: { user: salesU } } = await sales.auth.getUser()
  const { error: ne } = await sales.from('notes')
    .insert({ entity_type: 'invoice', entity_id: v?.id ?? -1, note_text: 'collection: left voicemail', author: salesU.id })
  check(!ne, `sales CAN log collection notes on an invoice${ne ? ' (err: ' + ne.message + ')' : ''}`)
  await sales.auth.signOut()
  if (v?.id) await admin.from('notes').delete().eq('entity_type', 'invoice').eq('entity_id', v.id)

  if (v?.id) await admin.from('invoices').delete().eq('id', v.id)
}

async function testStagingInvisibility() {
  console.log('\nStaging tables (raw ROM data — invisible to every app role):')
  await admin.from('staging_dealers').insert({ dealer_id: '-999999', company_name: 'RLS TEST ROW' })
  for (const roleName of ['admin', 'accounting', 'logistics']) {
    const c = await signedInClient(`rls-test-${roleName}@mrc-test.invalid`)
    const { data, error } = await c.from('staging_dealers').select('dealer_id').eq('dealer_id', '-999999')
    check((data?.length ?? 0) === 0, `${roleName.padEnd(10)} sees NO staging rows${error ? ' (blocked)' : ''}`)
    await c.auth.signOut()
  }
  await admin.from('staging_dealers').delete().eq('dealer_id', '-999999')
}

async function testNotesPolicies() {
  console.log('\nNotes (division writes own; readonly blocked; author-only edits):')
  const sales = await signedInClient('rls-test-sales@mrc-test.invalid')
  const { data: { user: salesUser } } = await sales.auth.getUser()
  const { data: note, error } = await sales.from('notes')
    .insert({ entity_type: 'unit', entity_id: unitId, note_text: 'rls test note', author: salesUser.id })
    .select().single()
  check(!error, `sales can add a note as themselves${error ? ' (err: ' + error.message + ')' : ''}`)
  const { error: forgeErr } = await sales.from('notes')
    .insert({ entity_type: 'unit', entity_id: unitId, note_text: 'forged', author: users.find((u) => u.role === 'admin').id })
  check(!!forgeErr, 'sales CANNOT forge a note as another author')
  await sales.auth.signOut()

  const ro = await signedInClient('rls-test-readonly@mrc-test.invalid')
  const { data: { user: roUser } } = await ro.auth.getUser()
  const { error: roErr } = await ro.from('notes')
    .insert({ entity_type: 'unit', entity_id: unitId, note_text: 'nope', author: roUser.id })
  check(!!roErr, 'readonly CANNOT add notes')
  const { data: roRead } = await ro.from('notes').select('id').eq('id', note?.id ?? -1)
  check((roRead?.length ?? 0) === 1, 'readonly can still read notes')

  const { data: roEdit } = await ro.from('notes').update({ voided: true }).eq('id', note?.id ?? -1).select()
  check((roEdit?.length ?? 0) === 0, 'readonly cannot void someone else’s note')
  await ro.auth.signOut()

  if (note?.id) await admin.from('notes').delete().eq('id', note.id)
}

// Documents, trailer expenses and purchase tickets (Dec 9).
const docPaths = []
const docIds = []
async function testPaperworkPolicies() {
  console.log('\nDocuments, expenses, purchase tickets')
  const client = async (role) => signedInClient(`rls-test-${role ?? 'norole'}@mrc-test.invalid`)
  const file = () => new Blob(['rls test file'], { type: 'text/plain' })

  // -- documents: editors add, accounting/admin remove, roleless sees nothing
  const lg = await client('logistics')
  const path = `rls-test/${Date.now()}-a.txt`
  const up = await lg.storage.from('unit-docs').upload(path, file())
  check(!up.error, 'logistics can upload a file')
  if (!up.error) docPaths.push(path)
  const { data: doc, error: de } = await lg.from('documents')
    .insert({ storage_path: path, file_name: 'a.txt', mime_type: 'text/plain', size_bytes: 13, kind: 'scale_ticket' }).select('id').single()
  check(!de && !!doc, 'logistics can record a document')
  if (doc) docIds.push(doc.id)
  const { error: le } = await lg.from('document_units').insert({ document_id: doc?.id, unit_id: unitId })
  check(!le, 'logistics can attach it to a trailer')
  const { data: lgDel } = await lg.from('documents').delete().eq('id', doc?.id ?? -1).select()
  check((lgDel?.length ?? 0) === 0, 'logistics CANNOT delete a document')
  const { data: lgUnlink } = await lg.from('document_units').delete().eq('document_id', doc?.id ?? -1).select()
  check((lgUnlink?.length ?? 0) === 0, 'logistics CANNOT detach a document')
  await lg.storage.from('unit-docs').remove([path])
  // Listed, not downloaded: a download can be answered from cache after the delete.
  const stored = async () => ((await admin.storage.from('unit-docs').list('rls-test', { limit: 1000 })).data || []).some((o) => 'rls-test/' + o.name === path)
  check(await stored(), 'logistics CANNOT delete the stored file')
  const { error: exErr } = await lg.from('unit_expenses').insert({ unit_id: unitId, amount: 374.5, expense_type: 'freight' })
  check(!exErr, 'logistics can add an expense')
  const { error: ptLg } = await lg.from('purchase_tickets').insert({ ticket_number: 'PT-RLS-NOPE', supplier_party_id: partyId })
  check(!!ptLg, 'logistics CANNOT create a purchase ticket')
  await lg.auth.signOut()

  const ro = await client('readonly')
  const roPath = `rls-test/${Date.now()}-ro.txt`
  const roUp = await ro.storage.from('unit-docs').upload(roPath, file())
  check(!!roUp.error, 'readonly CANNOT upload a file')
  if (!roUp.error) docPaths.push(roPath)
  const { error: roDoc } = await ro.from('documents').insert({ storage_path: roPath, file_name: 'ro.txt' })
  check(!!roDoc, 'readonly CANNOT record a document')
  const { data: roSee } = await ro.from('documents').select('id').eq('id', doc?.id ?? -1)
  check((roSee?.length ?? 0) === 1, 'readonly can see documents')
  const roGet = await ro.storage.from('unit-docs').createSignedUrl(path, 60)
  check(!roGet.error, 'readonly can open a stored file')
  const { error: roEx } = await ro.from('unit_expenses').insert({ unit_id: unitId, amount: 1 })
  check(!!roEx, 'readonly CANNOT add an expense')
  const { data: roExSee } = await ro.from('unit_expenses').select('id').eq('unit_id', unitId)
  check((roExSee?.length ?? 0) === 1, 'readonly can see expenses')
  await ro.auth.signOut()

  const none = await client(null)
  const { data: nSee } = await none.from('documents').select('id').eq('id', doc?.id ?? -1)
  check((nSee?.length ?? 0) === 0, 'a user with no role sees no documents')
  const nGet = await none.storage.from('unit-docs').createSignedUrl(path, 60)
  check(!!nGet.error, 'a user with no role CANNOT open a stored file')
  const { data: nEx } = await none.from('unit_expenses').select('id').eq('unit_id', unitId)
  check((nEx?.length ?? 0) === 0, 'a user with no role sees no expenses')
  const { data: nPt } = await none.from('purchase_tickets').select('id').limit(1)
  check((nPt?.length ?? 0) === 0, 'a user with no role sees no purchase tickets')
  await none.auth.signOut()

  const sl = await client('sales')
  const { data: slDel } = await sl.from('unit_expenses').delete().eq('unit_id', unitId).select()
  check((slDel?.length ?? 0) === 0, 'sales CANNOT delete an expense')
  const { error: slPt } = await sl.from('purchase_tickets').insert({ ticket_number: 'PT-RLS-NOPE', supplier_party_id: partyId })
  check(!!slPt, 'sales CANNOT create a purchase ticket')
  await sl.auth.signOut()

  // -- purchase tickets: accounting creates, lines and the unit link follow
  const ac = await client('accounting')
  const { data: pt, error: pe } = await ac.from('purchase_tickets')
    .insert({ ticket_number: 'PT-RLS-TEST', supplier_party_id: partyId, terms: 'COD' }).select('id').single()
  check(!pe && !!pt, 'accounting can create a purchase ticket')
  const { error: pl } = await ac.from('purchase_ticket_lines').insert([
    { ticket_id: pt?.id, unit_id: unitId, kind: 'unit', description: 'RLS-TEST-1 / 28DF', amount: 400 },
    { ticket_id: pt?.id, kind: 'credit', description: 'Credit', amount: -1 },
  ])
  check(!pl, 'accounting can add ticket lines, including a credit')
  const { error: pu } = await ac.from('units').update({ purchase_ticket_id: pt?.id }).eq('id', unitId)
  check(!pu, 'accounting can put the trailer on the ticket')
  const { error: pp } = await ac.from('purchase_tickets').update({ paid_date: '2026-12-09', paid_method: 'ACH' }).eq('id', pt?.id ?? -1)
  check(!pp, 'accounting can mark a ticket paid')
  const { data: acUnlink } = await ac.from('document_units').delete().eq('document_id', doc?.id ?? -1).select()
  check((acUnlink?.length ?? 0) === 1, 'accounting can detach a document')
  const { data: acDel } = await ac.from('documents').delete().eq('id', doc?.id ?? -1).select()
  check((acDel?.length ?? 0) === 1, 'accounting can delete a document')
  await ac.storage.from('unit-docs').remove([path])
  check(!(await stored()), 'accounting can delete the stored file')
  await ac.auth.signOut()
}

async function cleanup() {
  console.log('\nCleaning up…')
  if (unitId) await admin.from('status_log').delete().eq('unit_id', unitId)
  if (docPaths.length) await admin.storage.from('unit-docs').remove(docPaths)
  if (docIds.length) await admin.from('documents').delete().in('id', docIds)
  if (unitId) await admin.from('unit_expenses').delete().eq('unit_id', unitId)
  if (unitId) await admin.from('units').update({ purchase_ticket_id: null }).eq('id', unitId)
  await admin.from('purchase_tickets').delete().in('ticket_number', ['PT-RLS-TEST', 'PT-RLS-NOPE'])
  if (unitId) await admin.from('units').delete().eq('id', unitId)
  await admin.from('dispatches').delete().in('dispatch_number', ['D-RLS-TEST', 'D-RLS-SALES', 'D-RLS-OFFICE', 'D-RLS-ACCT-NOPE'])
  await admin.from('invoices').delete().in('invoice_number', ['INV-RLS-TEST', 'INV-RLS-NOPE'])
  if (soId) await admin.from('sales_orders').delete().eq('id', soId)
  if (partyId) {
    await admin.from('party_banking').delete().eq('party_id', partyId)
    await admin.from('parties').delete().eq('id', partyId)
  }
  for (const u of users) await admin.auth.admin.deleteUser(u.id)
}

try {
  await setup()
  await testBankingVisibility()
  await testDivisionRead()
  await testStatusAutomation()
  await testDispatchPolicies()
  await testInvoicePolicies()
  await testStagingInvisibility()
  await testNotesPolicies()
  await testPaperworkPolicies()
} finally {
  await cleanup()
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
