-- ============================================================
-- UniMerch — walk-in pick-up: the buyer chooses the day, a pick-up QR, who handed it over
-- Run in Supabase SQL Editor AFTER 73_admin_document_requests.sql. Paste the WHOLE file. Safe to re-run.
--
--   • orders.pickup_token            — secret code in the buyer's pick-up QR (never the order id)
--   • orders.picked_up_at / _by      — when and by which staff member the order was handed over
--   • orders.pickup_scan_alerted_at  — last time the buyer was told their QR was turned down (once an hour)
--   • seller_profiles.daily_pickup_cap — optional: at most this many pick-ups per day
--   • set_pickup_day()               — every ready order (not only pre-orders): the buyer chooses the day
--   • set_preorder_pickup()          — kept for older pages; calls set_pickup_day()
--   • rotate_pickup_token()          — the buyer makes a new QR (the old one stops working)
--   • preorder_rules()               — any order that becomes ready gets a deadline to choose and claim
--   • expire_overdue_preorders()     — only pre-orders are ever cancelled for a missed day
--   • notify_order_events()          — "Ready! Choose your pick-up day" wording
-- ============================================================

alter table public.orders add column if not exists pickup_token uuid not null default gen_random_uuid();
create unique index if not exists orders_pickup_token_idx on public.orders(pickup_token);
alter table public.orders add column if not exists picked_up_at timestamptz;
alter table public.orders add column if not exists picked_up_by uuid references auth.users(id) on delete set null;
alter table public.orders add column if not exists pickup_scan_alerted_at timestamptz;
create index if not exists orders_ready_pickup_idx on public.orders(seller_id, pickup_date) where status = 'ready_for_pickup';

alter table public.seller_profiles add column if not exists daily_pickup_cap integer;
alter table public.seller_profiles drop constraint if exists seller_daily_pickup_cap_check;
alter table public.seller_profiles add constraint seller_daily_pickup_cap_check check (daily_pickup_cap is null or daily_pickup_cap between 1 and 5000);

-- ── Handed over: who and when (Orders page and Pick-ups page alike) ───────
create or replace function public.pickup_claim_stamp()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    new.picked_up_at := coalesce(new.picked_up_at, now());
    new.picked_up_by := coalesce(new.picked_up_by, auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists pickup_claim_stamp on public.orders;
create trigger pickup_claim_stamp before update on public.orders for each row execute procedure public.pickup_claim_stamp();

-- ── Any order that becomes ready: the buyer has the claim window to choose a day ──
create or replace function public.preorder_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  window_days integer;
  today date := (now() at time zone 'Asia/Manila')::date;
begin
  if new.status = 'paid' and old.status is distinct from 'paid' and coalesce(new.amount_paid, 0) < new.total then
    new.amount_paid := new.total;
  end if;
  -- Picked up: the pre-order's stock is taken now
  if new.status = 'completed' and old.status is distinct from 'completed' and new.is_preorder and not new.stock_taken then
    perform public.take_preorder_stock(new.id);
    new.stock_taken := true;
  end if;
  -- Ready for pick up without a chosen day (or the shop cleared it for a new one): the buyer has
  -- until the end of the shop's claim window to choose and pick up — in-stock orders too
  if new.status = 'ready_for_pickup' and new.pickup_date is null
     and (old.status is distinct from 'ready_for_pickup' or old.pickup_date is not null or new.pickup_deadline is null) then
    select claim_window_days into window_days from public.seller_profiles where id = new.seller_id;
    new.pickup_deadline := ((today + coalesce(window_days, 7))::timestamp + time '23:59:59') at time zone 'Asia/Manila';
  end if;
  return new;
end;
$$;

-- ── The buyer chooses the pick-up day (any ready order) ───────────────────
create or replace function public.set_pickup_day(p_order uuid, p_date date)
returns void language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  today date := (now() at time zone 'Asia/Manila')::date;
  last_day date;
  cap integer;
  taken integer;
  dash record;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status <> 'ready_for_pickup' then
    raise exception 'You can choose a pick-up day once your order is ready for pick up.';
  end if;
  if o.pickup_deadline is not null and o.pickup_deadline < now() then
    raise exception 'The pick-up period has ended. Message the shop.';
  end if;
  last_day := coalesce((o.pickup_deadline at time zone 'Asia/Manila')::date, today + 7);
  -- The shop is busy for the whole window: the buyer may schedule up to a week later
  if o.pickup_date is null and not exists (
    select 1 from generate_series(today, last_day, interval '1 day') d where not public.store_busy(o.seller_id, d::date)
  ) then
    last_day := last_day + 7;
  end if;
  if p_date is null or p_date < today or p_date > last_day then
    raise exception 'Choose a day from today up to %.', to_char(last_day, 'Mon DD');
  end if;
  if public.store_busy(o.seller_id, p_date) then
    raise exception 'The shop is busy on that day. Choose another day.';
  end if;
  -- Optional daily limit, so not everyone comes on the same day
  select daily_pickup_cap into cap from public.seller_profiles where id = o.seller_id;
  if cap is not null then
    select count(*) into taken from public.orders
    where seller_id = o.seller_id and pickup_date = p_date and id <> o.id and status in ('ready_for_pickup', 'completed');
    if taken >= cap then
      raise exception 'That day is full (% pick-ups). Choose another day.', cap;
    end if;
  end if;
  update public.orders
  set pickup_date = p_date, pickup_deadline = (p_date::timestamp + time '23:59:59') at time zone 'Asia/Manila'
  where id = p_order;
  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
      'Pick-up day set · #' || upper(left(o.id::text, 8)),
      'The buyer will pick up their order on ' || to_char(p_date, 'Dy, Mon DD') || '.', dash.base || '/pickups');
  end if;
