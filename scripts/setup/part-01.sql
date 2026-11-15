-- ============================================================
-- UniMerch — full setup for a NEW, empty Supabase project · PART 1 of 6
-- Contains: 00_profile_columns.sql, 1_tables.sql, 2_storage.sql, 3_columns.sql, 4_verification_admin.sql, 5_seller_ecosystem.sql, 7_verification_apply.sql, 8_verification_storage.sql, 9_admin_modules.sql, 10_dashboards.sql, 11_storefront.sql, 12_profile_rules.sql, 13_orders_pickup.sql, 15_bao_bi.sql
-- Run the parts IN ORDER (part 1, then 2, …). Each should end with "Success".
-- If a part shows an error, stop and send the error message. Don't skip ahead.
-- (Same content as scripts/setup_all.sql, split so each paste is small enough for the SQL Editor.)
-- ============================================================

-- ############################################################
-- ## 00_profile_columns.sql
-- ############################################################

-- ============================================================
-- UniMerch — make sure the profiles table has every column the app uses.
-- Fixes errors like: "Could not find the 'campus' column of 'profiles' in the schema cache".
-- Run in Supabase SQL Editor (paste the WHOLE file). Safe to re-run any time.
-- ============================================================

-- The profiles table itself (fresh projects don't have it yet).
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade
);
alter table public.profiles enable row level security;

drop policy if exists "users read own profile" on public.profiles;
create policy "users read own profile" on public.profiles for select using (auth.uid() = id);
drop policy if exists "users insert own profile" on public.profiles;
create policy "users insert own profile" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles for update using (auth.uid() = id);

-- Every new sign-up gets a profile row.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Profiles for accounts that already exist
insert into public.profiles (id) select id from auth.users on conflict (id) do nothing;

alter table public.profiles add column if not exists full_name            text;
alter table public.profiles add column if not exists role                   text not null default 'buyer';
alter table public.profiles add column if not exists affiliation          text not null default 'external';
alter table public.profiles add column if not exists verification_status  text not null default 'unverified';
alter table public.profiles add column if not exists is_identity_verified boolean not null default false;
alter table public.profiles add column if not exists student_employee_id  text;
alter table public.profiles add column if not exists course               text;
alter table public.profiles add column if not exists department           text;
alter table public.profiles add column if not exists campus               text;
alter table public.profiles add column if not exists contact              text;
alter table public.profiles add column if not exists birthday             date;
alter table public.profiles add column if not exists avatar_url           text;
alter table public.profiles add column if not exists account_status       text not null default 'active';
alter table public.profiles add column if not exists created_at           timestamptz not null default now();

-- Tell Supabase's API to pick up the new columns immediately (clears the "schema cache" error).


-- ############################################################
-- ## 1_tables.sql
-- ############################################################

-- ============================================================
-- UniMerch  — STEP 1: Run this first in Supabase SQL Editor
-- Creates all tables, RLS, and policies. No storage.
-- ============================================================

-- ── Products ──────────────────────────────────────────────────
create table if not exists public.products (
  id           uuid          primary key default gen_random_uuid(),
  seller_id    uuid          not null references auth.users(id) on delete cascade,
  name         text          not null,
  description  text,
  category     text          not null default 'General',
  price        numeric(10,2) not null check (price >= 0),
  image_url    text,
  stock        integer       not null default 0 check (stock >= 0),
  status       text          not null default 'pending'
               check (status in ('pending','approved','rejected')),
  bao_comment  text,
  badge        text          not null default 'Available'
               check (badge in ('Available','Pre-Order','Interest Check','Sold Out')),
  created_at   timestamptz   not null default now(),
  updated_at   timestamptz   not null default now()
);

-- ── Cart Items ────────────────────────────────────────────────
create table if not exists public.cart_items (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users(id) on delete cascade,
  product_id uuid        not null references public.products(id) on delete cascade,
  quantity   integer     not null default 1 check (quantity > 0),
  variant    text,
  created_at timestamptz not null default now()
);

-- ── Orders ────────────────────────────────────────────────────
create table if not exists public.orders (
  id             uuid          primary key default gen_random_uuid(),
  buyer_id       uuid          not null references auth.users(id) on delete cascade,
  status         text          not null default 'pending'
                 check (status in ('pending','paid','ready_for_pickup','completed','cancelled')),
  total          numeric(10,2) not null check (total >= 0),
  payment_method text          not null,
  receipt_url    text,
  notes          text,
  created_at     timestamptz   not null default now()
);

-- ── Order Items ───────────────────────────────────────────────
create table if not exists public.order_items (
  id                uuid          primary key default gen_random_uuid(),
  order_id          uuid          not null references public.orders(id) on delete cascade,
  product_id        uuid          references public.products(id) on delete set null,
  seller_id         uuid          not null references auth.users(id) on delete cascade,
  quantity          integer       not null check (quantity > 0),
  unit_price        numeric(10,2) not null check (unit_price >= 0),
  variant           text,
  product_name      text          not null,
  product_image_url text
);

-- ── Product Messages ──────────────────────────────────────────
create table if not exists public.product_messages (
  id         uuid        primary key default gen_random_uuid(),
  product_id uuid        not null references public.products(id) on delete cascade,
  sender_id  uuid        not null references auth.users(id) on delete cascade,
  message    text        not null,
  created_at timestamptz not null default now()
);

-- ── Seller Org Profiles ───────────────────────────────────────
create table if not exists public.seller_profiles (
  id            uuid        primary key references auth.users(id) on delete cascade,
  org_name      text        not null,
  description   text,
  category      text,
  gcash_number  text,
  gcash_qr_url  text,
  created_by    uuid        references auth.users(id),
  status        text        not null default 'active'
                check (status in ('active','suspended','pending')),
  created_at    timestamptz not null default now()
);

-- ── Extra profile columns (added later) ──────────────────────
alter table public.profiles add column if not exists student_employee_id text;
alter table public.profiles add column if not exists department           text;
alter table public.profiles add column if not exists contact              text;
alter table public.profiles add column if not exists birthday             date;
alter table public.profiles add column if not exists avatar_url           text;

-- Campus identity — required for verified members/sellers, not applicable to guest/external accounts.
alter table public.profiles add column if not exists campus text;
alter table public.profiles drop constraint if exists profiles_campus_check;
alter table public.profiles add constraint profiles_campus_check
  check (campus is null or campus in ('sorsogon_city_main','bulan','castilla','magallanes','sorsogon_city_baribag')) not valid;

alter table public.seller_profiles add column if not exists campus text;
alter table public.seller_profiles drop constraint if exists seller_profiles_campus_check;
alter table public.seller_profiles add constraint seller_profiles_campus_check
  check (campus is null or campus in ('sorsogon_city_main','bulan','castilla','magallanes','sorsogon_city_baribag')) not valid;

-- Update orders status constraint if table already existed with old values
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('pending','paid','partially_paid','ready_for_pickup','completed','cancelled')) not valid;

-- ── Row Level Security ────────────────────────────────────────
alter table public.products         enable row level security;
alter table public.cart_items       enable row level security;
alter table public.orders           enable row level security;
alter table public.order_items      enable row level security;
alter table public.product_messages enable row level security;
alter table public.seller_profiles  enable row level security;

-- Products
drop policy if exists "approved products are public"        on public.products;
drop policy if exists "sellers view own products"           on public.products;
drop policy if exists "sellers insert products"             on public.products;
drop policy if exists "sellers update own products"         on public.products;
drop policy if exists "sellers delete own pending products" on public.products;
drop policy if exists "bao can manage all products"         on public.products;

create policy "approved products are public"
  on public.products for select using (status = 'approved');

create policy "sellers view own products"
  on public.products for select using (auth.uid() = seller_id);

create policy "sellers insert products"
  on public.products for insert with check (auth.uid() = seller_id);

create policy "sellers update own products"
  on public.products for update using (auth.uid() = seller_id);

create policy "sellers delete own pending products"
  on public.products for delete using (auth.uid() = seller_id and status = 'pending');

create policy "bao can manage all products"
  on public.products for all
  using (exists (select 1 from public.profiles where id = auth.uid() and role in ('bao','admin')));

