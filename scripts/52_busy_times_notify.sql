-- ============================================================
-- 52 · Busy / closed times (after 33)
--   • seller_busy_dates gets optional start_time / end_time, so a shop can say
--     "closed Nov 20, 1:00 PM – 5:00 PM" instead of only whole days.
--   • store_busy() still means "busy the WHOLE day": only fully covered days block pick-up
--     dates and move deadlines. Part-day closures are shown to buyers as a notice.
--   • When a closure is added, buyers with an active order at that shop are notified.
--   Safe to run more than once.
-- ============================================================
begin;

alter table public.seller_busy_dates add column if not exists start_time time;
alter table public.seller_busy_dates add column if not exists end_time   time;

alter table public.seller_busy_dates drop constraint if exists seller_busy_dates_times_check;
alter table public.seller_busy_dates add constraint seller_busy_dates_times_check
  check (start_date <> end_date or start_time is null or end_time is null or end_time > start_time);
alter table public.seller_busy_dates drop constraint if exists seller_busy_dates_note_check;
alter table public.seller_busy_dates add constraint seller_busy_dates_note_check
  check (note is null or length(note) <= 120) not valid;

-- A day counts as busy only when the closure covers all of it
create or replace function public.store_busy(p_store uuid, p_day date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.seller_busy_dates
    where store_id = p_store
      and p_day between start_date and end_date
      and (p_day > start_date or start_time is null)
      and (p_day < end_date or end_time is null)
  );
$$;
grant execute on function public.store_busy(uuid, date) to authenticated;

-- "Nov 20, 1:00 PM – Nov 21, 10:00 AM", "Nov 20 – Nov 22", "Nov 20"
create or replace function public.busy_period_label(b public.seller_busy_dates)
returns text language sql immutable set search_path = public as $$
  select case
    when b.start_date = b.end_date and b.start_time is null and b.end_time is null then to_char(b.start_date, 'Dy, Mon DD')
    when b.start_date = b.end_date then to_char(b.start_date, 'Dy, Mon DD') || ', '
      || coalesce(trim(to_char(b.start_time, 'HH12:MI AM')), 'opening') || ' – ' || coalesce(trim(to_char(b.end_time, 'HH12:MI AM')), 'closing')
    else to_char(b.start_date, 'Mon DD') || coalesce(' ' || trim(to_char(b.start_time, 'HH12:MI AM')), '')
      || ' – ' || to_char(b.end_date, 'Mon DD') || coalesce(' ' || trim(to_char(b.end_time, 'HH12:MI AM')), '')
  end;
$$;

-- When the shop closes, buyers never lose pick-up time:
--   1. Orders waiting for pick-up whose window overlaps the closure get the closed days added to
--      their deadline (the "excused" days). A pick-up day chosen inside the closure is cleared, so
--      the buyer chooses again, up to the new deadline, with no penalty.
--   2. Everyone else with an open order at the shop gets a heads-up.
create or replace function public.notify_busy_period()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  shop text;
  buyer uuid;
  o record;
  today date := (now() at time zone 'Asia/Manila')::date;
  ov_start date;
  ov_end date;
  d date;
  guard integer;
  moved uuid[] := '{}';
begin
  select org_name into shop from public.seller_profiles where id = new.store_id;

  for o in
    select ord.id, ord.buyer_id, ord.pickup_date,
           (ord.pickup_deadline at time zone 'Asia/Manila')::date as deadline_day
    from public.orders ord
    where ord.seller_id = new.store_id
      and (ord.is_preorder or ord.pickup_date is not null)
      and ord.status in ('pending', 'ready_for_pickup')
      and ord.pickup_deadline is not null and ord.pickup_deadline >= now()
      and ord.buyer_id is not null
    for update of ord skip locked
  loop
    ov_start := greatest(new.start_date, today);
    ov_end := least(new.end_date, o.deadline_day);
    continue when ov_start > ov_end;            -- the closure doesn't touch this buyer's window
    -- A pick-up day already chosen outside the closure still works: leave it alone
    continue when o.pickup_date is not null and not (o.pickup_date between new.start_date and new.end_date);
    d := o.deadline_day + (ov_end - ov_start + 1);
    guard := 0;
    while public.store_busy(new.store_id, d) and guard < 60 loop d := d + 1; guard := guard + 1; end loop;
    update public.orders
    set pickup_deadline = (d::timestamp + time '23:59:59') at time zone 'Asia/Manila',
        pickup_date = case when o.pickup_date between new.start_date and new.end_date then null else o.pickup_date end
    where id = o.id;
    perform public.notify_user(o.buyer_id, 'order',
      coalesce(shop, 'The shop') || ' is closed ' || public.busy_period_label(new),
      case when o.pickup_date between new.start_date and new.end_date
        then format('Your pick-up day falls on this closure. Choose a new day, up to %s. No penalty.', to_char(d, 'Dy, Mon DD'))
        else format('You have extra time: pick up any day up to %s. No penalty.', to_char(d, 'Dy, Mon DD'))
      end || coalesce(' Reason: ' || nullif(trim(new.note), ''), ''),
      '/marketplace/orders/' || o.id);
    moved := moved || o.buyer_id;
  end loop;

  for buyer in
    select distinct ord.buyer_id from public.orders ord
    where ord.seller_id = new.store_id
      and ord.status in ('pending', 'paid', 'partially_paid', 'ready_for_pickup')
      and ord.buyer_id is not null
      and not (ord.buyer_id = any(moved))
    limit 500
  loop
    perform public.notify_user(buyer, 'order',
      coalesce(shop, 'A shop') || ' is closed ' || public.busy_period_label(new),
      'Please don''t visit for pick-up during this time.' || coalesce(' Reason: ' || nullif(trim(new.note), ''), ''),
      '/marketplace/orders');
  end loop;
  return new;
end;
$$;
revoke all on function public.notify_busy_period() from public, anon, authenticated;

drop trigger if exists notify_busy_period on public.seller_busy_dates;
create trigger notify_busy_period after insert on public.seller_busy_dates
  for each row execute procedure public.notify_busy_period();

notify pgrst, 'reload schema';
commit;
