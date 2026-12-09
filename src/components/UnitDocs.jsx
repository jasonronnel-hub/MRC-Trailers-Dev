import { useEffect, useRef, useState } from 'react'
import { can } from '../lib/api'
import { DOC_KINDS, kindLabel, guessKind, fileSize, GATE_FIELD } from '../lib/files'
import {
  fetchUnitDocuments, uploadDocument, setDocumentKind, detachDocument, documentUrl, opensInBrowser,
  linkDocument, fetchDocumentCompanions,
} from '../lib/paperwork'

const unitName = (u) => u.unit_number || `W${u.legacy_bwt_id ?? u.id}`

// The home for every file tied to a trailer (Anthony, Dec 9): scale ticket,
// signed destruction agreement, release, hauler invoice, titles, and Outlook
// emails dragged straight in. Drop a file and it is stored; the type is a
// guess from the file name that one click corrects.
export default function UnitDocs({ unit, role, docs, reload, onUnitChanged }) {
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [over, setOver] = useState(false)
  const [companions, setCompanions] = useState([])
  const [sharing, setSharing] = useState(null)   // document id whose "also covers" choices are open
  const input = useRef(null)
  const canAdd = can(role, 'addDocument')
  const canRemove = can(role, 'removeDocument')

  useEffect(() => {
    let off = false
    fetchDocumentCompanions(unit).then((g) => { if (!off) setCompanions(g) }).catch(() => {})
    return () => { off = true }
  }, [unit.id, unit.dispatch?.id, unit.sales_order?.id, unit.invoice?.id, unit.purchase_ticket?.id])   // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (label, fn) => {
    setBusy(label); setErr(''); setNote('')
    try { await fn() } catch (e) { setErr(e.message) }
    setBusy('')
  }

  const addFiles = (fileList) => {
    const files = [...(fileList || [])]
    if (!files.length) return
    run(`Uploading ${files.length === 1 ? files[0].name : `${files.length} files`}…`, async () => {
      const ticked = new Set()
      const failed = []
      for (const f of files) {
        const kind = guessKind(f.name, f.type)
        try {
          await uploadDocument(f, [unit.id], kind)
          if (GATE_FIELD[kind] && unit[GATE_FIELD[kind]] !== 'received') ticked.add(kindLabel(kind).toLowerCase())
        } catch (e) { failed.push(e.message) }
      }
      await reload()
      if (ticked.size) { setNote(`Marked the ${[...ticked].join(' and ')} as received for invoicing.`); onUnitChanged?.() }
      if (failed.length) throw new Error(failed.join(' '))
    })
  }

  const changeKind = (doc, kind) => run('Saving…', async () => {
    await setDocumentKind(doc.id, kind, [unit.id])
    await reload()
    if (GATE_FIELD[kind] && unit[GATE_FIELD[kind]] !== 'received') {
      setNote(`Marked the ${kindLabel(kind).toLowerCase()} as received for invoicing.`); onUnitChanged?.()
    }
  })

  const open = (doc) => run('Opening…', async () => {
    const inline = opensInBrowser(doc)
    const url = await documentUrl(doc, { download: !inline })
    if (inline) window.open(url, '_blank', 'noopener')
    else { const a = document.createElement('a'); a.href = url; a.download = doc.file_name; document.body.appendChild(a); a.click(); a.remove() }
  })

  const remove = (doc) => {
    const others = doc.links.length - 1
    const msg = others > 0
      ? `Take "${doc.file_name}" off ${unitName(unit)}? It stays on the other ${others} trailer${others === 1 ? '' : 's'} it is attached to.`
      : `Delete "${doc.file_name}"? This removes the file for good.`
    if (!window.confirm(msg)) return
    run('Removing…', async () => { await detachDocument(doc, unit.id); await reload() })
  }

  const share = (doc, group) => run('Attaching…', async () => {
    await linkDocument(doc.id, group.unitIds, doc.kind)
    setSharing(null)
    await reload()
    setNote(`Attached to all ${group.unitIds.length} trailers on ${group.label}.`)
  })

  return (
    <div>
      {canAdd && (
        <div className={'dropzone' + (over ? ' over' : '')}
          onDragOver={(e) => { e.preventDefault(); setOver(true) }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files) }}
          onClick={() => input.current?.click()}>
          <input ref={input} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
          <b>Drop files here</b> or click to choose
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            PDFs, scans, photos, and Outlook emails dragged from your inbox. Up to 25 MB each.
          </div>
        </div>
      )}
      {busy && <div className="muted" style={{ fontSize: 12.5, margin: '8px 0' }}>{busy}</div>}
      {err && <div className="auth-err" style={{ marginTop: 8 }}>{err}</div>}
      {note && <div className="banner" style={{ marginTop: 8 }}>{note}</div>}

      {docs == null ? <div className="muted" style={{ marginTop: 14 }}>Loading…</div>
        : !docs.length ? (
          <div className="empty" style={{ marginTop: 14, padding: 28 }}>
            No documents yet for <b>{unitName(unit)}</b>.
          </div>
        ) : (
          <div style={{ marginTop: 14 }}>
            {docs.map((d) => {
              const others = d.links.length - 1
              const offers = companions.filter((g) => g.unitIds.some((id) => !d.links.some((l) => l.unit_id === id)))
              return (
                <div key={d.id} className="docrow">
                  <div className="docmain">
                    <button className="doclink" onClick={() => open(d)} title={opensInBrowser(d) ? 'Open in a new tab' : 'Download'}>{d.file_name}</button>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {new Date(d.created_at).toLocaleDateString()} · {fileSize(d.size_bytes)}
                      {others > 0 && <> · also on {others} other trailer{others === 1 ? '' : 's'}</>}
                    </div>
                    {sharing === d.id && (
                      <div style={{ marginTop: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {offers.map((g) => (
                          <button key={g.key} className="btn ghost sm" disabled={!!busy} onClick={() => share(d, g)}>
                            All {g.unitIds.length} on {g.label}
                          </button>
                        ))}
                        <button className="btn ghost sm" onClick={() => setSharing(null)}>Cancel</button>
                      </div>
                    )}
                  </div>
                  <div className="docside">
                    {canAdd ? (
                      <select className="search" style={{ minWidth: 0, padding: '4px 8px', fontSize: 12.5 }} value={d.kind} disabled={!!busy}
                        onChange={(e) => changeKind(d, e.target.value)} aria-label="Document type">
                        {DOC_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                    ) : <span className="tag">{kindLabel(d.kind)}</span>}
                    <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 4 }}>
                      {canAdd && offers.length > 0 && sharing !== d.id && (
                        <button className="textbtn" onClick={() => setSharing(d.id)}>Covers other trailers…</button>
                      )}
                      {canRemove && <button className="textbtn danger" disabled={!!busy} onClick={() => remove(d)}>Remove</button>}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
    </div>
  )
}

// Loads a trailer's documents once per drawer and hands back a reloader, so
// the tab label can show the count before the tab is opened.
export function useUnitDocs(unitId) {
  const [docs, setDocs] = useState(null)
  const reload = async () => { if (unitId) setDocs(await fetchUnitDocuments(unitId)) }
  useEffect(() => {
    let off = false
    setDocs(null)
    if (unitId) fetchUnitDocuments(unitId).then((d) => { if (!off) setDocs(d) }).catch(() => { if (!off) setDocs([]) })
    return () => { off = true }
  }, [unitId])
  return { docs, reload }
}