-- Cart
drop policy if exists "users manage own cart" on public.cart_items;
create policy "users manage own cart"
  on public.cart_items for all using (auth.uid() = user_id);

-- Security definer helpers break the orders ↔ order_items RLS recursion
create or replace function public.auth_seller_has_order(p_order_id uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.order_items
    where order_items.order_id = p_order_id
    and   order_items.seller_id = auth.uid()
  );
$$;

create or replace function public.auth_buyer_has_order(p_order_id uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.orders
    where id = p_order_id
    and   buyer_id = auth.uid()
  );
$$;

-- Orders
drop policy if exists "buyers insert orders"                on public.orders;
drop policy if exists "buyers read own orders"              on public.orders;
drop policy if exists "sellers read orders with their items" on public.orders;
drop policy if exists "sellers update their orders"         on public.orders;

create policy "buyers insert orders"
  on public.orders for insert with check (auth.uid() = buyer_id);

create policy "buyers read own orders"
  on public.orders for select using (auth.uid() = buyer_id);

create policy "sellers read orders with their items"
  on public.orders for select
  using (public.auth_seller_has_order(id));

create policy "sellers update their orders"
  on public.orders for update
  using (public.auth_seller_has_order(id))
  with check (status in ('pending','paid','partially_paid','ready_for_pickup','completed','cancelled'));

-- Order items
drop policy if exists "insert order items for own order" on public.order_items;
drop policy if exists "read own order items"             on public.order_items;

create policy "insert order items for own order"
  on public.order_items for insert
  with check (public.auth_buyer_has_order(order_id));

create policy "read own order items"
  on public.order_items for select
  using (
    public.auth_buyer_has_order(order_id)
    or auth.uid() = seller_id
  );

-- Product messages
drop policy if exists "product message readers" on public.product_messages;
drop policy if exists "product message senders" on public.product_messages;

create policy "product message readers"
  on public.product_messages for select
  using (
    auth.uid() = sender_id
    or exists (select 1 from public.products where id = product_id and seller_id = auth.uid())
    or exists (select 1 from public.profiles where id = auth.uid() and role in ('bao','admin'))
  );

create policy "product message senders"
  on public.product_messages for insert
  with check (
    auth.uid() = sender_id and (
      exists (select 1 from public.products where id = product_id and seller_id = auth.uid())
      or exists (select 1 from public.profiles where id = auth.uid() and role in ('bao','admin'))
    )
  );

-- Seller profiles
drop policy if exists "anyone reads seller profiles"      on public.seller_profiles;
drop policy if exists "seller updates own profile"        on public.seller_profiles;
drop policy if exists "admin inserts seller profiles" on public.seller_profiles;

create policy "anyone reads seller profiles"
  on public.seller_profiles for select using (true);

create policy "seller updates own profile"
  on public.seller_profiles for update using (auth.uid() = id);

create policy "admin inserts seller profiles"
  on public.seller_profiles for insert
  with check (exists (select 1 from public.profiles where id = auth.uid() and role in ('admin')));


-- ############################################################
-- ## 2_storage.sql
-- ############################################################

-- ============================================================
-- UniMerch — STEP 2: Run AFTER step 1.
-- Creates Storage buckets via Supabase Dashboard OR this SQL.
-- If this step errors, create the buckets manually in
-- Dashboard → Storage → New Bucket instead.
-- ============================================================

-- Buckets (may require superuser; skip if you create them manually)
insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('order-receipts', 'order-receipts', true)
on conflict (id) do nothing;

-- Verification documents (school ID / COR) — private, contains PII
insert into storage.buckets (id, name, public)
values ('verification-docs', 'verification-docs', false)
on conflict (id) do nothing;

-- Security-definer helper (redefined here too so this script works standalone)
create or replace function public.is_staff()
returns boolean
language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin','bao','supply_office')
  );
$$;

-- Storage upload policies
drop policy if exists "authenticated can upload product images" on storage.objects;
drop policy if exists "product images are public"              on storage.objects;
drop policy if exists "authenticated can upload receipts"      on storage.objects;
drop policy if exists "receipts are public"                    on storage.objects;
drop policy if exists "users upload own verification docs"     on storage.objects;
drop policy if exists "users read own verification docs"       on storage.objects;
drop policy if exists "staff read verification docs"           on storage.objects;

create policy "authenticated can upload product images"
  on storage.objects for insert
  with check (bucket_id = 'product-images' and auth.role() = 'authenticated');

create policy "product images are public"
  on storage.objects for select using (bucket_id = 'product-images');

create policy "authenticated can upload receipts"
  on storage.objects for insert
  with check (bucket_id = 'order-receipts' and auth.role() = 'authenticated');

create policy "receipts are public"
  on storage.objects for select using (bucket_id = 'order-receipts');

