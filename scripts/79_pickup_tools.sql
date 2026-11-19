-- ============================================================
-- UniMerch — pick-up tools: day-before reminders, orders by product, messages to buyers, pick-up
-- report, and clean-up of order I.D. photos after the order closes
-- Run in Supabase SQL Editor AFTER 78_pasalo_pin_view.sql. Paste the WHOLE file. Safe to re-run.
--
--   • notify_system()            — notices the system sends by itself (reminders, expiries) also reach the
--                                  buyer whose own visit ran them (expire_overdue_preorders / expire_preorder_offers too)
--   • notify_pickup_reminders()  — every order (not only pre-orders): "Pick-up tomorrow" the day before the
--                                  chosen day ("today" if chosen for today), once per chosen day; hourly
--                                  with pg_cron, and whenever orders are opened
--   • orders.pickup_reminded_at  — cleared when the pick-up day changes, so a new day gets its own reminder
--   • product_order_summary()    — per product: paid in-stock orders waiting to be marked ready, open buyers
--   • mark_product_orders_ready() — marks every paid in-stock order with that product ready (each buyer notified)
--   • message_product_buyers()   — one message to every buyer with an open order of that product
--                                  (at most one per product every 10 minutes); product_announcements keeps a log
--   • pickup_report()            — on time, late, missed, waiting, rescheduled, pasalo for a period
--   • closed_order_documents()   — order I.D./COR photos and reschedule proofs of orders closed 30+ days ago
--                                  (server only: the app deletes the files, then clears the paths)
-- ============================================================

