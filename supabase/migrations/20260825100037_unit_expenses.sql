-- What a trailer cost beyond its purchase price: the hauler's bill, mostly.
-- ROM's "Brokerage Weight Ticket Detail Report" (the profit sheet Steve reads)
-- is purchase, sale, then an Expenses Detail list, then profit after expenses.
-- This table is that list. One row per trailer per bill; a bill covering three
-- trailers is entered once in the app and stored as three rows.
create table unit_expenses (
  id bigint generated always as identity primary key,
  unit_id bigint not null references units on delete cascade,
  expense_type text not null default 'freight' check (expense_type in (
    'freight', 'storage', 'repair', 'title', 'other')),
  vendor_party_id bigint references parties,
  vendor_name text,                          -- typed name when the vendor is not on file
  amount numeric(12, 2) not null,            -- dollars; a refund from a vendor is negative
  bill_ref text,                             -- the vendor's invoice number
  bill_date date,
  note text,
  document_id bigint references documents on delete set null,
  created_by uuid references auth.users default auth.uid(),
  created_at timestamptz not null default now()
);
create index on unit_expenses(unit_id);

alter table unit_expenses enable row level security;
create policy "division read" on unit_expenses
  for select to authenticated using ((select public.my_role()) is not null);
create policy "editors add" on unit_expenses
  for insert to authenticated
  with check ((select public.my_role()) in ('office', 'sales', 'logistics', 'accounting', 'admin'));
create policy "editors change" on unit_expenses
  for update to authenticated
  using ((select public.my_role()) in ('office', 'sales', 'logistics', 'accounting', 'admin'))
  with check ((select public.my_role()) in ('office', 'sales', 'logistics', 'accounting', 'admin'));
create policy "logistics accounting admin remove" on unit_expenses
  for delete to authenticated using ((select public.my_role()) in ('logistics', 'accounting', 'admin'));
