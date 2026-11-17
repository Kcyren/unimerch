-- ============================================================
-- UniMerch — Store logins can never buy.
-- Run in Supabase SQL Editor AFTER 70. Paste the WHOLE file. Safe to re-run.
--   • Logins the Verification Admin made to run an organization / seller, a Supply Office branch or
--     the Supply Office are tagged "store_login" (new ones are tagged when created). The app keeps
--     them on their dashboard and checkout refuses them.
--   • People added as members keep their own buyer account when they're a verified student /
--     faculty / staff member, or it's their own Google / Gmail account.
--   • Signed-in store logins pick it up within the hour (or at their next sign-in).
-- ============================================================

-- Organizations / sellers created with "Create new login"
update auth.users u
   set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || '{"store_login": true}'::jsonb
 where u.id in (
   select l.user_id from public.verification_audit_log l
    where l.action = 'seller_created' and l.reason like '%(new login)%' and l.user_id is not null
 );

-- Supply Office branches and the Supply Office: their Main Admin logins that aren't a verified
-- person's own account (a branch head's real, verified account stays a buyer too)
update auth.users u
   set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || '{"store_login": true}'::jsonb
 where u.id in (
   select m.user_id from public.dashboard_members m
     join public.dashboards d on d.id = m.dashboard_id
     join public.profiles p on p.id = m.user_id
    where d.module in ('cashier', 'supply_office') and m.is_main
      and not coalesce(p.is_identity_verified, false)
 )
   and u.email not ilike '%@gmail.com'
   and not coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google';

-- How many store logins there are now
select count(*) as store_logins from auth.users where raw_app_meta_data ->> 'store_login' = 'true';