-- Verification docs are namespaced by uploader's user id: "<user_id>/<file>"
create policy "users upload own verification docs"
  on storage.objects for insert
  with check (bucket_id = 'verification-docs' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "users read own verification docs"
  on storage.objects for select
  using (bucket_id = 'verification-docs' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "staff read verification docs"
  on storage.objects for select
  using (bucket_id = 'verification-docs' and public.is_staff());



-- ############################################################
-- ## 3_columns.sql
-- ############################################################

-- ============================================================
-- UniMerch — STEP 3: Additional columns (run after step 1)
-- Safe to run multiple times (uses IF NOT EXISTS / IF EXISTS)
-- ============================================================

-- Extra product columns
alter table public.products add column if not exists images     text[]  default ARRAY[]::text[];
alter table public.products add column if not exists variations jsonb   default '[]'::jsonb;
alter table public.products add column if not exists tags       text[]  default ARRAY[]::text[];
alter table public.products add column if not exists sku        text;

-- Extra order columns
alter table public.orders add column if not exists reference_number text;
alter table public.orders add column if not exists buyer_note       text;
alter table public.orders add column if not exists amount_paid      numeric(10,2);

-- Add partially_paid to orders status constraint
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('pending','paid','partially_paid','ready_for_pickup','completed','cancelled')) not valid;

-- Seller profile payment columns
alter table public.seller_profiles add column if not exists gcash_qr_url         text;
alter table public.seller_profiles add column if not exists bank_qr_url          text;
alter table public.seller_profiles add column if not exists bank_account_name    text;
alter table public.seller_profiles add column if not exists bank_account_number  text;
alter table public.seller_profiles add column if not exists gcash_number         text;


-- ############################################################
-- ## 4_verification_admin.sql
-- ############################################################

-- ============================================================
-- UniMerch — Verification Admin schema
-- Run in: Supabase Dashboard → SQL Editor → New query → Run
-- Safe to run multiple times (IF NOT EXISTS / IF EXISTS everywhere).
--
-- Adds what the secondary "Verification Admin" dashboard (/admin) needs:
--   • profiles.account_status        — disable / suspend / flag accounts
--   • verification_requests          — the queue (pending/under_review/…)
--   • verification_audit_log         — who verified, when, why
--   • identity_change_requests       — name/department/ID correction requests
-- ============================================================

create extension if not exists pgcrypto;

-- ── Account control ─────────────────────────────────────────────
alter table public.profiles add column if not exists account_status text not null default 'active'
  check (account_status in ('active', 'suspended', 'flagged'));

-- ── Verification queue ──────────────────────────────────────────
create table if not exists public.verification_requests (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references public.profiles(id) on delete cascade,
  full_name            text not null,
  student_employee_id  text not null,
  department           text,
  claimed_affiliation  text not null default 'student'
                       check (claimed_affiliation in ('student','faculty','staff','alumni','external')),
  document_type        text not null default 'school_id' check (document_type in ('school_id','cor')),
  document_url         text,
  status               text not null default 'pending'
                       check (status in ('pending','under_review','approved','rejected','needs_resubmission')),
  reviewed_by          uuid references public.profiles(id),
  review_reason        text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists verification_requests_user_id_idx on public.verification_requests(user_id);
create index if not exists verification_requests_status_idx on public.verification_requests(status);
-- one-identity-per-account: a given ID number can only be claimed by one user
create unique index if not exists verification_requests_id_number_unique
  on public.verification_requests(student_employee_id) where status = 'approved';

alter table public.verification_requests enable row level security;

drop policy if exists "staff manage verification requests" on public.verification_requests;
create policy "staff manage verification requests"
  on public.verification_requests for all
  using (public.is_staff())
  with check (public.is_staff());

drop policy if exists "users manage own verification requests" on public.verification_requests;
create policy "users manage own verification requests"
  on public.verification_requests for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ── Audit trail ──────────────────────────────────────────────────
create table if not exists public.verification_audit_log (
  id           uuid primary key default gen_random_uuid(),
  request_id   uuid references public.verification_requests(id) on delete set null,
  user_id      uuid references public.profiles(id) on delete set null,
  actor_id     uuid references public.profiles(id),
  action       text not null,
  reason       text,
  created_at   timestamptz not null default now()
);

alter table public.verification_audit_log enable row level security;

drop policy if exists "staff read audit log" on public.verification_audit_log;
create policy "staff read audit log"
  on public.verification_audit_log for select
  using (public.is_staff());

drop policy if exists "staff write audit log" on public.verification_audit_log;
create policy "staff write audit log"
  on public.verification_audit_log for insert
  with check (public.is_staff());

-- ── Identity change requests ─────────────────────────────────────
create table if not exists public.identity_change_requests (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles(id) on delete cascade,
  field            text not null check (field in ('full_name','department','student_employee_id')),
  current_value    text,
  requested_value  text not null,
  status           text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at       timestamptz not null default now()
);

alter table public.identity_change_requests enable row level security;

drop policy if exists "staff manage identity change requests" on public.identity_change_requests;
create policy "staff manage identity change requests"
  on public.identity_change_requests for all
  using (public.is_staff())
  with check (public.is_staff());

drop policy if exists "users manage own identity change requests" on public.identity_change_requests;
create policy "users manage own identity change requests"
  on public.identity_change_requests for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);


-- ############################################################
-- ## 5_seller_ecosystem.sql
-- ############################################################

-- ============================================================
-- UniMerch — Seller & Product Ecosystem schema
-- Run in: Supabase Dashboard → SQL Editor → New query → Run
-- Safe to run multiple times (IF NOT EXISTS / IF EXISTS everywhere).
--
-- Adds:
--   • products.is_restricted / allowed_roles   — role-gated product visibility
--   • products.has_logo / royalty_*            — BAO-controlled logo royalty
--   • products 'draft' status                  — Save as Draft vs Publish
--   • seller_profiles.qr_status / qr_updated_at / rating(_count) — e-wallet QR + storefront rating
--   • bao_settings                             — singleton row, global royalty %
--   • seller_follows                           — buyer follows seller (storefront)
-- ============================================================

-- ── Products: restriction + royalty + draft status ─────────────
alter table public.products add column if not exists is_restricted      boolean       not null default false;
alter table public.products add column if not exists allowed_roles      text[]        not null default array[]::text[];
alter table public.products add column if not exists has_logo           boolean       not null default false;
alter table public.products add column if not exists royalty_percentage numeric(5,2)  not null default 0;
alter table public.products add column if not exists royalty_amount     numeric(10,2) not null default 0;
alter table public.products add column if not exists final_price        numeric(10,2);
alter table public.products add column if not exists is_royalty_product boolean       not null default false;

update public.products set final_price = price where final_price is null;

alter table public.products drop constraint if exists products_status_check;
alter table public.products add constraint products_status_check
  check (status in ('draft','pending','approved','rejected')) not valid;

-- ── Seller profiles: e-wallet QR status + storefront rating ───
-- Defensive re-adds: some projects never re-ran the scripts that first added these.
alter table public.seller_profiles add column if not exists campus       text;
alter table public.seller_profiles add column if not exists gcash_number text;
alter table public.seller_profiles add column if not exists qr_status     text not null default 'inactive'
  check (qr_status in ('inactive','active'));
alter table public.seller_profiles add column if not exists qr_updated_at timestamptz;
alter table public.seller_profiles add column if not exists rating        numeric(3,2) not null default 0;
alter table public.seller_profiles add column if not exists rating_count  integer      not null default 0;

-- ── BAO settings (single row, id = 1) ──────────────────────────
create table if not exists public.bao_settings (
  id                       smallint    primary key default 1 check (id = 1),
  global_royalty_percentage numeric(5,2) not null default 3,
  updated_at               timestamptz not null default now()
);
insert into public.bao_settings (id, global_royalty_percentage)
values (1, 3)
on conflict (id) do nothing;

alter table public.bao_settings enable row level security;

drop policy if exists "authenticated read bao settings" on public.bao_settings;
create policy "authenticated read bao settings"
  on public.bao_settings for select using (auth.role() = 'authenticated');

drop policy if exists "staff manage bao settings" on public.bao_settings;
create policy "staff manage bao settings"
  on public.bao_settings for all
  using (public.is_staff())
  with check (public.is_staff());

-- ── Seller follows (storefront "Follow Seller") ────────────────
create table if not exists public.seller_follows (
  id          uuid        primary key default gen_random_uuid(),
  follower_id uuid        not null references auth.users(id) on delete cascade,
  seller_id   uuid        not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (follower_id, seller_id)
);

alter table public.seller_follows enable row level security;

drop policy if exists "anyone can read follows" on public.seller_follows;
create policy "anyone can read follows"
  on public.seller_follows for select using (true);

drop policy if exists "users manage own follows" on public.seller_follows;
create policy "users manage own follows"
  on public.seller_follows for all
  using (auth.uid() = follower_id)
  with check (auth.uid() = follower_id);

-- ── Role-based product visibility (strict enforcement at DB level) ──
create or replace function public.viewer_role_allowed(allowed text[])
returns boolean
language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = any(allowed)
  );
$$;

drop policy if exists "approved products are public" on public.products;
create policy "approved products are public"
  on public.products for select
  using (
    status = 'approved'
    and (
      is_restricted = false
      or public.is_staff()
      or public.viewer_role_allowed(allowed_roles)
    )
  );

-- ── Root-cause fix: sellers could never create their own storefront row ──
-- the old insert policy only allowed admin accounts to insert,
-- so any seller not onboarded through the admin flow had no
-- seller_profiles row (org name, QR, storefront) and no way to create one —
-- the "Save Shop Settings" upsert silently failed under this policy.
drop policy if exists "admin inserts seller profiles" on public.seller_profiles;
create policy "admin inserts seller profiles"
  on public.seller_profiles for insert
  with check (
    exists (select 1 from public.profiles where id = auth.uid() and role in ('admin'))
    or auth.uid() = id
  );



-- ############################################################
-- ## 7_verification_apply.sql
-- ############################################################

-- ============================================================
-- UniMerch — "Apply for verification" (buyer profile → Verification Admin)
-- Run in Supabase SQL Editor. Safe to re-run.
-- Standalone: creates verification_requests if missing. Still run 4_verification_admin.sql for the audit log + identity-change tables.
--   • verification_requests.cor_url — second document (students: COR + ID; employees: ID only)
--   • is_staff() limited to admin / bao / supply office
--   • restricted products unlock by role OR by verified affiliation
--     (student / faculty / staff / alumni), granted only when the Verification Admin approves
--   • trigger: users cannot self-verify or change affiliation once verified
-- ============================================================

-- Profile columns the verification flow relies on (no-ops if already present)
alter table public.profiles add column if not exists affiliation text not null default 'external';
alter table public.profiles add column if not exists verification_status text not null default 'unverified';
alter table public.profiles add column if not exists is_identity_verified boolean not null default false;
alter table public.profiles add column if not exists student_employee_id text;
alter table public.profiles add column if not exists department text;

-- Same table as scripts/4_verification_admin.sql, so this script also works standalone.
create extension if not exists pgcrypto;

