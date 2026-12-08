-- Deduction lines entered with the weights (Jason, Dec 8): one screen takes
-- the scale weight, the documents and this trailer's deductions, then creates
-- the invoice. NULL = not touched, so the trailer follows its sales order's
-- deductions (else the buyer's standard ones). An array, even an empty one,
-- is this trailer's own list. Each row: { description, kind, basis, rate,
-- category, direction }, the same shape as order_deductions.
alter table units add column billing_deductions jsonb
  check (billing_deductions is null or jsonb_typeof(billing_deductions) = 'array');
