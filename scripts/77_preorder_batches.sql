-- ============================================================
-- UniMerch — pre-order stock arrives in batches: first come, first served, partial orders, bulk notices
-- Run in Supabase SQL Editor AFTER 76_pickup_proxy.sql. Paste the WHOLE file. Safe to re-run.
--
--   • preorder_batches          — each delivery: what arrived per size, how many were released / offered / still waiting
--   • preorder_offers           — "Only 10 of your 20 arrived": those units are HELD for the buyer for 2 days;
--                                 the buyer takes them now (the order is split) or waits for all
--   • orders.batch_id / split_from
--   • preorder_queue()          — the store's queue per product and size: waiting, ready, held, in stock
--   • release_preorder_batch()  — adds the stock, walks paid pre-orders oldest first (strict first come,
--                                 first served), marks whole orders ready, offers partial ones, and tells
--                                 everyone still waiting their place in line. Preview first: changes nothing.
--   • wait_preorder_offer()     — the buyer waits for all: the held units go to the next buyer in line
--   • take_preorder_offer()     — the buyer takes what arrived: split into a ready order + the rest in line
--                                 (server only: called by the app after it checks the buyer)
--   • expire_preorder_offers()  — no answer in 2 days counts as "wait"
--   • preorder_queue_position() — "You are #23 in line for size XL"
-- ============================================================

