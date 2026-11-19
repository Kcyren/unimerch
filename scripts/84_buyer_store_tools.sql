-- ============================================================
-- UniMerch — size guides, "notify me when back in stock", saved items, low-stock level per store,
--            full pick-up days, activity log (refunds + review moderation), store scorecard, demo reset
-- Run in Supabase SQL Editor AFTER 83_moderation_reminders_report.sql. Paste the WHOLE file. Safe to re-run.
-- ============================================================

-- ── 1. Size guide per product (the store fills it in; no BAO review needed, it's information) ──
alter table public.products add column if not exists size_guide jsonb;
create or replace function public.set_size_guide(p_product uuid, p_guide jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  st uuid;
begin
  select seller_id into st from public.products where id = p_product;
  if st is null or not public.store_access(st, 'products') then raise exception 'Product not found.'; end if;
  if p_guide is not null and (jsonb_typeof(p_guide    -> 'rows') <> 'array' or jsonb_array_length(p_guide -> 'rows') > 12) then
    raise exception 'A size guide has up to 12 sizes.';
  end if;
  update public.products set size_guide = case when p_guide is null or jsonb_array_length(p_guide -> 'rows') = 0 then null else p_guide end
  where id = p_product;
end;
$$;
revoke all on function public.set_size_guide(uuid, jsonb) from public, anon;
grant execute on function public.set_size_guide(uuid, jsonb) to authenticated;

-- ── 2. Notify me when back in stock ─────────────────────────────────────────
create table if not exists public.stock_alerts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  product_id  uuid not null references public.products(id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (user_id, product_id)
);
alter table public.stock_alerts enable row level security;
drop policy if exists "own stock alerts" on public.stock_alerts;
create policy "own stock alerts" on public.stock_alerts for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.notify_back_in_stock()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pid uuid;
  pname text;
  extra text := '';
  a record;
begin
  if coalesce(old.stock, 0) > 0 or coalesce(new.stock, 0) <= 0 then return new; end if;
  -- Each table's own fields are read only in its own branch (products has no product_id)
  if tg_table_name = 'product_variants' then
    pid := new.product_id;
    extra := coalesce(new.name, 'A size') || ' is available again. ';
  else
    pid := new.id;
  end if;
  if not exists (select 1 from public.stock_alerts where product_id = pid) then return new; end if;
  select name into pname from public.products where id = pid and status = 'approved';
  if pname is null then return new; end if;
  for a in delete from public.stock_alerts where product_id = pid returning user_id loop
    perform public.notify_system(a.user_id, 'stock', 'Back in stock: ' || left(pname, 80),
      extra || 'Order before it sells out.', '/marketplace/product/' || pid);
  end loop;
  return new;
end;
$$;
drop trigger if exists notify_back_in_stock on public.products;
create trigger notify_back_in_stock after update of stock on public.products for each row execute function public.notify_back_in_stock();
drop trigger if exists notify_back_in_stock on public.product_variants;
create trigger notify_back_in_stock after update of stock on public.product_variants for each row execute function public.notify_back_in_stock();

-- ── 3. Saved items (wishlist) ───────────────────────────────────────────────
create table if not exists public.saved_products (
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  product_id  uuid not null references public.products(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, product_id)
);
alter table public.saved_products enable row level security;
drop policy if exists "own saved products" on public.saved_products;
create policy "own saved products" on public.saved_products for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── 5. Low-stock level chosen by each store (was fixed at 3) ───────────────
alter table public.seller_profiles add column if not exists low_stock_at integer not null default 3;
alter table public.seller_profiles drop constraint if exists seller_low_stock_at_check;
alter table public.seller_profiles add constraint seller_low_stock_at_check check (low_stock_at between 0 and 500);

create or replace function public.notify_low_stock()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p record;
  d record;
  what text;
  t integer;
begin
  if tg_table_name = 'product_variants' then
    select id, name, seller_id, status, badge into p from public.products where id = new.product_id;
    what := p.name || ' — ' || new.name;
  else
    -- Products with sizes are tracked per size
    if exists (select 1 from public.product_variants v where v.product_id = new.id) then return new; end if;
    p := new;
    what := new.name;
  end if;
  if p.id is null or p.status <> 'approved' or p.badge <> 'Available' then return new; end if;
  select coalesce(low_stock_at, 3) into t from public.seller_profiles where id = p.seller_id;
  t := coalesce(t, 3);
  if new.stock is null or new.stock > t or coalesce(old.stock, 0) <= t then return new; end if;
  select id, module into d from public.dashboards where store_id = p.seller_id limit 1;
  if d.id is null then return new; end if;
  perform public.notify_dashboard(
    d.id, 'inventory', 'stock',
    case when new.stock = 0 then 'Sold out: ' else 'Low stock: ' end || left(what, 90),
    case when new.stock = 0 then 'Restock it or buyers can''t order it.' else 'Only ' || new.stock || ' left (your alert level is ' || t || '). Restock soon.' end,
    case d.module when 'supply_office' then '/supply-office/inventory' when 'cashier' then '/supply-branch/inventory' else '/seller/inventory' end
  );
  return new;
end;
$$;

create or replace function public.set_low_stock_level(p_store uuid, p_level integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.store_access(p_store, 'inventory') then raise exception 'Store not found.'; end if;
  if p_level is null or p_level < 0 or p_level > 500 then raise exception 'Choose a number from 0 to 500.'; end if;
  update public.seller_profiles set low_stock_at = p_level where id = p_store;
end;
$$;
revoke all on function public.set_low_stock_level(uuid, integer) from public, anon;
grant execute on function public.set_low_stock_level(uuid, integer) to authenticated;

-- ── 6. Pick-up days already full (the store's daily_pickup_cap, scripts/74) ──
create or replace function public.full_pickup_days(p_store uuid)
returns setof date language sql security definer set search_path = public stable as $$
  select o.pickup_date from public.orders o
  join public.seller_profiles s on s.id = o.seller_id
  where o.seller_id = p_store and s.daily_pickup_cap is not null
    and o.status = 'ready_for_pickup' and o.pickup_date >= (now() at time zone 'Asia/Manila')::date
  group by o.pickup_date, s.daily_pickup_cap
  having count(*) >= s.daily_pickup_cap;
$$;
grant execute on function public.full_pickup_days(uuid) to authenticated;

-- ── 9. Activity log: every refund and every review moderation step, with who / when / why ──
create table if not exists public.activity_log (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('refund', 'review_reported', 'review_hidden', 'review_kept', 'review_restored')),
  actor_id    uuid references auth.users(id) on delete set null,
  store_id    uuid references public.seller_profiles(id) on delete set null,
  target_id   uuid,
  summary     text not null,
  created_at  timestamptz not null default now()
);
create index if not exists activity_log_kind_idx on public.activity_log(kind, created_at desc);
alter table public.activity_log enable row level security;
drop policy if exists "who may read the activity log" on public.activity_log;
create policy "who may read the activity log" on public.activity_log for select using (
  (kind = 'refund' and public.module_access('bao'))
  or (kind like 'review_%' and public.module_access('verification'))
  or (store_id is not null and public.store_access(store_id, 'reports'))
);

create or replace function public.log_refund()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.activity_log (kind, actor_id, store_id, target_id, summary)
  values ('refund', new.created_by, new.store_id, new.order_id,
    'Refunded ₱' || to_char(new.amount, 'FM999,999,990.00') || ' on order #' || upper(left(new.order_id::text, 8))
      || ' by ' || case new.method when 'gcash' then 'GCash' when 'bank' then 'bank transfer' else 'cash' end
      || ' · ' || new.reason || coalesce(' · ref ' || new.reference, ''));
  return new;
end;
$$;
drop trigger if exists log_refund on public.order_refunds;
create trigger log_refund after insert on public.order_refunds for each row execute function public.log_refund();

create or replace function public.log_review_report()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pname text;
begin
  select p.name into pname from public.product_reviews r join public.products p on p.id = r.product_id where r.id = new.review_id;
  if tg_op = 'INSERT' then
    insert into public.activity_log (kind, actor_id, store_id, target_id, summary)
    values ('review_reported', new.reported_by, new.store_id, new.review_id,
      'Review of ' || coalesce(pname, 'a product') || ' reported: ' || public.review_report_reason(new.reason) || coalesce(' · ' || new.details, ''));
  elsif new.status is distinct from old.status and new.status in ('hidden', 'kept') and old.status = 'open' then
    insert into public.activity_log (kind, actor_id, store_id, target_id, summary)
    values (case new.status when 'hidden' then 'review_hidden' else 'review_kept' end, new.decided_by, new.store_id, new.review_id,
      case new.status when 'hidden' then 'Hid' else 'Kept' end || ' review of ' || coalesce(pname, 'a product') || ' (' || public.review_report_reason(new.reason) || ')'
        || coalesce(' · ' || new.admin_note, ''));
  end if;
  return new;
end;
$$;
drop trigger if exists log_review_report on public.review_reports;
create trigger log_review_report after insert or update on public.review_reports for each row execute function public.log_review_report();

create or replace function public.log_review_restore()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pname text;
begin
  if old.hidden_at is not null and new.hidden_at is null then
    select name into pname from public.products where id = new.product_id;
    insert into public.activity_log (kind, actor_id, store_id, target_id, summary)
    values ('review_restored', auth.uid(), new.seller_id, new.id, 'Restored a hidden review of ' || coalesce(pname, 'a product'));
  end if;
  return new;
end;
$$;
drop trigger if exists log_review_restore on public.product_reviews;
create trigger log_review_restore after update of hidden_at on public.product_reviews for each row execute function public.log_review_restore();

-- ── 8. Store scorecard for BAO ──────────────────────────────────────────────
create or replace function public.bao_store_scorecard(p_days integer default 90)
returns table (store_id uuid, rating numeric, rating_count integer, completed integer, cancelled integer, missed integer,
               on_time integer, with_day integer, refunds integer, refund_amount numeric, refund_requests integer, low_reviews integer)
language plpgsql security definer set search_path = public stable as $$
declare
  since timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 90), 730)));