create table if not exists public.verification_requests (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references public.profiles(id) on delete cascade,
  full_name            text not null,
  student_employee_id  text not null,
  department           text,
  claimed_affiliation  text not null default 'student'
                       check (claimed_affiliation in ('student','faculty','staff','alumni','external')),
  document_type        text not null default 'school_id' check (document_type in ('school_id','cor')),
  document_url         text,
  status               text not null default 'pending'
                       check (status in ('pending','under_review','approved','rejected','needs_resubmission')),
  reviewed_by          uuid references public.profiles(id),
  review_reason        text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists verification_requests_user_id_idx on public.verification_requests(user_id);
create index if not exists verification_requests_status_idx on public.verification_requests(status);

alter table public.verification_requests add column if not exists cor_url text;

alter table public.verification_requests enable row level security;

drop policy if exists "users manage own verification requests" on public.verification_requests;
create policy "users manage own verification requests"
  on public.verification_requests for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create or replace function public.is_staff()
returns boolean
language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin','bao','supply_office')
  );
$$;

create or replace function public.viewer_role_allowed(allowed text[])
returns boolean
language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and (
        role = any(allowed)
        or (coalesce(is_identity_verified, false) and affiliation = any(allowed))
      )
  );
$$;

create or replace function public.guard_profile_verification()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- SQL editor / service role (no auth.uid) and staff may change anything
  if auth.uid() is null or public.is_staff() then
    return new;
  end if;
  if new.is_identity_verified is distinct from old.is_identity_verified
     or (new.verification_status = 'approved' and old.verification_status is distinct from 'approved') then
    raise exception 'Only a Verification Admin can verify an account';
  end if;
  if coalesce(old.is_identity_verified, false) and new.affiliation is distinct from old.affiliation then
    raise exception 'Affiliation of a verified account can only be changed by a Verification Admin';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_verification on public.profiles;
create trigger guard_profile_verification before update on public.profiles for each row execute procedure public.guard_profile_verification();

-- Staff (admin / bao / supply office) can review every request
drop policy if exists "staff manage verification requests" on public.verification_requests;
create policy "staff manage verification requests"
  on public.verification_requests for all
  using (public.is_staff())
  with check (public.is_staff());


-- ############################################################
-- ## 8_verification_storage.sql
-- ############################################################

-- ============================================================
-- UniMerch — Storage for verification documents (I.D. / COR)
-- Run in Supabase SQL Editor after 7_verification_apply.sql. Safe to re-run.
-- If the bucket insert errors, create it manually:
--   Dashboard → Storage → New bucket → name "verification-docs", Public OFF
-- ============================================================

insert into storage.buckets (id, name, public)
values ('verification-docs', 'verification-docs', false)
on conflict (id) do nothing;

-- Files are stored as "<user_id>/<file>", so users can only touch their own folder.
drop policy if exists "users upload own verification docs" on storage.objects;
create policy "users upload own verification docs"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'verification-docs' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "users read own verification docs" on storage.objects;
create policy "users read own verification docs"
  on storage.objects for select to authenticated
  using (bucket_id = 'verification-docs' and (storage.foldername(name))[1] = auth.uid()::text);

-- Verification Admin / BAO can open any uploaded document (signed links on /admin)
drop policy if exists "staff read verification docs" on storage.objects;
create policy "staff read verification docs"
  on storage.objects for select to authenticated
  using (bucket_id = 'verification-docs' and public.is_staff());


-- ############################################################
-- ## 9_admin_modules.sql
-- ############################################################

-- ============================================================
-- UniMerch — Verification Admin modules
-- Run in Supabase SQL Editor AFTER 7_verification_apply.sql and 8_verification_storage.sql.
-- Safe to re-run. Paste and run the WHOLE file.
--
--   • verification_audit_log  — activity log for every admin action
--   • profile_change_log      — history of every change to a user's profile (auto, via trigger)
--   • id_number_taken()       — one account per I.D. number (checked at sign-up + verification)
--   • unique verified I.D.    — DB-level guarantee: one verified account per I.D. number
--   • guards                  — users can't self-verify or change their own role
-- ============================================================

create extension if not exists pgcrypto;

-- ── Activity log (same shape as scripts/4_verification_admin.sql) ──────────
create table if not exists public.verification_audit_log (
  id           uuid primary key default gen_random_uuid(),
  request_id   uuid references public.verification_requests(id) on delete set null,
  user_id      uuid references public.profiles(id) on delete set null,
  actor_id     uuid references public.profiles(id),
  action       text not null,
  reason       text,
  created_at   timestamptz not null default now()
);
create index if not exists verification_audit_log_created_idx on public.verification_audit_log(created_at desc);

alter table public.verification_audit_log enable row level security;
drop policy if exists "staff read audit log" on public.verification_audit_log;
create policy "staff read audit log" on public.verification_audit_log for select using (public.is_staff());
drop policy if exists "staff write audit log" on public.verification_audit_log;
create policy "staff write audit log" on public.verification_audit_log for insert with check (public.is_staff());

-- ── Profile change history ─────────────────────────────────────────────────
alter table public.profiles add column if not exists account_status text not null default 'active';
alter table public.profiles add column if not exists contact text;
alter table public.profiles add column if not exists birthday date;
alter table public.profiles add column if not exists campus text;

create table if not exists public.profile_change_log (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  changed_by  uuid,
  field       text not null,
  old_value   text,
  new_value   text,
  created_at  timestamptz not null default now()
);
create index if not exists profile_change_log_user_idx on public.profile_change_log(user_id, created_at desc);

alter table public.profile_change_log enable row level security;
drop policy if exists "staff read profile changes" on public.profile_change_log;
create policy "staff read profile changes" on public.profile_change_log for select using (public.is_staff());

create or replace function public.log_profile_changes()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k text;
  o jsonb := to_jsonb(old);
  n jsonb := to_jsonb(new);
begin
  foreach k in array array['full_name','role','affiliation','student_employee_id','department','campus',
                           'contact','birthday','account_status','verification_status','is_identity_verified'] loop
    if (o -> k) is distinct from (n -> k) then
      insert into public.profile_change_log (user_id, changed_by, field, old_value, new_value)
      values (new.id, auth.uid(), k, o ->> k, n ->> k);
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists log_profile_changes on public.profiles;
create trigger log_profile_changes after update on public.profiles for each row execute procedure public.log_profile_changes();

-- ── Guards: no self-verification, no self-promotion ────────────────────────
create or replace function public.guard_profile_verification()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- SQL editor / service role (no auth.uid) and staff may change anything
  if auth.uid() is null or public.is_staff() then
    return new;
  end if;
  if new.role is distinct from old.role then
    raise exception 'Only an administrator can change account roles';
  end if;
  if new.is_identity_verified is distinct from old.is_identity_verified
     or (new.verification_status = 'approved' and old.verification_status is distinct from 'approved') then
    raise exception 'Only a Verification Admin can verify an account';
  end if;
  if coalesce(old.is_identity_verified, false) and new.affiliation is distinct from old.affiliation then
    raise exception 'Affiliation of a verified account can only be changed by a Verification Admin';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_verification on public.profiles;
create trigger guard_profile_verification before update on public.profiles for each row execute procedure public.guard_profile_verification();

-- New rows created by the user themselves always start unverified.
create or replace function public.guard_profile_insert()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_staff() then
    new.is_identity_verified := false;
    new.verification_status := 'unverified';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_insert on public.profiles;
create trigger guard_profile_insert before insert on public.profiles for each row execute procedure public.guard_profile_insert();

-- ── One account per I.D. number ────────────────────────────────────────────
create or replace function public.id_number_taken(p_id text)
returns boolean
language sql security definer set search_path = public stable as $$
  select exists (
      select 1 from public.profiles
      where student_employee_id = trim(p_id) and id is distinct from auth.uid()
    )
    or exists (
      select 1 from public.verification_requests
      where student_employee_id = trim(p_id)
        and user_id is distinct from auth.uid()
        and status in ('pending','under_review','approved')
    );
$$;
grant execute on function public.id_number_taken(text) to anon, authenticated;

-- Sign-up used to mark every buyer verified automatically. Reset buyers who were never
-- approved through the Verification Queue so they go through the real flow.
update public.profiles p
set is_identity_verified = false, verification_status = 'unverified'
where p.role = 'buyer'
  and coalesce(p.is_identity_verified, false)
  and not exists (
    select 1 from public.verification_requests r where r.user_id = p.id and r.status = 'approved'
  );

