-- ============================================================
-- 60 · Fix: deleting a product (or asking BAO to delete a live one) failed
--   The BAO notice function (scripts/43) had a variable named store_id, the same as the
--   dashboards.store_id column it reads, so the database stopped with
--   'column reference "store_id" is ambiguous'. Deleting drafts / pending products and
--   requesting deletion of live products both failed. This renames the variable.
--   Safe to run more than once.
-- ============================================================
begin;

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

notify pgrst, 'reload schema';
commit;
