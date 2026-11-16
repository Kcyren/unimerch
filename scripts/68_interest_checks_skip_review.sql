-- ============================================================
-- UniMerch — Interest checks don't need BAO review.
-- Run in Supabase SQL Editor AFTER 67. Paste the WHOLE file. Safe to re-run.
--   • An interest check sells nothing (no price, stock or checkout): it goes live as soon as the
--     shop publishes it, and the shop edits it freely.
--   • Turning it into Available / Pre-Order sends it to BAO for review, like any product for sale.
--   • Only BAO / the Supply Office can make a product for sale live (shops can't approve their own).
-- ============================================================

-- Live products' reviewed details change only through an approved edit request,
-- except an interest check that stays an interest check
create or replace function public.guard_live_product_edit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status <> 'approved' or new.status <> 'approved'
     or public.module_access('bao') or public.module_access('supply_office')
     or current_setting('unimerch.apply_change', true) = 'yes'
     or (old.badge = 'Interest Check' and new.badge = 'Interest Check') then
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

-- A shop may publish an interest check straight away, but a product for sale goes live only through BAO
create or replace function public.guard_product_self_approval()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.module_access('bao') or public.module_access('supply_office')
     or current_setting('unimerch.apply_change', true) = 'yes' then
    return new;
  end if;
  if new.status = 'approved' and new.badge is distinct from 'Interest Check'
     and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    raise exception 'Only BAO can approve a product for sale.';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_product_self_approval on public.products;
create trigger guard_product_self_approval before insert or update of status, badge on public.products
  for each row execute function public.guard_product_self_approval();

-- Interest checks already waiting for BAO go live now
update public.products set status = 'approved', bao_comment = null
  where status = 'pending' and badge = 'Interest Check';
