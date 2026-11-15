-- Run after scripts 38-44. Does not modify historical orders or royalty records.
begin;

create table if not exists public.product_interests (
  product_id uuid not null references public.products(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (product_id, user_id)
);
alter table public.product_interests enable row level security;

drop policy if exists "buyers read own interest" on public.product_interests;
create policy "buyers read own interest" on public.product_interests for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "buyers add own interest" on public.product_interests;
create policy "buyers add own interest" on public.product_interests for insert to authenticated
  with check (user_id = auth.uid() and exists (
    select 1 from public.products p where p.id = product_id and p.status = 'approved'
      and p.badge = 'Interest Check' and (p.sell_until is null or p.sell_until > now())
  ));
drop policy if exists "buyers remove own interest" on public.product_interests;
create policy "buyers remove own interest" on public.product_interests for delete to authenticated
  using (user_id = auth.uid());
grant select, insert, delete on public.product_interests to authenticated;

create or replace function public.store_product_demand(p_store uuid, p_products uuid[])
returns table(product_id uuid, interested bigint, preorder_units bigint, preorder_buyers bigint)
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.store_access(p_store, 'products') then
    raise exception 'You do not have permission to view this store''s product demand.';
  end if;
  return query
    select p.id,
      (select count(*) from public.product_interests i where i.product_id = p.id),
      (select coalesce(sum(oi.quantity), 0)::bigint from public.order_items oi
       join public.orders o on o.id = oi.order_id
       where oi.product_id = p.id and oi.seller_id = p_store and o.is_preorder
         and o.status in ('partially_paid', 'paid', 'ready_for_pickup', 'completed')
         and coalesce(o.amount_paid, 0) > 0),
      (select count(distinct o.buyer_id) from public.order_items oi
       join public.orders o on o.id = oi.order_id
       where oi.product_id = p.id and oi.seller_id = p_store and o.is_preorder
         and o.status in ('partially_paid', 'paid', 'ready_for_pickup', 'completed')
         and coalesce(o.amount_paid, 0) > 0)
    from public.products p where p.seller_id = p_store and p.id = any(p_products);
end;
$$;
revoke all on function public.store_product_demand(uuid, uuid[]) from public, anon;
grant execute on function public.store_product_demand(uuid, uuid[]) to authenticated;

create or replace function public.prevent_stocked_product_deletion()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.stock > 0 or exists (select 1 from public.product_variants v where v.product_id = old.id and v.stock > 0) then
    raise exception 'This product still has stock. Set its stock and all variant stock to zero before deleting it.';
  end if;
  return old;
end;
$$;
drop trigger if exists prevent_stocked_product_deletion on public.products;
create trigger prevent_stocked_product_deletion before delete on public.products
  for each row execute function public.prevent_stocked_product_deletion();

create or replace function public.check_order_item_availability()
returns trigger language plpgsql security definer set search_path = public as $$
declare p public.products%rowtype;
begin
  if new.product_id is null then
    raise exception 'This product is no longer available.';
  end if;
  select * into p from public.products where id = new.product_id for share;
  if not found or p.status <> 'approved' or p.badge in ('Interest Check', 'Sold Out')
     or (p.sell_until is not null and p.sell_until <= now()) then
    raise exception 'This product is no longer available for purchase.';
  end if;
  return new;
end;
$$;
drop trigger if exists check_order_item_availability on public.order_items;
create trigger check_order_item_availability before insert on public.order_items
  for each row execute function public.check_order_item_availability();

create or replace function public.discard_empty_pending_order(p_order uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.orders o where o.id = p_order and o.buyer_id = auth.uid()
    and o.status = 'pending' and not exists (select 1 from public.order_items i where i.order_id = o.id);
  if not found then raise exception 'Could not remove the incomplete order.'; end if;
end;
$$;
revoke all on function public.discard_empty_pending_order(uuid) from public, anon;
grant execute on function public.discard_empty_pending_order(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