-- Hard guarantee: an I.D. number can belong to only one verified account.
-- If existing duplicates block this, resolve them in /admin/duplicates and re-run.
do $$
begin
  create unique index if not exists profiles_verified_id_number_unique
    on public.profiles (student_employee_id)
    where is_identity_verified and student_employee_id is not null;
exception when unique_violation then
  raise notice 'Duplicate verified I.D. numbers exist — resolve them in /admin/duplicates, then re-run this script.';
end;
$$;


-- ############################################################
-- ## 10_dashboards.sql
-- ############################################################

-- ============================================================
-- UniMerch — Dashboards are modules, users are members
-- Run in Supabase SQL Editor AFTER scripts 7, 8 and 9. Paste and run the WHOLE file.
-- Safe to re-run.
--
--   • dashboards          — Verification Admin, BAO, Supply Office, Cashier (one each;
--                           Cashier + Supply Office each own an office store)
--                           + one Seller Dashboard per organization
--   • dashboard_members   — which users manage which dashboard; one Main Admin each,
--                           secondary members get per-page permissions
--   • seller_profiles     — now the ORGANIZATION / STORE record (not a person).
--                           products.seller_id / order_items.seller_id = store id.
--   • access rules        — every rule that used profiles.role now uses membership
--   • migration           — existing admin/bao/supply/cashier/seller accounts become
--                           members (earliest account = Main Admin); roles reset to 'buyer'
-- ============================================================

create extension if not exists pgcrypto;

-- ── 1. Tables ──────────────────────────────────────────────────────────────
create table if not exists public.dashboards (
  id          uuid primary key default gen_random_uuid(),
  module      text not null check (module in ('verification','bao','supply_office','cashier','seller')),
  name        text not null,
  store_id    uuid unique references public.seller_profiles(id) on delete cascade,
  created_by  uuid,
  created_at  timestamptz not null default now()
);
create unique index if not exists dashboards_single_module on public.dashboards(module) where module <> 'seller';

create table if not exists public.dashboard_members (
  dashboard_id uuid not null references public.dashboards(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  is_main      boolean not null default false,
  permissions  text[] not null default array[]::text[],
  added_by     uuid,
  created_at   timestamptz not null default now(),
  primary key (dashboard_id, user_id)
);
create unique index if not exists dashboard_one_main_admin on public.dashboard_members(dashboard_id) where is_main;
create index if not exists dashboard_members_user_idx on public.dashboard_members(user_id);

-- Stores are organizations, not people.
alter table public.seller_profiles alter column id set default gen_random_uuid();
alter table public.seller_profiles drop constraint if exists seller_profiles_id_fkey;
alter table public.products        drop constraint if exists products_seller_id_fkey;
alter table public.order_items     drop constraint if exists order_items_seller_id_fkey;
alter table public.seller_follows  drop constraint if exists seller_follows_seller_id_fkey;
alter table public.seller_profiles add column if not exists campus text;

-- ── 2. Access helpers ──────────────────────────────────────────────────────
create or replace function public.dashboard_access(p_dashboard uuid, p_perm text default null)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.dashboard_members m
    where m.dashboard_id = p_dashboard and m.user_id = auth.uid()
      and (m.is_main or p_perm is null or p_perm = any(m.permissions))
  );
$$;

create or replace function public.is_dashboard_main(p_dashboard uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.dashboard_members m
    where m.dashboard_id = p_dashboard and m.user_id = auth.uid() and m.is_main
  );
$$;

create or replace function public.module_access(p_module text, p_perm text default null)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.dashboards d
    join public.dashboard_members m on m.dashboard_id = d.id
    where d.module = p_module and m.user_id = auth.uid()
      and (m.is_main or p_perm is null or p_perm = any(m.permissions))
  );
$$;

create or replace function public.store_access(p_store uuid, p_perm text default null)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.dashboards d
    join public.dashboard_members m on m.dashboard_id = d.id
    where d.store_id = p_store and m.user_id = auth.uid()
      and (m.is_main or p_perm is null or p_perm = any(m.permissions))
  );
$$;

create or replace function public.is_verification_admin()
returns boolean language sql security definer set search_path = public stable as $$
  select public.module_access('verification');
$$;

create or replace function public.is_verification_main()
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.dashboards d join public.dashboard_members m on m.dashboard_id = d.id
    where d.module = 'verification' and m.user_id = auth.uid() and m.is_main
  );
$$;

-- "Staff" = members of the university management dashboards.
create or replace function public.is_staff()
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.dashboards d join public.dashboard_members m on m.dashboard_id = d.id
    where d.module in ('verification','bao','supply_office') and m.user_id = auth.uid()
  );
$$;

create or replace function public.is_admin()
returns boolean language sql security definer set search_path = public stable as $$
  select public.module_access('verification') or public.module_access('bao');
$$;

-- Look up an account by email to add it to a dashboard (Main Admins / Verification Admin only).
create or replace function public.find_user_by_email(p_email text)
returns table (id uuid, full_name text)
language sql security definer set search_path = public, auth stable as $$
  select u.id, p.full_name
  from auth.users u left join public.profiles p on p.id = u.id
  where lower(u.email) = lower(trim(p_email))
    and (
      exists (select 1 from public.dashboard_members m where m.user_id = auth.uid() and m.is_main)
      or public.module_access('verification', 'organizations')
      or public.module_access('verification', 'dashboards')
    )
  limit 1;
$$;
grant execute on function public.find_user_by_email(text) to authenticated;

-- Emails of a dashboard's members (for the Members page).
create or replace function public.dashboard_member_emails(p_dashboard uuid)
returns table (user_id uuid, email text)
language sql security definer set search_path = public, auth stable as $$
  select m.user_id, u.email::text
  from public.dashboard_members m join auth.users u on u.id = m.user_id
  where m.dashboard_id = p_dashboard
    and (public.dashboard_access(p_dashboard) or public.is_verification_admin());
$$;
grant execute on function public.dashboard_member_emails(uuid) to authenticated;

-- ── 3. Rules for dashboards / members ──────────────────────────────────────
alter table public.dashboards enable row level security;
alter table public.dashboard_members enable row level security;

drop policy if exists "signed-in users read dashboards" on public.dashboards;
create policy "signed-in users read dashboards" on public.dashboards
  for select using (auth.role() = 'authenticated');

drop policy if exists "verification admin manages dashboards" on public.dashboards;
create policy "verification admin manages dashboards" on public.dashboards
  for all using (public.module_access('verification', 'organizations'))
  with check (public.module_access('verification', 'organizations'));

drop policy if exists "members read dashboard members" on public.dashboard_members;
create policy "members read dashboard members" on public.dashboard_members
  for select using (
    user_id = auth.uid() or public.dashboard_access(dashboard_id) or public.is_verification_admin()
  );

drop policy if exists "main admin manages members" on public.dashboard_members;
create policy "main admin manages members" on public.dashboard_members
  for all using (
    public.is_dashboard_main(dashboard_id) or public.is_verification_main()
    or public.module_access('verification', 'organizations') or public.module_access('verification', 'dashboards')
  )
  with check (
    public.is_dashboard_main(dashboard_id) or public.is_verification_main()
    or public.module_access('verification', 'organizations') or public.module_access('verification', 'dashboards')
  );

-- Main Admins' member changes are recorded in the activity log too.
drop policy if exists "main admins log member changes" on public.verification_audit_log;
create policy "main admins log member changes" on public.verification_audit_log
  for insert with check (
    actor_id = auth.uid()
    and action in ('member_added','member_removed','member_permissions','main_admin_changed')
    and exists (select 1 from public.dashboard_members m where m.user_id = auth.uid() and m.is_main)
  );

-- Co-members of a dashboard can see each other's profiles (Members page).
drop policy if exists "dashboard co-members read profiles" on public.profiles;
create policy "dashboard co-members read profiles" on public.profiles
  for select using (
    exists (
      select 1 from public.dashboard_members a
      join public.dashboard_members b on b.dashboard_id = a.dashboard_id
      where a.user_id = auth.uid() and b.user_id = profiles.id
    )
  );

