-- ============================================================
-- UniMerch — pick-up sessions: the shop opens a time and place for N people; buyers book a seat;
-- "mark ready" fills sessions first come, first served (e.g. 50 this morning, 50 this afternoon)
-- Run in Supabase SQL Editor AFTER 79_pickup_tools.sql. Paste the WHOLE file. Safe to re-run.
--
--   • pickup_sessions            — day, from–until, place, how many people (cancelled_at when called off)
--   • orders.pickup_session_id   — the session a buyer booked (or was given when marked ready)
--   • upcoming_sessions()        — sessions still to come, with seats left (buyers and the shop)
--   • save_pickup_session()      — one session, or the same on the next N days; never over busy time
--   • cancel_pickup_session()    — bookings cleared, buyers asked to choose again, no penalty
--   • busy time added later      — sessions it covers are cancelled the same way
--   • book_pickup_session()      — the buyer takes a seat; a full session is refused
--   • set_pickup_day()           — a shop that has sessions takes bookings only through them
--   • request_reschedule_session() / decide_reschedule() — a new session instead of a new day
--   • ready_queue()              — who is next in line for a product (first come, first served)
--   • mark_orders_ready()        — all, or the first N split across sessions, each told when and where
--   • book_batch_into_session()  — released pre-orders booked into a session
--   • notify_order_events() / notify_pickup_reminders() — say the session's time and place
-- ============================================================

create table if not exists public.pickup_sessions (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null references public.seller_profiles(id) on delete cascade,
  day          date not null,
  starts       time not null,
  ends         time not null,
  location     text check (location is null or char_length(location) <= 160),
  capacity     integer not null check (capacity between 1 and 5000),
  note         text check (note is null or char_length(note) <= 200),
  cancelled_at timestamptz,
  created_by   uuid default auth.uid() references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  check (ends > starts)
);
create index if not exists pickup_sessions_store_day_idx on public.pickup_sessions(store_id, day) where cancelled_at is null;
alter table public.pickup_sessions enable row level security;
drop policy if exists "shop and its buyers see sessions" on public.pickup_sessions;
create policy "shop and its buyers see sessions" on public.pickup_sessions for select
  using (public.store_access(store_id, 'orders')
         or exists (select 1 from public.orders o where o.seller_id = store_id and o.buyer_id = auth.uid()));

alter table public.orders add column if not exists pickup_session_id uuid references public.pickup_sessions(id) on delete set null;
create index if not exists orders_pickup_session_idx on public.orders(pickup_session_id) where pickup_session_id is not null;
alter table public.pickup_reschedules add column if not exists requested_session uuid references public.pickup_sessions(id) on delete set null;

-- ── Helpers ──────────────────────────────────────────────────────────────
-- "Thu, Nov 20, 8:00–11:30 AM at Supply Office lobby"
create or replace function public.session_label(s public.pickup_sessions)
returns text language sql immutable set search_path = public as $$
  select to_char(s.day, 'Dy, Mon DD') || ', '
    || trim(to_char(s.starts, 'HH12:MI')) || case when to_char(s.starts, 'AM') <> to_char(s.ends, 'AM') then ' ' || to_char(s.starts, 'AM') else '' end
    || '–' || trim(to_char(s.ends, 'HH12:MI AM'))
    || coalesce(' at ' || nullif(btrim(s.location), ''), '');
$$;

-- Does busy / closed time overlap this window?
create or replace function public.session_busy(p_store uuid, p_day date, p_starts time, p_ends time)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.seller_busy_dates b
    where b.store_id = p_store and p_day between b.start_date and b.end_date
      and (b.start_date + coalesce(b.start_time, time '00:00')) < (p_day + p_ends)
      and (case when b.end_time is null then b.end_date + 1 else b.end_date + b.end_time end) > (p_day + p_starts)
  );
$$;
revoke all on function public.session_busy(uuid, date, time, time) from public, anon;
grant execute on function public.session_busy(uuid, date, time, time) to authenticated;

