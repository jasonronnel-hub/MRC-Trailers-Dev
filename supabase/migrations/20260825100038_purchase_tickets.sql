-- Purchase tickets (Anthony, Dec 9; format from Kat's ROM sample #1034987).
-- The moment a bid is won, the trailers go on one ticket tied to the supplier
-- and its payment terms, and that ticket is what the ACH is paid against.
-- One ticket per purchase, one line per trailer, plus credit lines (negative)
-- for trailers the supplier owes us back.
create table purchase_tickets (
  id bigint generated always as identity primary key,
  ticket_number text not null unique,        -- PT-1001, numbered by the app
  supplier_party_id bigint not null references parties,
  purchase_date date not null default current_date,
  terms text,
  payment_due date,
  reference text,                            -- the supplier's bid / PO / "Other ID"
  notes text,
  prepared_by uuid references auth.users default auth.uid(),
  prepared_by_name text,
  paid_date date,
  paid_method text,
  paid_ref text,
  paid_by_name text,
  voided boolean not null default false,
  created_at timestamptz not null default now()
);
create index on purchase_tickets(supplier_party_id);

create table purchase_ticket_lines (
  id bigint generated always as identity primary key,
  ticket_id bigint not null references purchase_tickets on delete cascade,
  unit_id bigint references units on delete set null,     -- null on a credit line
  kind text not null check (kind in ('unit', 'credit')),
  description text not null,
  amount numeric(12, 2) not null,            -- signed dollars: a credit is negative
  sort int not null default 0
);
create index on purchase_ticket_lines(ticket_id);
create index on purchase_ticket_lines(unit_id);

alter table units add column purchase_ticket_id bigint references purchase_tickets on delete set null;
create index on units(purchase_ticket_id);

alter table purchase_tickets enable row level security;
alter table purchase_ticket_lines enable row level security;
create policy "division read" on purchase_tickets
  for select to authenticated using ((select public.my_role()) is not null);
create policy "office accounting admin write" on purchase_tickets
  for all to authenticated
  using ((select public.my_role()) in ('office', 'accounting', 'admin'))
  with check ((select public.my_role()) in ('office', 'accounting', 'admin'));
create policy "division read" on purchase_ticket_lines
  for select to authenticated using ((select public.my_role()) is not null);
create policy "office accounting admin write" on purchase_ticket_lines
  for all to authenticated
  using ((select public.my_role()) in ('office', 'accounting', 'admin'))
  with check ((select public.my_role()) in ('office', 'accounting', 'admin'));