-- ── 4. Store data: membership instead of "seller_id = me" ───────────────────
drop policy if exists "sellers view own products"           on public.products;
drop policy if exists "sellers insert products"             on public.products;
drop policy if exists "sellers update own products"         on public.products;
drop policy if exists "sellers delete own pending products" on public.products;
drop policy if exists "bao can manage all products"         on public.products;
drop policy if exists "store members view products"         on public.products;
drop policy if exists "store members insert products"       on public.products;
drop policy if exists "store members update products"       on public.products;
drop policy if exists "store members delete products"       on public.products;
drop policy if exists "offices manage all products"         on public.products;

create policy "store members view products" on public.products
  for select using (public.store_access(seller_id));
create policy "store members insert products" on public.products
  for insert with check (public.store_access(seller_id, 'products'));
create policy "store members update products" on public.products
  for update using (public.store_access(seller_id, 'products'));
create policy "store members delete products" on public.products
  for delete using (public.store_access(seller_id, 'products') and status in ('pending','draft','rejected'));
create policy "offices manage all products" on public.products
  for all using (public.module_access('bao') or public.module_access('supply_office'))
  with check (public.module_access('bao') or public.module_access('supply_office'));

create or replace function public.auth_seller_has_order(p_order_id uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.order_items oi
    where oi.order_id = p_order_id and public.store_access(oi.seller_id, 'orders')
  );
$$;

drop policy if exists "read own order items" on public.order_items;
create policy "read own order items" on public.order_items
  for select using (public.auth_buyer_has_order(order_id) or public.store_access(seller_id, 'orders'));

drop policy if exists "product message readers" on public.product_messages;
drop policy if exists "product message senders" on public.product_messages;
create policy "product message readers" on public.product_messages
  for select using (
    auth.uid() = sender_id
    or exists (select 1 from public.products p where p.id = product_id and public.store_access(p.seller_id, 'messages'))
    or public.module_access('bao')
  );
create policy "product message senders" on public.product_messages
  for insert with check (
    auth.uid() = sender_id and (
      exists (select 1 from public.products p where p.id = product_id and public.store_access(p.seller_id, 'messages'))
      or public.module_access('bao')
    )
  );

drop policy if exists "seller updates own profile"        on public.seller_profiles;
drop policy if exists "registrar inserts seller profiles" on public.seller_profiles;
drop policy if exists "admin inserts seller profiles"     on public.seller_profiles;
drop policy if exists "store members update storefront"   on public.seller_profiles;
drop policy if exists "verification admin creates stores" on public.seller_profiles;
create policy "store members update storefront" on public.seller_profiles
  for update using (
    public.store_access(id, 'storefront') or public.module_access('verification', 'organizations') or public.module_access('bao')
  );
create policy "verification admin creates stores" on public.seller_profiles
  for insert with check (public.module_access('verification', 'organizations'));

-- ── 5. Verification data: Verification Admin dashboard only ────────────────
drop policy if exists "staff manage verification requests" on public.verification_requests;
create policy "staff manage verification requests" on public.verification_requests
  for all using (public.is_verification_admin()) with check (public.is_verification_admin());

drop policy if exists "staff read verification docs" on storage.objects;
create policy "staff read verification docs" on storage.objects
  for select to authenticated
  using (bucket_id = 'verification-docs' and public.is_verification_admin());

-- Restricted products unlock by verified affiliation only.
create or replace function public.viewer_role_allowed(allowed text[])
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and coalesce(is_identity_verified, false) and affiliation = any(allowed)
  );
$$;

-- ── 6. Migrate existing role-based accounts into dashboards ─────────────────
insert into public.dashboards (module, name)
select v.module, v.name
from (values ('verification','Verification Admin'), ('bao','BAO'), ('supply_office','Supply Office'), ('cashier','Cashier')) as v(module, name)
where not exists (select 1 from public.dashboards d where d.module = v.module);

-- Cashier and Supply Office each sell through one shared office store.
do $$
declare
  office record;
  office_store uuid;
begin
  for office in select * from (values
      ('cashier', 'cashier', 'University Cashier', 'Official university cashier store'),
      ('supply_office', 'supply_office', 'University Supply Office', 'Official university supply office store')
    ) as t(module, legacy_role, store_name, store_desc)
  loop
    select store_id into office_store from public.dashboards where module = office.module;
    if office_store is null then
      insert into public.seller_profiles (org_name, description, status)
      values (office.store_name, office.store_desc, 'active')
      returning id into office_store;
      update public.dashboards set store_id = office_store where module = office.module;
    end if;

    -- products / orders previously owned by that office's staff accounts move to the office store
    update public.products    set seller_id = office_store where seller_id in (select id from public.profiles where role = office.legacy_role);
    update public.order_items set seller_id = office_store where seller_id in (select id from public.profiles where role = office.legacy_role);
  end loop;
end;
$$;

-- Office staff → members of their office dashboard
insert into public.dashboard_members (dashboard_id, user_id)
select d.id, p.id
from public.profiles p
join public.dashboards d on d.module = case p.role
  when 'admin' then 'verification' when 'bao' then 'bao'
  when 'supply_office' then 'supply_office' when 'cashier' then 'cashier' end
on conflict do nothing;

-- Sellers → one organization dashboard each (store id = their old user id, so data lines up)
insert into public.seller_profiles (id, org_name, status)
select p.id, coalesce(nullif(p.full_name, ''), 'My Shop'), 'active'
from public.profiles p
where p.role = 'seller' and not exists (select 1 from public.seller_profiles s where s.id = p.id);

insert into public.dashboards (module, name, store_id)
select 'seller', s.org_name, s.id
from public.seller_profiles s
where not exists (select 1 from public.dashboards d where d.store_id = s.id);

insert into public.dashboard_members (dashboard_id, user_id, is_main)
select d.id, p.id, true
from public.dashboards d
join public.profiles p on p.id = d.store_id
where d.module = 'seller'
  and not exists (select 1 from public.dashboard_members m where m.dashboard_id = d.id and m.is_main)
on conflict do nothing;

-- Every dashboard without a Main Admin: earliest member becomes Main Admin
update public.dashboard_members m set is_main = true
from (
  select distinct on (m2.dashboard_id) m2.dashboard_id, m2.user_id
  from public.dashboard_members m2
  join public.profiles p on p.id = m2.user_id
  where not exists (select 1 from public.dashboard_members x where x.dashboard_id = m2.dashboard_id and x.is_main)
  order by m2.dashboard_id, p.created_at
) first_member
where m.dashboard_id = first_member.dashboard_id and m.user_id = first_member.user_id;

-- Roles no longer grant access; everyone is a regular user account.
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'log_profile_changes') then
    alter table public.profiles disable trigger log_profile_changes;
  end if;
  update public.profiles set role = 'buyer' where role is distinct from 'buyer';
  if exists (select 1 from pg_trigger where tgname = 'log_profile_changes') then
    alter table public.profiles enable trigger log_profile_changes;
  end if;
end;
$$;

-- No Registrar anywhere.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('buyer','seller','bao','supply_office','cashier','admin')) not valid;

-- ── 7. Check the result ─────────────────────────────────────────────────────
-- Shows every dashboard and its Main Admin. If "main_admin" is empty for Verification Admin,
-- appoint one:  insert into dashboard_members (dashboard_id, user_id, is_main)
--               select id, '<your user id>', true from dashboards where module = 'verification';
select d.module, d.name, p.full_name as main_admin,
       (select count(*) from public.dashboard_members x where x.dashboard_id = d.id) as members
from public.dashboards d
left join public.dashboard_members m on m.dashboard_id = d.id and m.is_main
left join public.profiles p on p.id = m.user_id
order by d.module, d.name;


-- ############################################################
-- ## 11_storefront.sql
-- ############################################################

-- ============================================================
-- UniMerch — Seller Storefront module
-- Run in Supabase SQL Editor AFTER 10_dashboards.sql. Paste and run the WHOLE file. Safe to re-run.
--
--   • branding columns     — logo, banner and theme (accent / layout / banner / tagline)
--                            for future storefront customization
--   • auto storefront      — every Seller Dashboard gets its store (storefront) automatically
--   • indexes              — fast per-seller product listing for thousands of sellers
-- ============================================================

