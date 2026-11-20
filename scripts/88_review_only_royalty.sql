-- ============================================================
-- UniMerch — BAO reviews only products that carry royalty
-- Run in Supabase SQL Editor AFTER 87_upload_policies.sql. Paste the WHOLE file. Safe to re-run.
--
-- BAO's review protects the university logo and its royalty. So only a campus organization's
-- product with the official logo (royalty applies) waits for BAO before it is posted, and its
-- reviewed details change only through an edit request, as before.
-- Everything else goes live as soon as the store posts it and is edited directly:
--   • Supply Office and branch products,
--   • organization products without the logo,
--   • Supply Office collaborations (no royalty on their sales),
--   • stores the Verification Admin classified as not an organization.
-- Products of these kinds that are waiting for BAO now go live.
-- ============================================================

-- Same rule as the royalty itself (scripts/44 products_royalty_fields)
create or replace function public.product_needs_bao_review(p_has_logo boolean, p_collab boolean, p_store uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_has_logo, false) and not coalesce(p_collab, false) and public.store_royalty_eligible(p_store);
$$;
grant execute on function public.product_needs_bao_review(boolean, boolean, uuid) to authenticated;

-- A product that needs no review is posted straight away (submitting it makes it live)
create or replace function public.skip_review_without_royalty()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Only products a store saves (database jobs and the service role keep the status they were given)
  if coalesce(auth.role(), '') = 'authenticated' and new.status = 'pending'
     and not public.product_needs_bao_review(new.has_logo, new.supply_office_collab, new.seller_id) then
    new.status := 'approved';
    new.bao_comment := null;
  end if;
  return new;
end;
$$;
drop trigger if exists skip_review_without_royalty on public.products;
create trigger skip_review_without_royalty before insert or update of status on public.products
  for each row execute function public.skip_review_without_royalty();

-- Only BAO approves a royalty product; others may be made live by the store (replaces scripts/68)
create or replace function public.guard_product_self_approval()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.module_access('bao') or public.module_access('supply_office')
     or current_setting('unimerch.apply_change', true) = 'yes'
     or not public.product_needs_bao_review(new.has_logo, new.supply_office_collab, new.seller_id) then
    return new;
  end if;
  if new.status = 'approved' and new.badge is distinct from 'Interest Check'
     and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    raise exception 'Only BAO can approve a product for sale.';
  end if;
  return new;
end;
$$;

-- Live products: only a royalty product's reviewed details need an edit request (replaces scripts/68)
create or replace function public.guard_live_product_edit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status <> 'approved' or new.status <> 'approved'
     or public.module_access('bao') or public.module_access('supply_office')
     or current_setting('unimerch.apply_change', true) = 'yes'
     or (old.badge = 'Interest Check' and new.badge = 'Interest Check')
     or (not public.product_needs_bao_review(old.has_logo, old.supply_office_collab, old.seller_id)
         and not public.product_needs_bao_review(new.has_logo, new.supply_office_collab, new.seller_id)) then
    return new;
  end if;
  if new.name is distinct from old.name or new.description is distinct from old.description
     or new.category is distinct from old.category or new.badge is distinct from old.badge
     or new.is_restricted is distinct from old.is_restricted or new.allowed_roles is distinct from old.allowed_roles
     or new.has_logo is distinct from old.has_logo or new.supply_office_collab is distinct from old.supply_office_collab
     or new.sku is distinct from old.sku or new.tags is distinct from old.tags
     or new.sell_until is distinct from old.sell_until or new.payment_modes is distinct from old.payment_modes then
    raise exception 'This product is live. Send an edit request with a reason; BAO applies it once approved.';
  end if;
  return new;
end;
$$;

-- Live products' sizes: only a royalty product needs an edit request to add, remove or rename (replaces scripts/47)
create or replace function public.guard_live_variant_edit()
returns trigger language plpgsql security definer set search_path = public as $$
declare p record;
begin
  select status, has_logo, supply_office_collab, seller_id into p from public.products where id = coalesce(new.product_id, old.product_id);
  if p.status is distinct from 'approved'
     or public.module_access('bao') or public.module_access('supply_office')
     or current_setting('unimerch.apply_change', true) = 'yes'
     or not public.product_needs_bao_review(p.has_logo, p.supply_office_collab, p.seller_id) then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.name is not distinct from old.name and new.size is not distinct from old.size
     and new.color is not distinct from old.color and new.options is not distinct from old.options
     and new.sku is not distinct from old.sku then
    return new;
  end if;
  raise exception 'This product is live. Adding, removing or renaming its variants needs an edit request approved by BAO.';
end;
$$;

-- Waiting products that don't need BAO go live now
update public.products set status = 'approved', bao_comment = null
where status = 'pending' and not public.product_needs_bao_review(has_logo, supply_office_collab, seller_id);
