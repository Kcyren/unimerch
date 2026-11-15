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