alter table public.seller_profiles add column if not exists logo_url   text;
alter table public.seller_profiles add column if not exists banner_url text;
alter table public.seller_profiles add column if not exists theme      jsonb not null default '{}'::jsonb;
alter table public.seller_profiles add column if not exists rating       numeric(3,2) not null default 0;
alter table public.seller_profiles add column if not exists rating_count integer      not null default 0;

-- Storefront listing: products of one seller, approved, newest first (+ category filter)
create index if not exists products_storefront_idx on public.products (seller_id, status, created_at desc);
create index if not exists products_storefront_category_idx on public.products (seller_id, category) where status = 'approved';
create index if not exists seller_follows_seller_idx on public.seller_follows (seller_id);

-- A Seller Dashboard created without a store automatically gets its storefront.
create or replace function public.ensure_dashboard_store()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.module = 'seller' and new.store_id is null then
    insert into public.seller_profiles (org_name, status, created_by)
    values (new.name, 'active', auth.uid())
    returning id into new.store_id;
  end if;
  return new;
end;
$$;

drop trigger if exists ensure_dashboard_store on public.dashboards;
create trigger ensure_dashboard_store before insert on public.dashboards for each row execute procedure public.ensure_dashboard_store();

-- Storefronts are public pages: anyone (signed in or not) can read store records.
drop policy if exists "anyone reads seller profiles" on public.seller_profiles;
create policy "anyone reads seller profiles" on public.seller_profiles for select using (true);


-- ############################################################
-- ## 12_profile_rules.sql
-- ############################################################

-- ============================================================
-- UniMerch — Profile rules, dummy-account reports and bans
-- Run in Supabase SQL Editor AFTER 11_storefront.sql. Paste and run the WHOLE file. Safe to re-run.
--
--   • profiles.course / verification_requests.course
--   • account_status gains 'banned'
--   • account_reports      — store staff report/flag dummy buyers; reported accounts are auto-flagged
--   • suspended / banned accounts cannot place orders
-- ============================================================

alter table public.profiles add column if not exists course text;
alter table public.verification_requests add column if not exists course text;
alter table public.verification_requests add column if not exists note text;

alter table public.profiles drop constraint if exists profiles_account_status_check;
alter table public.profiles add constraint profiles_account_status_check
  check (account_status in ('active','flagged','suspended','banned')) not valid;

-- Campus values must match the app's campus list (lib/roles.ts); free text used to break profile saves.
alter table public.profiles drop constraint if exists profiles_campus_check;
alter table public.profiles add constraint profiles_campus_check
  check (campus is null or campus in ('sorsogon_city_main','bulan','castilla','magallanes','sorsogon_city_baribag')) not valid;

-- Keep course in the profile change history too
create or replace function public.log_profile_changes()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k text;
  o jsonb := to_jsonb(old);
  n jsonb := to_jsonb(new);
begin
  foreach k in array array['full_name','role','affiliation','student_employee_id','course','department','campus',
                           'contact','birthday','account_status','verification_status','is_identity_verified'] loop
    if (o -> k) is distinct from (n -> k) then
      insert into public.profile_change_log (user_id, changed_by, field, old_value, new_value)
      values (new.id, auth.uid(), k, o ->> k, n ->> k);
    end if;
  end loop;
  return new;
end;
$$;

-- Users can't change their own account standing.
create or replace function public.guard_profile_verification()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_staff() then
    return new;
  end if;
  if new.role is distinct from old.role then
    raise exception 'Only an administrator can change account roles';
  end if;
  if new.account_status is distinct from old.account_status then
    raise exception 'Only the Verification Admin can change account standing';
  end if;
  if new.is_identity_verified is distinct from old.is_identity_verified
     or (new.verification_status = 'approved' and old.verification_status is distinct from 'approved') then
    raise exception 'Only a Verification Admin can verify an account';
  end if;
  -- Verified users: identity fields change only through re-verification (handled server-side).
  if coalesce(old.is_identity_verified, false) and (
       new.affiliation is distinct from old.affiliation
    or new.full_name is distinct from old.full_name
    or new.student_employee_id is distinct from old.student_employee_id
    or new.course is distinct from old.course
    or new.department is distinct from old.department
  ) then
    raise exception 'Changing your name, I.D. number, course or department requires re-verification';
  end if;
  return new;
end;
$$;

