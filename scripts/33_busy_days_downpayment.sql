-- ============================================================
-- UniMerch — pre-order busy days, seller-chosen downpayment, 3% royalty
-- Run in Supabase SQL Editor AFTER 32_performance.sql. Paste the WHOLE file. Safe to re-run.
--
--   • seller_profiles.preorder_downpayment — 50 or 100 (% paid online), chosen by the pre-order seller
--   • seller_busy_dates                    — days (or ranges) the shop can't serve pick-ups; the seller sets and cancels them
--   • set_preorder_pickup()                — buyers can't choose a busy day; if every day in the window is busy, they may choose up to 7 days later
--   • expire_overdue_preorders()           — a pick-up deadline that falls on a busy day moves to the next free day: no cancellation, no penalty
--   • bao_settings                         — royalty back to 3%
-- ============================================================

alter table public.seller_profiles add column if not exists preorder_downpayment integer not null default 100;
alter table public.seller_profiles drop constraint if exists seller_preorder_downpayment_check;
alter table public.seller_profiles add constraint seller_preorder_downpayment_check check (preorder_downpayment in (50, 100));

-- ── Busy days ─────────────────────────────────────────────────────────────
create table if not exists public.seller_busy_dates (
  id         uuid primary key default gen_random_uuid(),
  store_id   uuid not null references public.seller_profiles(id) on delete cascade,
  start_date date not null,
  end_date   date not null,
  note       text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date and end_date - start_date <= 31)
);
create index if not exists seller_busy_dates_store_idx on public.seller_busy_dates(store_id, end_date);
alter table public.seller_busy_dates enable row level security;

drop policy if exists "anyone can see busy days" on public.seller_busy_dates;
create policy "anyone can see busy days" on public.seller_busy_dates for select using (true);

drop policy if exists "shops manage their busy days" on public.seller_busy_dates;
create policy "shops manage their busy days" on public.seller_busy_dates for all
  using (public.store_access(store_id, 'orders')) with check (public.store_access(store_id, 'orders'));

create or replace function public.store_busy(p_store uuid, p_day date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.seller_busy_dates where store_id = p_store and p_day between start_date and end_date);
$$;
grant execute on function public.store_busy(uuid, date) to authenticated;

-- ── The buyer picks a pick-up day (never a busy one) ──────────────────────
create or replace function public.set_preorder_pickup(p_order uuid, p_date date)
returns void language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  today date := (now() at time zone 'Asia/Manila')::date;
  last_day date;
  dash record;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if not o.is_preorder or o.status <> 'ready_for_pickup' then
    raise exception 'You can choose a pick-up day once your pre-order is ready for pick up.';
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
  update public.orders
  set pickup_date = p_date, pickup_deadline = (p_date::timestamp + time '23:59:59') at time zone 'Asia/Manila'
  where id = p_order;
  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
      'Pick-up day set · #' || upper(left(o.id::text, 8)),
      'The buyer will pick up their pre-order on ' || to_char(p_date, 'Dy, Mon DD') || '.', dash.base || '/orders');
  end if;
end;
$$;
grant execute on function public.set_preorder_pickup(uuid, date) to authenticated;

-- ── Missed pick-up day: a busy shop never causes a cancellation or a penalty ──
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

  -- 2. Everything else that's overdue is discarded (with the penalty when it was ready)
  for o in
    select ord.id, ord.buyer_id, ord.seller_id, ord.status from public.orders ord
    where (ord.is_preorder or ord.pickup_date is not null) and ord.pickup_deadline is not null and ord.pickup_deadline < now()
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

-- ── Royalty: 3% ───────────────────────────────────────────────────────────
update public.bao_settings set global_royalty_percentage = 3 where id = 1 and global_royalty_percentage is distinct from 3;

notify pgrst, 'reload schema';