-- ── System notices ───────────────────────────────────────────────────────
-- notify_user() skips "the person doing the action". Reminders and expiries run while that same buyer
-- has a page open, so their own reminder was skipped. Notices the system sends by itself use this
-- (it still respects the person's notification settings).
create or replace function public.notify_system(p_user uuid, p_kind text, p_title text, p_body text, p_href text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, kind, title, body, href)
  select p_user, p_kind, p_title, p_body, p_href
  where p_user is not null and public.wants_notification(p_user, p_kind);
$$;
revoke all on function public.notify_system(uuid, text, text, text, text) from public, anon, authenticated;

-- ── Reminders ────────────────────────────────────────────────────────────
create or replace function public.reset_pickup_reminder()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.pickup_date is distinct from old.pickup_date then new.pickup_reminded_at := null; end if;
  return new;
end;
$$;
drop trigger if exists reset_pickup_reminder on public.orders;
create trigger reset_pickup_reminder before update of pickup_date on public.orders for each row execute procedure public.reset_pickup_reminder();

create or replace function public.notify_pickup_reminders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  o record;
  sent integer := 0;
  today date := (now() at time zone 'Asia/Manila')::date;
  shop text;
begin
  -- I.D. that the shop asked to fix and was never sent: the unpaid pre-order is cancelled after 3 days
  update public.orders set status = 'cancelled'
    where is_preorder and status = 'pending' and id_status = 'rejected'
      and id_rejected_at is not null and id_rejected_at < now() - interval '3 days';

  for o in
    select ord.id, ord.buyer_id, ord.seller_id, ord.pickup_date, ord.pickup_deadline, ord.total, coalesce(ord.amount_paid, 0) as paid,
           exists (select 1 from public.pickup_proxies p where p.order_id = ord.id and p.status = 'active') as pasalo
    from public.orders ord
    where ord.status = 'ready_for_pickup' and ord.pickup_reminded_at is null
      and ((ord.pickup_date is not null and ord.pickup_date between today and today + 1)
        or (ord.pickup_date is null and ord.pickup_deadline is not null and ord.pickup_deadline > now() and ord.pickup_deadline <= now() + interval '1 day'))
    for update of ord skip locked
  loop
    update public.orders set pickup_reminded_at = now() where id = o.id;
    select org_name into shop from public.seller_profiles where id = o.seller_id;
    perform public.notify_system(o.buyer_id, 'order',
      case when o.pickup_date = today then 'Pick-up today' when o.pickup_date is not null then 'Pick-up tomorrow' else 'Choose your pick-up day' end,
      'Order #' || upper(left(o.id::text, 8)) || ' at ' || coalesce(shop, 'the shop')
        || case when o.pickup_date is not null then ' · ' || to_char(o.pickup_date, 'Dy, Mon DD') || '. Show your pick-up QR and school I.D.'
                else ' is ready. Choose a day by ' || to_char(o.pickup_deadline at time zone 'Asia/Manila', 'Dy, Mon DD') || '.' end
        || case when o.total > o.paid then ' Bring ₱' || to_char(o.total - o.paid, 'FM999,999,990.00') || ' for the balance.' else '' end
        || case when o.pasalo then ' Your pasalo can pick it up with the PIN.' else '' end,
      '/marketplace/orders/' || o.id);
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;
revoke all on function public.notify_pickup_reminders() from public, anon;
grant execute on function public.notify_pickup_reminders() to authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'pickup-reminders';
    perform cron.schedule('pickup-reminders', '0 * * * *', 'select public.notify_pickup_reminders()');
  end if;
end $$;

-- ── Automatic expiry notices also reach the buyer who opened the page (replaces 75 and 77) ──
create or replace function public.expire_overdue_preorders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  o record;
  n integer := 0;
  fee numeric;
  shop text;
  d date;
  guard integer;
begin
  -- 1. Deadlines that fall on a busy day move to the next free day
  for o in
    select ord.id, ord.buyer_id, ord.seller_id, ord.pickup_date,
           (ord.pickup_deadline at time zone 'Asia/Manila')::date as deadline_day
    from public.orders ord
    where (ord.is_preorder or ord.pickup_date is not null) and ord.pickup_deadline is not null and ord.pickup_deadline < now()
      and ord.status in ('pending', 'ready_for_pickup')
      and public.store_busy(ord.seller_id, (ord.pickup_deadline at time zone 'Asia/Manila')::date)
    for update of ord skip locked
  loop
    d := o.deadline_day;
    guard := 0;
    while public.store_busy(o.seller_id, d) and guard < 60 loop d := d + 1; guard := guard + 1; end loop;
    update public.orders
    set pickup_deadline = (d::timestamp + time '23:59:59') at time zone 'Asia/Manila',
        pickup_date = case when o.pickup_date is not null then d else null end
    where id = o.id;
    perform public.notify_system(o.buyer_id, 'order', 'Pick-up day moved',
      format('The shop is busy on your pick-up day, so it was moved to %s. No penalty applies.', to_char(d, 'Dy, Mon DD')),
      '/marketplace/orders/' || o.id);
  end loop;

  -- 2. Unpaid pre-orders that are overdue are discarded (with the penalty when it was ready),
  --    unless the buyer is waiting for an answer about a new day
  for o in
    select ord.id, ord.buyer_id, ord.seller_id, ord.status from public.orders ord
    where ord.is_preorder and ord.pickup_deadline is not null and ord.pickup_deadline < now()
      and ord.status in ('pending', 'ready_for_pickup')
      and coalesce(ord.amount_paid, 0) <= 0
      and not exists (select 1 from public.order_status_history h where h.order_id = ord.id and h.status in ('paid', 'partially_paid'))
      and not exists (select 1 from public.pickup_reschedules r where r.order_id = ord.id and r.status = 'pending')
    for update of ord skip locked
  loop
    update public.orders set status = 'cancelled' where id = o.id;
    if o.status = 'ready_for_pickup' then
      select preorder_penalty, org_name into fee, shop from public.seller_profiles where id = o.seller_id;
      if coalesce(fee, 0) > 0 then
        insert into public.buyer_penalties (buyer_id, store_id, order_id, amount)
        values (o.buyer_id, o.seller_id, o.id, fee)
        on conflict (order_id) do nothing;
        perform public.notify_system(o.buyer_id, 'order', 'Pre-order not picked up',
          format('Your pre-order from %s wasn''t picked up by your pick-up day, so it was cancelled and a ₱%s penalty was added. Can''t come? Ask for a new day on the order within 7 days. Otherwise pay it to order from this shop again.', coalesce(shop, 'the shop'), fee),
          '/marketplace/orders/' || o.id);
      end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.expire_overdue_preorders() from public, anon;
grant execute on function public.expire_overdue_preorders() to authenticated;

create or replace function public.expire_preorder_offers()
returns integer language plpgsql security definer set search_path = public as $$
declare
  f record;
  n integer := 0;
begin
  for f in select pf.id, o.buyer_id, o.id as order_id from public.preorder_offers pf join public.orders o on o.id = pf.order_id
           where pf.status = 'pending' and pf.expires_at < now() for update of pf skip locked loop
    perform public.close_preorder_offer(f.id, 'expired');
    perform public.notify_system(f.buyer_id, 'order', 'Held items released',
      format('You didn''t answer in 2 days, so the pieces held for order #%s went to the next buyer. You keep your place for your whole order.', upper(left(f.order_id::text, 8))),
      '/marketplace/orders/' || f.order_id);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.expire_preorder_offers() from public, anon;
grant execute on function public.expire_preorder_offers() to authenticated;

-- ── Orders by product ────────────────────────────────────────────────────
create or replace function public.product_order_summary(p_store uuid)
returns table (product_id uuid, product_name text, ready_to_mark integer, open_buyers integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.store_access(p_store, 'orders') then raise exception 'Not allowed.'; end if;
  return query
  select oi.product_id, max(oi.product_name),
         count(distinct o.id) filter (where o.status = 'paid' and not o.is_preorder)::integer,
         count(distinct o.buyer_id) filter (where o.status in ('pending', 'paid', 'partially_paid', 'ready_for_pickup'))::integer
  from public.order_items oi join public.orders o on o.id = oi.order_id
  where o.seller_id = p_store and oi.product_id is not null
    and o.status in ('pending', 'paid', 'partially_paid', 'ready_for_pickup')
  group by oi.product_id
  order by max(oi.product_name);
end;
$$;
revoke all on function public.product_order_summary(uuid) from public, anon;
grant execute on function public.product_order_summary(uuid) to authenticated;

-- Paid in-stock orders containing the product → ready (the existing trigger notifies each buyer)
create or replace function public.mark_product_orders_ready(p_product uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  store uuid;
  n integer;
begin
  select seller_id into store from public.products where id = p_product;
  if store is null or not public.store_access(store, 'orders') then raise exception 'Product not found.'; end if;
  with marked as (
    update public.orders o set status = 'ready_for_pickup'
    where o.seller_id = store and o.status = 'paid' and not o.is_preorder
      and exists (select 1 from public.order_items oi where oi.order_id = o.id and oi.product_id = p_product)
    returning o.id
  ) select count(*) into n from marked;
  return n;
end;
$$;
revoke all on function public.mark_product_orders_ready(uuid) from public, anon;
grant execute on function public.mark_product_orders_ready(uuid) to authenticated;

-- ── One message to every buyer of a product ──────────────────────────────
create table if not exists public.product_announcements (
  id         uuid primary key default gen_random_uuid(),
  store_id   uuid not null references public.seller_profiles(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  message    text not null check (char_length(btrim(message)) between 5 and 300),
  sent_count integer not null default 0,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists product_announcements_store_idx on public.product_announcements(store_id, created_at desc);
alter table public.product_announcements enable row level security;
drop policy if exists "shops see their announcements" on public.product_announcements;
create policy "shops see their announcements" on public.product_announcements for select using (public.store_access(store_id, 'orders'));

create or replace function public.message_product_buyers(p_product uuid, p_message text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  prod record;
  shop text;
  b record;
  n integer := 0;
begin
  select id, name, seller_id into prod from public.products where id = p_product;
  if prod.id is null or not public.store_access(prod.seller_id, 'orders') then raise exception 'Product not found.'; end if;
  if p_message is null or char_length(btrim(p_message)) < 5 then raise exception 'Write a message of at least 5 characters.'; end if;
  if char_length(btrim(p_message)) > 300 then raise exception 'Keep the message under 300 characters.'; end if;
  if exists (select 1 from public.product_announcements where product_id = p_product and created_at > now() - interval '10 minutes') then
    raise exception 'A message about this product was just sent. Wait 10 minutes before sending another.';
  end if;
  select org_name into shop from public.seller_profiles where id = prod.seller_id;
  -- One notice per buyer (their latest open order of that product)
  for b in
    select distinct on (o.buyer_id) o.buyer_id, o.id
    from public.orders o join public.order_items oi on oi.order_id = o.id
    where o.seller_id = prod.seller_id and oi.product_id = p_product
      and o.status in ('pending', 'paid', 'partially_paid', 'ready_for_pickup')
    order by o.buyer_id, o.created_at desc
  loop
    perform public.notify_user(b.buyer_id, 'order', coalesce(shop, 'The shop') || ': ' || prod.name, btrim(p_message), '/marketplace/orders/' || b.id);
    n := n + 1;
  end loop;
  insert into public.product_announcements (store_id, product_id, message, sent_count) values (prod.seller_id, p_product, btrim(p_message), n);
  return n;
end;
$$;
revoke all on function public.message_product_buyers(uuid, text) from public, anon;
grant execute on function public.message_product_buyers(uuid, text) to authenticated;

-- ── Pick-up report for a period (by pick-up day) ─────────────────────────
create or replace function public.pickup_report(p_store uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Asia/Manila')::date;
  r jsonb;
begin
  if not public.store_access(p_store, 'orders') then raise exception 'Not allowed.'; end if;
  with o as (
    select ord.*, (ord.picked_up_at at time zone 'Asia/Manila')::date as got
    from public.orders ord
    where ord.seller_id = p_store and ord.pickup_date between p_from and p_to
  )
  select jsonb_build_object(
    'scheduled',   count(*),
    'on_time',     count(*) filter (where status = 'completed' and got <= pickup_date),
    'late',        count(*) filter (where status = 'completed' and got > pickup_date),
    'missed',      count(*) filter (where status = 'ready_for_pickup' and pickup_date < today),
    'waiting',     count(*) filter (where status = 'ready_for_pickup' and pickup_date >= today),
    'cancelled',   count(*) filter (where status in ('cancelled', 'refunded')),
    'pasalo',      count(*) filter (where exists (select 1 from public.pickup_proxies p where p.order_id = o.id and p.status = 'used')),
    'rescheduled', count(*) filter (where exists (select 1 from public.pickup_reschedules s where s.order_id = o.id and s.status = 'approved')),
    'requests',    (select count(*) from public.pickup_reschedules s join public.orders x on x.id = s.order_id
                    where x.seller_id = p_store and s.created_at::date between p_from and p_to)
  ) into r from o;
  return r;
end;
$$;
revoke all on function public.pickup_report(uuid, date, date) from public, anon;
grant execute on function public.pickup_report(uuid, date, date) to authenticated;

-- ── Order I.D. photos to forget (Data Privacy Act: keep them only while needed) ──
-- Photos the buyer sent WITH an order (pre-order I.D., requested COR) and reschedule proofs, for orders
-- that closed at least p_days ago. The verified I.D./COR of the account and the I.D. the buyer chose to
-- save in their account are kept. The app removes the files with the server key, then clears the paths.
create or replace function public.closed_order_documents(p_store uuid, p_days integer default 30, p_limit integer default 50)
returns table (kind text, row_id uuid, path text)
language sql stable security definer set search_path = public as $$
  (select 'order_id', o.id, o.buyer_id_path from public.orders o
   where o.seller_id = p_store and o.buyer_id_path is not null and o.status in ('completed', 'cancelled', 'refunded')
     and coalesce(o.picked_up_at, o.updated_at, o.created_at) < now() - make_interval(days => p_days)
     and o.buyer_id_path is distinct from (select saved_id_path from public.profiles where id = o.buyer_id)
   limit p_limit)
  union all
  (select 'order_cor', o.id, o.buyer_cor_path from public.orders o
   where o.seller_id = p_store and o.buyer_cor_path is not null and o.status in ('completed', 'cancelled', 'refunded')
     and coalesce(o.picked_up_at, o.updated_at, o.created_at) < now() - make_interval(days => p_days)
   limit p_limit)
  union all
  (select 'reschedule_proof', s.id, s.proof_path from public.pickup_reschedules s join public.orders o on o.id = s.order_id
   where o.seller_id = p_store and s.proof_path is not null and o.status in ('completed', 'cancelled', 'refunded')
     and coalesce(o.picked_up_at, o.updated_at, o.created_at) < now() - make_interval(days => p_days)
   limit p_limit);
$$;
revoke all on function public.closed_order_documents(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.closed_order_documents(uuid, integer, integer) to service_role;

notify pgrst, 'reload schema';

-- Check
select to_regprocedure('public.pickup_report(uuid,date,date)') is not null as report_fn,
       to_regprocedure('public.message_product_buyers(uuid,text)') is not null as message_fn,
       to_regclass('public.product_announcements') is not null as announcements_table;
