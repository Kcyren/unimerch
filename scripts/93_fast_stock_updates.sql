-- ============================================================
-- UniMerch — keep checkout fast under a rush
-- Run in Supabase SQL Editor AFTER 92_special_sizes.sql. Paste the WHOLE file. Safe to re-run.
--
-- Found by the load test: since scripts/88 and 91, every stock change (each checkout takes stock)
-- also ran the "does BAO review this product?" look-ups, about six extra queries, while the product
-- is locked for that checkout. In a rush every buyer waited behind them (100 buyers: ~1 s → ~5 s).
-- The rules are the same; the cheap question comes first now: did a detail BAO reviews actually
-- change? A stock or price change doesn't, so it passes straight through.
-- ============================================================

-- Live products: only a campus organization product's reviewed details need an edit request
create or replace function public.guard_live_product_edit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status <> 'approved' or new.status <> 'approved' then return new; end if;
  -- Nothing BAO reviews changed (stock, price, photos…): done, no look-ups
  if new.name is not distinct from old.name and new.description is not distinct from old.description
     and new.category is not distinct from old.category and new.badge is not distinct from old.badge
     and new.is_restricted is not distinct from old.is_restricted and new.allowed_roles is not distinct from old.allowed_roles
     and new.has_logo is not distinct from old.has_logo and new.supply_office_collab is not distinct from old.supply_office_collab
     and new.sku is not distinct from old.sku and new.tags is not distinct from old.tags
     and new.sell_until is not distinct from old.sell_until and new.payment_modes is not distinct from old.payment_modes then
    return new;
  end if;
  if current_setting('unimerch.apply_change', true) = 'yes'
     or (old.badge = 'Interest Check' and new.badge = 'Interest Check')
     or public.module_access('bao') or public.module_access('supply_office')
     or (not public.product_needs_bao_review(old.has_logo, old.supply_office_collab, old.seller_id)
         and not public.product_needs_bao_review(new.has_logo, new.supply_office_collab, new.seller_id)) then
    return new;
  end if;
  raise exception 'This product is live. Send an edit request with a reason; BAO applies it once approved.';
end;
$$;

-- Live products' sizes: a stock, price or photo change passes straight through; adding, removing or
-- renaming a size of a campus organization product needs an edit request
create or replace function public.guard_live_variant_edit()
returns trigger language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if tg_op = 'UPDATE' and new.name is not distinct from old.name and new.size is not distinct from old.size
     and new.color is not distinct from old.color and new.options is not distinct from old.options
     and new.sku is not distinct from old.sku then
    return new;
  end if;
  if current_setting('unimerch.apply_change', true) = 'yes' then return coalesce(new, old); end if;
  select status, has_logo, supply_office_collab, seller_id into p from public.products where id = coalesce(new.product_id, old.product_id);
  if p.status is distinct from 'approved'
     or public.module_access('bao') or public.module_access('supply_office')
     or not public.product_needs_bao_review(p.has_logo, p.supply_office_collab, p.seller_id) then
    return coalesce(new, old);
  end if;
  raise exception 'This product is live. Adding, removing or renaming its variants needs an edit request approved by BAO.';
end;
$$;