begin
  if not public.module_access('bao') then raise exception 'Only BAO can see store scorecards.'; end if;
  return query
  select s.id, coalesce(s.rating, 0)::numeric, coalesce(s.rating_count, 0)::integer,
    (select count(*) from public.orders o where o.seller_id = s.id and o.status = 'completed' and o.created_at >= since)::integer,
    (select count(*) from public.orders o where o.seller_id = s.id and o.status = 'cancelled' and o.created_at >= since)::integer,
    (select count(*) from public.orders o where o.seller_id = s.id and o.status = 'cancelled' and o.pickup_deadline is not null
       and o.pickup_deadline < o.updated_at and o.created_at >= since)::integer,
    (select count(*) from public.orders o where o.seller_id = s.id and o.status = 'completed' and o.pickup_date is not null
       and (coalesce(o.picked_up_at, o.updated_at) at time zone 'Asia/Manila')::date <= o.pickup_date and o.created_at >= since)::integer,
    (select count(*) from public.orders o where o.seller_id = s.id and o.status = 'completed' and o.pickup_date is not null and o.created_at >= since)::integer,
    (select count(*) from public.order_refunds r where r.store_id = s.id and r.created_at >= since)::integer,
    (select coalesce(sum(r.amount), 0) from public.order_refunds r where r.store_id = s.id and r.created_at >= since),
    (select count(*) from public.refund_requests q join public.orders o on o.id = q.order_id where o.seller_id = s.id and q.created_at >= since)::integer,
    (select count(*) from public.product_reviews v where v.seller_id = s.id and v.rating <= 2 and v.hidden_at is null and v.created_at >= since)::integer
  from public.seller_profiles s;
