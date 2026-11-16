-- ============================================================
-- UniMerch — TEST DATABASE ONLY: test accounts, their dashboards and one live product
-- For the separate test Supabase project used by the click-through tests (docs/TESTING.md).
--
-- 1. In the TEST project's SQL Editor, run scripts/setup_all.sql first.
-- 2. Paste this WHOLE file and click Run. It's safe to run again: existing accounts are kept.
-- 3. Copy the lines it prints at the end into .env.test.
--
-- Every account's password: UniTest#2026   (accounts are created already confirmed;
-- the @example.com addresses can't receive email, and don't need to)
--
--   test-admin@example.com    Ana Liza Bautista       Verification Admin (Main Admin)
--   test-bao@example.com      Ramon Jose Villanueva   BAO (Main Admin), approves products
--   test-supply@example.com   Carmen Rosa Aquino      Main Supply Office (Main Admin)
--   test-branch@example.com   Pedro Luis Garcia       Sorsogon State University – Bulan Campus (Supply Office Branch, Main Admin)
--   test-seller@example.com   Juan Miguel Reyes       Org seller "CICT Student Council (Test)" (Main Admin)
--   test-buyer@example.com    Maria Clara Santos      Buyer: verified student, Bulan, CICT
--   test-guest@example.com    Rosa Mae Fernandez      Buyer: not verified (guest)
--
-- It refuses to run on a database that already has real orders and no test accounts, so it
-- can't be run on the real UniMerch database by mistake.
-- ============================================================

do $$
declare
  missing text;
begin
  -- The test database must be fully set up first (setup_all.sql runs scripts 00–58)
  select string_agg(t, ', ') into missing
  from unnest(array['seller_royalty_classifications', 'store_collections', 'product_change_requests',
                    'store_sales', 'push_subscriptions']) t
  where to_regclass('public.' || t) is null;
  if missing is not null then
    raise exception 'The database setup is incomplete (missing: %). Run scripts/check_setup.sql to see which numbered scripts are MISSING, run those in order, then run this file again. Nothing was changed.', missing;
  end if;
  if exists (select 1 from public.orders limit 1)
     and not exists (select 1 from auth.users where email like 'test-%@example.com') then
    raise exception 'This looks like the REAL database (it has orders and no test accounts). Run this only on the test project.';
  end if;
end $$;

-- ── 1. Accounts ─────────────────────────────────────────────────────────────
do $$
declare
  pw constant text := 'UniTest#2026';
  a record;
  uid uuid;
begin
  for a in select * from (values
    ('test-admin@example.com',  'Ana Liza Bautista'),
    ('test-bao@example.com',    'Ramon Jose Villanueva'),
    ('test-supply@example.com', 'Carmen Rosa Aquino'),
    ('test-branch@example.com', 'Pedro Luis Garcia'),
    ('test-seller@example.com', 'Juan Miguel Reyes'),
    ('test-buyer@example.com',  'Maria Clara Santos'),
    ('test-guest@example.com',  'Rosa Mae Fernandez')
  ) as t(email, name) loop
    select id into uid from auth.users where lower(email) = a.email;
    if uid is null then
      uid := gen_random_uuid();
      insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                              raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                              confirmation_token, recovery_token, email_change, email_change_token_new)
      values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', a.email,
              crypt(pw, gen_salt('bf')), now(),
              '{"provider":"email","providers":["email"]}',
              -- Terms already accepted, so the tests go straight in (lib/legal.ts TERMS_VERSION)
              jsonb_build_object('full_name', a.name, 'terms_version', '2026-11-10', 'terms_accepted_at', now()),
              now(), now(), '', '', '', '');
      insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), uid, uid::text, jsonb_build_object('sub', uid::text, 'email', a.email, 'email_verified', true),
              'email', now(), now(), now());
    end if;
    -- A complete, real-looking profile (checkout refuses placeholder names and needs a contact number)
    insert into public.profiles (id, full_name) values (uid, a.name) on conflict (id) do nothing;
    update public.profiles set full_name = a.name, contact = '09170000000', role = 'buyer',
      affiliation = 'external', is_identity_verified = false, campus = 'bulan', account_status = 'active'
    where id = uid;
  end loop;

  -- The buyer is a verified CICT student at Bulan; the guest stays unverified
  update public.profiles set affiliation = 'student', is_identity_verified = true, verification_status = 'approved',
    department = 'bulan.cict', student_employee_id = '2026-00001'
  where id = (select id from auth.users where email = 'test-buyer@example.com');
end $$;

