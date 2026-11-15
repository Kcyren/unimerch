-- ============================================================
-- 57 · The database decides prices (after 28, 44, 53, 55)
--   Buyers save their own orders, so nothing typed in the browser may decide money:
--   • A new order always starts unpaid ("pending", nothing paid). Its total is the sum of its lines.
--     A pre-order's I.D. can only skip the shop's check when the buyer really is verified.
--   • Every order line gets the real price: the chosen size's price (product_variants) or the
--     product's price, and the store sale's price only when that sale is running, includes the
--     product, is for this buyer, and still has pieces left (the sale is locked while counting, so
--     two buyers can't oversell "the first 50").
--   • Lines can only be added while the order is being placed (pending, within 15 minutes).
--   Server/database jobs (no signed-in user) are not affected. Safe to run more than once.
-- ============================================================
begin;

-- ── New orders: unpaid, total from the lines ───────────────────────────────
create or replace function public.guard_new_order()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or new.buyer_id is distinct from auth.uid() then return new; end if;
  new.status := 'pending';
  new.amount_paid := 0;
  new.total := 0;  -- set from the order lines as they are added (sync_order_total)
  if coalesce(new.is_preorder, false) and new.id_status = 'approved'
     and not exists (select 1 from public.profiles where id = auth.uid() and is_identity_verified) then
    new.id_status := 'pending';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_new_order on public.orders;
create trigger guard_new_order before insert on public.orders
  for each row execute procedure public.guard_new_order();

-- ── Order lines: the real price ────────────────────────────────────────────
create or replace function public.check_order_item_price()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o record;
  prod record;
  list numeric;
  s public.store_sales;
  b record;
  btype text;
  used_total integer;
  used_mine integer;
  allowed integer;
begin
  if auth.uid() is null then return new; end if;  -- server / database jobs
  select id, buyer_id, status, created_at into o from public.orders where id = new.order_id;
  if not found or o.buyer_id is distinct from auth.uid() then return new; end if;
  if o.status <> 'pending' or o.created_at < now() - interval '15 minutes' then
    raise exception 'Items can only be added while the order is being placed.';
  end if;

  select id, seller_id, price, status into prod from public.products where id = new.product_id;
  if not found or prod.status <> 'approved' then raise exception 'This product is no longer available.'; end if;
  if new.seller_id is distinct from prod.seller_id then raise exception 'The product and seller do not match.'; end if;

  -- The list price: the exact size chosen, or the product itself
  if new.variant_id is not null then
    select price into list from public.product_variants where id = new.variant_id and product_id = new.product_id;
    if not found then raise exception 'That size is no longer available. Choose it again.'; end if;
  else
    list := prod.price;
  end if;
  new.original_price := list;
  new.unit_price := list;

  -- A store sale (scripts/53) only when it really applies
  if new.sale_id is not null then
    select * into s from public.store_sales where id = new.sale_id for update;  -- one checkout at a time per sale
    if not found or s.ended_early_at is not null or now() < s.starts_at or now() >= s.ends_at
       or s.store_id <> prod.seller_id
       or not exists (select 1 from public.store_sale_products where sale_id = s.id and product_id = new.product_id) then
      new.sale_id := null;  -- no sale: normal price
    else
      select affiliation, is_identity_verified, campus, department into b from public.profiles where id = auth.uid();
      btype := case when coalesce(b.is_identity_verified, false) and b.affiliation in ('student', 'faculty', 'staff') then b.affiliation else 'guest' end;
      if (cardinality(s.buyer_types) > 0 and not btype = any(s.buyer_types))
         or (cardinality(s.campuses) > 0 and not (
              case when b.campus = 'sorsogon_city_baribag' then 'sorsogon_city_main' else coalesce(b.campus, '') end
              = any(select case when c = 'sorsogon_city_baribag' then 'sorsogon_city_main' else c end from unnest(s.campuses) c)))
         or (cardinality(s.colleges) > 0 and not coalesce(b.department, '') = any(s.colleges)) then
        new.sale_id := null;  -- this sale isn't for this buyer
      else
        -- Limits: pieces already sold at the sale price (earlier lines of this order included)
        select coalesce(sum(oi.quantity), 0), coalesce(sum(oi.quantity) filter (where ord.buyer_id = auth.uid()), 0)
          into used_total, used_mine
        from public.order_items oi join public.orders ord on ord.id = oi.order_id
        where oi.sale_id = s.id and ord.status not in ('cancelled', 'refunded');
        allowed := new.quantity;
        if s.max_per_buyer is not null then allowed := least(allowed, s.max_per_buyer - used_mine); end if;
        if s.max_units is not null then allowed := least(allowed, s.max_units - used_total); end if;
        if allowed < new.quantity then
          raise exception 'The sale price is only left for % piece(s) of this item. Please try again to see the updated price.', greatest(allowed, 0);
        end if;
        new.unit_price := round(list * (100 - s.percent_off)) / 100;
      end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists check_order_item_price on public.order_items;
-- Named to run before order_items_royalty_owner (triggers run in name order), so royalty uses the real price
create trigger check_order_item_price before insert on public.order_items
  for each row execute procedure public.check_order_item_price();

-- The order's total is always the sum of its lines
create or replace function public.sync_order_total()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.orders
  set total = (select coalesce(sum(unit_price * quantity), 0) from public.order_items where order_id = new.order_id)
  where id = new.order_id and status = 'pending';
  return null;
end;
$$;
drop trigger if exists sync_order_total on public.order_items;
create trigger sync_order_total after insert on public.order_items
  for each row execute procedure public.sync_order_total();

revoke all on function public.guard_new_order() from public, anon, authenticated;
revoke all on function public.check_order_item_price() from public, anon, authenticated;
revoke all on function public.sync_order_total() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