end;
$$;
revoke all on function public.bao_store_scorecard(integer) from public, anon;
grant execute on function public.bao_store_scorecard(integer) to authenticated;

-- ── 11. Demo reset: TEST DATABASE ONLY (same safety check as scripts/test_cleanup.sql) ──
create or replace function public.demo_reset()
returns text language plpgsql security definer set search_path = public, auth as $$
declare
  test_users uuid[];
  old_orders uuid[];
  test_products uuid[];
  test_stores uuid[];
  test_dashboards uuid[];
  t record;
begin
  if not exists (select 1 from auth.users where email = 'test-seller@example.com') then
    raise exception 'Demo reset only works on the TEST database. Nothing was changed.';
  end if;
  if not public.module_access('verification') then raise exception 'Only the Verification Admin can reset the demo.'; end if;

  select array_agg(id) into test_users from auth.users where email like 'test-%@example.com' or email like '%@unimerch-e2e.test';
  select array_agg(id) into old_orders from public.orders where buyer_id = any(test_users);
  select array_agg(id) into test_products from public.products where name like '%e2e-%';
  select array_agg(id) into test_stores from public.seller_profiles where org_name like 'E2E %';
  select array_agg(id) into test_dashboards from public.dashboards where store_id = any(test_stores);
  select array_agg(distinct x) into old_orders from (
    select unnest(coalesce(old_orders, '{}')) x
    union select order_id from public.order_items where product_id = any(test_products)
  ) s;

  for t in
    select c.table_name, c.column_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name in ('order_id', 'product_id')
      and c.table_name not in ('orders', 'products', 'activity_log')
  loop
    if t.column_name = 'order_id' then
      execute format('delete from public.%I where order_id = any($1)', t.table_name) using old_orders;
    else
      execute format('delete from public.%I where product_id = any($1)', t.table_name) using test_products;
    end if;
  end loop;
  delete from public.orders where id = any(old_orders);
  update public.products set stock = 0 where id = any(test_products);
  update public.product_variants set stock = 0 where product_id = any(test_products);
  delete from public.product_variants where product_id = any(test_products);
  delete from public.products where id = any(test_products);
  delete from public.dashboard_members where dashboard_id = any(test_dashboards);
  delete from public.dashboards where id = any(test_dashboards);
  update public.products set stock = 0 where seller_id = any(test_stores);
  delete from public.products where seller_id = any(test_stores);
  if to_regclass('public.seller_royalty_classifications') is not null then
    delete from public.seller_royalty_classifications where store_id = any(test_stores);
  end if;
  delete from public.seller_profiles where id = any(test_stores);
  delete from public.notifications where user_id = any(test_users);
  delete from auth.users where email like '%@unimerch-e2e.test';
  return format('Removed %s orders, %s test products and %s test stores. Sample accounts and the sample shirt are kept.',
    coalesce(array_length(old_orders, 1), 0), coalesce(array_length(test_products, 1), 0), coalesce(array_length(test_stores, 1), 0));
end;
$$;
revoke all on function public.demo_reset() from public, anon;
grant execute on function public.demo_reset() to authenticated;
-- Lets the admin page show the button only on the test database
create or replace function public.is_demo_database()
returns boolean language sql security definer set search_path = public, auth stable as $$
  select exists (select 1 from auth.users where email = 'test-seller@example.com');
$$;
grant execute on function public.is_demo_database() to authenticated;

notify pgrst, 'reload schema';

-- Check
select to_regclass('public.saved_products') is not null as saved_items,
       to_regclass('public.stock_alerts') is not null as stock_alerts,
       to_regclass('public.activity_log') is not null as activity_log,
       to_regprocedure('public.bao_store_scorecard(integer)') is not null as scorecard;