-- ── Reports of dummy / fake buyer accounts ─────────────────────────────────
create table if not exists public.account_reports (
  id             uuid primary key default gen_random_uuid(),
  reported_user  uuid not null references public.profiles(id) on delete cascade,
  reporter_id    uuid not null references public.profiles(id) on delete cascade,
  store_id       uuid references public.seller_profiles(id) on delete set null,
  order_id       uuid references public.orders(id) on delete set null,
  reason         text not null check (reason in ('dummy_account','fake_identity','no_show','abusive','other')),
  details        text,
  status         text not null default 'open' check (status in ('open','dismissed','actioned')),
  resolved_by    uuid references public.profiles(id),
  resolved_at    timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists account_reports_status_idx on public.account_reports(status, created_at desc);
create index if not exists account_reports_user_idx on public.account_reports(reported_user);

alter table public.account_reports enable row level security;

drop policy if exists "store staff report buyers" on public.account_reports;
create policy "store staff report buyers" on public.account_reports
  for insert with check (reporter_id = auth.uid() and store_id is not null and public.store_access(store_id, 'orders'));

drop policy if exists "reporters read own reports" on public.account_reports;
create policy "reporters read own reports" on public.account_reports
  for select using (reporter_id = auth.uid());

drop policy if exists "verification admin manages reports" on public.account_reports;
create policy "verification admin manages reports" on public.account_reports
  for all using (public.is_verification_admin()) with check (public.is_verification_admin());

-- A reported account is flagged immediately; the Verification Admin decides on suspension / ban.
create or replace function public.flag_reported_account()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set account_status = 'flagged'
  where id = new.reported_user and coalesce(account_status, 'active') = 'active';
  return new;
end;
$$;

drop trigger if exists flag_reported_account on public.account_reports;
create trigger flag_reported_account after insert on public.account_reports for each row execute procedure public.flag_reported_account();

-- ── Suspended / banned accounts cannot place orders ────────────────────────
create or replace function public.account_in_good_standing()
returns boolean language sql security definer set search_path = public stable as $$
  select coalesce((select account_status not in ('suspended','banned') from public.profiles where id = auth.uid()), true);
$$;

drop policy if exists "buyers insert orders" on public.orders;
create policy "buyers insert orders" on public.orders
  for insert with check (auth.uid() = buyer_id and public.account_in_good_standing());


-- ############################################################
-- ## 13_orders_pickup.sql
-- ############################################################

-- ============================================================
-- UniMerch — Order status timeline + seller pickup locations
-- Run in Supabase SQL Editor AFTER 12_profile_rules.sql. Paste and run the WHOLE file. Safe to re-run.
--
--   • seller_profiles.pickup_location / pickup_notes — set by the seller on their Storefront page
--   • orders.seller_id                               — each order belongs to ONE store
--   • orders.pickup_location / pickup_notes          — copied at checkout, shown on receipt + order details
--   • order_items.original_price                     — price before discount, for the price breakdown
--   • order_status_history                           — every status change with its time (timeline)
-- ============================================================

alter table public.seller_profiles add column if not exists pickup_location text;
alter table public.seller_profiles add column if not exists pickup_notes    text;

alter table public.orders add column if not exists seller_id       uuid references public.seller_profiles(id) on delete set null;
alter table public.orders add column if not exists pickup_location text;
alter table public.orders add column if not exists pickup_notes    text;
alter table public.orders add column if not exists updated_at      timestamptz not null default now();

alter table public.order_items add column if not exists original_price numeric(10,2);

create index if not exists orders_seller_idx on public.orders(seller_id, created_at desc);
create index if not exists orders_buyer_idx on public.orders(buyer_id, created_at desc);

-- Existing single-store orders: remember their store
update public.orders o set seller_id = s.seller_id
from (
  select order_id, min(seller_id::text)::uuid as seller_id
  from public.order_items group by order_id having count(distinct seller_id) = 1
) s
where o.id = s.order_id and o.seller_id is null
  -- only link orders whose seller has a store record (old orders may point at a plain user account)
  and exists (select 1 from public.seller_profiles sp where sp.id = s.seller_id);

-- ── Status history (timeline) ──────────────────────────────────────────────
create table if not exists public.order_status_history (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.orders(id) on delete cascade,
  status      text not null,
  note        text,
  changed_by  uuid,
  created_at  timestamptz not null default now()
);
create index if not exists order_status_history_order_idx on public.order_status_history(order_id, created_at);

alter table public.order_status_history enable row level security;

drop policy if exists "order parties read status history" on public.order_status_history;
create policy "order parties read status history" on public.order_status_history
  for select using (public.auth_buyer_has_order(order_id) or public.auth_seller_has_order(order_id) or public.is_staff());

create or replace function public.record_order_status()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.order_status_history (order_id, status, changed_by)
    values (new.id, new.status, auth.uid());
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists record_order_status_insert on public.orders;
drop trigger if exists record_order_status_update on public.orders;
create trigger record_order_status_update before update on public.orders for each row execute procedure public.record_order_status();

-- History for new orders is written after the row exists (FK), so use an AFTER INSERT trigger.
create or replace function public.record_order_created()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.order_status_history (order_id, status, changed_by, created_at)
  values (new.id, new.status, auth.uid(), new.created_at);
  return new;
end;
$$;
create trigger record_order_status_insert after insert on public.orders for each row execute procedure public.record_order_created();

-- Orders placed before this script: start their timeline with their current status
insert into public.order_status_history (order_id, status, created_at)
select o.id, o.status, o.created_at from public.orders o
where not exists (select 1 from public.order_status_history h where h.order_id = o.id);


-- ############################################################
-- ## 15_bao_bi.sql
-- ############################################################

-- ============================================================
-- UniMerch — BAO oversight: royalties, pulled products, inventory movement, sales reports
-- Run in Supabase SQL Editor AFTER 13_orders_pickup.sql. Paste and run the WHOLE file. Safe to re-run.
--
--   • order_items.royalty_amount   — royalty (per unit) owed to BAO, recorded at checkout
--   • products 'pulled' status     — BAO pulls out products with violations (reason + who + when)
--   • inventory_movements          — every stock change (restock / sale / cancellation / adjustment)
--                                    sales reduce stock automatically; cancellations return it
--   • sales_reports                — stores (sellers, cashier, supply office) submit sales reports to BAO
--   • BAO read access              — BAO sees all orders / order items for monitoring & analytics
-- ============================================================

-- ── Royalty per sold unit ───────────────────────────────────────────────────
alter table public.order_items add column if not exists royalty_amount numeric(10,2) not null default 0;

-- Backfill past sales of logo products from the product's current royalty
update public.order_items oi set royalty_amount = coalesce(p.royalty_amount, 0)
from public.products p
where oi.product_id = p.id and p.is_royalty_product and oi.royalty_amount = 0;

-- ── Pulled-out products (violations) ────────────────────────────────────────
alter table public.products add column if not exists pulled_reason text;
alter table public.products add column if not exists pulled_at     timestamptz;
alter table public.products add column if not exists pulled_by     uuid;

alter table public.products drop constraint if exists products_status_check;
alter table public.products add constraint products_status_check
  check (status in ('draft','pending','approved','rejected','pulled')) not valid;

-- ── Inventory movements ─────────────────────────────────────────────────────
create table if not exists public.inventory_movements (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.seller_profiles(id) on delete cascade,
  product_id  uuid references public.products(id) on delete set null,
  product_name text,
  change      integer not null,
  reason      text not null check (reason in ('restock','sale','cancellation','adjustment','initial')),
  note        text,
  order_id    uuid references public.orders(id) on delete set null,
  created_by  uuid,
  created_at  timestamptz not null default now()
);
create index if not exists inventory_movements_store_idx on public.inventory_movements(store_id, created_at desc);
create index if not exists inventory_movements_product_idx on public.inventory_movements(product_id, created_at desc);

alter table public.inventory_movements enable row level security;

drop policy if exists "store members read movements" on public.inventory_movements;
create policy "store members read movements" on public.inventory_movements
  for select using (public.store_access(store_id) or public.module_access('bao'));

drop policy if exists "store members record movements" on public.inventory_movements;
create policy "store members record movements" on public.inventory_movements
  for insert with check (public.store_access(store_id, 'inventory') and created_by = auth.uid());

-- A sale takes the items out of stock (pre-orders never go below zero).
create or replace function public.stock_out_on_sale()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.product_id is not null then
    update public.products set stock = greatest(stock - new.quantity, 0), updated_at = now() where id = new.product_id;
    if exists (select 1 from public.seller_profiles where id = new.seller_id) then
      insert into public.inventory_movements (store_id, product_id, product_name, change, reason, order_id, created_by)
      values (new.seller_id, new.product_id, new.product_name, -new.quantity, 'sale', new.order_id, auth.uid());
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists stock_out_on_sale on public.order_items;
create trigger stock_out_on_sale after insert on public.order_items for each row execute procedure public.stock_out_on_sale();

-- A cancelled order returns its items to stock.
create or replace function public.stock_back_on_cancel()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  item record;
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    for item in select * from public.order_items where order_id = new.id and product_id is not null loop
      update public.products set stock = stock + item.quantity, updated_at = now() where id = item.product_id;
      if exists (select 1 from public.seller_profiles where id = item.seller_id) then
        insert into public.inventory_movements (store_id, product_id, product_name, change, reason, order_id, created_by)
        values (item.seller_id, item.product_id, item.product_name, item.quantity, 'cancellation', new.id, auth.uid());
      end if;
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists stock_back_on_cancel on public.orders;
create trigger stock_back_on_cancel after update on public.orders for each row execute procedure public.stock_back_on_cancel();

-- ── Sales reports submitted to BAO ─────────────────────────────────────────
create table if not exists public.sales_reports (
  id            uuid primary key default gen_random_uuid(),
  store_id      uuid not null references public.seller_profiles(id) on delete cascade,
  module        text not null check (module in ('seller','cashier','supply_office')),
  period_start  date not null,
  period_end    date not null,
  orders_count  integer not null default 0,
  items_sold    integer not null default 0,
  gross_sales   numeric(12,2) not null default 0,
  royalty_due   numeric(12,2) not null default 0,
  net_sales     numeric(12,2) not null default 0,
  breakdown     jsonb not null default '[]'::jsonb,
  notes         text,
  submitted_by  uuid,
  status        text not null default 'submitted' check (status in ('submitted','acknowledged','flagged')),
  bao_note      text,
  reviewed_by   uuid,
  reviewed_at   timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists sales_reports_created_idx on public.sales_reports(created_at desc);
create index if not exists sales_reports_store_idx on public.sales_reports(store_id, created_at desc);

alter table public.sales_reports enable row level security;

drop policy if exists "stores submit sales reports" on public.sales_reports;
create policy "stores submit sales reports" on public.sales_reports
  for insert with check (public.store_access(store_id, 'reports') and submitted_by = auth.uid());

drop policy if exists "stores read own sales reports" on public.sales_reports;
create policy "stores read own sales reports" on public.sales_reports
  for select using (public.store_access(store_id));

drop policy if exists "bao manages sales reports" on public.sales_reports;
create policy "bao manages sales reports" on public.sales_reports
  for all using (public.module_access('bao')) with check (public.module_access('bao'));

-- ── BAO monitors the whole system (read-only on orders) ─────────────────────
drop policy if exists "bao reads all orders" on public.orders;
create policy "bao reads all orders" on public.orders for select using (public.module_access('bao'));

drop policy if exists "bao reads all order items" on public.order_items;
create policy "bao reads all order items" on public.order_items for select using (public.module_access('bao'));

drop policy if exists "bao reads status history" on public.order_status_history;
create policy "bao reads status history" on public.order_status_history for select using (public.module_access('bao'));

-- BAO can read every account (sellers, members) — BAO is part of is_staff(), kept explicit here:
drop policy if exists "bao reads profiles" on public.profiles;
create policy "bao reads profiles" on public.profiles for select using (public.module_access('bao'));



