-- ============================================================
-- UniMerch — Pick-up schedule: any dates, any hours, a different limit per date
-- Run in Supabase SQL Editor AFTER 96_gcash_auto_match.sql. Paste the WHOLE file. Safe to re-run.
--
-- Every pick-up time is a session (scripts/80): a date, from–until, place and how many buyers.
--   • pickup_weekly_pattern       — an optional weekly shortcut ("Mon–Fri 8:00–12:00, 60 buyers");
--   • apply_pickup_pattern()        it creates the real sessions for the next weeks, skipping busy /
--                                   closed times and times that already have a session
--   • update_pickup_session()     — change one date's hours, place or limit. A lower limit KEEPS
--                                   everyone already booked (they're told if the time changes);
--                                   only new buyers are refused
--   • pickup_day_load()           — per date: booked / limit of each session and day-only bookings,
--                                   so the store sees the numbers before it changes anything
--   • session_booked()            — now also counts buyers who chose that DAY before the store added
--                                   sessions (counted on the first session of that day), so a session
--                                   is never over-filled by them
--   • full_pickup_days()          — counts the same orders as set_pickup_day (ready + completed)
-- ============================================================

-- When the buyer took the seat: the first to book keep their place if the store has to move some
alter table public.orders add column if not exists pickup_booked_at timestamptz;
create or replace function public.stamp_pickup_booking()
returns trigger language plpgsql as $$
begin
  if new.pickup_session_id is distinct from old.pickup_session_id or new.pickup_date is distinct from old.pickup_date then
    new.pickup_booked_at := case when new.pickup_session_id is null and new.pickup_date is null then null else now() end;
  end if;
  return new;
end;
$$;
drop trigger if exists stamp_pickup_booking on public.orders;
create trigger stamp_pickup_booking before update of pickup_session_id, pickup_date on public.orders
  for each row execute procedure public.stamp_pickup_booking();

-- ── Seats: one count, used everywhere ─────────────────────────────────────
create or replace function public.session_booked(p_session uuid)
returns integer language sql stable security definer set search_path = public as $$
  with s as (select * from public.pickup_sessions where id = p_session),
       first_of_day as (
         select f.id from public.pickup_sessions f, s
         where f.store_id = s.store_id and f.day = s.day and f.cancelled_at is null
         order by f.starts, f.id limit 1)
  select count(*)::integer from public.orders o, s
  where o.status in ('ready_for_pickup', 'completed')
    and (o.pickup_session_id = p_session
         -- chose the day before the store had sessions: counted on that day's first session
         or (o.pickup_session_id is null and o.seller_id = s.store_id and o.pickup_date = s.day
             and p_session = (select id from first_of_day)));
$$;
revoke all on function public.session_booked(uuid) from public, anon;
grant execute on function public.session_booked(uuid) to authenticated;

-- book_pickup_session (scripts/80) with the shared count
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
  taken := public.session_booked(s.id);
  -- A buyer who chose this day before sessions existed is already counted here: moving into the
  -- same day's first session doesn't take a second seat
  if o.pickup_session_id is null and o.pickup_date = s.day
     and s.id = (select f.id from public.pickup_sessions f where f.store_id = s.store_id and f.day = s.day and f.cancelled_at is null order by f.starts, f.id limit 1) then
    taken := taken - 1;
  end if;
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

-- mark_orders_ready (scripts/80) with the shared count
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
      room := s.capacity - public.session_booked(s.id);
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

-- The day-only limit counts what set_pickup_day counts (ready AND already claimed)
create or replace function public.full_pickup_days(p_store uuid)
returns setof date language sql security definer set search_path = public stable as $$
  select o.pickup_date from public.orders o
  join public.seller_profiles s on s.id = o.seller_id
  where o.seller_id = p_store and s.daily_pickup_cap is not null
    and o.status in ('ready_for_pickup', 'completed') and o.pickup_date >= (now() at time zone 'Asia/Manila')::date
  group by o.pickup_date, s.daily_pickup_cap
  having count(*) >= s.daily_pickup_cap;
$$;
grant execute on function public.full_pickup_days(uuid) to authenticated;

-- ── Weekly pattern (optional shortcut) ────────────────────────────────────
create table if not exists public.pickup_weekly_pattern (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.seller_profiles(id) on delete cascade,
  weekday     smallint not null check (weekday between 1 and 7),  -- 1 = Monday … 7 = Sunday
  starts      time not null,
  ends        time not null,
  capacity    integer not null check (capacity between 1 and 5000),
  location    text check (location is null or char_length(location) <= 160),
  created_at  timestamptz not null default now(),
  check (ends > starts),
  unique (store_id, weekday, starts)
);
alter table public.pickup_weekly_pattern enable row level security;
drop policy if exists "store manages its weekly pattern" on public.pickup_weekly_pattern;
create policy "store manages its weekly pattern" on public.pickup_weekly_pattern for all
  using (public.store_access(store_id, 'orders')) with check (public.store_access(store_id, 'orders'));
grant select, insert, update, delete on public.pickup_weekly_pattern to authenticated;

-- Sessions for the next p_weeks weeks from the pattern. Times that are busy / closed, already over, or
-- that already have a session (the store may have changed that date by hand) are left as they are.
create or replace function public.apply_pickup_pattern(p_store uuid, p_weeks integer default 2)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  local_now timestamp := now() at time zone 'Asia/Manila';
  d date;
  pat record;
  made integer := 0;
  skipped_busy integer := 0;
  skipped_existing integer := 0;
begin
  if not public.store_access(p_store, 'orders') then raise exception 'Not allowed.'; end if;
  if p_weeks is null or p_weeks < 1 or p_weeks > 8 then raise exception 'Choose 1 to 8 weeks.'; end if;
  if not exists (select 1 from public.pickup_weekly_pattern where store_id = p_store) then
    raise exception 'Add at least one weekly pick-up time first.';
  end if;
  for d in select g::date from generate_series(local_now::date, local_now::date + p_weeks * 7 - 1, interval '1 day') g loop
    for pat in select * from public.pickup_weekly_pattern where store_id = p_store and weekday = extract(isodow from d)::smallint order by starts loop
      continue when (d + pat.ends) <= local_now;
      if exists (select 1 from public.pickup_sessions s where s.store_id = p_store and s.day = d and s.cancelled_at is null
                 and s.starts < pat.ends and s.ends > pat.starts) then
        skipped_existing := skipped_existing + 1; continue;
      end if;
      if public.session_busy(p_store, d, pat.starts, pat.ends) then skipped_busy := skipped_busy + 1; continue; end if;
      insert into public.pickup_sessions (store_id, day, starts, ends, location, capacity)
      values (p_store, d, pat.starts, pat.ends, pat.location, pat.capacity);
      made := made + 1;
    end loop;
  end loop;
  return jsonb_build_object('made', made, 'skipped_busy', skipped_busy, 'skipped_existing', skipped_existing);
end;
$$;
revoke all on function public.apply_pickup_pattern(uuid, integer) from public, anon;
grant execute on function public.apply_pickup_pattern(uuid, integer) to authenticated;

-- ── Change one date ──────────────────────────────────────────────────────
-- Everyone already booked keeps their seat, even when the new limit is lower (only new buyers are
-- refused). If the hours change, they are told the new time. Returns how many are booked.
create or replace function public.update_pickup_session(p_session uuid, p_starts time, p_ends time, p_location text, p_capacity integer)
returns integer language plpgsql security definer set search_path = public as $$
declare
  s public.pickup_sessions;
  n public.pickup_sessions;
  o record;
  booked integer;
begin
  select * into s from public.pickup_sessions where id = p_session for update;
  if not found or not public.store_access(s.store_id, 'orders') then raise exception 'Session not found.'; end if;
  if s.cancelled_at is not null then raise exception 'This session was cancelled.'; end if;
  if p_starts is null or p_ends is null or p_ends <= p_starts then raise exception 'Choose a time that ends after it starts.'; end if;
  if p_capacity is null or p_capacity < 1 or p_capacity > 5000 then raise exception 'How many people: 1 to 5000.'; end if;
  if (s.day + p_ends) <= now() at time zone 'Asia/Manila' then raise exception 'That time has already passed.'; end if;
  if (p_starts, p_ends) is distinct from (s.starts, s.ends) and public.session_busy(s.store_id, s.day, p_starts, p_ends) then
    raise exception 'The shop is busy at that time on that day.';
  end if;
  update public.pickup_sessions
  set starts = p_starts, ends = p_ends, location = nullif(btrim(coalesce(p_location, '')), ''), capacity = p_capacity
  where id = p_session returning * into n;
  -- New hours or place: the buyers booked in it keep their seat and are told
  if (n.starts, n.ends, coalesce(n.location, '')) is distinct from (s.starts, s.ends, coalesce(s.location, '')) then
    for o in select id, buyer_id from public.orders where pickup_session_id = p_session and status = 'ready_for_pickup' loop
      update public.orders set pickup_deadline = (n.day + n.ends) at time zone 'Asia/Manila' where id = o.id;
      perform public.notify_system(o.buyer_id, 'order', 'Your pick-up time changed',
        format('Order #%s: your pick-up is now %s. Can''t come then? Choose another session on your order; no penalty.',
          upper(left(o.id::text, 8)), public.session_label(n)),
        '/marketplace/orders/' || o.id);
    end loop;
  end if;
  booked := public.session_booked(p_session);
  return booked;
end;
$$;
revoke all on function public.update_pickup_session(uuid, time, time, text, integer) from public, anon;
grant execute on function public.update_pickup_session(uuid, time, time, text, integer) to authenticated;

-- ── Too many booked (e.g. a typo: 500 instead of 50) ─────────────────────
-- The FIRST p_keep buyers who booked keep their place. The others are moved to p_to (another
-- session with room, while its seats last), or, without p_to, asked to choose another time. They
-- are told, with no penalty. Buyers already handed their order (completed) are never touched.
create or replace function public.move_extra_bookings(p_session uuid, p_keep integer, p_to uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.pickup_sessions;
  t public.pickup_sessions;
  o record;
  room integer := 0;
  moved integer := 0;
  asked integer := 0;
  rank integer := 0;
begin
  select * into s from public.pickup_sessions where id = p_session for update;
  if not found or not public.store_access(s.store_id, 'orders') then raise exception 'Session not found.'; end if;
  if p_keep is null or p_keep < 0 then raise exception 'How many keep their place?'; end if;
  if p_to is not null then
    if p_to = p_session then raise exception 'Choose a different session to move them to.'; end if;
    select * into t from public.pickup_sessions where id = p_to for update;
    if not found or t.store_id <> s.store_id or t.cancelled_at is not null then raise exception 'That session isn''t available.'; end if;
    if (t.day + t.ends) <= now() at time zone 'Asia/Manila' then raise exception 'That session is already over.'; end if;
    room := greatest(t.capacity - public.session_booked(t.id), 0);
  end if;
  -- Everyone counted in this session, first booked first (handed-over orders keep their place too)
  for o in
    select ord.id, ord.buyer_id, ord.status from public.orders ord
    where ord.status in ('ready_for_pickup', 'completed')
      and (ord.pickup_session_id = p_session
           or (ord.pickup_session_id is null and ord.seller_id = s.store_id and ord.pickup_date = s.day
               and p_session = (select f.id from public.pickup_sessions f where f.store_id = s.store_id and f.day = s.day and f.cancelled_at is null order by f.starts, f.id limit 1)))
    order by coalesce(ord.pickup_booked_at, ord.created_at), ord.id
    for update of ord
  loop
    rank := rank + 1;
    continue when rank <= p_keep or o.status = 'completed';
    if p_to is not null and room > 0 then
      update public.orders set pickup_session_id = t.id, pickup_date = t.day,
        pickup_deadline = (t.day + t.ends) at time zone 'Asia/Manila' where id = o.id;
      perform public.notify_system(o.buyer_id, 'order', 'Your pick-up time changed',
        format('Order #%s: the shop moved your pick-up to %s. Can''t come then? Choose another session on your order; no penalty.',
          upper(left(o.id::text, 8)), public.session_label(t)), '/marketplace/orders/' || o.id);
      room := room - 1; moved := moved + 1;
    else
      -- clearing the day restarts the claim window, like a cancelled session
      update public.orders set pickup_session_id = null, pickup_date = null, pickup_deadline = null where id = o.id;
      perform public.notify_system(o.buyer_id, 'order', 'Please choose another pick-up time',
        format('Order #%s: %s is full, so the shop asks you to choose another time on your order. No penalty.',
          upper(left(o.id::text, 8)), public.session_label(s)), '/marketplace/orders/' || o.id);
      asked := asked + 1;
    end if;
  end loop;
  return jsonb_build_object('moved', moved, 'asked', asked, 'kept', least(rank, p_keep));
end;
$$;
revoke all on function public.move_extra_bookings(uuid, integer, uuid) from public, anon;
grant execute on function public.move_extra_bookings(uuid, integer, uuid) to authenticated;

-- ── What is booked, per date (for the store, before it changes anything) ────
-- One row per session (booked / limit), plus one row per date for buyers who chose only the day and
-- whose day has no session (session_id null).
create or replace function public.pickup_day_load(p_store uuid, p_from date, p_to date)
returns table (day date, session_id uuid, starts time, ends time, location text, capacity integer, booked integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.store_access(p_store, 'orders') then raise exception 'Not allowed.'; end if;
  if p_to < p_from or p_to - p_from > 92 then raise exception 'Choose up to 3 months.'; end if;
  return query
  select s.day, s.id, s.starts, s.ends, s.location, s.capacity, public.session_booked(s.id)
  from public.pickup_sessions s
  where s.store_id = p_store and s.cancelled_at is null and s.day between p_from and p_to
  union all
  select o.pickup_date, null::uuid, null::time, null::time, null::text, null::integer, count(*)::integer
  from public.orders o
  where o.seller_id = p_store and o.status in ('ready_for_pickup', 'completed') and o.pickup_session_id is null
    and o.pickup_date between p_from and p_to
    and not exists (select 1 from public.pickup_sessions s2 where s2.store_id = p_store and s2.day = o.pickup_date and s2.cancelled_at is null)
  group by o.pickup_date
  order by 1, 3 nulls first;
end;
$$;
revoke all on function public.pickup_day_load(uuid, date, date) from public, anon;
grant execute on function public.pickup_day_load(uuid, date, date) to authenticated;
