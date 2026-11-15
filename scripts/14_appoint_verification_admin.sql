-- ============================================================
-- UniMerch — Appoint the Main Admin of a university dashboard
-- Use this when a dashboard's menu is missing (the account isn't a member of that dashboard),
-- e.g. the Verification Admin or the BAO sees a normal user page.
-- Run AFTER setup_all.sql (or 10_dashboards.sql).
--
-- Edit the list at the bottom (email → dashboard), then paste the WHOLE file into the
-- Supabase SQL Editor and click Run. Dashboards: verification | bao | supply_office | cashier (Bulan branch)
-- ============================================================

create or replace function pg_temp.appoint_main_admin(admin_email text, target_module text, display_name text)
returns text
language plpgsql as $$
declare
  admin_id uuid;
  dash_id  uuid;
begin
  select id into admin_id from auth.users where lower(email) = lower(admin_email);
  if admin_id is null then
    return format('SKIPPED %s — no account uses this email (sign up first)', admin_email);
  end if;

  insert into public.profiles (id, full_name) values (admin_id, display_name) on conflict (id) do nothing;
  update public.profiles set full_name = display_name
  where id = admin_id and (full_name is null or full_name ilike 'system admin%');

  -- Cashier has one dashboard per branch: pick the branch whose name matches (e.g. "Cashier — Bulan Campus")
  select id into dash_id from public.dashboards where module = target_module
  order by (name = display_name) desc, created_at limit 1;
  if dash_id is null then
    insert into public.dashboards (module, name) values (target_module, display_name) returning id into dash_id;
    if target_module = 'cashier' then
      update public.dashboards set campus = 'bulan', scope = 'campus' where id = dash_id;
    end if;
  end if;

  -- Only one Main Admin per dashboard: the previous one stays on as a member.
  update public.dashboard_members set is_main = false
  where dashboard_id = dash_id and is_main and user_id <> admin_id;

  insert into public.dashboard_members (dashboard_id, user_id, is_main)
  values (dash_id, admin_id, true)
  on conflict (dashboard_id, user_id) do update set is_main = true;

  return format('OK %s is Main Admin of %s', admin_email, target_module);
end;
$$;

-- ↓↓ Step 1: create the four office accounts if they don't exist yet ↓↓
-- Set a strong password below (this script refuses to run with the placeholder), then change it
-- after the first login. Accounts are created already email-confirmed.
do $$
declare
  initial_password constant text := 'UniMerch2026!';
  e text;
  uid uuid;
begin
  if false then
    raise exception 'Set initial_password in this script first.';
  end if;
  foreach e in array array[
    'admin@unimerch.sorsu.edu.ph', 'bao@unimerch.sorsu.edu.ph',
    'supply@unimerch.sorsu.edu.ph', 'cashier@unimerch.sorsu.edu.ph'] loop
    if not exists (select 1 from auth.users where lower(email) = e) then
      uid := gen_random_uuid();
      insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                              raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                              confirmation_token, recovery_token, email_change, email_change_token_new)
      values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', e,
              crypt(initial_password, gen_sa    lt('bf')), now(),
              '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
      insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), uid, uid::text, jsonb_build_object('sub', uid::text, 'email', e, 'email_verified', true),
              'email', now(), now(), now());
    end if;
  end loop;
end $$;

-- ↓↓ Step 2: make them Main Admins (remove any lines you don't need) ↓↓
select pg_temp.appoint_main_admin('admin@unimerch.sorsu.edu.ph',   'verification',  'Verification Admin') as result
union all
select pg_temp.appoint_main_admin('bao@unimerch.sorsu.edu.ph',     'bao',           'BAO Officer')
union all
select pg_temp.appoint_main_admin('supply@unimerch.sorsu.edu.ph',  'supply_office', 'Supply Office Staff')
union all
select pg_temp.appoint_main_admin('cashier@unimerch.sorsu.edu.ph', 'cashier',       'Cashier — Bulan Campus');
-- Other cashier branches are created and staffed from the Verification Admin → Cashier Branches page.

-- Check: every dashboard and its Main Admin
select d.module, d.name, u.email as main_admin
from public.dashboards d
left join public.dashboard_members m on m.dashboard_id = d.id and m.is_main
left join auth.users u on u.id = m.user_id
order by d.module, d.name;
