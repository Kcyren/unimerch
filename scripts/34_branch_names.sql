-- ============================================================
-- UniMerch — "Cashier" is gone: Supply Office (main) + Supply Office Branches per campus
-- Run in Supabase SQL Editor AFTER 33_busy_days_downpayment.sql. Paste the WHOLE file. Safe to re-run.
--
--   • Branch dashboards:  "Supply Office — Bulan Campus"  →  "Supply Office Branch — Bulan Campus"
--   • Branch stores:      "University Supply Office — …"  →  "Supply Office Branch — …"
--   • Links:              branch pages moved from /cashier to /supply-branch (existing links redirect)
--   • The internal module key stays 'cashier' (it's never shown to anyone).
-- ============================================================

-- Branch dashboards and their stores
update public.dashboards
set name = regexp_replace(name, '^(University )?Supply Office( —)', 'Supply Office Branch\2')
where module = 'cashier' and name ~ '^(University )?Supply Office —' and name not like 'Supply Office Branch%';

update public.seller_profiles sp
set org_name = regexp_replace(sp.org_name, '^University Supply Office( —)', 'Supply Office Branch\1'),
    category = case when sp.category = 'University Supply Office' then 'Supply Office Branch' else sp.category end,
    description = case when sp.description = 'Official university supply office store' then 'Official supply office branch store' else sp.description end
from public.dashboards d
where d.module = 'cashier' and d.store_id = sp.id
  and (sp.org_name ~ '^University Supply Office —' or sp.category = 'University Supply Office' or sp.description = 'Official university supply office store');

-- New branches get a "Supply Office Branch" store
create or replace function public.ensure_dashboard_store()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.module in ('seller','cashier') and new.store_id is null then
    insert into public.seller_profiles (org_name, status, created_by, campus, category)
    values (new.name, 'active', auth.uid(), new.campus, case when new.module = 'cashier' then 'Supply Office Branch' end)
    returning id into new.store_id;
  end if;
  return new;
end;
$$;

-- Where a store's dashboard lives (used by notifications)
create or replace function public.store_dashboard_path(p_store uuid)
returns table (dashboard_id uuid, base text)
language sql security definer set search_path = public stable as $$
  select d.id, case d.module when 'cashier' then '/supply-branch' when 'supply_office' then '/supply-office' else '/seller' end
  from public.dashboards d where d.store_id = p_store limit 1;
$$;

-- Notification links inside any function that still points at the old branch path
do $$
declare
  f record;
  def text;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) like '%/cashier/%'
  loop
    def := replace(pg_get_functiondef(f.oid), '/cashier/', '/supply-branch/');
    execute def;
  end loop;
end $$;

-- Links already saved in notifications
update public.notifications set href = replace(href, '/cashier', '/supply-branch') where href like '/cashier%';

notify pgrst, 'reload schema';

-- Check: every Supply Office Branch
select d.name, d.campus, d.scope from public.dashboards d where d.module = 'cashier' order by d.campus, d.name;