end;
$$;
revoke all on function public.set_pickup_day(uuid, date) from public, anon;
grant execute on function public.set_pickup_day(uuid, date) to authenticated;

create or replace function public.set_preorder_pickup(p_order uuid, p_date date)
returns void language sql security definer set search_path = public as $$
  select public.set_pickup_day(p_order, p_date);
$$;
grant execute on function public.set_preorder_pickup(uuid, date) to authenticated;

-- ── The buyer makes a new QR (e.g. a screenshot was shared by mistake) ────
create or replace function public.rotate_pickup_token(p_order uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  t uuid := gen_random_uuid();
begin
  update public.orders set pickup_token = t
  where id = p_order and buyer_id = auth.uid() and status not in ('completed', 'cancelled', 'refunded');
  if not found then raise exception 'Order not found.'; end if;
  return t;
end;
$$;
revoke all on function public.rotate_pickup_token(uuid) from public, anon;
grant execute on function public.rotate_pickup_token(uuid) to authenticated;

-- ── Missed day: busy days move it; only unpaid PRE-ORDERS are cancelled ───
-- (replaces 33_busy_days_downpayment.sql: in-stock orders now have pick-up days too, and are never auto-cancelled)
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
    perform public.notify_user(o.buyer_id, 'order', 'Pick-up day moved',
      format('The shop is busy on your pick-up day, so it was moved to %s. No penalty applies.', to_char(d, 'Dy, Mon DD')),
      '/marketplace/orders/' || o.id);
  end loop;

  -- 2. Unpaid pre-orders that are overdue are discarded (with the penalty when it was ready)
  for o in
    select ord.id, ord.buyer_id, ord.seller_id, ord.status from public.orders ord
    where ord.is_preorder and ord.pickup_deadline is not null and ord.pickup_deadline < now()
      and ord.status in ('pending', 'ready_for_pickup')
      and coalesce(ord.amount_paid, 0) <= 0
      and not exists (select 1 from public.order_status_history h where h.order_id = ord.id and h.status in ('paid', 'partially_paid'))
    for update of ord skip locked
  loop
    update public.orders set status = 'cancelled' where id = o.id;
    if o.status = 'ready_for_pickup' then
      select preorder_penalty, org_name into fee, shop from public.seller_profiles where id = o.seller_id;
      if coalesce(fee, 0) > 0 then
        insert into public.buyer_penalties (buyer_id, store_id, order_id, amount)
        values (o.buyer_id, o.seller_id, o.id, fee)
        on conflict (order_id) do nothing;
        perform public.notify_user(o.buyer_id, 'order', 'Pre-order not picked up',
          format('Your pre-order from %s wasn''t picked up by your pick-up day, so it was cancelled and a ₱%s penalty was added. Pay it to order from this shop again.', coalesce(shop, 'the shop'), fee),
          '/marketplace/account#penalties');
      end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.expire_overdue_preorders() from public, anon;
grant execute on function public.expire_overdue_preorders() to authenticated;

-- ── Buyer notifications (replaces 29_preorder_id_penalties.sql): "choose your day, show your QR" ──
create or replace function public.notify_order_events()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  dash record;
  code text := upper(left(new.id::text, 8));
  label text;
begin
  if tg_op = 'INSERT' then
    if new.seller_id is not null then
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

notify pgrst, 'reload schema';

-- Check
select (select count(*) from public.orders where pickup_token is not null) as orders_with_qr,
       to_regprocedure('public.set_pickup_day(uuid,date)') is not null as set_pickup_day,
       to_regprocedure('public.rotate_pickup_token(uuid)') is not null as rotate_pickup_token;
