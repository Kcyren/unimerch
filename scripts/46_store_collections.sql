-- Run after scripts 38-45. Safe to re-run.
-- Seller-defined store categories ("collections"): a store names its own categories and picks
-- which of its products belong in each. Buyers filter the storefront by them.
begin;

create table if not exists public.store_collections (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.seller_profiles(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  position int not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists store_collections_store_name on public.store_collections (store_id, lower(btrim(name)));
create index if not exists store_collections_store on public.store_collections (store_id, position);

create table if not exists public.store_collection_items (
  collection_id uuid not null references public.store_collections(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  position int not null default 0,
  created_at timestamptz not null default now(),
  primary key (collection_id, product_id)
);
create index if not exists store_collection_items_product on public.store_collection_items (product_id);

-- A category only holds its own store's products
create or replace function public.check_collection_item_store()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (
    select 1 from public.store_collections c join public.products p on p.seller_id = c.store_id
    where c.id = new.collection_id and p.id = new.product_id
  ) then
    raise exception 'That product is not in this store.';
  end if;
  return new;
end;
$$;
drop trigger if exists check_collection_item_store on public.store_collection_items;
create trigger check_collection_item_store before insert or update on public.store_collection_items
  for each row execute function public.check_collection_item_store();

alter table public.store_collections enable row level security;
alter table public.store_collection_items enable row level security;

drop policy if exists "anyone reads store collections" on public.store_collections;
create policy "anyone reads store collections" on public.store_collections for select using (true);
drop policy if exists "store members manage collections" on public.store_collections;
create policy "store members manage collections" on public.store_collections for all to authenticated
  using (public.store_access(store_id, 'products')) with check (public.store_access(store_id, 'products'));

drop policy if exists "anyone reads store collection items" on public.store_collection_items;
create policy "anyone reads store collection items" on public.store_collection_items for select using (true);
drop policy if exists "store members manage collection items" on public.store_collection_items;
create policy "store members manage collection items" on public.store_collection_items for all to authenticated
  using (exists (select 1 from public.store_collections c where c.id = collection_id and public.store_access(c.store_id, 'products')))
  with check (exists (select 1 from public.store_collections c where c.id = collection_id and public.store_access(c.store_id, 'products')));

grant select on public.store_collections, public.store_collection_items to anon, authenticated;
grant insert, update, delete on public.store_collections, public.store_collection_items to authenticated;

notify pgrst, 'reload schema';
commit;
