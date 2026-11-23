-- ============================================================
-- UniMerch — Orders by product: choose who gets a message, the line per size, the buyer list
-- Run in Supabase SQL Editor AFTER 103_supply_no_bao.sql. Paste the WHOLE file. Safe to re-run.
--
--   • message_product_buyers(product, message, audience) — the message goes to one group:
--       'all'      every buyer with an open order of the product
--       'ready'    ready for pick-up, not picked up yet (also the "please pick up" reminder)
--       'waiting'  paid (in full or 50%), not ready yet
--       'unpaid'   not paid yet (the "pay to keep your slot" reminder)
--     At most one message per product and group every 10 minutes. The old 2-input call still works
--     and sends to everyone.
--   • product_order_sizes(product)  — per size: not paid, paid and waiting, ready, picked up, in stock
--   • product_buyer_list(product)   — one row per order line of the product, for the Excel list
-- ============================================================

alter table public.product_announcements add column if not exists audience text not null default 'all';
alter table public.product_announcements drop constraint if exists product_announcements_audience_check;
alter table public.product_announcements add constraint product_announcements_audience_check
  check (audience in ('all', 'ready', 'waiting', 'unpaid'));

-- Which order statuses belong to a group
create or replace function public.product_audience_statuses(p_audience text)
returns text[] language sql immutable as $$
  select case p_audience
    when 'all' then array['pending', 'paid', 'partially_paid', 'ready_for_pickup']
    when 'ready' then array['ready_for_pickup']
    when 'waiting' then array['paid', 'partially_paid']
    when 'unpaid' then array['pending']
  end
$$;

