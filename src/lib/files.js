// Document types a trailer collects, in the order the paperwork arrives.
// Three of them are also the invoice gate (lib/docs.js): uploading one marks
// it received there too.
export const DOC_KINDS = [
  ['purchase_ticket', 'Purchase ticket'],
  ['release', 'Release'],
  ['title', 'Title'],
  ['destruction_agreement', 'Destruction agreement'],
  ['hauler_invoice', 'Hauler invoice'],
  ['scale_ticket', 'Scale ticket'],
  ['invoice', 'Invoice'],
  ['email', 'Email'],
  ['photo', 'Photo'],
  ['other', 'Other'],
]
export const kindLabel = (k) => DOC_KINDS.find(([key]) => key === k)?.[1] || 'Other'

// kind → the units column the invoice gate reads.
export const GATE_FIELD = { scale_ticket: 'doc_scale_ticket', hauler_invoice: 'doc_hauler_invoice', release: 'doc_release' }

// A first guess from the file name; the person can change it in one click.
export function guessKind(name = '', mime = '') {
  const n = name.toLowerCase()
  if (/\.(msg|eml)$/.test(n)) return 'email'
  if (/scale|weigh|wt[\s_-]*ticket/.test(n)) return 'scale_ticket'
  if (/release/.test(n)) return 'release'
  if (/destruct/.test(n)) return 'destruction_agreement'
  if (/title/.test(n)) return 'title'
  if (/purchase|\bpt[-\s_]?\d/.test(n)) return 'purchase_ticket'
  if (/haul|freight|carrier|truck/.test(n)) return 'hauler_invoice'
  if (/invoice|\binv[-\s_]?\d/.test(n)) return 'invoice'
  if (mime.startsWith('image/')) return 'photo'
  return 'other'
}

// Outlook drags a message in with no type at all, so set the ones browsers miss.
export function mimeFor(file) {
  if (file.type) return file.type
  const n = file.name.toLowerCase()
  if (n.endsWith('.msg')) return 'application/vnd.ms-outlook'
  if (n.endsWith('.eml')) return 'message/rfc822'
  return 'application/octet-stream'
}

// Storage object names must be plain; the real name is kept in the database.
export const safeName = (name) => name.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').slice(-80) || 'file'

export const fileSize = (b) => (b == null ? '' : b < 1024 ? b + ' B' : b < 1048576 ? Math.round(b / 1024) + ' KB' : (b / 1048576).toFixed(1) + ' MB')

export const MAX_FILE_BYTES = 25 * 1024 * 1024