-- ── 2. Dashboards and their Main Admins ───────────────────────────────────
create or replace function pg_temp.main_admin(p_email text, p_module text, p_name text, p_campus text default null)
returns uuid language plpgsql as $$
declare
  uid uuid;
  dash uuid;
begin
  select id into uid from auth.users where email = p_email;
  -- One Verification Admin and one BAO dashboard; stores are found by name
  select id into dash from public.dashboards
  where module = p_module and (p_module in ('verification', 'bao', 'supply_office') or name = p_name or (p_module = 'cashier' and campus = p_campus))
  order by created_at limit 1;
  if dash is null then
    insert into public.dashboards (module, name, campus) values (p_module, p_name, p_campus) returning id into dash;
  end if;
  if p_module = 'cashier' then update public.dashboards set campus = p_campus, scope = 'campus' where id = dash; end if;
  update public.dashboard_members set is_main = false where dashboard_id = dash and is_main and user_id <> uid;
  insert into public.dashboard_members (dashboard_id, user_id, is_main) values (dash, uid, true)
  on conflict (dashboard_id, user_id) do update set is_main = true;
  return dash;
end;
$$;

do $$
declare
  dash uuid;
  store uuid;
begin
  perform pg_temp.main_admin('test-admin@example.com', 'verification', 'Verification Admin');
  perform pg_temp.main_admin('test-bao@example.com', 'bao', 'Business Affairs Office');

  -- Main Supply Office: needs its own store
  dash := pg_temp.main_admin('test-supply@example.com', 'supply_office', 'Sorsogon State University – Main Campus');
  select store_id into store from public.dashboards where id = dash;
  if store is null then
    insert into public.seller_profiles (org_name, status, campus, category)
    values ('SorSU Supply Office – Main Campus', 'active', 'sorsogon_city_main', 'University Supply Office') returning id into store;
    update public.dashboards set store_id = store where id = dash;
  end if;

  -- Bulan branch and the org seller: their store is created automatically with the dashboard
  perform pg_temp.main_admin('test-branch@example.com', 'cashier', 'Sorsogon State University – Bulan Campus', 'bulan');
  dash := pg_temp.main_admin('test-seller@example.com', 'seller', 'CICT Student Council (Test)', 'bulan');
  select store_id into store from public.dashboards where id = dash;
  update public.seller_profiles set org_name = 'CICT Student Council (Test)', campus = 'bulan', department = 'bulan.cict',
    category = 'Student Organization', status = 'active',
    pickup_location = 'CICT Building, Room 101, SorSU Bulan Campus', store_hours = 'Mon–Fri, 8:00 AM – 5:00 PM'
  where id = store;
  -- A campus organization (pays royalty on official-logo items)
  insert into public.seller_royalty_classifications (store_id, is_organization) values (store, true)
  on conflict (store_id) do update set is_organization = true;
end $$;

-- ── 3. One live product for the tests: Available, ₱100, plenty of stock, no sizes ──
do $$
declare
  store uuid;
begin
  select d.store_id into store from public.dashboards d where d.module = 'seller' and d.name = 'CICT Student Council (Test)';
  if not exists (select 1 from public.products where seller_id = store and name = 'Test Shirt for Click-Through Tests') then
    insert into public.products (seller_id, name, description, category, price, stock, badge, status, image_url, images)
    values (store, 'Test Shirt for Click-Through Tests', 'Used by the automatic tests. Not a real product.',
            'Merch & Souvenirs', 100, 500, 'Available', 'approved', '/placeholder.jpg', array['/placeholder.jpg']);
  end if;
  -- Top up stock each run so the checkout test never runs out
  update public.products set stock = greatest(stock, 500), status = 'approved'
  where seller_id = store and name = 'Test Shirt for Click-Through Tests';
end $$;

-- ── 4. Copy these lines into .env.test ─────────────────────────────────────
select line from (values
  (1, 'TEST_BUYER_EMAIL=test-buyer@example.com'),
  (2, 'TEST_BUYER_PASSWORD=UniTest#2026'),
  (3, 'TEST_SELLER_EMAIL=test-seller@example.com'),
  (4, 'TEST_SELLER_PASSWORD=UniTest#2026'),
  (5, 'TEST_ADMIN_EMAIL=test-admin@example.com'),
  (6, 'TEST_ADMIN_PASSWORD=UniTest#2026'),
  (7, 'TEST_PRODUCT_ID=' || (select p.id::text from public.products p where p.name = 'Test Shirt for Click-Through Tests' limit 1))
) as t(n, line) order by n;