create or replace function public.message_product_buyers(p_product uuid, p_message text, p_audience text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  prod record;
  shop text;
  b record;
  n integer := 0;
  wanted text[] := public.product_audience_statuses(p_audience);
begin
  select id, name, seller_id into prod from public.products where id = p_product;
  if prod.id is null or not public.store_access(prod.seller_id, 'orders') then raise exception 'Product not found.'; end if;
  if wanted is null then raise exception 'Choose who gets the message.'; end if;
  if p_message is null or char_length(btrim(p_message)) < 5 then raise exception 'Write a message of at least 5 characters.'; end if;
  if char_length(btrim(p_message)) > 300 then raise exception 'Keep the message under 300 characters.'; end if;
  if exists (select 1 from public.product_announcements
             where product_id = p_product and audience = p_audience and created_at > now() - interval '10 minutes') then
    raise exception 'A message to these buyers was just sent. Wait 10 minutes before sending another.';
  end if;
  select org_name into shop from public.seller_profiles where id = prod.seller_id;
  -- One notice per buyer (their latest order of that product in the group)
  for b in
    select distinct on (o.buyer_id) o.buyer_id, o.id
    from public.orders o join public.order_items oi on oi.order_id = o.id
    where o.seller_id = prod.seller_id and oi.product_id = p_product and o.status = any (wanted)
    order by o.buyer_id, o.created_at desc
  loop
    perform public.notify_user(b.buyer_id, 'order', coalesce(shop, 'The shop') || ': ' || prod.name, btrim(p_message), '/marketplace/orders/' || b.id);
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'No buyer in this group right now.'; end if;
  insert into public.product_announcements (store_id, product_id, message, sent_count, audience)
    values (prod.seller_id, p_product, btrim(p_message), n, p_audience);
  return n;
end;
$$;
revoke all on function public.message_product_buyers(uuid, text, text) from public, anon;
grant execute on function public.message_product_buyers(uuid, text, text) to authenticated;

-- The old call (scripts/79) sends to everyone, as before
create or replace function public.message_product_buyers(p_product uuid, p_message text)
returns integer language sql security invoker set search_path = public as $$
  select public.message_product_buyers(p_product, p_message, 'all')
$$;
revoke all on function public.message_product_buyers(uuid, text) from public, anon;
grant execute on function public.message_product_buyers(uuid, text) to authenticated;

-- ── The line per size ─────────────────────────────────────────────────────
create or replace function public.product_order_sizes(p_product uuid)
returns table (variant text, not_paid integer, waiting integer, ready integer, picked_up integer, in_stock integer)
language plpgsql stable security definer set search_path = public as $$
declare
  store uuid;
  base_stock integer;
begin
  select seller_id, stock into store, base_stock from public.products where id = p_product;
  if store is null or not public.store_access(store, 'orders') then raise exception 'Product not found.'; end if;
  return query
  with lines as (
    select coalesce(nullif(btrim(oi.variant), ''), 'One size') as v, oi.variant_id, oi.quantity, o.status
    from public.order_items oi join public.orders o on o.id = oi.order_id
    where oi.product_id = p_product and o.seller_id = store
      and o.status in ('pending', 'paid', 'partially_paid', 'ready_for_pickup', 'completed')
  )
  select l.v,
         coalesce(sum(l.quantity) filter (where l.status = 'pending'), 0)::integer,
         coalesce(sum(l.quantity) filter (where l.status in ('paid', 'partially_paid')), 0)::integer,
         coalesce(sum(l.quantity) filter (where l.status = 'ready_for_pickup'), 0)::integer,
         coalesce(sum(l.quantity) filter (where l.status = 'completed'), 0)::integer,
         coalesce(
           (select pv.stock from public.product_variants pv where pv.id = max(l.variant_id::text)::uuid),
           (select pv.stock from public.product_variants pv where pv.product_id = p_product and pv.name = l.v limit 1),
           case when l.v = 'One size' then base_stock end, 0)::integer
  from lines l
  group by l.v
  order by l.v;
end;
$$;
revoke all on function public.product_order_sizes(uuid) from public, anon;
grant execute on function public.product_order_sizes(uuid) to authenticated;

-- ── The buyer list (Excel) ────────────────────────────────────────────────
-- Open orders, and orders picked up in the last 60 days (so the list shows who already claimed)
drop function if exists public.product_buyer_list(uuid);
create or replace function public.product_buyer_list(p_product uuid)
returns table (order_id uuid, buyer_id uuid, ordered_at timestamptz, buyer_name text, id_number text, contact text,
               variant text, quantity integer, status text, is_preorder boolean, total numeric, amount_paid numeric,
               pickup_day date, pickup_session text)
language plpgsql stable security definer set search_path = public as $$
declare
  store uuid;
begin
  select seller_id into store from public.products where id = p_product;
  if store is null or not public.store_access(store, 'orders') then raise exception 'Product not found.'; end if;
  return query
  select o.id, o.buyer_id, o.created_at, p.full_name, p.student_employee_id, p.contact,
         coalesce(nullif(btrim(oi.variant), ''), 'One size'), oi.quantity, o.status, coalesce(o.is_preorder, false),
         o.total, o.amount_paid,
         coalesce(s.day, o.pickup_date),
         case when s.id is null then null
              else to_char(s.starts, 'HH12:MI AM') || '–' || to_char(s.ends, 'HH12:MI AM') || coalesce(' · ' || s.location, '') end
  from public.order_items oi
  join public.orders o on o.id = oi.order_id
  left join public.profiles p on p.id = o.buyer_id
  left join public.pickup_sessions s on s.id = o.pickup_session_id
  where oi.product_id = p_product and o.seller_id = store
    and (o.status in ('pending', 'paid', 'partially_paid', 'ready_for_pickup')
         or (o.status = 'completed' and o.created_at > now() - interval '60 days'))
  order by o.created_at, o.id
  limit 5000;
end;
$$;
revoke all on function public.product_buyer_list(uuid) from public, anon;
grant execute on function public.product_buyer_list(uuid) to authenticated;

select 'scripts/104 done: Orders by product can message one group, shows the line per size, and lists the buyers' as result;