create or replace function public.session_booked(p_session uuid)
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.orders where pickup_session_id = p_session and status in ('ready_for_pickup', 'completed');
$$;
revoke all on function public.session_booked(uuid) from public, anon;
grant execute on function public.session_booked(uuid) to authenticated;

-- Sessions still to come (now in Manila is before their end), with seats left
create or replace function public.upcoming_sessions(p_store uuid, p_days integer default 14)
returns table (id uuid, day date, starts time, ends time, location text, capacity integer, booked integer, seats_left integer, label text)
language plpgsql stable security definer set search_path = public as $$
declare
  local_now timestamp := now() at time zone 'Asia/Manila';
begin
  if not (public.store_access(p_store, 'orders')
          or exists (select 1 from public.orders o where o.seller_id = p_store and o.buyer_id = auth.uid())) then
    raise exception 'Not allowed.';
  end if;
  return query
  select s.id, s.day, s.starts, s.ends, s.location, s.capacity,
         public.session_booked(s.id), greatest(s.capacity - public.session_booked(s.id), 0), public.session_label(s)
  from public.pickup_sessions s
  where s.store_id = p_store and s.cancelled_at is null
    and (s.day + s.ends) > local_now and s.day <= local_now::date + least(greatest(p_days, 1), 90)
    and not public.session_busy(s.store_id, s.day, s.starts, s.ends)
  order by s.day, s.starts;
end;
$$;
revoke all on function public.upcoming_sessions(uuid, integer) from public, anon;
grant execute on function public.upcoming_sessions(uuid, integer) to authenticated;

