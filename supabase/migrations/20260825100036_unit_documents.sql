-- Anthony (Dec 9): every document tied to a trailer lives with the trailer —
-- scale ticket, signed destruction agreement, release, hauler invoice, titles
-- received and sent, and Outlook emails dragged in as .msg / .eml (ROM refuses
-- those). Until now the app only recorded WHETHER a document came in.
--
-- One file can cover several trailers (a hauler's invoice for three units, a
-- purchase ticket for forty), so files and trailers are linked many-to-many:
-- upload once, attach to each trailer it covers.
create table documents (
  id bigint generated always as identity primary key,
  storage_path text not null unique,        -- object name in the unit-docs bucket
  file_name text not null,                  -- as uploaded, shown to the user
  mime_type text,
  size_bytes bigint,
  kind text not null default 'other' check (kind in (
    'release', 'scale_ticket', 'hauler_invoice', 'destruction_agreement',
    'title', 'purchase_ticket', 'invoice', 'email', 'photo', 'other')),
  note text,
  uploaded_by uuid references auth.users default auth.uid(),
  created_at timestamptz not null default now()
);

create table document_units (
  document_id bigint not null references documents on delete cascade,
  unit_id bigint not null references units on delete cascade,
  linked_by uuid references auth.users default auth.uid(),
  linked_at timestamptz not null default now(),
  primary key (document_id, unit_id)
);
create index on document_units(unit_id);

alter table documents enable row level security;
alter table document_units enable row level security;

-- Anyone in the division reads. Anyone who can edit a trailer can add and
-- label documents. Only accounting and admin can take one away.
create policy "division read" on documents
  for select to authenticated using ((select public.my_role()) is not null);
create policy "editors add" on documents
  for insert to authenticated
  with check ((select public.my_role()) in ('office', 'sales', 'logistics', 'accounting', 'admin'));
create policy "editors label" on documents
  for update to authenticated
  using ((select public.my_role()) in ('office', 'sales', 'logistics', 'accounting', 'admin'))
  with check ((select public.my_role()) in ('office', 'sales', 'logistics', 'accounting', 'admin'));
create policy "accounting admin remove" on documents
  for delete to authenticated using ((select public.my_role()) in ('accounting', 'admin'));

create policy "division read" on document_units
  for select to authenticated using ((select public.my_role()) is not null);
create policy "editors attach" on document_units
  for insert to authenticated
  with check ((select public.my_role()) in ('office', 'sales', 'logistics', 'accounting', 'admin'));
create policy "accounting admin detach" on document_units
  for delete to authenticated using ((select public.my_role()) in ('accounting', 'admin'));

-- The files themselves: a private bucket, 25 MB per file. Nothing is public;
-- the app hands out short-lived links to signed-in division users.
insert into storage.buckets (id, name, public, file_size_limit)
values ('unit-docs', 'unit-docs', false, 26214400)
on conflict (id) do nothing;

create policy "unit docs read" on storage.objects
  for select to authenticated
  using (bucket_id = 'unit-docs' and (select public.my_role()) is not null);
create policy "unit docs upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'unit-docs' and (select public.my_role()) in ('office', 'sales', 'logistics', 'accounting', 'admin'));
create policy "unit docs remove" on storage.objects
  for delete to authenticated
  using (bucket_id = 'unit-docs' and (select public.my_role()) in ('accounting', 'admin'));
