-- ============================================================
-- 59 · No more "Cashier": tidy leftover names (after 34)
--   Cashiers became Supply Office branches long ago, but old data can still say "Cashier":
--   • branch dashboards and their stores named "Cashier — …" / "University Cashier"
--   • store category "University Cashier"
--   • accounts named "Cashier — …" (e.g. the Bulan branch login)
--   • the old 'cashier' profile role (dashboards decide access now, not roles)
--   Everything is RENAMED, never deleted: orders, members and history stay as they are.
--   (Internally, branch dashboards keep the code name 'cashier'. People never see it.)
--   The last query lists logins whose EMAIL still says cashier, so you can decide about them.
--   Safe to run more than once.
-- ============================================================
begin;

-- Branch dashboards and stores: "Cashier — Bulan Campus" → "Supply Office Branch — Bulan Campus"
update public.dashboards
set name = regexp_replace(name, '^(University )?Cashier', 'Supply Office Branch')
where name ~* '^(university )?cashier';

update public.seller_profiles
set org_name = regexp_replace(org_name, '^(University )?Cashier', 'Supply Office Branch')
where org_name ~* '^(university )?cashier';

update public.seller_profiles set category = 'University Supply Office' where category = 'University Cashier';

-- Accounts named after the old cashier role
update public.profiles
set full_name = regexp_replace(full_name, '^Cashier', 'Supply Office Branch')
where full_name ~* '^cashier';

-- The old role: access comes from dashboard membership now
update public.profiles set role = 'buyer' where role = 'cashier';

commit;

-- What's left to look at: logins whose email still says "cashier".
-- If one of them is a branch's Main Admin, change its email from My Account (it changes right away)
-- instead of deleting it. Only delete a login that has no dashboard and no orders.
select u.email,
       coalesce(string_agg(distinct d.name || case when m.is_main then ' (Main Admin)' else '' end, ', '), 'no dashboard') as dashboards,
       (select count(*) from public.orders o where o.buyer_id = u.id) as orders_as_buyer
from auth.users u
left join public.dashboard_members m on m.user_id = u.id
left join public.dashboards d on d.id = m.dashboard_id
where u.email ilike '%cashier%'
group by u.id, u.email;