create table if not exists public.preorder_batches (
  id             uuid primary key default gen_random_uuid(),
  store_id       uuid not null references public.seller_profiles(id) on delete cascade,
  product_id     uuid references public.products(id) on delete set null,
  product_name   text,
  arrived        jsonb not null default '{}'::jsonb,   -- {"<variant id or product id>": qty}
  arrived_label  text,
  released_count integer not null default 0,
  offered_count  integer not null default 0,
  waiting_count  integer not null default 0,
  note           text,
  created_by     uuid default auth.uid() references auth.users(id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists preorder_batches_store_idx on public.preorder_batches(store_id, created_at desc);
alter table public.preorder_batches enable row level security;
drop policy if exists "shops see their batches" on public.preorder_batches;
create policy "shops see their batches" on public.preorder_batches for select using (public.store_access(store_id, 'orders'));

alter table public.orders add column if not exists batch_id uuid references public.preorder_batches(id) on delete set null;
alter table public.orders add column if not exists split_from uuid references public.orders(id) on delete set null;

create table if not exists public.preorder_offers (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references public.orders(id) on delete cascade,
  batch_id   uuid references public.preorder_batches(id) on delete set null,
  -- [{"item_id","product_id","variant_id","name","take","ordered"}]
  lines      jsonb not null,
  status     text not null default 'pending' check (status in ('pending', 'take_now', 'wait', 'expired')),
  new_order  uuid references public.orders(id) on delete set null,
  expires_at timestamptz not null default now() + interval '2 days',
  answered_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists preorder_offers_one_pending on public.preorder_offers(order_id) where status = 'pending';
create index if not exists preorder_offers_batch_idx on public.preorder_offers(batch_id);
alter table public.preorder_offers enable row level security;
drop policy if exists "buyer and shop see offers" on public.preorder_offers;
create policy "buyer and shop see offers" on public.preorder_offers for select
  using (public.auth_buyer_has_order(order_id)
         or exists (select 1 from public.orders o where o.id = order_id and public.store_access(o.seller_id, 'orders')));

-- ── Splitting an order copies lines: the checkout checks don't apply to that ──
create or replace function public.splitting_order() returns boolean language sql stable as $$
  select coalesce(current_setting('app.splitting_order', true), '') = 'on';
$$;

create or replace function public.check_order_item_availability()
returns trigger language plpgsql security definer set search_path = public as $$
declare p public.products%rowtype;
begin
  if public.splitting_order() then return new; end if;
  if new.product_id is null then
    raise exception 'This product is no longer available.';
  end if;
  select * into p from public.products where id = new.product_id for share;
  if not found or p.status <> 'approved' or p.badge in ('Interest Check', 'Sold Out')
     or (p.sell_until is not null and p.sell_until <= now()) then
    raise exception 'This product is no longer available for purchase.';
  end if;
  return new;
end;
$$;

create or replace function public.check_max_per_buyer()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim integer;
  pname text;
  buyer uuid;
  had integer;
begin
  if new.product_id is null or public.splitting_order() then return new; end if;
  select p.max_per_buyer, p.name into lim, pname from public.products p where p.id = new.product_id;
  if lim is null then return new; end if;
  select o.buyer_id into buyer from public.orders o where o.id = new.order_id;
  if buyer is null then return new; end if;
  select coalesce(sum(oi.quantity), 0) into had
  from public.order_items oi join public.orders o on o.id = oi.order_id
  where oi.product_id = new.product_id and o.buyer_id = buyer and o.status not in ('cancelled', 'refunded');
  if had + new.quantity > lim then
    if had >= lim then
      raise exception 'You can only buy % of % per person, and you already have %.', lim, pname, had;
    end if;
    raise exception 'You can only buy % of % per person. You can add % more.', lim, pname, lim - had;
  end if;
  return new;
end;
$$;

create or replace function public.check_preorder_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim integer;
  badge text;
  pname text;
  taken integer;
begin
  if new.product_id is null or public.splitting_order() then return new; end if;
  select p.preorder_limit, p.badge, p.name into lim, badge, pname from public.products p where p.id = new.product_id for update;
  if lim is null or badge is distinct from 'Pre-Order' then return new; end if;
  taken := public.preorder_taken(new.product_id);
  if taken + new.quantity > lim then
    if taken >= lim then
      raise exception 'Pre-orders for % are full.', pname;
    end if;
    raise exception 'Only % pre-order slot(s) left for %.', lim - taken, pname;
  end if;
  return new;
end;
$$;

-- Buyer notifications (replaces 74_pickup_qr.sql): a split-off order doesn't tell the store "new pre-order"
create or replace function public.notify_order_events()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  dash record;
  code text := upper(left(new.id::text, 8));
  label text;
begin
  if tg_op = 'INSERT' then
    if new.seller_id is not null and not public.splitting_order() then
      select * into dash from public.store_dashboard_path(new.seller_id);
      if dash.dashboard_id is not null then
        perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
          case when new.is_preorder then 'New pre-order #' else 'New order #' end || code,
          'A buyer placed an order worth ₱' || to_char(new.total, 'FM999,999,990.00') || '.', dash.base || '/orders');
      end if;
    end if;
  elsif new.status is distinct from old.status then
    label := case new.status
      when 'paid' then case
        when new.is_preorder and old.status = 'ready_for_pickup' then 'Back on the pre-order waitlist — your size ran out. You keep your place.'
        when new.is_preorder then 'Payment received for your pre-order'
        else 'Payment confirmed — your items are being prepared' end
      when 'partially_paid' then case
        when new.is_preorder and old.status = 'ready_for_pickup' then 'Back on the pre-order waitlist — your size ran out. You keep your place.'
        else 'Partial payment received' end
      when 'ready_for_pickup' then case when new.is_preorder
        then 'Pre-order ready — choose your pick-up day to get your QR'
        else 'Ready! Choose your pick-up day to get your QR' end
      when 'completed' then 'Order picked up — thank you!'
      when 'cancelled' then 'Order cancelled'
      when 'refunded' then 'Order returned / refunded'
      else 'Order updated' end;
    perform public.notify_user(new.buyer_id, 'order', label, 'Order #' || code, '/marketplace/orders/' || new.id);
  end if;
  return new;
end;
$$;

-- ── Units free for one size (or a product without sizes) ──────────────────
-- In stock, minus what ready pre-orders will take at pick-up, minus what is held for partial offers.
create or replace function public.preorder_free_units(p_product uuid, p_variant uuid)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(case when p_variant is not null
                       then (select stock from public.product_variants where id = p_variant)
                       else (select stock from public.products where id = p_product) end, 0)
       - coalesce((select sum(oi.quantity) from public.order_items oi join public.orders o on o.id = oi.order_id
                   where o.is_preorder and not o.stock_taken and o.status = 'ready_for_pickup'
                     and oi.product_id = p_product and oi.variant_id is not distinct from p_variant), 0)
       - coalesce((select sum((l ->> 'take')::int) from public.preorder_offers f, jsonb_array_elements(f.lines) l
                   where f.status = 'pending' and (l ->> 'product_id')::uuid = p_product
                     and (l ->> 'variant_id')::uuid is not distinct from p_variant), 0)::integer;
$$;
revoke all on function public.preorder_free_units(uuid, uuid) from public, anon, authenticated;

-- ── The walk: oldest paid pre-orders first ───────────────────────────────
-- p_extra adds units that haven't been put in stock yet (preview). Orders that already had an offer
-- in this batch (the buyer chose to wait, or didn't answer) are passed over until the next batch.
create or replace function public.preorder_allocate(p_store uuid, p_product uuid, p_batch uuid, p_preview boolean, p_extra jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  o record;
  l record;
  k text;
  f integer;
  take integer;
  whole boolean;
  partly boolean;
  lines jsonb;
  ready integer := 0;
  offers integer := 0;
  waiting integer := 0;
  pool jsonb := '{}'::jsonb;  -- free units per size, worked out once and then counted down
  code text;
  expires timestamptz := now() + interval '2 days';
begin
  for o in
    select ord.id, ord.buyer_id from public.orders ord
    where ord.seller_id = p_store and ord.is_preorder and not ord.stock_taken and ord.status in ('paid', 'partially_paid')
      and exists (select 1 from public.order_items oi where oi.order_id = ord.id and oi.product_id = p_product)
      and not exists (select 1 from public.preorder_offers f where f.order_id = ord.id
                      and (f.status = 'pending' or (p_batch is not null and f.batch_id = p_batch)))
    order by ord.created_at, ord.id
    for update of ord skip locked
  loop
    whole := true; partly := false; lines := '[]'::jsonb;
    for l in select * from public.order_items where order_id = o.id and product_id is not null order by product_name, variant loop
      k := coalesce(l.variant_id, l.product_id)::text;
      if not pool ? k then
        pool := pool || jsonb_build_object(k, public.preorder_free_units(l.product_id, l.variant_id) + coalesce((p_extra ->> k)::int, 0));
      end if;
      f := greatest((pool ->> k)::int, 0);
      take := least(l.quantity, f);
      if take < l.quantity then whole := false; end if;
      if take > 0 then partly := true; end if;
      lines := lines || jsonb_build_object('item_id', l.id, 'product_id', l.product_id, 'variant_id', l.variant_id,
        'name', l.product_name || coalesce(' (' || l.variant || ')', ''), 'take', take, 'ordered', l.quantity);
    end loop;

    if whole or partly then
      -- Strict first come, first served: these units are now this buyer's
      for l in select * from jsonb_to_recordset(lines) as x(product_id uuid, variant_id uuid, take int) loop
        k := coalesce(l.variant_id, l.product_id)::text;
        pool := jsonb_set(pool, array[k], to_jsonb((pool ->> k)::int - l.take));
      end loop;
    end if;

    if whole then
      ready := ready + 1;
      if not p_preview then
        update public.orders set status = 'ready_for_pickup', batch_id = p_batch where id = o.id;
      end if;
    elsif partly then
      offers := offers + 1;
      if not p_preview then
        insert into public.preorder_offers (order_id, batch_id, lines, expires_at)
        values (o.id, p_batch, (select jsonb_agg(x) from jsonb_array_elements(lines) x where (x ->> 'take')::int > 0), expires);
        code := upper(left(o.id::text, 8));
        perform public.notify_user(o.buyer_id, 'order', 'Part of your pre-order arrived',
          format('Order #%s: %s of your %s pieces arrived. Take them now, or wait for all? We hold them for you until %s.', code,
                 (select sum((x ->> 'take')::int) from jsonb_array_elements(lines) x), (select sum((x ->> 'ordered')::int) from jsonb_array_elements(lines) x),
                 to_char(expires at time zone 'Asia/Manila', 'Dy, Mon DD HH12:MI AM')),
          '/marketplace/orders/' || o.id);
      end if;
    else
      waiting := waiting + 1;
    end if;
  end loop;
  return jsonb_build_object('ready', ready, 'offers', offers, 'waiting', waiting);
end;
$$;
revoke all on function public.preorder_allocate(uuid, uuid, uuid, boolean, jsonb) from public, anon, authenticated;

-- ── The store's queue, per product and size ───────────────────────────────
create or replace function public.preorder_queue(p_store uuid)
returns table (product_id uuid, product_name text, variant_id uuid, variant_name text, in_stock integer,
               waiting_qty integer, waiting_orders integer, ready_qty integer, held_qty integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.store_access(p_store, 'orders') then raise exception 'Not allowed.'; end if;
  return query
  select oi.product_id, max(oi.product_name), oi.variant_id, max(oi.variant),
         coalesce(max(v.stock), max(p.stock), 0)::integer,
         coalesce(sum(oi.quantity) filter (where o.status in ('paid', 'partially_paid')), 0)::integer,
         count(distinct o.id) filter (where o.status in ('paid', 'partially_paid'))::integer,
         coalesce(sum(oi.quantity) filter (where o.status = 'ready_for_pickup'), 0)::integer,
         coalesce((select sum((l ->> 'take')::int) from public.preorder_offers f, jsonb_array_elements(f.lines) l
                   where f.status = 'pending' and (l ->> 'product_id')::uuid = oi.product_id
                     and (l ->> 'variant_id')::uuid is not distinct from oi.variant_id), 0)::integer
  from public.order_items oi
  join public.orders o on o.id = oi.order_id
  left join public.product_variants v on v.id = oi.variant_id
  left join public.products p on p.id = oi.product_id
  where o.seller_id = p_store and o.is_preorder and not o.stock_taken and oi.product_id is not null
    and o.status in ('paid', 'partially_paid', 'ready_for_pickup')
  group by oi.product_id, oi.variant_id
  order by max(oi.product_name), max(oi.variant);
end;
$$;
revoke all on function public.preorder_queue(uuid) from public, anon;
grant execute on function public.preorder_queue(uuid) to authenticated;

-- ── Stock arrived: preview, then release and notify ───────────────────────
-- p_arrived: {"<variant id, or the product id when it has no sizes>": qty}
create or replace function public.release_preorder_batch(p_product uuid, p_arrived jsonb, p_preview boolean default true, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  prod public.products;
  k text;
  qty integer;
  v public.product_variants;
  label text := '';
  batch uuid;
  result jsonb;
  w record;
  pos integer := 0;
begin
  select * into prod from public.products where id = p_product;
  if not found or not public.store_access(prod.seller_id, 'orders') then raise exception 'Product not found.'; end if;

  -- What arrived, checked and labelled ("S ×40, M ×40")
  for k, qty in select key, value::int from jsonb_each_text(coalesce(p_arrived, '{}'::jsonb)) loop
    if qty < 0 or qty > 100000 then raise exception 'Enter a quantity from 0 to 100000.'; end if;
    continue when qty = 0;
    if k::uuid = p_product then
      if exists (select 1 from public.product_variants where product_id = p_product) then raise exception 'Enter the quantity per size.'; end if;
      label := label || case when label = '' then '' else ', ' end || qty || ' pcs';
    else
      select * into v from public.product_variants where id = k::uuid and product_id = p_product;
      if not found then raise exception 'That size doesn''t belong to this product.'; end if;
      label := label || case when label = '' then '' else ', ' end || v.name || ' ×' || qty;
    end if;
  end loop;

  if p_preview then
    return public.preorder_allocate(prod.seller_id, p_product, null, true, coalesce(p_arrived, '{}'::jsonb)) || jsonb_build_object('arrived', label);
  end if;

  insert into public.preorder_batches (store_id, product_id, product_name, arrived, arrived_label, note)
  values (prod.seller_id, p_product, prod.name, coalesce(p_arrived, '{}'::jsonb), nullif(label, ''), nullif(btrim(coalesce(p_note, '')), ''))
  returning id into batch;

  -- Into stock (the product's total follows its sizes), with an inventory record
  for k, qty in select key, value::int from jsonb_each_text(coalesce(p_arrived, '{}'::jsonb)) loop
    continue when qty <= 0;
    if k::uuid = p_product then
      update public.products set stock = stock + qty, updated_at = now() where id = p_product;
      insert into public.inventory_movements (store_id, product_id, product_name, change, reason, note, created_by)
      values (prod.seller_id, p_product, prod.name, qty, 'restock', 'Pre-order batch arrived', auth.uid());
    else
      update public.product_variants set stock = stock + qty, updated_at = now() where id = k::uuid returning * into v;
      insert into public.inventory_movements (store_id, product_id, variant_id, product_name, change, reason, note, created_by)
      values (prod.seller_id, p_product, v.id, prod.name || ' (' || v.name || ')', qty, 'restock', 'Pre-order batch arrived', auth.uid());
    end if;
  end loop;

  result := public.preorder_allocate(prod.seller_id, p_product, batch, false);
  update public.preorder_batches
  set released_count = (result ->> 'ready')::int, offered_count = (result ->> 'offers')::int, waiting_count = (result ->> 'waiting')::int
  where id = batch;

  -- Everyone still in line hears about this batch and their place (one notice each)
  for w in
    select ord.id, ord.buyer_id,
           (select string_agg(distinct coalesce(oi.variant, 'your item'), ', ') from public.order_items oi where oi.order_id = ord.id and oi.product_id = p_product) as sizes
    from public.orders ord
    where ord.seller_id = prod.seller_id and ord.is_preorder and not ord.stock_taken and ord.status in ('paid', 'partially_paid')
      and exists (select 1 from public.order_items oi where oi.order_id = ord.id and oi.product_id = p_product)
      and not exists (select 1 from public.preorder_offers f where f.order_id = ord.id and f.batch_id = batch)
    order by ord.created_at, ord.id
  loop
    pos := pos + 1;
    perform public.notify_user(w.buyer_id, 'order', prod.name || ': a batch arrived',
      format('%s arrived. Your %s isn''t in this batch yet. You''re #%s in line for %s; you keep your place.',
             coalesce(nullif(label, ''), 'New stock'), w.sizes, pos, prod.name),
      '/marketplace/orders/' || w.id);
  end loop;

  return result || jsonb_build_object('arrived', label, 'batch_id', batch);
end;
$$;
revoke all on function public.release_preorder_batch(uuid, jsonb, boolean, text) from public, anon;
grant execute on function public.release_preorder_batch(uuid, jsonb, boolean, text) to authenticated;

-- ── The buyer waits for all: the held units go to the next in line ────────
create or replace function public.close_preorder_offer(p_offer uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare
  f public.preorder_offers;
  o public.orders;
  prod uuid;
begin
  update public.preorder_offers set status = p_status, answered_at = now()
  where id = p_offer and status = 'pending' returning * into f;
  if f.id is null then return; end if;
  select * into o from public.orders where id = f.order_id;
  for prod in select distinct (l ->> 'product_id')::uuid from jsonb_array_elements(f.lines) l loop
    perform public.preorder_allocate(o.seller_id, prod, f.batch_id, false);
  end loop;
end;
$$;
revoke all on function public.close_preorder_offer(uuid, text) from public, anon, authenticated;

create or replace function public.wait_preorder_offer(p_offer uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.preorder_offers f join public.orders o on o.id = f.order_id
                 where f.id = p_offer and o.buyer_id = auth.uid() and f.status = 'pending') then
    raise exception 'This offer is no longer open.';
  end if;
  perform public.close_preorder_offer(p_offer, 'wait');
end;
$$;
revoke all on function public.wait_preorder_offer(uuid) from public, anon;
grant execute on function public.wait_preorder_offer(uuid) to authenticated;

-- No answer in 2 days: counts as "wait" (the app calls this when orders are opened)
create or replace function public.expire_preorder_offers()
returns integer language plpgsql security definer set search_path = public as $$
declare
  f record;
  n integer := 0;
begin
  for f in select pf.id, o.buyer_id, o.id as order_id from public.preorder_offers pf join public.orders o on o.id = pf.order_id
           where pf.status = 'pending' and pf.expires_at < now() for update of pf skip locked loop
    perform public.close_preorder_offer(f.id, 'expired');
    perform public.notify_user(f.buyer_id, 'order', 'Held items released',
      format('You didn''t answer in 2 days, so the pieces held for order #%s went to the next buyer. You keep your place for your whole order.', upper(left(f.order_id::text, 8))),
      '/marketplace/orders/' || f.order_id);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.expire_preorder_offers() from public, anon;
grant execute on function public.expire_preorder_offers() to authenticated;

-- ── The buyer takes what arrived: the order is split ──────────────────────
-- The pieces that arrived become a new order, ready for pick up (with its own QR). The original keeps
-- the rest and its place in line. Money already paid covers the ready part first.
-- Server only (service role): the app checks that the signed-in person is p_buyer before calling it.
create or replace function public.take_preorder_offer(p_offer uuid, p_buyer uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  f public.preorder_offers;
  o public.orders;
  l record;
  item public.order_items;
  new_id uuid;
  new_total numeric := 0;
  paid numeric;
  window_days integer;
  today date := (now() at time zone 'Asia/Manila')::date;
begin
  select * into f from public.preorder_offers where id = p_offer for update;
  if not found or f.status <> 'pending' then raise exception 'This offer is no longer open.'; end if;
  select * into o from public.orders where id = f.order_id for update;
  if o.buyer_id is distinct from p_buyer then raise exception 'Order not found.'; end if;
  if o.status not in ('paid', 'partially_paid') then raise exception 'This order changed. Refresh the page.'; end if;

  perform set_config('app.splitting_order', 'on', true);
  select claim_window_days into window_days from public.seller_profiles where id = o.seller_id;

  insert into public.orders (buyer_id, seller_id, status, total, payment_method, receipt_url, notes, reference_number, buyer_note,
                             amount_paid, pickup_location, pickup_notes, is_preorder, payment_plan, id_status, buyer_id_path,
                             batch_id, split_from, pickup_deadline)
  values (o.buyer_id, o.seller_id, 'ready_for_pickup', 0, o.payment_method, o.receipt_url, o.notes, o.reference_number, o.buyer_note,
          0, o.pickup_location, o.pickup_notes, true, o.payment_plan, o.id_status, o.buyer_id_path,
          f.batch_id, o.id, ((today + coalesce(window_days, 7))::timestamp + time '23:59:59') at time zone 'Asia/Manila')
  returning id into new_id;

  for l in select * from jsonb_to_recordset(f.lines) as x(item_id uuid, take int) loop
    select * into item from public.order_items where id = l.item_id and order_id = o.id for update;
    continue when not found or l.take <= 0;
    if l.take >= item.quantity then
      update public.order_items set order_id = new_id where id = item.id;   -- the whole line moves
      new_total := new_total + item.unit_price * item.quantity;
    else
      update public.order_items set quantity = quantity - l.take where id = item.id;
      insert into public.order_items (order_id, product_id, seller_id, quantity, unit_price, original_price, variant, variant_id,
                                      product_name, product_image_url, sale_id)
      values (new_id, item.product_id, item.seller_id, l.take, item.unit_price, item.original_price, item.variant, item.variant_id,
              item.product_name, item.product_image_url, item.sale_id)
      returning * into item;
      -- Keep the price and royalty the buyer ordered at (the insert checks recompute them)
      update public.order_items i set unit_price = src.unit_price, original_price = src.original_price,
             royalty_percentage = src.royalty_percentage, royalty_amount = src.royalty_amount, royalty_store_id = src.royalty_store_id
      from public.order_items src where src.id = l.item_id and i.id = item.id;
      new_total := new_total + (select unit_price from public.order_items where id = l.item_id) * l.take;
    end if;
  end loop;

  paid := coalesce(o.amount_paid, 0);
  update public.orders set total = new_total, amount_paid = least(paid, new_total) where id = new_id;
  update public.orders set total = greatest(o.total - new_total, 0), amount_paid = greatest(paid - least(paid, new_total), 0) where id = o.id;
  update public.preorder_offers set status = 'take_now', answered_at = now(), new_order = new_id where id = p_offer;
  perform set_config('app.splitting_order', '', true);

  perform public.notify_user(o.buyer_id, 'order', 'Ready: choose your pick-up day',
    format('Order #%s has the pieces that arrived. The rest stay in line as order #%s.', upper(left(new_id::text, 8)), upper(left(o.id::text, 8))),
    '/marketplace/orders/' || new_id);
  return new_id;
end;
$$;
revoke all on function public.take_preorder_offer(uuid, uuid) from public, anon, authenticated;
grant execute on function public.take_preorder_offer(uuid, uuid) to service_role;

-- ── "You are #23 in line for size XL" ─────────────────────────────────────
create or replace function public.preorder_queue_position(p_order uuid)
returns table (item text, queue_pos integer, ahead_qty integer)
language sql stable security definer set search_path = public as $$
  select coalesce(mine.product_name || coalesce(' (' || mine.variant || ')', ''), 'Item'),
         (select count(distinct o2.id) + 1 from public.orders o2 join public.order_items i2 on i2.order_id = o2.id
          where o2.seller_id = me.seller_id and o2.is_preorder and o2.status in ('paid', 'partially_paid')
            and i2.product_id = mine.product_id and i2.variant_id is not distinct from mine.variant_id
            and (o2.created_at, o2.id) < (me.created_at, me.id))::integer,
         (select coalesce(sum(i2.quantity), 0) from public.orders o2 join public.order_items i2 on i2.order_id = o2.id
          where o2.seller_id = me.seller_id and o2.is_preorder and o2.status in ('paid', 'partially_paid')
            and i2.product_id = mine.product_id and i2.variant_id is not distinct from mine.variant_id
            and (o2.created_at, o2.id) < (me.created_at, me.id))::integer
  from public.orders me
  join public.order_items mine on mine.order_id = me.id
  where me.id = p_order and me.buyer_id = auth.uid() and me.is_preorder and me.status in ('paid', 'partially_paid') and mine.product_id is not null;
$$;
revoke all on function public.preorder_queue_position(uuid) from public, anon;
grant execute on function public.preorder_queue_position(uuid) to authenticated;

notify pgrst, 'reload schema';

-- Check
select to_regclass('public.preorder_batches') is not null as batches_table,
       to_regclass('public.preorder_offers') is not null as offers_table,
       to_regprocedure('public.release_preorder_batch(uuid,jsonb,boolean,text)') is not null as release_fn;