-- ── The shop opens sessions ──────────────────────────────────────────────
create or replace function public.save_pickup_session(p_store uuid, p_day date, p_starts time, p_ends time,
  p_location text, p_capacity integer, p_repeat integer default 0, p_note text default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  local_now timestamp := now() at time zone 'Asia/Manila';
  d date;
  made integer := 0;
  busy integer := 0;
begin
  if not public.store_access(p_store, 'orders') then raise exception 'Not allowed.'; end if;
  if p_day is null or p_starts is null or p_ends is null or p_ends <= p_starts then raise exception 'Choose a day and a time that ends after it starts.'; end if;
  if p_capacity is null or p_capacity < 1 or p_capacity > 5000 then raise exception 'How many people: 1 to 5000.'; end if;
  if p_repeat < 0 or p_repeat > 30 then raise exception 'Repeat on up to 30 more days.'; end if;
  if (p_day + p_ends) <= local_now then raise exception 'That time has already passed.'; end if;
  for i in 0..p_repeat loop
    d := p_day + i;
    if public.session_busy(p_store, d, p_starts, p_ends) then busy := busy + 1; continue; end if;
    insert into public.pickup_sessions (store_id, day, starts, ends, location, capacity, note)
    values (p_store, d, p_starts, p_ends, nullif(btrim(coalesce(p_location, '')), ''), p_capacity, nullif(btrim(coalesce(p_note, '')), ''));
    made := made + 1;
  end loop;
  if made = 0 then raise exception 'The shop is busy at that time on every chosen day.'; end if;
  return made;
end;
$$;
revoke all on function public.save_pickup_session(uuid, date, time, time, text, integer, integer, text) from public, anon;
grant execute on function public.save_pickup_session(uuid, date, time, time, text, integer, integer, text) to authenticated;

-- Cancel: bookings cleared (the buyer chooses again within the claim window), no penalty
create or replace function public.end_pickup_session(p_id uuid, p_why text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  s public.pickup_sessions;
  o record;
  n integer := 0;
begin
  update public.pickup_sessions set cancelled_at = now() where id = p_id and cancelled_at is null returning * into s;
  if s.id is null then return 0; end if;
  for o in select id, buyer_id from public.orders where pickup_session_id = p_id and status = 'ready_for_pickup' for update loop
    -- clearing the day restarts the claim window (preorder_rules) and the reminder (reset_pickup_reminder)
    update public.orders set pickup_session_id = null, pickup_date = null, pickup_deadline = null where id = o.id;
    perform public.notify_system(o.buyer_id, 'order', 'Pick-up session cancelled',
      format('%s: %s was called off. Choose another session on your order; no penalty.', p_why, public.session_label(s)),
      '/marketplace/orders/' || o.id);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.end_pickup_session(uuid, text) from public, anon, authenticated;

create or replace function public.cancel_pickup_session(p_id uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  store uuid;
begin
  select store_id into store from public.pickup_sessions where id = p_id;
  if store is null or not public.store_access(store, 'orders') then raise exception 'Session not found.'; end if;
  return public.end_pickup_session(p_id, 'The shop changed its schedule');
end;
$$;
revoke all on function public.cancel_pickup_session(uuid) from public, anon;
grant execute on function public.cancel_pickup_session(uuid) to authenticated;

-- Busy / closed time added or changed later: sessions it covers are called off
create or replace function public.busy_cancels_sessions()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s record;
begin
  for s in select id from public.pickup_sessions
           where store_id = new.store_id and cancelled_at is null and day between new.start_date and new.end_date
             and public.session_busy(store_id, day, starts, ends) loop
    perform public.end_pickup_session(s.id, 'The shop is busy then');
  end loop;
  return new;
end;
$$;
drop trigger if exists busy_cancels_sessions on public.seller_busy_dates;
create trigger busy_cancels_sessions after insert or update on public.seller_busy_dates
  for each row execute procedure public.busy_cancels_sessions();

-- ── The buyer takes a seat ───────────────────────────────────────────────
create or replace function public.book_pickup_session(p_order uuid, p_session uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  s public.pickup_sessions;
  taken integer;
  dash record;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status <> 'ready_for_pickup' then raise exception 'You can book a pick-up session once your order is ready.'; end if;
  select * into s from public.pickup_sessions where id = p_session for update;  -- one booking at a time per session
  if not found or s.store_id <> o.seller_id or s.cancelled_at is not null then raise exception 'That session isn''t available. Choose another.'; end if;
  if (s.day + s.ends) <= now() at time zone 'Asia/Manila' then raise exception 'That session is over. Choose another.'; end if;
  if public.session_busy(s.store_id, s.day, s.starts, s.ends) then raise exception 'The shop is busy then. Choose another session.'; end if;
  if o.pickup_session_id = s.id then return; end if;
  select count(*) into taken from public.orders where pickup_session_id = s.id and status in ('ready_for_pickup', 'completed');
  if taken >= s.capacity then raise exception 'This session is full. Choose another session or day.'; end if;
  update public.orders
  set pickup_session_id = s.id, pickup_date = s.day,
      pickup_deadline = (s.day + s.ends) at time zone 'Asia/Manila'
  where id = o.id;
  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
      'Pick-up booked · #' || upper(left(o.id::text, 8)),
      public.session_label(s) || format(' (%s of %s booked)', taken + 1, s.capacity), dash.base || '/pickups');
  end if;
end;
$$;
revoke all on function public.book_pickup_session(uuid, uuid) from public, anon;
grant execute on function public.book_pickup_session(uuid, uuid) to authenticated;

-- A shop with sessions takes bookings only through them (replaces 74_pickup_qr.sql)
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
  if exists (select 1 from public.pickup_sessions s where s.store_id = o.seller_id and s.cancelled_at is null
             and (s.day + s.ends) > now() at time zone 'Asia/Manila') then
    raise exception 'Choose one of the shop''s pick-up sessions.';
  end if;
  if o.pickup_deadline is not null and o.pickup_deadline < now() then
    raise exception 'The pick-up period has ended. Message the shop.';
  end if;
  last_day := coalesce((o.pickup_deadline at time zone 'Asia/Manila')::date, today + 7);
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

-- ── Reschedule to a session ──────────────────────────────────────────────
create or replace function public.request_reschedule_session(p_order uuid, p_session uuid, p_reason text, p_proof text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  s public.pickup_sessions;
  new_id uuid;
begin
  select * into s from public.pickup_sessions where pickup_sessions.id = p_session and cancelled_at is null;
  if not found then raise exception 'That session isn''t available. Choose another.'; end if;
  if not exists (select 1 from public.orders where orders.id = p_order and seller_id = s.store_id) then raise exception 'Order not found.'; end if;
  new_id := public.request_reschedule(p_order, s.day, p_reason, p_proof);
  update public.pickup_reschedules set requested_session = s.id where pickup_reschedules.id = new_id;
  return new_id;
end;
$$;
revoke all on function public.request_reschedule_session(uuid, uuid, text, text) from public, anon;
grant execute on function public.request_reschedule_session(uuid, uuid, text, text) to authenticated;

-- (replaces 75_pickup_reschedule.sql) approving a request for a session books a seat in it
create or replace function public.decide_reschedule(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.pickup_reschedules;
  o public.orders;
  s public.pickup_sessions;
  code text;
  taken integer;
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
    if r.requested_session is not null then
      select * into s from public.pickup_sessions where id = r.requested_session for update;
      if not found or s.cancelled_at is not null then raise exception 'That session was cancelled. Decline and tell the buyer to choose another.'; end if;
      select count(*) into taken from public.orders where pickup_session_id = s.id and status in ('ready_for_pickup', 'completed') and id <> o.id;
      if taken >= s.capacity then raise exception 'That session is full now. Decline and tell the buyer to choose another.'; end if;
    end if;
    update public.orders
    set status = 'ready_for_pickup',
        pickup_session_id = s.id,
        pickup_date = r.requested_date,
        pickup_deadline = case when s.id is not null then (s.day + s.ends) at time zone 'Asia/Manila'
                               else (r.requested_date::timestamp + time '23:59:59') at time zone 'Asia/Manila' end
    where id = o.id;
    if o.status = 'cancelled' then
      update public.buyer_penalties set status = 'waived' where order_id = o.id and status = 'unpaid';
    end if;
    update public.pickup_reschedules
    set status = 'approved', seller_note = nullif(btrim(coalesce(p_note, '')), ''), decided_by = auth.uid(), decided_at = now()
    where id = p_id;
    perform public.notify_user(o.buyer_id, 'order', 'New pick-up day approved',
      format('Order #%s: pick up %s. Your pick-up QR still works.%s', code,
             case when s.id is not null then public.session_label(s) else 'on ' || to_char(r.requested_date, 'Dy, Mon DD') end,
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

-- ── Who is next in line for a product (paid in-stock orders, first come, first served) ──
create or replace function public.ready_queue(p_product uuid, p_limit integer default 500)
returns table (order_id uuid, buyer_name text, id_number text, ordered_at timestamptz, quantity integer)
language plpgsql stable security definer set search_path = public as $$
declare
  store uuid;
begin
  select seller_id into store from public.products where id = p_product;
  if store is null or not public.store_access(store, 'orders') then raise exception 'Product not found.'; end if;
  return query
  select o.id, p.full_name, p.student_employee_id, o.created_at,
         (select coalesce(sum(oi.quantity), 0)::integer from public.order_items oi where oi.order_id = o.id and oi.product_id = p_product)
  from public.orders o left join public.profiles p on p.id = o.buyer_id
  where o.seller_id = store and o.status = 'paid' and not o.is_preorder
    and exists (select 1 from public.order_items oi where oi.order_id = o.id and oi.product_id = p_product)
  order by o.created_at, o.id
  limit least(greatest(p_limit, 1), 2000);
end;
$$;
revoke all on function public.ready_queue(uuid, integer) from public, anon;
grant execute on function public.ready_queue(uuid, integer) to authenticated;

-- ── Mark ready: all, or the first N split across sessions ────────────────
-- p_plan = {"all": true}  or  {"parts": [{"session": "<id>", "count": 50}, {"session": "<id>", "count": 50}]}
create or replace function public.mark_orders_ready(p_product uuid, p_plan jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  store uuid;
  part record;
  s public.pickup_sessions;
  o record;
  room integer;
  k integer;
  marked integer := 0;
  per jsonb := '[]'::jsonb;
  waiting integer;
begin
  select seller_id into store from public.products where id = p_product;
  if store is null or not public.store_access(store, 'orders') then raise exception 'Product not found.'; end if;

  if coalesce((p_plan ->> 'all')::boolean, false) then
    with m as (
      update public.orders ord set status = 'ready_for_pickup'
      where ord.seller_id = store and ord.status = 'paid' and not ord.is_preorder
        and exists (select 1 from public.order_items oi where oi.order_id = ord.id and oi.product_id = p_product)
      returning ord.id
    ) select count(*) into marked from m;
  else
    if jsonb_typeof(p_plan -> 'parts') is distinct from 'array' or jsonb_array_length(p_plan -> 'parts') = 0 then
      raise exception 'Add at least one session and how many.';
    end if;
    for part in select * from jsonb_to_recordset(p_plan -> 'parts') as x(session uuid, count integer) loop
      continue when part.count is null or part.count <= 0;
      select * into s from public.pickup_sessions where id = part.session for update;
      if not found or s.store_id <> store or s.cancelled_at is not null then raise exception 'A chosen session isn''t available any more.'; end if;
      if (s.day + s.ends) <= now() at time zone 'Asia/Manila' then raise exception 'A chosen session is already over.'; end if;
      room := s.capacity - (select count(*) from public.orders where pickup_session_id = s.id and status in ('ready_for_pickup', 'completed'));
      k := 0;
      for o in
        select ord.id from public.orders ord
        where ord.seller_id = store and ord.status = 'paid' and not ord.is_preorder
          and exists (select 1 from public.order_items oi where oi.order_id = ord.id and oi.product_id = p_product)
        order by ord.created_at, ord.id
        limit greatest(least(part.count, room), 0)
        for update of ord skip locked
      loop
        update public.orders
        set status = 'ready_for_pickup', pickup_session_id = s.id, pickup_date = s.day,
            pickup_deadline = (s.day + s.ends) at time zone 'Asia/Manila'
        where id = o.id;
        k := k + 1;
      end loop;
      marked := marked + k;
      per := per || jsonb_build_object('session', s.id, 'label', public.session_label(s), 'booked', k);
    end loop;
  end if;

  select count(*) into waiting from public.orders ord
  where ord.seller_id = store and ord.status = 'paid' and not ord.is_preorder
    and exists (select 1 from public.order_items oi where oi.order_id = ord.id and oi.product_id = p_product);
  return jsonb_build_object('marked', marked, 'per_session', per, 'left_waiting', waiting);
end;
$$;
revoke all on function public.mark_orders_ready(uuid, jsonb) from public, anon;
grant execute on function public.mark_orders_ready(uuid, jsonb) to authenticated;

-- Pre-orders released in a batch (scripts/77), booked into a session, oldest first, while seats last
create or replace function public.book_batch_into_session(p_batch uuid, p_session uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  s public.pickup_sessions;
  o record;
  room integer;
  k integer := 0;
begin
  select * into s from public.pickup_sessions where id = p_session for update;
  if not found or s.cancelled_at is not null or not public.store_access(s.store_id, 'orders') then raise exception 'Session not found.'; end if;
  room := s.capacity - public.session_booked(s.id);
  for o in
    select id, buyer_id from public.orders
    where batch_id = p_batch and seller_id = s.store_id and status = 'ready_for_pickup' and pickup_session_id is null
    order by created_at, id limit greatest(room, 0) for update skip locked
  loop
    update public.orders set pickup_session_id = s.id, pickup_date = s.day,
      pickup_deadline = (s.day + s.ends) at time zone 'Asia/Manila' where id = o.id;
    perform public.notify_system(o.buyer_id, 'order', 'Your pick-up: ' || public.session_label(s),
      'Order #' || upper(left(o.id::text, 8)) || '. First in line, first served. Show your pick-up QR and school I.D.',
      '/marketplace/orders/' || o.id);
    k := k + 1;
  end loop;
  return k;
end;
$$;
revoke all on function public.book_batch_into_session(uuid, uuid) from public, anon;
grant execute on function public.book_batch_into_session(uuid, uuid) to authenticated;

-- ── Notices say the session's time and place (replaces 77_preorder_batches.sql) ──
create or replace function public.notify_order_events()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  dash record;
  code text := upper(left(new.id::text, 8));
  label text;
  s public.pickup_sessions;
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
    if new.status = 'ready_for_pickup' and new.pickup_session_id is not null then
      select * into s from public.pickup_sessions where id = new.pickup_session_id;
    end if;
    label := case new.status
      when 'paid' then case
        when new.is_preorder and old.status = 'ready_for_pickup' then 'Back on the pre-order waitlist — your size ran out. You keep your place.'
        when new.is_preorder then 'Payment received for your pre-order'
        else 'Payment confirmed — your items are being prepared' end
      when 'partially_paid' then case
        when new.is_preorder and old.status = 'ready_for_pickup' then 'Back on the pre-order waitlist — your size ran out. You keep your place.'
        else 'Partial payment received' end
      when 'ready_for_pickup' then case
        when s.id is not null then 'Ready! Pick up ' || public.session_label(s) || '. First in line, first served.'
        when new.is_preorder then 'Pre-order ready — choose your pick-up day to get your QR'
        else 'Ready! Choose your pick-up day to get your QR' end
      when 'completed' then 'Order picked up — thank you!'
      when 'cancelled' then 'Order cancelled'
      when 'refunded' then 'Order returned / refunded'
      else 'Order updated' end;
    perform public.notify_user(new.buyer_id, 'order', label, 'Order #' || code || case when s.id is not null then '. Show your pick-up QR and school I.D.' else '' end, '/marketplace/orders/' || new.id);
  end if;
  return new;
end;
$$;

-- (replaces 79_pickup_tools.sql) the reminder says the session's time and place
create or replace function public.notify_pickup_reminders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  o record;
  sent integer := 0;
  today date := (now() at time zone 'Asia/Manila')::date;
  shop text;
begin
  update public.orders set status = 'cancelled'
    where is_preorder and status = 'pending' and id_status = 'rejected'
      and id_rejected_at is not null and id_rejected_at < now() - interval '3 days';

  for o in
    select ord.id, ord.buyer_id, ord.seller_id, ord.pickup_date, ord.pickup_deadline, ord.total, coalesce(ord.amount_paid, 0) as paid,
           exists (select 1 from public.pickup_proxies p where p.order_id = ord.id and p.status = 'active') as pasalo,
           (select public.session_label(ps) from public.pickup_sessions ps where ps.id = ord.pickup_session_id) as session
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
        || case when o.session is not null then ' · ' || o.session || '. First in line, first served. Show your pick-up QR and school I.D.'
                when o.pickup_date is not null then ' · ' || to_char(o.pickup_date, 'Dy, Mon DD') || '. Show your pick-up QR and school I.D.'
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

notify pgrst, 'reload schema';

-- Check
select to_regclass('public.pickup_sessions') is not null as sessions_table,
       to_regprocedure('public.mark_orders_ready(uuid,jsonb)') is not null as mark_ready_fn,
       to_regprocedure('public.book_pickup_session(uuid,uuid)') is not null as book_fn;
