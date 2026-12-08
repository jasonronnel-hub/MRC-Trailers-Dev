-- Same permissions, evaluated once per query instead of once per row.
-- Every "division read" policy says: any signed-in user with a role may read.
-- Written as my_role() it ran for each of ~23k units (status counts: 2.0 s
-- signed in vs 0.14 s with the admin key) and timed out under load. Wrapping
-- the call in a subselect lets Postgres evaluate it a single time.
do $$
declare p record;
begin
  for p in
    select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public' and policyname = 'division read'
      and cmd = 'SELECT' and qual = '(my_role() IS NOT NULL)'
  loop
    execute format('alter policy %I on %I.%I using ((select public.my_role()) is not null)', p.policyname, p.schemaname, p.tablename);
  end loop;
end $$;
