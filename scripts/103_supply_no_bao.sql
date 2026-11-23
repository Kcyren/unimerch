-- 103: the Supply Office (main and branches) needs no BAO for anything. Run after 102. Safe to re-run.
-- Since scripts/88 and 91 its products already go live and are edited without BAO review. This removes
-- what was left:
--   • it deletes its own products itself, live ones too (no "Ask BAO" and no BAO confirmation);
--     a product with stock still can't be deleted (set the stock to 0 first);
--   • BAO can't pull out a Supply Office product;
--   • BAO isn't notified when a Supply Office product's stock changes or a product is deleted.
-- Org sellers are unchanged: their products still need BAO approval, deletion requests and notices.
-- "Needs BAO" is public.store_royalty_eligible(store) (scripts/44): true only for org sellers.

-- ── Delete a product ─────────────────────────────────────────────────────────
-- Org sellers: drafts and pending products only (the rest goes through BAO, as before).
-- Supply Office and branches: any of their products. Runs as the owner so a branch (which has no
-- "delete live products" rule) can do it too; who may do it is checked here.
create or replace function public.delete_store_product(p_product uuid, p_store uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  deleted_id uuid;
begin
  if auth.uid() is null or not public.store_access(p_store, 'products') then
    raise exception 'You do not have permission to delete this product.';
  end if;
  perform set_config('unimerch.store_product_delete', 'yes', true);
  delete from public.products
    where id = p_product and seller_id = p_store
      and (status in ('draft', 'pending') or not public.store_royalty_eligible(p_store))
    returning id into deleted_id;
  return deleted_id;
end;
$$;
revoke all on function public.delete_store_product(uuid, uuid) from public, anon;
grant execute on function public.delete_store_product(uuid, uuid) to authenticated;

-- ── Deletion notices to BAO: org sellers only ───────────────────────────────
create or replace function public.notify_product_deletion()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  bao uuid;
  store_name text;
  product_name text;
  v_store uuid;
  notice_title text;
begin
  if tg_op = 'UPDATE' then
    if new.delete_requested_at is null or old.delete_requested_at is not null then
      return new;
    end if;
    product_name := new.name;
    v_store := new.seller_id;
    notice_title := 'Product deletion requested';
  else
    if current_setting('unimerch.store_product_delete', true) is distinct from 'yes'
      or old.status not in ('draft', 'pending') or auth.uid() is null
      or not public.store_access(old.seller_id, 'products') then
      return old;
    end if;
    product_name := old.name;
    v_store := old.seller_id;
    notice_title := 'Product deleted by store';
  end if;
  -- The Supply Office doesn't report to BAO
  if not public.store_royalty_eligible(v_store) then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  select coalesce(nullif(trim(sp.org_name), ''), d.name, 'Unknown store')
    into store_name from public.seller_profiles sp
    left join public.dashboards d on d.store_id = sp.id where sp.id = v_store;
  for bao in select id from public.dashboards where module = 'bao' loop
    perform public.notify_dashboard(bao, 'approvals', 'product', notice_title,
      coalesce(store_name, 'Unknown store') || ': ' || product_name, '/bao/approvals');
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- ── "Live product updated" notices to BAO (stock changes…): org sellers only ─
create or replace function public.notify_bao_product_change(p_product uuid, p_what text)
returns void language plpgsql security definer set search_path = public as $$
declare st text; store uuid;
begin
  select status, seller_id into st, store from public.products where id = p_product;
  if not found or auth.uid() is null or not public.store_access(store, 'products') then
    raise exception 'You do not have permission to update this product.';
  end if;
  if st <> 'approved' or not public.store_royalty_eligible(store) then return; end if;
  perform public.notify_bao_about_product(p_product, 'Live product updated', left(coalesce(p_what, 'updated'), 200));
end;
$$;
revoke all on function public.notify_bao_product_change(uuid, text) from public, anon;
grant execute on function public.notify_bao_product_change(uuid, text) to authenticated;

-- ── BAO can't pull out (or decline) a Supply Office product ─────────────────
create or replace function public.guard_supply_product_status()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('pulled', 'rejected') and new.status is distinct from old.status
     and not public.store_royalty_eligible(new.seller_id) then
    raise exception 'Supply Office products aren''t reviewed by BAO, so they can''t be pulled out or declined.';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_supply_product_status on public.products;
create trigger guard_supply_product_status before update of status on public.products
  for each row execute function public.guard_supply_product_status();

-- ── Tidy what BAO left on Supply Office products ────────────────────────────
-- Pulled out or declined by BAO → back to Draft (hidden), for the Supply Office to publish or delete.
-- A deletion asked of BAO is dropped: the Supply Office can now delete it itself.
-- Anything still waiting for BAO review goes live (scripts/88 did this once already).
update public.products p
set status = case when p.status in ('pulled', 'rejected') then 'draft' when p.status = 'pending' then 'approved' else p.status end,
    delete_requested_at = null, delete_reason = null
where not public.store_royalty_eligible(p.seller_id)
  and (p.status in ('pulled', 'rejected', 'pending') or p.delete_requested_at is not null);

select 'scripts/103 done: the Supply Office deletes its own products; BAO can''t pull them out and isn''t notified' as result;
