-- Run after scripts/47_product_change_requests.sql. Safe to re-run.
-- Pre-orders:
--   • Pick-up reminders: buyers marked ready get one reminder when their pick-up period ends within a day.
--   • Pre-order limit: a Pre-Order product can stop taking pre-orders after N units (e.g. 200 shirts).
begin;

-- ── Pick-up reminders ──────────────────────────────────────────────────────
alter table public.orders add column if not exists pickup_reminded_at timestamptz;
create index if not exists orders_pickup_reminder on public.orders (pickup_deadline)
  where is_preorder and status = 'ready_for_pickup' and pickup_reminded_at is null;

-- Sends any due reminders. Runs when store pre-order pages or the buyer's Orders page open
-- (like notify_ended_sales); each order is reminded once.
create or replace function public.notify_pickup_reminders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  o record;
  sent integer := 0;
begin
  if auth.uid() is null then return 0; end if;
  for o in
    select id, buyer_id, pickup_date, pickup_deadline, total, coalesce(amount_paid, 0) as paid
    from public.orders
    where is_preorder and status = 'ready_for_pickup' and pickup_reminded_at is null
      and pickup_deadline is not null and pickup_deadline > now() and pickup_deadline <= now() + interval '1 day'
    for update skip locked
  loop
    update public.orders set pickup_reminded_at = now() where id = o.id;
    perform public.notify_user(o.buyer_id, 'order', 'Pick up your pre-order',
      'Order #' || upper(left(o.id::text, 8)) || ' is waiting for you until '
        || to_char(o.pickup_deadline at time zone 'Asia/Manila', 'Dy, Mon DD HH12:MI AM')
        || case when o.total > o.paid then '. Bring ₱' || to_char(o.total - o.paid, 'FM999,999,990.00') || ' for the balance.' else '.' end,
      '/marketplace/orders/' || o.id);
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;
revoke all on function public.notify_pickup_reminders() from public, anon;
grant execute on function public.notify_pickup_reminders() to authenticated;

-- ── Pre-order limit ────────────────────────────────────────────────────────
alter table public.products add column if not exists preorder_limit integer;
alter table public.products drop constraint if exists products_preorder_limit_positive;
alter table public.products add constraint products_preorder_limit_positive check (preorder_limit is null or preorder_limit > 0);

-- Units already pre-ordered (not cancelled / refunded), for "N slots left"
create or replace function public.preorder_taken(p_product uuid)
returns integer language sql security definer set search_path = public stable as $$
  select coalesce(sum(oi.quantity), 0)::integer
  from public.order_items oi join public.orders o on o.id = oi.order_id
  where oi.product_id = p_product and o.is_preorder and o.status not in ('cancelled', 'refunded');
$$;
grant execute on function public.preorder_taken(uuid) to anon, authenticated;

create or replace function public.check_preorder_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim integer;
  badge text;
  pname text;
  taken integer;
begin
  if new.product_id is null then return new; end if;
  -- Lock the product so two buyers can't take the last slot at the same time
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
drop trigger if exists check_preorder_limit on public.order_items;
create trigger check_preorder_limit before insert on public.order_items
  for each row execute function public.check_preorder_limit();

notify pgrst, 'reload schema';
commit;
