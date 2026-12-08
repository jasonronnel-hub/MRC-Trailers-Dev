-- Jason (Dec 8): Kathryn uploads the purchase spreadsheets, so the accounting
-- role may add units. readonly and roleless users still cannot.
alter policy "division create" on units
  with check ((select public.my_role()) in ('office', 'sales', 'logistics', 'accounting', 'admin'));
