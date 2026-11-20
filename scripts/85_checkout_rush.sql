-- ============================================================
-- UniMerch — checkout under a rush (many buyers ordering the same item at the same moment)
-- Run in Supabase SQL Editor AFTER 84_buyer_store_tools.sql. Paste the WHOLE file. Safe to re-run.
--
-- Found by the load test (tests/load/loadtest.mjs):
--  * With 20+ buyers placing orders for the same product at once, most checkouts hung and timed out.
--    Each new order line first read the product with a SHARED lock ("still for sale?") and a later
--    check (the pre-order limit) then asked for an EXCLUSIVE lock on the same product. Every buyer
--    waited for every other buyer to let go: a jam the database could only break one at a time.
--  * Stock was only checked by the app before saving. Two buyers taking the last piece at the same
--    moment could both get it; the stock was just clamped to 0 (oversold).
-- Now each order line takes the product's lock once, first, so buyers queue for a few milliseconds
-- each, and the stock is checked in the database while that lock is held.
-- ============================================================

-- ── 1. Lock the product once, before every other check (triggers run in name order: "a_" is first) ──
create or replace function public.lock_product_for_checkout()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.product_id is null or public.splitting_order() then return new; end if;
  perform 1 from public.products where id = new.product_id for update;
  return new;
end;
$$;
drop trigger if exists a_lock_product_for_checkout on public.order_items;
create trigger a_lock_product_for_checkout before insert on public.order_items
  for each row execute function public.lock_product_for_checkout();

-- ── 2. Take the stock only when there's enough (replaces 29_preorder_id_penalties.sql) ──
-- Pre-orders still take their stock at pick-up; a split pre-order line keeps the old behaviour.
create or replace function public.stock_out_on_sale()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  have integer;
  label text := new.product_name || coalesce(' (' || new.variant || ')', '');
begin
  if exists (select 1 from public.orders where id = new.order_id and not stock_taken) then
    return new;
  end if;
  if public.splitting_order() then
    if new.variant_id is not null then
      update public.product_variants set stock = greatest(stock - new.quantity, 0), updated_at = now() where id = new.variant_id;
    elsif new.product_id is not null then
      update public.products set stock = greatest(stock - new.quantity, 0), updated_at = now() where id = new.product_id;
    end if;
    return new;
  end if;

  if new.variant_id is not null then
    -- the variant sync trigger then updates the product's total stock
    update public.product_variants set stock = stock - new.quantity, updated_at = now()
    where id = new.variant_id and stock >= new.quantity;
    if not found then
      have := coalesce((select stock from public.product_variants where id = new.variant_id), 0);
      raise exception '%', case when have <= 0 then label || ' just sold out.'
        else 'Only ' || have || ' left of ' || label || '. Lower the quantity and try again.' end;
    end if;
  elsif new.product_id is not null then
    update public.products set stock = stock - new.quantity, updated_at = now()
    where id = new.product_id and stock >= new.quantity;
    if not found then
      have := coalesce((select stock from public.products where id = new.product_id), 0);
      raise exception '%', case when have <= 0 then label || ' just sold out.'
        else 'Only ' || have || ' left of ' || label || '. Lower the quantity and try again.' end;
    end if;
  end if;

  if new.product_id is not null and exists (select 1 from public.seller_profiles where id = new.seller_id) then
    insert into public.inventory_movements (store_id, product_id, variant_id, product_name, change, reason, order_id, created_by)
    values (new.seller_id, new.product_id, new.variant_id, label, -new.quantity, 'sale', new.order_id, auth.uid());
  end if;
  return new;
end;
$$;
