-- ============================================================
-- 55 · How many of a product one buyer can get (after 48)
--   • products.max_per_buyer — optional, set by the seller (e.g. 2 per buyer). Counts every order
--     of that buyer for that product that isn't cancelled or refunded, across all sizes.
--   • Enforced by the database when an order is saved, so it can't be bypassed from the browser.
--   (products.preorder_limit from scripts/48 is different: the TOTAL pre-order slots for everyone.)
--   Safe to run more than once.
-- ============================================================
begin;

alter table public.products add column if not exists max_per_buyer integer;
alter table public.products drop constraint if exists products_max_per_buyer_positive;
alter table public.products add constraint products_max_per_buyer_positive check (max_per_buyer is null or max_per_buyer > 0);

-- Pieces of a product the signed-in buyer already has (orders not cancelled / refunded)
create or replace function public.bought_by_me(p_product uuid)
returns integer language sql security definer set search_path = public stable as $$
  select coalesce(sum(oi.quantity), 0)::integer
  from public.order_items oi join public.orders o on o.id = oi.order_id
  where oi.product_id = p_product and o.buyer_id = auth.uid() and o.status not in ('cancelled', 'refunded');
$$;
revoke all on function public.bought_by_me(uuid) from public, anon;
grant execute on function public.bought_by_me(uuid) to authenticated;

create or replace function public.check_max_per_buyer()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim integer;
  pname text;
  buyer uuid;
  had integer;
begin
  if new.product_id is null then return new; end if;
  select p.max_per_buyer, p.name into lim, pname from public.products p where p.id = new.product_id;
  if lim is null then return new; end if;
  select o.buyer_id into buyer from public.orders o where o.id = new.order_id;
  if buyer is null then return new; end if;
  -- Earlier lines of the same order are already counted (a sale can split one item into two lines)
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
drop trigger if exists check_max_per_buyer on public.order_items;
create trigger check_max_per_buyer before insert on public.order_items
  for each row execute function public.check_max_per_buyer();

notify pgrst, 'reload schema';
commit;
