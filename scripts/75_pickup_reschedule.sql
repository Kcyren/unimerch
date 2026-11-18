-- ============================================================
-- UniMerch — "Can't come?" pick-up reschedule requests
-- Run in Supabase SQL Editor AFTER 74_pickup_qr.sql. Paste the WHOLE file. Safe to re-run.
--
--   • pickup_reschedules        — the buyer asks for a new pick-up day (sick, class, travel…), with an
--                                 optional photo (e.g. a medical note); the shop approves or declines
--   • request_reschedule()      — allowed while the order is ready, even after the day has passed, and
--                                 up to 7 days after a pre-order was cancelled for a missed day
--   • decide_reschedule()       — approving sets the new day, reopens a cancelled pre-order and waives
--                                 its unpaid penalty; the buyer is notified either way
--   • expire_overdue_preorders() — never cancels an order while a request is waiting
-- Limits: one waiting request per order, at most 2 approved per order.
-- ============================================================

create table if not exists public.pickup_reschedules (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders(id) on delete cascade,
  requested_date date not null,
  reason         text not null check (char_length(btrim(reason)) between 3 and 500),
  proof_path     text,
  status         text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  seller_note    text check (seller_note is null or char_length(seller_note) <= 500),
  previous_date  date,
  decided_by     uuid references auth.users(id) on delete set null,
  decided_at     timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists pickup_reschedules_order_idx on public.pickup_reschedules(order_id, created_at desc);
create unique index if not exists pickup_reschedules_one_pending on public.pickup_reschedules(order_id) where status = 'pending';
alter table public.pickup_reschedules enable row level security;

drop policy if exists "buyer and shop see reschedules" on public.pickup_reschedules;
create policy "buyer and shop see reschedules" on public.pickup_reschedules for select
  using (public.auth_buyer_has_order(order_id)
         or exists (select 1 from public.orders o where o.id = order_id and public.store_access(o.seller_id, 'orders')));
-- Writes only through the functions below

-- ── The buyer asks for a new day ──────────────────────────────────────────
create or replace function public.request_reschedule(p_order uuid, p_date date, p_reason text, p_proof text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  today date := (now() at time zone 'Asia/Manila')::date;
  cap integer;
  taken integer;
  new_id uuid;
  dash record;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if not (o.status = 'ready_for_pickup'
          or (o.status = 'cancelled' and o.is_preorder and o.pickup_deadline is not null and o.pickup_deadline > now() - interval '7 days')) then
    raise exception 'You can ask for a new pick-up day once the order is ready (or within 7 days after a missed pre-order was cancelled).';
  end if;
  if exists (select 1 from public.pickup_reschedules where order_id = p_order and status = 'pending') then
    raise exception 'You already asked for a new day. Wait for the shop to answer.';
  end if;
  if (select count(*) from public.pickup_reschedules where order_id = p_order and status = 'approved') >= 2 then
    raise exception 'This order was already moved twice. Message the shop.';
  end if;
  if p_date is null or p_date < today or p_date > today + 14 then
    raise exception 'Choose a day from today up to %.', to_char(today + 14, 'Mon DD');
  end if;
  if public.store_busy(o.seller_id, p_date) then
    raise exception 'The shop is busy on that day. Choose another day.';
  end if;
  select daily_pickup_cap into cap from public.seller_profiles where id = o.seller_id;
  if cap is not null then
    select count(*) into taken from public.orders
    where seller_id = o.seller_id and pickup_date = p_date and id <> o.id and status in ('ready_for_pickup', 'completed');
    if taken >= cap then raise exception 'That day is full. Choose another day.'; end if;
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'Say briefly why you can''t come (e.g. sick, exam).';
  end if;
  if p_proof is not null and split_part(p_proof, '/', 2) <> auth.uid()::text then
    raise exception 'Invalid photo.';
  end if;

  insert into public.pickup_reschedules (order_id, requested_date, reason, proof_path, previous_date)
  values (p_order, p_date, left(btrim(p_reason), 500), p_proof, o.pickup_date)
  returning id into new_id;

  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
      'New pick-up day requested · #' || upper(left(o.id::text, 8)),
      'The buyer asks to pick up on ' || to_char(p_date, 'Dy, Mon DD') || ': ' || left(btrim(p_reason), 120), dash.base || '/pickups');
  end if;
  return new_id;
end;
$$;
revoke all on function public.request_reschedule(uuid, date, text, text) from public, anon;
grant execute on function public.request_reschedule(uuid, date, text, text) to authenticated;

-- ── The shop answers ──────────────────────────────────────────────────────
create or replace function public.decide_reschedule(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.pickup_reschedules;
  o public.orders;
  code text;
begin
  select * into r from public.pickup_reschedules where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  select * into o from public.orders where id = r.order_id for update;
  if not public.store_access(o.seller_id, 'orders') then raise exception 'Not allowed.'; end if;
  if r.status <> 'pending' then raise exception 'This request was already answered.'; end if;
  code := upper(left(o.id::text, 8));

  if p_approve then
    if o.status not in ('ready_for_pickup', 'cancelled') then
      raise exception 'This order can''t be moved any more (it is %).', o.status;
    end if;
    update public.orders
    set status = 'ready_for_pickup',
        pickup_date = r.requested_date,
        pickup_deadline = (r.requested_date::timestamp + time '23:59:59') at time zone 'Asia/Manila'
    where id = o.id;
    -- A missed-day penalty that wasn't paid yet is dropped
    if o.status = 'cancelled' then
      update public.buyer_penalties set status = 'waived' where order_id = o.id and status = 'unpaid';
    end if;
    update public.pickup_reschedules
    set status = 'approved', seller_note = nullif(btrim(coalesce(p_note, '')), ''), decided_by = auth.uid(), decided_at = now()
    where id = p_id;
    perform public.notify_user(o.buyer_id, 'order', 'New pick-up day approved',
      format('Order #%s: pick up on %s. Your pick-up QR still works.%s', code, to_char(r.requested_date, 'Dy, Mon DD'),
             coalesce(' Shop: ' || nullif(btrim(coalesce(p_note, '')), ''), '')),
      '/marketplace/orders/' || o.id);
  else
    if p_note is null or char_length(btrim(p_note)) < 3 then
      raise exception 'Tell the buyer why (e.g. "We''re closed that week, choose another day").';
    end if;
    update public.pickup_reschedules
    set status = 'declined', seller_note = btrim(p_note), decided_by = auth.uid(), decided_at = now()
    where id = p_id;
    perform public.notify_user(o.buyer_id, 'order', 'New pick-up day not approved',
      format('Order #%s: %s', code, btrim(p_note)), '/marketplace/orders/' || o.id);
  end if;
end;
$$;
revoke all on function public.decide_reschedule(uuid, boolean, text) from public, anon;
grant execute on function public.decide_reschedule(uuid, boolean, text) to authenticated;

-- ── Missed day (replaces 74_pickup_qr.sql): never while a new day is being asked for ──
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
        perform public.notify_user(o.buyer_id, 'order', 'Pre-order not picked up',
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

notify pgrst, 'reload schema';

-- Check
select to_regclass('public.pickup_reschedules') is not null as reschedules_table,
       to_regprocedure('public.request_reschedule(uuid,date,text,text)') is not null as request_fn,
       to_regprocedure('public.decide_reschedule(uuid,boolean,text)') is not null as decide_fn;
