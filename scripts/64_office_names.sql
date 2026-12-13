-- ============================================================
-- UniMerch — Clearer office names. Run in Supabase SQL Editor AFTER 63. Paste the WHOLE file. Safe to re-run.
-- Only names still at their old defaults change; anything the admin already renamed is kept.
-- Names can be fixed any time in Verification Admin → Dashboards / Supply Office Branches → Edit.
--   BAO dashboard          → Business Affairs Office
--   Main Supply Office     → Sorsogon State University – Main Campus   (store: SorSU Supply Office – Main Campus)
--   Supply Office branches → Sorsogon State University – Bulan Campus  (store: SorSU Supply Office – Bulan Campus)
-- ============================================================

update public.dashboards set name = 'Business Affairs Office'
where module = 'bao' and lower(btrim(name)) in ('bao', 'business affairs office (bao)');

update public.dashboards set name = 'Sorsogon State University – Main Campus'
where module = 'supply_office' and lower(btrim(name)) in ('supply office', 'university supply office', 'main supply office');

update public.seller_profiles sp set org_name = 'SorSU Supply Office – Main Campus'
from public.dashboards d
where d.module = 'supply_office' and d.store_id = sp.id
  and lower(btrim(sp.org_name)) in ('supply office', 'university supply office', 'main supply office');

-- Whole-campus branches named the old way ("Supply Office Branch — Bulan Campus")
update public.dashboards d set name = 'Sorsogon State University – ' || c.label
from (values ('sorsogon_city_main', 'Main Campus'), ('bulan', 'Bulan Campus'), ('castilla', 'Castilla Campus'),
        ('magallanes', 'Magallanes Campus'), ('sorsogon_city_baribag', 'Sorsogon City Campus / Baribag Extension')) as c(campus, label)
where d.module = 'cashier' and d.campus = c.campus and coalesce(d.scope, 'campus') = 'campus'
  and d.name ~ '^Supply Office Branch — '
  and 'Sorsogon State University – ' || c.label not in (
    select o.name from public.dashboards o where o.module = 'cashier' and o.id <> d.id and o.name is not null
  );

update public.seller_profiles sp set org_name = 'SorSU Supply Office – ' || c.label
from public.dashboards d, (values ('sorsogon_city_main', 'Main Campus'), ('bulan', 'Bulan Campus'), ('castilla', 'Castilla Campus'),
        ('magallanes', 'Magallanes Campus'), ('sorsogon_city_baribag', 'Sorsogon City Campus / Baribag Extension')) as c(campus, label)
where c.campus = d.campus and d.module = 'cashier' and d.store_id = sp.id and coalesce(d.scope, 'campus') = 'campus'
  and (sp.org_name ~ '^Supply Office Branch — ' or sp.org_name in ('University Supply Office', 'University Cashier'));
