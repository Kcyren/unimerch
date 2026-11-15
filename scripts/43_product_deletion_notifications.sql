-- Run after scripts/42_product_delete_requests.sql. Safe to re-run.
-- Notify BAO when a store requests deletion or immediately deletes a draft/pending product.
create or replace function public.notify_product_deletion()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  bao uuid;
  store_name text;
  product_name text;
  store_id uuid;
  notice_title text;
begin
  if tg_op = 'UPDATE' then
    if new.delete_requested_at is null or old.delete_requested_at is not null then
      return new;
    end if;
    product_name := new.name;
    store_id := new.seller_id;
    notice_title := 'Product deletion requested';
  else
    if current_setting('unimerch.store_product_delete', true) is distinct from 'yes'
      or old.status not in ('draft', 'pending') or auth.uid() is null
      or not public.store_access(old.seller_id, 'products') then
      return old;
    end if;
    product_name := old.name;
    store_id := old.seller_id;
    notice_title := 'Product deleted by store';
  end if;

  select coalesce(nullif(trim(sp.org_name), ''), d.name, 'Unknown store')
    into store_name
    from public.seller_profiles sp
    left join public.dashboards d on d.store_id = sp.id
    where sp.id = store_id;

  for bao in select id from public.dashboards where module = 'bao' loop
    perform public.notify_dashboard(bao, 'approvals', 'product', notice_title,
      coalesce(store_name, 'Unknown store') || ': ' || product_name, '/bao/approvals');
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists notify_product_deletion_request on public.products;
create trigger notify_product_deletion_request after update of delete_requested_at on public.products
  for each row execute procedure public.notify_product_deletion();
drop trigger if exists notify_product_deleted_by_store on public.products;
create trigger notify_product_deleted_by_store after delete on public.products
  for each row execute procedure public.notify_product_deletion();

create or replace function public.delete_store_product(p_product uuid, p_store uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  deleted_id uuid;
begin
  if auth.uid() is null or not public.store_access(p_store, 'products') then
    raise exception 'You do not have permission to delete this product.';
  end if;
  perform set_config('unimerch.store_product_delete', 'yes', true);
  delete from public.products
    where id = p_product and seller_id = p_store and status in ('draft', 'pending')
    returning id into deleted_id;
  return deleted_id;
end;
$$;

notify pgrst, 'reload schema';
