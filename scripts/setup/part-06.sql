-- ============================================================
-- UniMerch — full setup for a NEW, empty Supabase project · PART 6 of 6
-- Contains: 57_order_price_guard.sql, 58_results_unread_cleanup_push.sql, 21_delete_user.sql
-- Run the parts IN ORDER (part 1, then 2, …). Each should end with "Success".
-- If a part shows an error, stop and send the error message. Don't skip ahead.
-- (Same content as scripts/setup_all.sql, split so each paste is small enough for the SQL Editor.)
-- ============================================================

-- ############################################################
-- ## 57_order_price_guard.sql
-- ############################################################

-- ============================================================
-- 57 · The database decides prices (after 28, 44, 53, 55)
--   Buyers save their own orders, so nothing typed in the browser may decide money:
--   • A new order always starts unpaid ("pending", nothing paid). Its total is the sum of its lines.
--     A pre-order's I.D. can only skip the shop's check when the buyer really is verified.
--   • Every order line gets the real price: the chosen size's price (product_variants) or the
--     product's price, and the store sale's price only when that sale is running, includes the
--     product, is for this buyer, and still has pieces left (the sale is locked while counting, so
--     two buyers can't oversell "the first 50").
--   • Lines can only be added while the order is being placed (pending, within 15 minutes).
--   Server/database jobs (no signed-in user) are not affected. Safe to run more than once.
-- ============================================================
begin;

-- ── New orders: unpaid, total from the lines ───────────────────────────────
create or replace function public.guard_new_order()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or new.buyer_id is distinct from auth.uid() then return new; end if;
  new.status := 'pending';
  new.amount_paid := 0;
  new.total := 0;  -- set from the order lines as they are added (sync_order_total)
  if coalesce(new.is_preorder, false) and new.id_status = 'approved'
     and not exists (select 1 from public.profiles where id = auth.uid() and is_identity_verified) then
    new.id_status := 'pending';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_new_order on public.orders;
create trigger guard_new_order before insert on public.orders
  for each row execute procedure public.guard_new_order();

-- ── Order lines: the real price ────────────────────────────────────────────
create or replace function public.check_order_item_price()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o record;
  prod record;
  list numeric;
  s public.store_sales;
  b record;
  btype text;
  used_total integer;
  used_mine integer;
  allowed integer;
begin
  if auth.uid() is null then return new; end if;  -- server / database jobs
  select id, buyer_id, status, created_at into o from public.orders where id = new.order_id;
  if not found or o.buyer_id is distinct from auth.uid() then return new; end if;
  if o.status <> 'pending' or o.created_at < now() - interval '15 minutes' then
    raise exception 'Items can only be added while the order is being placed.';
  end if;

  select id, seller_id, price, status into prod from public.products where id = new.product_id;
  if not found or prod.status <> 'approved' then raise exception 'This product is no longer available.'; end if;
  if new.seller_id is distinct from prod.seller_id then raise exception 'The product and seller do not match.'; end if;

  -- The list price: the exact size chosen, or the product itself
  if new.variant_id is not null then
    select price into list from public.product_variants where id = new.variant_id and product_id = new.product_id;
    if not found then raise exception 'That size is no longer available. Choose it again.'; end if;
  else
    list := prod.price;
  end if;
  new.original_price := list;
  new.unit_price := list;

  -- A store sale (scripts/53) only when it really applies
  if new.sale_id is not null then
    select * into s from public.store_sales where id = new.sale_id for update;  -- one checkout at a time per sale
    if not found or s.ended_early_at is not null or now() < s.starts_at or now() >= s.ends_at
       or s.store_id <> prod.seller_id
       or not exists (select 1 from public.store_sale_products where sale_id = s.id and product_id = new.product_id) then
      new.sale_id := null;  -- no sale: normal price
    else
      select affiliation, is_identity_verified, campus, department into b from public.profiles where id = auth.uid();
      btype := case when coalesce(b.is_identity_verified, false) and b.affiliation in ('student', 'faculty', 'staff') then b.affiliation else 'guest' end;
      if (cardinality(s.buyer_types) > 0 and not btype = any(s.buyer_types))
         or (cardinality(s.campuses) > 0 and not (
              case when b.campus = 'sorsogon_city_baribag' then 'sorsogon_city_main' else coalesce(b.campus, '') end
              = any(select case when c = 'sorsogon_city_baribag' then 'sorsogon_city_main' else c end from unnest(s.campuses) c)))
         or (cardinality(s.colleges) > 0 and not coalesce(b.department, '') = any(s.colleges)) then
        new.sale_id := null;  -- this sale isn't for this buyer
      else
        -- Limits: pieces already sold at the sale price (earlier lines of this order included)
        select coalesce(sum(oi.quantity), 0), coalesce(sum(oi.quantity) filter (where ord.buyer_id = auth.uid()), 0)
          into used_total, used_mine
        from public.order_items oi join public.orders ord on ord.id = oi.order_id
        where oi.sale_id = s.id and ord.status not in ('cancelled', 'refunded');
        allowed := new.quantity;
        if s.max_per_buyer is not null then allowed := least(allowed, s.max_per_buyer - used_mine); end if;
        if s.max_units is not null then allowed := least(allowed, s.max_units - used_total); end if;
        if allowed < new.quantity then
          raise exception 'The sale price is only left for % piece(s) of this item. Please try again to see the updated price.', greatest(allowed, 0);
        end if;
        new.unit_price := round(list * (100 - s.percent_off)) / 100;
      end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists check_order_item_price on public.order_items;
-- Named to run before order_items_royalty_owner (triggers run in name order), so royalty uses the real price
create trigger check_order_item_price before insert on public.order_items
  for each row execute procedure public.check_order_item_price();

-- The order's total is always the sum of its lines
create or replace function public.sync_order_total()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.orders
  set total = (select coalesce(sum(unit_price * quantity), 0) from public.order_items where order_id = new.order_id)
  where id = new.order_id and status = 'pending';
  return null;
end;
$$;
drop trigger if exists sync_order_total on public.order_items;
create trigger sync_order_total after insert on public.order_items
  for each row execute procedure public.sync_order_total();

revoke all on function public.guard_new_order() from public, anon, authenticated;
revoke all on function public.check_order_item_price() from public, anon, authenticated;
revoke all on function public.sync_order_total() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;


-- ############################################################
-- ## 58_results_unread_cleanup_push.sql
-- ############################################################

-- ============================================================
-- 58 · Sale results, BAO Messages unread count, unused-photo cleanup, phone push (after 53, 56)
--   • sale_results()           — pieces sold, revenue and discount given per sale (Sales page)
--   • product_messages.read_by_store_at + mark_bao_messages_read() — the seller's BAO Messages
--     page marks BAO's notes read; nav_badges() counts the unread ones ('chat')
--   • unused_storage_files()   — product / banner photos no longer used anywhere (Admin cleanup;
--     the app deletes them only after the admin confirms)
--   • push_subscriptions + app_settings + push_new_notification() — every new notification is
--     sent to the person's phones (app/api/push). Off until app_settings has push_url/push_secret.
--   Safe to run more than once.
-- ============================================================
begin;

-- ── Sale results ───────────────────────────────────────────────────────────
create or replace function public.sale_results(p_store uuid)
returns table (sale_id uuid, orders integer, pieces integer, revenue numeric, discount numeric)
language sql stable security definer set search_path = public as $$
  select oi.sale_id, count(distinct oi.order_id)::int, coalesce(sum(oi.quantity), 0)::int,
         coalesce(sum(oi.unit_price * oi.quantity), 0),
         coalesce(sum((coalesce(oi.original_price, oi.unit_price) - oi.unit_price) * oi.quantity), 0)
  from public.order_items oi
  join public.orders o on o.id = oi.order_id
  join public.store_sales s on s.id = oi.sale_id
  where s.store_id = p_store and public.store_access(p_store, 'products')
    and o.status not in ('cancelled', 'refunded')
  group by oi.sale_id;
$$;
revoke all on function public.sale_results(uuid) from public, anon;
grant execute on function public.sale_results(uuid) to authenticated;

-- ── BAO Messages: what the store hasn't read ──────────────────────────────
alter table public.product_messages add column if not exists read_by_store_at timestamptz;
-- Old messages count as read, so nobody starts with a big number
update public.product_messages set read_by_store_at = now() where read_by_store_at is null and created_at < now();

/** The sender belongs to the store that owns the product (their own messages never count as unread) */
create or replace function public.message_from_store(p_sender uuid, p_store uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.dashboard_members m join public.dashboards d on d.id = m.dashboard_id
    where d.store_id = p_store and m.user_id = p_sender
  );
$$;
revoke all on function public.message_from_store(uuid, uuid) from public, anon, authenticated;

create or replace function public.mark_bao_messages_read(p_product uuid)
returns void language plpgsql security definer set search_path = public as $$
declare store uuid;
begin
  select seller_id into store from public.products where id = p_product;
  if store is null or not public.store_access(store, 'messages') then return; end if;
  update public.product_messages set read_by_store_at = now()
  where product_id = p_product and read_by_store_at is null and not public.message_from_store(sender_id, store);
end;
$$;
revoke all on function public.mark_bao_messages_read(uuid) from public, anon;
grant execute on function public.mark_bao_messages_read(uuid) to authenticated;

/** Unread BAO notes per product of a store (for the dots in the BAO Messages list) */
create or replace function public.bao_unread_by_product(p_store uuid)
returns table (product_id uuid, unread integer)
language sql stable security definer set search_path = public as $$
  select pm.product_id, count(*)::int
  from public.product_messages pm join public.products p on p.id = pm.product_id
  where p.seller_id = p_store and public.store_access(p_store, 'messages')
    and pm.read_by_store_at is null and not public.message_from_store(pm.sender_id, p_store)
  group by pm.product_id;
$$;
revoke all on function public.bao_unread_by_product(uuid) from public, anon;
grant execute on function public.bao_unread_by_product(uuid) to authenticated;

-- ── Menu numbers: same as scripts/56, plus BAO Messages ('chat') ─────────
create or replace function public.nav_badges(p_dashboard uuid)
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare
  d record;
  out jsonb := '{}'::jsonb;
  n integer;
  m integer;
begin
  select dd.id, dd.module, dd.store_id into d
  from public.dashboards dd join public.dashboard_members mm on mm.dashboard_id = dd.id
  where dd.id = p_dashboard and mm.user_id = auth.uid();
  if d.id is null then return out; end if;

  if d.module in ('seller', 'supply_office', 'cashier') and d.store_id is not null then
    -- New orders waiting for the store
    begin
      select count(*) into n from public.orders where seller_id = d.store_id and status = 'pending';
      out := out || jsonb_build_object('orders', n);
    exception when others then null; end;
    -- Paid pre-orders on the waitlist (to mark ready)
    begin
      select count(*) into n from public.orders where seller_id = d.store_id and is_preorder and status in ('paid', 'partially_paid');
      out := out || jsonb_build_object('preorders', n);
    exception when others then null; end;
    -- Buyer conversations with unread messages
    begin
      select count(distinct c.id) into n from public.conversations c
      join public.conversation_messages cm on cm.conversation_id = c.id
      where c.seller_id = d.store_id and not cm.is_read and not cm.from_store and cm.kind <> 'system';
      out := out || jsonb_build_object('messages', n);
    exception when others then null; end;
    -- Products BAO declined or pulled out: they need fixing
    begin
      select count(*) into n from public.products where seller_id = d.store_id and status in ('rejected', 'pulled');
      out := out || jsonb_build_object('products', n);
    exception when others then null; end;
    -- Live products for sale now that ran out of stock (not pre-orders or interest checks)
    begin
      select count(*) into n from public.products
      where seller_id = d.store_id and status = 'approved' and badge = 'Available' and coalesce(stock, 0) <= 0
        and (sell_until is null or sell_until > now());
      out := out || jsonb_build_object('inventory', n);
    exception when others then null; end;
    -- BAO Messages: notes from BAO the store hasn't opened yet
    begin
      select count(*) into n from public.product_messages pm join public.products p on p.id = pm.product_id
      where p.seller_id = d.store_id and pm.read_by_store_at is null and not public.message_from_store(pm.sender_id, d.store_id);
      out := out || jsonb_build_object('chat', n);
    exception when others then null; end;
    -- Organizations / branches: supply requests waiting for them (changes, payment, pick-up)
    if d.module in ('seller', 'cashier') then
      begin
        select count(*) into n from public.supply_requests
        where requester_store_id = d.store_id and status in ('changes_requested', 'approved', 'ready');
        out := out || jsonb_build_object('supply-requests', n);
      exception when others then null; end;
    end if;
    -- Main Supply Office: special orders to review / payments to check, and branch requests
    if d.module = 'supply_office' then
      begin
        select count(*) into n from public.supply_requests where status in ('submitted', 'payment_review');
        out := out || jsonb_build_object('special-orders', n);
      exception when others then null; end;
      begin
        select count(*) into n from public.branch_stock_requests where status = 'pending';
        out := out || jsonb_build_object('branch-inventory', n);
      exception when others then null; end;
    end if;
  elsif d.module = 'bao' then
    -- New products, plus edit / delete requests on live products (scripts/47)
    begin
      select count(*) into n from public.products where status = 'pending';
      begin
        select count(*) into m from public.product_change_requests where status = 'pending';
      exception when others then m := 0; end;
      out := out || jsonb_build_object('approvals', n + m);
    exception when others then null; end;
    begin
      select count(*) into n from public.royalty_remittances where status = 'pending';
      out := out || jsonb_build_object('remittances', n);
    exception when others then null; end;
    begin
      select count(*) into n from public.sales_reports where status = 'submitted';
      out := out || jsonb_build_object('reports', n);
    exception when others then null; end;
  elsif d.module = 'verification' then
    begin
      select count(*) into n from public.verification_requests where status in ('pending', 'under_review');
      out := out || jsonb_build_object('queue', n);
    exception when others then null; end;
    begin
      select count(*) into n from public.account_reports where status = 'open';
      out := out || jsonb_build_object('reports', n);
    exception when others then null; end;
    -- Support Chat: open conversations whose newest message is from the user (waiting for a reply)
    begin
      select count(*) into n from public.support_threads t
      where t.status = 'open'
        and coalesce((select not sm.from_admin from public.support_messages sm where sm.thread_id = t.id order by sm.created_at desc limit 1), false);
      out := out || jsonb_build_object('support', n);
    exception when others then null; end;
  end if;
  return out;
end;
$$;
grant execute on function public.nav_badges(uuid) to authenticated;

-- ── Unused photos (Admin reviews, then deletes) ───────────────────────────
-- Product and banner photos that nothing points at any more: removed, replaced or cropped-over
-- photos, and uploads from forms that were never saved. Records with legal or payment value
-- (I.D.s, receipts, verification documents, chat photos, supply requests) are never listed.
create or replace function public.unused_storage_files(p_min_age interval default interval '7 days')
returns table (bucket text, name text, bytes bigint, created_at timestamptz)
language plpgsql stable security definer set search_path = public, storage as $$
declare
  refs text[] := '{}';
  src text;
  part text[];
begin
  if not public.module_access('verification') then raise exception 'Only the Verification Admin can review storage.'; end if;
  -- Everything that can hold a product or banner photo URL. A source missing in this database is skipped.
  foreach src in array array[
    'select unnest(images) from public.products',
    'select image_url from public.products',
    'select image_url from public.product_variants',
    'select logo_url from public.seller_profiles', 'select banner_url from public.seller_profiles',
    'select gcash_qr_url from public.seller_profiles', 'select bank_qr_url from public.seller_profiles',
    'select image_url from public.store_banners',
    'select product_image_url from public.order_items',
    'select changes::text from public.product_change_requests', 'select variants::text from public.product_change_requests',
    'select image_url from public.supply_request_items',
    'select product_image_url from public.branch_stock_requests',
    'select avatar_url from public.profiles'
  ] loop
    begin
      execute 'select array_agg(x) from (' || src || ') t(x) where x is not null' into part;
      refs := refs || coalesce(part, '{}');
    exception when others then null;
    end;
  end loop;

  return query
  select o.bucket_id::text, o.name::text, coalesce((o.metadata ->> 'size')::bigint, 0), o.created_at
  from storage.objects o
  where o.bucket_id in ('product-images', 'store-banners')
    and o.created_at < now() - p_min_age
    and not exists (select 1 from unnest(refs) r where strpos(r, o.name) > 0)
  order by o.created_at
  limit 2000;
end;
$$;
revoke all on function public.unused_storage_files(interval) from public, anon;
grant execute on function public.unused_storage_files(interval) to authenticated;

-- ── Phone push notifications ──────────────────────────────────────────────
create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists "people manage their own phones" on public.push_subscriptions;
create policy "people manage their own phones" on public.push_subscriptions for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Server settings only the database and the server key can read (no policies = no API access)
create table if not exists public.app_settings (
  key   text primary key,
  value text not null
);
alter table public.app_settings enable row level security;

-- pg_net lets the database call the app when a notification is created
create extension if not exists pg_net;

create or replace function public.push_new_notification()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  target text;
  secret text;
begin
  if not exists (select 1 from public.push_subscriptions where user_id = new.user_id) then return new; end if;
  select value into target from public.app_settings where key = 'push_url';
  select value into secret from public.app_settings where key = 'push_secret';
  if target is null or secret is null then return new; end if;  -- push not set up yet
  begin
    perform net.http_post(
      url := target,
      body := jsonb_build_object('notification_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', secret)
    );
  exception when others then null;  -- a failed push never blocks the notification itself
  end;
  return new;
end;
$$;
revoke all on function public.push_new_notification() from public, anon, authenticated;
drop trigger if exists push_new_notification on public.notifications;
create trigger push_new_notification after insert on public.notifications
  for each row execute procedure public.push_new_notification();

notify pgrst, 'reload schema';
commit;


-- ############################################################
-- ## 21_delete_user.sql
-- ############################################################

-- ============================================================
-- UniMerch — Let the Verification Admin delete a user
-- Deleting an account removes the user from auth.users; everything they own
-- (profile, orders, cart, wishlist, messages, requests, memberships, notifications)
-- is already "on delete cascade". Columns that only *point at* a person — who
-- reviewed a request, who took an admin action, who created a store — had no
-- delete rule, so they blocked the delete. This switches every such column to
-- "on delete set null": the record stays, it just no longer names the deleted user.
-- Safe to re-run. Paste the WHOLE file into the Supabase SQL Editor and click Run.
-- ============================================================

do $$
declare
  r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tbl, a.attname as col, c.confrelid::regclass as ref
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    join pg_namespace n on n.oid = (select relnamespace from pg_class where oid = c.conrelid)
    where c.contype = 'f'
      and n.nspname = 'public'
      and c.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
      and array_length(c.conkey, 1) = 1
      and c.confdeltype in ('a', 'r')   -- no action / restrict
      and not a.attnotnull              -- nullable, so "set null" is possible
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    execute format('alter table %s add constraint %I foreign key (%I) references %s(id) on delete set null',
                   r.tbl, r.conname, r.col, r.ref);
    raise notice 'on delete set null: %.%', r.tbl, r.col;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Check: should return no rows (any row left is a NOT NULL column that still blocks deletes).
select c.conrelid::regclass as table_name, a.attname as column_name
from pg_constraint c
join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
join pg_class t on t.oid = c.conrelid
join pg_namespace n on n.oid = t.relnamespace
where c.contype = 'f'
  and n.nspname = 'public'
  and c.confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
  and c.confdeltype in ('a', 'r');


-- ============================================================

create or replace function public.interest_counts(p_products uuid[])
returns table(product_id uuid, interested bigint)
language sql stable security definer set search_path = public as $$
  select p.id, (select count(*) from public.product_interests i where i.product_id = p.id)
  from public.products p
  where p.id = any(p_products) and p.status = 'approved' and p.badge = 'Interest Check'
$$;

revoke all on function public.interest_counts(uuid[]) from public;
grant execute on function public.interest_counts(uuid[]) to anon, authenticated;

-- 1. Support chat ↔ order -------------------------------------------------------
alter table public.support_threads add column if not exists order_id uuid references public.orders(id) on delete set null;

-- Only your own order can be attached to your own chat
drop policy if exists "support threads open" on public.support_threads;
create policy "support threads open" on public.support_threads for insert
  with check (
    user_id = auth.uid()
    and (order_id is null or exists (select 1 from public.orders o where o.id = order_id and o.buyer_id = auth.uid()))
  );

-- 2. Interest Check → on sale: tell the interested buyers -------------------------
alter table public.product_interests add column if not exists notified_at timestamptz;

create or replace function public.notify_interest_now_open()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
  shop text;
begin
  if new.status <> 'approved' or new.badge not in ('Available', 'Pre-Order') then return new; end if;
  -- Only when it just became buyable (badge changed, or it was just approved)
  if old.badge is not distinct from new.badge and old.status is not distinct from new.status then return new; end if;

  select org_name into shop from public.seller_profiles where id = new.seller_id;
  for r in
    update public.product_interests set notified_at = now()
    where product_id = new.id and notified_at is null
    returning user_id
  loop
    insert into public.notifications (user_id, kind, title, body, href)
    values (
      r.user_id, 'promo',
      case when new.badge = 'Pre-Order' then 'Pre-orders are open: ' else 'Now available: ' end || left(new.name, 80),
      coalesce(shop, 'The seller') || case when new.badge = 'Pre-Order'
        then ' opened pre-orders for an item you were interested in.'
        else ' is now selling an item you were interested in.' end,
      '/marketplace/product/' || new.id
    );
  end loop;
  return new;
end;
$$;

drop trigger if exists notify_interest_now_open on public.products;
create trigger notify_interest_now_open after update of badge, status on public.products
  for each row execute function public.notify_interest_now_open();


create or replace function public.low_stock_threshold() returns integer language sql immutable as $$ select 3 $$;

-- Notify the store when stock crosses the threshold
create or replace function public.notify_low_stock()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p record;
  d record;
  what text;
  t integer := public.low_stock_threshold();
begin
  if new.stock is null or new.stock > t or coalesce(old.stock, 0) <= t then return new; end if;
  if tg_table_name = 'product_variants' then
    select id, name, seller_id, status, badge into p from public.products where id = new.product_id;
    what := p.name || ' — ' || new.name;
  else
    -- Products with sizes are tracked per size above
    if exists (select 1 from public.product_variants v where v.product_id = new.id) then return new; end if;
    p := new;
    what := new.name;
  end if;
  if p.id is null or p.status <> 'approved' or p.badge <> 'Available' then return new; end if;
  select id, module into d from public.dashboards where store_id = p.seller_id limit 1;
  if d.id is null then return new; end if;
  perform public.notify_dashboard(
    d.id, 'inventory', 'stock',
    case when new.stock = 0 then 'Sold out: ' else 'Low stock: ' end || left(what, 90),
    case when new.stock = 0 then 'Restock it or buyers can''t order it.' else 'Only ' || new.stock || ' left. Restock soon.' end,
    case d.module when 'supply_office' then '/supply-office/inventory' when 'cashier' then '/supply-branch/inventory' else '/seller/inventory' end
  );
  return new;
end;
$$;

drop trigger if exists notify_low_stock on public.product_variants;
create trigger notify_low_stock after update of stock on public.product_variants
  for each row execute function public.notify_low_stock();
drop trigger if exists notify_low_stock on public.products;
create trigger notify_low_stock after update of stock on public.products
  for each row execute function public.notify_low_stock();

-- Menu numbers (same as scripts/58, with the Inventory count widened to low stock)
create or replace function public.nav_badges(p_dashboard uuid)
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare
  d record;
  out jsonb := '{}'::jsonb;
  n integer;
  m integer;
begin
  select dd.id, dd.module, dd.store_id into d
  from public.dashboards dd join public.dashboard_members mm on mm.dashboard_id = dd.id
  where dd.id = p_dashboard and mm.user_id = auth.uid();
  if d.id is null then return out; end if;

  if d.module in ('seller', 'supply_office', 'cashier') and d.store_id is not null then
    -- New orders waiting for the store
    begin
      select count(*) into n from public.orders where seller_id = d.store_id and status = 'pending';
      out := out || jsonb_build_object('orders', n);
    exception when others then null; end;
    -- Paid pre-orders on the waitlist (to mark ready)
    begin
      select count(*) into n from public.orders where seller_id = d.store_id and is_preorder and status in ('paid', 'partially_paid');
      out := out || jsonb_build_object('preorders', n);
    exception when others then null; end;
    -- Buyer conversations with unread messages
    begin
      select count(distinct c.id) into n from public.conversations c
      join public.conversation_messages cm on cm.conversation_id = c.id
      where c.seller_id = d.store_id and not cm.is_read and not cm.from_store and cm.kind <> 'system';
      out := out || jsonb_build_object('messages', n);
    exception when others then null; end;
    -- Products BAO declined or pulled out: they need fixing
    begin
      select count(*) into n from public.products where seller_id = d.store_id and status in ('rejected', 'pulled');
      out := out || jsonb_build_object('products', n);
    exception when others then null; end;
    -- Live products for sale now that ran out of stock (not pre-orders or interest checks)
    begin
      -- Sold out or running low (3 or fewer left, overall or in any size/color) — scripts/63
      select count(*) into n from public.products p
      where p.seller_id = d.store_id and p.status = 'approved' and p.badge = 'Available'
        and (p.sell_until is null or p.sell_until > now())
        and (coalesce(p.stock, 0) <= 3
             or exists (select 1 from public.product_variants v where v.product_id = p.id and v.stock <= 3));
      out := out || jsonb_build_object('inventory', n);
    exception when others then null; end;
    -- BAO Messages: notes from BAO the store hasn't opened yet
    begin
      select count(*) into n from public.product_messages pm join public.products p on p.id = pm.product_id
      where p.seller_id = d.store_id and pm.read_by_store_at is null and not public.message_from_store(pm.sender_id, d.store_id);
      out := out || jsonb_build_object('chat', n);
    exception when others then null; end;
    -- Organizations / branches: supply requests waiting for them (changes, payment, pick-up)
    if d.module in ('seller', 'cashier') then
      begin
        select count(*) into n from public.supply_requests
        where requester_store_id = d.store_id and status in ('changes_requested', 'approved', 'ready');
        out := out || jsonb_build_object('supply-requests', n);
      exception when others then null; end;
    end if;
    -- Main Supply Office: special orders to review / payments to check, and branch requests
    if d.module = 'supply_office' then
      begin
        select count(*) into n from public.supply_requests where status in ('submitted', 'payment_review');
        out := out || jsonb_build_object('special-orders', n);
      exception when others then null; end;
      begin
        select count(*) into n from public.branch_stock_requests where status = 'pending';
        out := out || jsonb_build_object('branch-inventory', n);
      exception when others then null; end;
    end if;
  elsif d.module = 'bao' then
    -- New products, plus edit / delete requests on live products (scripts/47)
    begin
      select count(*) into n from public.products where status = 'pending';
      begin
        select count(*) into m from public.product_change_requests where status = 'pending';
      exception when others then m := 0; end;
      out := out || jsonb_build_object('approvals', n + m);
    exception when others then null; end;
    begin
      select count(*) into n from public.royalty_remittances where status = 'pending';
      out := out || jsonb_build_object('remittances', n);
    exception when others then null; end;
    begin
      select count(*) into n from public.sales_reports where status = 'submitted';
      out := out || jsonb_build_object('reports', n);
    exception when others then null; end;
  elsif d.module = 'verification' then
    begin
      select count(*) into n from public.verification_requests where status in ('pending', 'under_review');
      out := out || jsonb_build_object('queue', n);
    exception when others then null; end;
    begin
      select count(*) into n from public.account_reports where status = 'open';
      out := out || jsonb_build_object('reports', n);
    exception when others then null; end;
    -- Support Chat: open conversations whose newest message is from the user (waiting for a reply)
    begin
      select count(*) into n from public.support_threads t
      where t.status = 'open'
        and coalesce((select not sm.from_admin from public.support_messages sm where sm.thread_id = t.id order by sm.created_at desc limit 1), false);
      out := out || jsonb_build_object('support', n);
    exception when others then null; end;
  end if;
  return out;
end;
$$;
grant execute on function public.nav_badges(uuid) to authenticated;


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


drop policy if exists "verification admin reads profiles" on public.profiles;
create policy "verification admin reads profiles" on public.profiles for select
  using ((select public.module_access('verification')));

drop policy if exists "verification admin updates profiles" on public.profiles;
create policy "verification admin updates profiles" on public.profiles for update
  using ((select public.module_access('verification')))
  with check ((select public.module_access('verification')));

-- Repair: each person's latest decided request decides their profile, if the profile never got it
with latest as (
  select distinct on (user_id) user_id, status, claimed_affiliation, student_employee_id
  from public.verification_requests
  where status in ('approved', 'rejected')
  order by user_id, updated_at desc nulls last, created_at desc
)
update public.profiles p
set verification_status = 'approved', is_identity_verified = true,
    affiliation = coalesce(l.claimed_affiliation, p.affiliation),
    student_employee_id = coalesce(l.student_employee_id, p.student_employee_id)
from latest l
where l.user_id = p.id and l.status = 'approved' and not coalesce(p.is_identity_verified, false)
  -- one verified account per I.D. number
  and (coalesce(l.student_employee_id, p.student_employee_id) is null
    or coalesce(l.student_employee_id, p.student_employee_id) not in (
      select o.student_employee_id from public.profiles o
      where o.id <> p.id and o.is_identity_verified and o.student_employee_id is not null
    ));

with latest as (
  select distinct on (user_id) user_id, status
  from public.verification_requests
  where status in ('approved', 'rejected')
  order by user_id, updated_at desc nulls last, created_at desc
)
update public.profiles p
set verification_status = 'rejected', is_identity_verified = false, affiliation = 'external'
from latest l
where l.user_id = p.id and l.status = 'rejected'
  and coalesce(p.verification_status, '') in ('pending', 'under_review', 'unverified', '')
  and not coalesce(p.is_identity_verified, false);

create table if not exists public.order_payments (
  id               uuid primary key default gen_random_uuid(),
  order_id         uuid not null references public.orders(id) on delete cascade,
  buyer_id         uuid not null references auth.users(id) on delete cascade,
  amount           numeric(10,2) not null check (amount > 0),
  method           text not null default 'gcash' check (method in ('gcash')),
  receipt_url      text not null,
  reference_number text,
  status           text not null default 'pending_review' check (status in ('pending_review', 'approved', 'rejected')),
  review_note      text,
  reviewed_by      uuid references auth.users(id) on delete set null,
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists order_payments_order_idx on public.order_payments(order_id, created_at desc);

alter table public.order_payments enable row level security;
drop policy if exists "buyer and store read order payments" on public.order_payments;
create policy "buyer and store read order payments" on public.order_payments for select using (
  buyer_id = auth.uid()
  or exists (select 1 from public.orders o where o.id = order_id and public.store_access(o.seller_id, 'orders'))
);
grant select on public.order_payments to authenticated;
-- Writes only go through the functions below

-- Buyer sends the balance
create or replace function public.submit_balance_payment(p_order uuid, p_receipt_url text, p_reference text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  o record;
  balance numeric;
  new_id uuid;
  dash uuid;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status not in ('partially_paid', 'ready_for_pickup', 'paid') then raise exception 'This order can''t take a payment right now.'; end if;
  balance := o.total - coalesce(o.amount_paid, 0);
  if balance <= 0 then raise exception 'This order is already fully paid.'; end if;
  if coalesce(btrim(p_receipt_url), '') = '' then raise exception 'Upload your payment receipt.'; end if;
  if exists (select 1 from public.order_payments where order_id = p_order and status = 'pending_review') then
    raise exception 'Your last payment is still being checked by the shop.';
  end if;
  insert into public.order_payments (order_id, buyer_id, amount, receipt_url, reference_number)
  values (p_order, auth.uid(), balance, p_receipt_url, nullif(btrim(p_reference), ''))
  returning id into new_id;

  select id into dash from public.dashboards where store_id = o.seller_id limit 1;
  if dash is not null then
    perform public.notify_dashboard(dash, 'orders', 'order', 'Balance payment to check: #' || left(o.id::text, 8),
      'The buyer sent ₱' || to_char(balance, 'FM999,999,990.00') || ' by GCash. Check the receipt and approve it.',
      case (select module from public.dashboards where id = dash) when 'supply_office' then '/supply-office/orders' when 'cashier' then '/supply-branch/orders' else '/seller/orders' end);
  end if;
  return new_id;
end;
$$;

-- The shop approves or rejects it
create or replace function public.review_balance_payment(p_payment uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  pay record;
  o record;
  paid numeric;
begin
  select * into pay from public.order_payments where id = p_payment for update;
  if not found then raise exception 'Payment not found.'; end if;
  select * into o from public.orders where id = pay.order_id for update;
  if not public.store_access(o.seller_id, 'orders') then raise exception 'You can''t review payments for this store.'; end if;
  if pay.status <> 'pending_review' then raise exception 'This payment was already reviewed.'; end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then raise exception 'Write a reason so the buyer knows what to fix.'; end if;

  update public.order_payments
  set status = case when p_approve then 'approved' else 'rejected' end,
      review_note = nullif(btrim(p_note), ''), reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_payment;

  if p_approve then
    paid := least(o.total, coalesce(o.amount_paid, 0) + pay.amount);
    update public.orders
    set amount_paid = paid,
        status = case when paid >= o.total and o.status = 'partially_paid' then 'paid' else o.status end
    where id = o.id;
    perform public.notify_user(o.buyer_id, 'order', 'Payment received: #' || left(o.id::text, 8),
      case when paid >= o.total then 'Your order is fully paid. Thank you!' else 'The shop recorded your payment.' end,
      '/marketplace/orders/' || o.id);
  else
    perform public.notify_user(o.buyer_id, 'order', 'Payment not accepted: #' || left(o.id::text, 8),
      left(btrim(p_note), 160) || ' Send it again from your order page.', '/marketplace/orders/' || o.id);
  end if;
end;
$$;

revoke all on function public.submit_balance_payment(uuid, text, text) from public, anon;
revoke all on function public.review_balance_payment(uuid, boolean, text) from public, anon;
grant execute on function public.submit_balance_payment(uuid, text, text) to authenticated;
grant execute on function public.review_balance_payment(uuid, boolean, text) to authenticated;

-- Shop: ask for an I.D. / reject the one sent (the order stays pending; the buyer is told why)
create or replace function public.reject_preorder_id(p_order uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or auth.uid() is null or not public.store_access(o.seller_id, 'orders') then
    raise exception 'Order not found.';
  end if;
  if o.status <> 'pending' then
    raise exception 'Only a pending order can ask for an I.D.';
  end if;
  update public.orders
    set id_status = 'rejected', id_reject_reason = nullif(left(btrim(coalesce(p_reason, '')), 300), ''), id_rejected_at = now()
    where id = p_order;
  perform public.notify_user(o.buyer_id, 'order', 'The shop needs your I.D.',
    'Order #' || upper(left(o.id::text, 8)) || ': '
      || coalesce(nullif(left(btrim(coalesce(p_reason, '')), 300), ''), 'please send a clear photo of a valid I.D.')
      || ' Upload it from your order page within 3 days to keep your order.',
    '/marketplace/orders/' || o.id);
end;
$$;
revoke all on function public.reject_preorder_id(uuid, text) from public, anon;
grant execute on function public.reject_preorder_id(uuid, text) to authenticated;

-- Buyer: send the I.D. on the same order
create or replace function public.replace_preorder_id(p_order uuid, p_path text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; dash record;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status <> 'pending' or o.id_status is distinct from 'rejected' then
    raise exception 'This order doesn''t need a new I.D.';
  end if;
  if p_path is null or left(p_path, length(o.seller_id::text || '/' || auth.uid()::text || '/')) <> o.seller_id::text || '/' || auth.uid()::text || '/' then
    raise exception 'Upload the I.D. again.';
  end if;
  update public.orders
    set buyer_id_path = p_path, id_status = 'pending', id_reject_reason = null, id_rejected_at = null
    where id = p_order;
  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
      'I.D. sent · #' || upper(left(o.id::text, 8)),
      'The buyer sent an I.D. for their order. Check it in the order''s I.D. check.', dash.base || '/orders');
  end if;
end;
$$;
revoke all on function public.replace_preorder_id(uuid, text) from public, anon;
grant execute on function public.replace_preorder_id(uuid, text) to authenticated;

-- ============================================================
-- UniMerch — Interest checks don't need BAO review.
-- Run in Supabase SQL Editor AFTER 67. Paste the WHOLE file. Safe to re-run.
--   • An interest check sells nothing (no price, stock or checkout): it goes live as soon as the
--     shop publishes it, and the shop edits it freely.
--   • Turning it into Available / Pre-Order sends it to BAO for review, like any product for sale.
--   • Only BAO / the Supply Office can make a product for sale live (shops can't approve their own).
-- ============================================================

-- Live products' reviewed details change only through an approved edit request,
-- except an interest check that stays an interest check
create or replace function public.guard_live_product_edit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status <> 'approved' or new.status <> 'approved'
     or public.module_access('bao') or public.module_access('supply_office')
     or current_setting('unimerch.apply_change', true) = 'yes'
     or (old.badge = 'Interest Check' and new.badge = 'Interest Check') then
    return new;
  end if;
  if new.name is distinct from old.name or new.description is distinct from old.description
     or new.category is distinct from old.category or new.badge is distinct from old.badge
     or new.is_restricted is distinct from old.is_restricted or new.allowed_roles is distinct from old.allowed_roles
     or new.has_logo is distinct from old.has_logo or new.supply_office_collab is distinct from old.supply_office_collab
     or new.sku is distinct from old.sku or new.tags is distinct from old.tags
     or new.sell_until is distinct from old.sell_until or new.payment_modes is distinct from old.payment_modes then
    raise exception 'This product is live. Send an edit request with a reason; BAO applies it once approved.';
  end if;
  return new;
end;
$$;

-- A shop may publish an interest check straight away, but a product for sale goes live only through BAO
create or replace function public.guard_product_self_approval()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.module_access('bao') or public.module_access('supply_office')
     or current_setting('unimerch.apply_change', true) = 'yes' then
    return new;
  end if;
  if new.status = 'approved' and new.badge is distinct from 'Interest Check'
     and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    raise exception 'Only BAO can approve a product for sale.';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_product_self_approval on public.products;
create trigger guard_product_self_approval before insert or update of status, badge on public.products
  for each row execute function public.guard_product_self_approval();

-- Interest checks already waiting for BAO go live now
update public.products set status = 'approved', bao_comment = null
  where status = 'pending' and badge = 'Interest Check';

-- ============================================================
-- UniMerch — "Make Main Admin" in one step.
-- Run in Supabase SQL Editor AFTER 68. Paste the WHOLE file. Safe to re-run.
--   • Handing over Main Admin used to take it away from you first, then the database refused to
--     give it to the new person (you were no longer Main Admin): "new row violates row-level
--     security policy for table dashboard_members", and the dashboard was left with no Main Admin.
--   • Now the handover happens in one step, and only when you're allowed to make it.
--   • Repair: a dashboard left with no Main Admin gets one back (the member who was added first).
-- ============================================================

-- p_pages: the pages the old Main Admin keeps as a regular member (all of the dashboard's pages)
create or replace function public.transfer_main_admin(p_dashboard uuid, p_user uuid, p_pages text[] default array[]::text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not (
    public.is_dashboard_main(p_dashboard) or public.is_verification_main()
    or public.module_access('verification', 'dashboards') or public.module_access('verification', 'organizations')
    or public.module_access('verification', 'cashiers')
  ) then
    raise exception 'Only this dashboard''s Main Admin can manage its members.';
  end if;
  if not exists (select 1 from public.dashboards where id = p_dashboard) then raise exception 'Dashboard not found'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'That account was not found.'; end if;

  -- The old Main Admin stays on as a member with every page of the dashboard
  update public.dashboard_members set is_main = false, permissions = coalesce(p_pages, array[]::text[])
    where dashboard_id = p_dashboard and is_main and user_id <> p_user;
  insert into public.dashboard_members (dashboard_id, user_id, is_main, added_by)
    values (p_dashboard, p_user, true, auth.uid())
    on conflict (dashboard_id, user_id) do update set is_main = true;
end;
$$;
revoke all on function public.transfer_main_admin(uuid, uuid, text[]) from public, anon;
grant execute on function public.transfer_main_admin(uuid, uuid, text[]) to authenticated;

-- Repair: dashboards left with no Main Admin get the member who was added first
update public.dashboard_members m set is_main = true
  from (
    select distinct on (dm.dashboard_id) dm.dashboard_id, dm.user_id
    from public.dashboard_members dm
    where not exists (select 1 from public.dashboard_members x where x.dashboard_id = dm.dashboard_id and x.is_main)
    order by dm.dashboard_id, dm.created_at, dm.user_id
  ) first_member
  where m.dashboard_id = first_member.dashboard_id and m.user_id = first_member.user_id;

-- ============================================================
-- UniMerch — Shops can ask any buyer (verified too) for their I.D., COR or both on an order.
-- Run in Supabase SQL Editor AFTER 69. Paste the WHOLE file. Safe to re-run.
--   • The shop picks what it needs (I.D. / COR / both) and says why; the buyer is notified
--   • The buyer sends it from the order page within 3 days; the shop can send a reminder
--   • The shop accepts what was sent, or asks again
--   • No reply in 3 days: an unpaid order is cancelled (the buyer is told); a paid one is left to
--     the shop, who is told the time is up
-- ============================================================

alter table public.orders add column if not exists doc_request text;          -- 'id' | 'cor' | 'both'
alter table public.orders add column if not exists buyer_cor_path text;       -- COR sent for this order (preorder-ids bucket)
alter table public.orders add column if not exists doc_reminded_at timestamptz;

-- ── Shop: ask for documents ──────────────────────────────────────────────────
create or replace function public.request_buyer_documents(p_order uuid, p_docs text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; what text; why text;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or auth.uid() is null or not public.store_access(o.seller_id, 'orders') then
    raise exception 'Order not found.';
  end if;
  if p_docs not in ('id', 'cor', 'both') then raise exception 'Choose what the buyer should send.'; end if;
  if o.status not in ('pending', 'paid', 'partially_paid', 'ready_for_pickup') then
    raise exception 'Only an open order can ask for documents.';
  end if;
  why := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
  what := case p_docs when 'id' then 'your I.D.' when 'cor' then 'your COR' else 'your I.D. and COR' end;
  update public.orders
    set id_status = 'rejected', doc_request = p_docs, id_reject_reason = why, id_rejected_at = now(), doc_reminded_at = null
    where id = p_order;
  perform public.notify_user(o.buyer_id, 'order', 'The shop needs ' || what,
    'Order #' || upper(left(o.id::text, 8)) || ': ' || coalesce(why || ' ', '')
      || 'Send ' || what || ' from your order page within 3 days'
      || case when coalesce(o.amount_paid, 0) = 0 then ' to keep your order.' else '.' end,
    '/marketplace/orders/' || o.id);
end;
$$;
revoke all on function public.request_buyer_documents(uuid, text, text) from public, anon;
grant execute on function public.request_buyer_documents(uuid, text, text) to authenticated;

-- ── Shop: remind the buyer (at most once an hour) ────────────────────────────
create or replace function public.remind_document_request(p_order uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; left_text text; what text;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or auth.uid() is null or not public.store_access(o.seller_id, 'orders') then
    raise exception 'Order not found.';
  end if;
  if o.id_status is distinct from 'rejected' or o.id_rejected_at is null then
    raise exception 'This order isn''t waiting for documents.';
  end if;
  if o.doc_reminded_at is not null and o.doc_reminded_at > now() - interval '1 hour' then
    raise exception 'A reminder was sent less than an hour ago.';
  end if;
  what := case coalesce(o.doc_request, 'id') when 'id' then 'your I.D.' when 'cor' then 'your COR' else 'your I.D. and COR' end;
  left_text := case
    when o.id_rejected_at + interval '3 days' <= now() then 'The time to send it is up'
    when o.id_rejected_at + interval '3 days' - now() < interval '1 day' then 'Less than a day left'
    else extract(day from (o.id_rejected_at + interval '3 days' - now()))::int || ' day(s) left' end;
  update public.orders set doc_reminded_at = now() where id = p_order;
  perform public.notify_user(o.buyer_id, 'order', 'Reminder: the shop is waiting for ' || what,
    'Order #' || upper(left(o.id::text, 8)) || ': ' || left_text || '. Send it from your order page.',
    '/marketplace/orders/' || o.id);
end;
$$;
revoke all on function public.remind_document_request(uuid) from public, anon;
grant execute on function public.remind_document_request(uuid) to authenticated;

-- ── Buyer: send what was asked for ───────────────────────────────────────────
create or replace function public.send_requested_documents(p_order uuid, p_id_path text, p_cor_path text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; prefix text; dash record; need text;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.id_status is distinct from 'rejected' then raise exception 'This order doesn''t need documents.'; end if;
  need := coalesce(o.doc_request, 'id');
  if need in ('id', 'both') and p_id_path is null then raise exception 'Add a photo of your I.D.'; end if;
  if need in ('cor', 'both') and p_cor_path is null then raise exception 'Add a photo of your COR.'; end if;
  prefix := o.seller_id::text || '/' || auth.uid()::text || '/';
  if (p_id_path is not null and left(p_id_path, length(prefix)) <> prefix)
     or (p_cor_path is not null and left(p_cor_path, length(prefix)) <> prefix) then
    raise exception 'Upload the photos again.';
  end if;
  update public.orders
    set buyer_id_path = coalesce(p_id_path, buyer_id_path), buyer_cor_path = coalesce(p_cor_path, buyer_cor_path),
        id_status = 'pending', id_reject_reason = null, id_rejected_at = null
    where id = p_order;
  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
      'Documents sent · #' || upper(left(o.id::text, 8)),
      'The buyer sent what you asked for. Check it in the order''s I.D. check.', dash.base || '/orders');
  end if;
end;
$$;
revoke all on function public.send_requested_documents(uuid, text, text) from public, anon;
grant execute on function public.send_requested_documents(uuid, text, text) to authenticated;

-- The I.D.-only path (scripts/67) for buyers whose app is older: unchanged behaviour
-- (replace_preorder_id stays as it is)

-- ── No reply in 3 days ───────────────────────────────────────────────────────
-- Called when the buyer's or the shop's order pages open (like notify_pickup_reminders).
create or replace function public.expire_document_requests()
returns integer language plpgsql security definer set search_path = public as $$
declare o record; n integer := 0; dash record;
begin
  if auth.uid() is null then return 0; end if;
  for o in
    select id, buyer_id, seller_id, coalesce(amount_paid, 0) as paid from public.orders
    where id_status = 'rejected' and id_rejected_at is not null and id_rejected_at < now() - interval '3 days'
      and status in ('pending', 'paid', 'partially_paid', 'ready_for_pickup')
    for update skip locked
  loop
    if o.paid = 0 then
      update public.orders set status = 'cancelled' where id = o.id;
      perform public.notify_user(o.buyer_id, 'order', 'Order cancelled',
        'Order #' || upper(left(o.id::text, 8)) || ' was cancelled: the documents the shop asked for weren''t sent within 3 days.',
        '/marketplace/orders/' || o.id);
    else
      -- Paid: the shop decides (refund or wait); tell it once
      update public.orders set id_rejected_at = null where id = o.id;
      select * into dash from public.store_dashboard_path(o.seller_id);
      if dash.dashboard_id is not null then
        perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
          'No documents · #' || upper(left(o.id::text, 8)),
          'The buyer didn''t send the documents within 3 days. The order is paid, so decide: refund or wait.', dash.base || '/orders');
      end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.expire_document_requests() from public, anon;
grant execute on function public.expire_document_requests() to authenticated;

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
