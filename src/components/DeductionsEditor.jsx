// Structured deduction rows — shared by the buyer form (standard schedule),
// the sales order form and the Sell step (per-deal schedule). Each row is
// { id?, description, kind: 'weight'|'dollars', basis: 'per_unit'|'per_tire'|'per_lb', rate }.
// Weight rows reduce billable pounds before pricing; dollar rows subtract
// after. Notes stay free-form for the exceptions.

const F = (v) => v ?? ''
export const newDeduction = () => ({ id: null, description: '', kind: 'weight', basis: 'per_unit', rate: '', category: '', direction: 'deduct' })

// Kat's vocabulary: in ROM every adjustment line files under "freight" and
// she types what it really is. Here it's a pick.
export const CATEGORIES = [['tires', 'Tires'], ['wood', 'Wood'], ['fees', 'Fees'], ['extra_metal', 'Extra metal'], ['freight', 'Freight'], ['other', 'Other']]
export const categoryLabel = (c) => CATEGORIES.find(([k]) => k === c)?.[1] || ''

export function deductionLabel(d) {
  const amt = d.kind === 'weight' ? `${Number(d.rate).toLocaleString()} lb` : `$${Number(d.rate).toLocaleString()}`
  const basis = d.basis === 'per_tire' ? '/tire' : d.basis === 'per_lb' ? '/lb' : '/unit'
  const sign = d.direction === 'add' ? '+' : '−'
  return `${d.description} ${sign}${amt}${basis}`
}

export default function DeductionsEditor({ rows, onChange, compact = false, addLabel }) {
  const set = (i, key, value) => {
    const next = rows.slice()
    next[i] = { ...next[i], [key]: value }
    // a weight deduction per pound is meaningless — snap basis back
    if (key === 'kind' && value === 'weight' && next[i].basis === 'per_lb') next[i].basis = 'per_unit'
    onChange(next)
  }
  const remove = (i) => onChange(rows.filter((_, j) => j !== i))
  return (
    <div>
      {rows.map((d, i) => (
        <div key={d.id ?? `new-${i}`} className="ded-row">
          <select aria-label="Deduct or add" value={d.direction || 'deduct'} onChange={(e) => set(i, 'direction', e.target.value)} title="Deduct (tires, wood, fees) or add (extra strap, extra metal)">
            <option value="deduct">− Deduct</option>
            <option value="add">+ Add</option>
          </select>
          <select aria-label="Category" value={d.category || ''} onChange={(e) => set(i, 'category', e.target.value)}>
            <option value="">Category</option>
            {CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <input className="desc" aria-label="Description" placeholder="Description (wood floor, bad tires…)" value={F(d.description)} onChange={(e) => set(i, 'description', e.target.value)} />
          <button type="button" className="rm" aria-label="Remove this line" title="Remove" onClick={() => remove(i)}>×</button>
          <input aria-label="Amount" type="number" step="any" min="0" placeholder="Amount" value={F(d.rate)} onChange={(e) => set(i, 'rate', e.target.value)} />
          <select aria-label="Pounds or dollars" value={d.kind} onChange={(e) => set(i, 'kind', e.target.value)}>
            <option value="weight">lbs</option>
            <option value="dollars">dollars</option>
          </select>
          <select aria-label="Per" value={d.basis} onChange={(e) => set(i, 'basis', e.target.value)}>
            <option value="per_unit">per trailer</option>
            <option value="per_tire">per tire</option>
            {d.kind === 'dollars' && <option value="per_lb">per lb</option>}
          </select>
        </div>
      ))}
      <button type="button" className="btn ghost sm" onClick={() => onChange([...rows, newDeduction()])}>
        {addLabel || (compact ? '+ Adjustment' : '+ Add adjustment')}
      </button>
    </div>
  )
}
