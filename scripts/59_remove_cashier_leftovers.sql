-- ============================================================
-- 59 · No more "Cashier": tidy leftover names (after 34)
--   Cashiers became Supply Office branches long ago, but old data can still say "Cashier".
--   This only touches Supply Office BRANCHES and the people on their teams:
--   • branch dashboards and their stores named "Cashier — …" / "University Cashier"
--   • their store category "University Cashier"
--   • branch team accounts named "Cashier — …" (e.g. the Bulan branch login)
--   • the old 'cashier' profile role (dashboards decide access now; roles don't)
--   Everything is RENAMED, never deleted: orders, products, members and history stay as they are.
--   Student organizations or people outside branch teams are never renamed.
--   (Internally, branch dashboards keep the code name 'cashier'. People never see it.)
--   The last query lists logins whose EMAIL still says cashier, so you can decide about them.
--   Safe to run more than once.
-- ============================================================
begin;

-- What will change (shown before the renames, for your records)
select 'branch dashboard' as what, name as current_name from public.dashboards
  where module = 'cashier' and name ~* '^(university )?cashier'
union all
select 'branch store', sp.org_name from public.seller_profiles sp
  join public.dashboards d on d.store_id = sp.id and d.module = 'cashier'
  where sp.org_name ~* '^(university )?cashier' or sp.category = 'University Cashier'
union all
select 'branch team account', p.full_name from public.profiles p
  where p.full_name ~* '^cashier'
    and exists (select 1 from public.dashboard_members m join public.dashboards d on d.id = m.dashboard_id
                where m.user_id = p.id and d.module = 'cashier');

-- Branch dashboards: "Cashier — Bulan Campus" → "Supply Office Branch — Bulan Campus"
update public.dashboards
set name = regexp_replace(name, '^(university )?cashier', 'Supply Office Branch', 'i')
where module = 'cashier' and name ~* '^(university )?cashier';

-- Their stores (only stores that belong to a branch dashboard)
update public.seller_profiles sp
set org_name = regexp_replace(sp.org_name, '^(university )?cashier', 'Supply Office Branch', 'i')
from public.dashboards d
where d.store_id = sp.id and d.module = 'cashier' and sp.org_name ~* '^(university )?cashier';

update public.seller_profiles sp set category = 'Supply Office Branch'
from public.dashboards d
where d.store_id = sp.id and d.module = 'cashier' and sp.category = 'University Cashier';

-- Branch team accounts named after the old role (people outside branch teams are left alone)
update public.profiles p
set full_name = regexp_replace(p.full_name, '^cashier', 'Supply Office Branch', 'i')
where p.full_name ~* '^cashier'
  and exists (select 1 from public.dashboard_members m join public.dashboards d on d.id = m.dashboard_id
              where m.user_id = p.id and d.module = 'cashier');

-- The old role: nothing in the app uses it any more
update public.profiles set role = 'buyer' where role = 'cashier';

commit;

-- Left for you to decide: logins whose email still says "cashier".
-- If one is a branch's Main Admin, change its email from My Account (it changes right away)
-- instead of deleting it. Only delete a login that has no dashboard and no orders.
select u.email,
       coalesce(string_agg(distinct d.name || case when m.is_main then ' (Main Admin)' else '' end, ', '), 'no dashboard') as dashboards,
       (select count(*) from public.orders o where o.buyer_id = u.id) as orders_as_buyer
from auth.users u
left join public.dashboard_members m on m.user_id = u.id
left join public.dashboards d on d.id = m.dashboard_id
where u.email ilike '%cashier%'
group by u.id, u.email;
