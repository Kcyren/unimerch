-- ============================================================
-- 53 · Store sales / discounts (e.g. "Anniversary Sale −20%")
--   • store_sales           — a shop's sale: % off, start and end, and OPTIONAL rules for who can get
--                             it (buyer types, campuses, colleges) and how much (per buyer, total pieces)
--   • store_sale_products   — the products in a sale (in-stock items, pre-orders, or both)
--   • order_items.sale_id   — which sale discounted a line (limits and reports)
--   • sale_units_used()     — pieces already sold at the sale price (total, and for the caller)
--   • announce_store_sale() — tells BAO about a new or changed sale (no approval needed)
--   • end_store_sale()      — the shop or BAO ends a sale early; BAO ending it notifies the shop
--   Prices are decided on the server at checkout (app/marketplace/checkout/actions.ts).
--   Safe to run more than once.
-- ============================================================
begin;

create table if not exists public.store_sales (
  id             uuid primary key default gen_random_uuid(),
  store_id       uuid not null references public.seller_profiles(id) on delete cascade,
  name           text not null check (length(trim(name)) between 2 and 60),
  percent_off    integer not null check (percent_off between 1 and 90),
  starts_at      timestamptz not null,
  ends_at        timestamptz not null,
  -- Empty = everyone. 'student' / 'faculty' / 'staff' mean VERIFIED members; 'guest' = everyone else
  buyer_types    text[] not null default '{}' check (buyer_types <@ array['student', 'faculty', 'staff', 'guest']::text[]),
  campuses       text[] not null default '{}',
  colleges       text[] not null default '{}',
  max_per_buyer  integer check (max_per_buyer is null or max_per_buyer >= 1),
  max_units      integer check (max_units is null or max_units >= 1),
  created_by     uuid references auth.users(id) on delete set null,
  ended_early_at timestamptz,
  ended_early_by uuid references auth.users(id) on delete set null,
  ended_reason   text check (ended_reason is null or length(ended_reason) <= 200),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (ends_at > starts_at),
  check (ends_at <= starts_at + interval '60 days')
);
create index if not exists store_sales_store_idx on public.store_sales(store_id, ends_at desc);
create index if not exists store_sales_running_idx on public.store_sales(starts_at, ends_at) where ended_early_at is null;

create table if not exists public.store_sale_products (
  sale_id    uuid not null references public.store_sales(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  primary key (sale_id, product_id)
);
create index if not exists store_sale_products_product_idx on public.store_sale_products(product_id);

alter table public.order_items add column if not exists sale_id uuid references public.store_sales(id) on delete set null;
create index if not exists order_items_sale_idx on public.order_items(sale_id) where sale_id is not null;

-- ── Rules ─────────────────────────────────────────────────────────────────
-- A product belongs to the sale's own shop, and is in at most one sale at any moment
create or replace function public.check_sale_product()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  s public.store_sales;
  clash text;
begin
  select * into s from public.store_sales where id = new.sale_id;
  if not exists (select 1 from public.products where id = new.product_id and seller_id = s.store_id) then
    raise exception 'That product isn''t from this shop.';
  end if;
  select o.name into clash
  from public.store_sale_products sp join public.store_sales o on o.id = sp.sale_id
  where sp.product_id = new.product_id and o.id <> s.id and o.ended_early_at is null
    and o.starts_at < s.ends_at and s.starts_at < o.ends_at
  limit 1;
  if clash is not null then
    raise exception 'A product is already in the sale "%" at that time.', clash;
  end if;
  return new;
end;
$$;
drop trigger if exists check_sale_product on public.store_sale_products;
create trigger check_sale_product before insert or update on public.store_sale_products
  for each row execute procedure public.check_sale_product();

-- A started sale keeps its %, so what buyers saw stays true; changed dates must not overlap another sale
create or replace function public.guard_store_sale()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  clash text;
begin
  if new.store_id is distinct from old.store_id then raise exception 'A sale can''t move to another shop.'; end if;
  if old.starts_at <= now() and new.percent_off is distinct from old.percent_off then
    raise exception 'The discount of a sale that has started can''t change. End it and start a new sale.';
  end if;
  if old.ended_early_at is not null and new.ended_early_at is null then raise exception 'An ended sale can''t restart. Start a new sale.'; end if;
  if new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at then
    select o.name into clash
    from public.store_sale_products mine
    join public.store_sale_products sp on sp.product_id = mine.product_id and sp.sale_id <> new.id
    join public.store_sales o on o.id = sp.sale_id
    where mine.sale_id = new.id and o.ended_early_at is null and o.starts_at < new.ends_at and new.starts_at < o.ends_at
    limit 1;
    if clash is not null then raise exception 'These dates overlap the sale "%" on the same products.', clash; end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists guard_store_sale on public.store_sales;
create trigger guard_store_sale before update on public.store_sales
  for each row execute procedure public.guard_store_sale();

-- ── Access ────────────────────────────────────────────────────────────────
alter table public.store_sales enable row level security;
alter table public.store_sale_products enable row level security;

drop policy if exists "sales are public" on public.store_sales;
create policy "sales are public" on public.store_sales for select using (true);
drop policy if exists "shops add sales" on public.store_sales;
create policy "shops add sales" on public.store_sales for insert with check (public.store_access(store_id, 'products'));
drop policy if exists "shops edit sales" on public.store_sales;
create policy "shops edit sales" on public.store_sales for update
  using (public.store_access(store_id, 'products')) with check (public.store_access(store_id, 'products'));
-- A sale can be deleted until something is sold at its price (e.g. not started yet, or a sale whose
-- products couldn't be added). After that it's ended instead, so its history stays.
create or replace function public.sale_has_orders(p_sale uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.order_items where sale_id = p_sale);
$$;
revoke all on function public.sale_has_orders(uuid) from public, anon;
grant execute on function public.sale_has_orders(uuid) to authenticated;
drop policy if exists "shops delete scheduled sales" on public.store_sales;
drop policy if exists "shops delete unused sales" on public.store_sales;
create policy "shops delete unused sales" on public.store_sales for delete
  using (public.store_access(store_id, 'products') and not public.sale_has_orders(id));

drop policy if exists "sale products are public" on public.store_sale_products;
create policy "sale products are public" on public.store_sale_products for select using (true);
drop policy if exists "shops manage sale products" on public.store_sale_products;
create policy "shops manage sale products" on public.store_sale_products for all
  using (exists (select 1 from public.store_sales s where s.id = sale_id and public.store_access(s.store_id, 'products')))
  with check (exists (select 1 from public.store_sales s where s.id = sale_id and public.store_access(s.store_id, 'products')));

-- ── Limits ────────────────────────────────────────────────────────────────
-- Pieces sold at the sale price: in total, and by the signed-in buyer (orders not cancelled)
create or replace function public.sale_units_used(p_sale uuid)
returns table (total integer, mine integer)
language sql stable security definer set search_path = public as $$
  select coalesce(sum(oi.quantity), 0)::int,
         coalesce(sum(oi.quantity) filter (where o.buyer_id = auth.uid()), 0)::int
  from public.order_items oi join public.orders o on o.id = oi.order_id
  where oi.sale_id = p_sale and o.status not in ('cancelled', 'refunded');
$$;
revoke all on function public.sale_units_used(uuid) from public;
grant execute on function public.sale_units_used(uuid) to anon, authenticated;

-- ── BAO is told about sales (no approval) ─────────────────────────────────
create or replace function public.announce_store_sale(p_sale uuid, p_changed boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare
  s public.store_sales;
  shop text;
  n integer;
  bao uuid;
begin
  select * into s from public.store_sales where id = p_sale;
  if not found then raise exception 'Sale not found.'; end if;
  if not public.store_access(s.store_id, 'products') then raise exception 'Not allowed.'; end if;
  select coalesce(nullif(trim(org_name), ''), 'A shop') into shop from public.seller_profiles where id = s.store_id;
  select count(*) into n from public.store_sale_products where sale_id = s.id;
  for bao in select id from public.dashboards where module = 'bao' loop
    perform public.notify_dashboard(bao, 'marketplace', 'product',
      shop || case when p_changed then ' changed a sale: ' else ' started a sale: ' end || s.name || ' −' || s.percent_off || '%',
      n || ' product' || case when n = 1 then '' else 's' end || ', '
        || to_char(s.starts_at at time zone 'Asia/Manila', 'Mon DD') || ' – ' || to_char(s.ends_at at time zone 'Asia/Manila', 'Mon DD')
        || case when cardinality(s.buyer_types) > 0 then ' · for ' || array_to_string(s.buyer_types, ', ') else '' end,
      '/bao/marketplace');
  end loop;
end;
$$;
revoke all on function public.announce_store_sale(uuid, boolean) from public, anon;
grant execute on function public.announce_store_sale(uuid, boolean) to authenticated;

-- The shop, or BAO, ends a sale now. BAO ending it notifies the shop with the reason.
create or replace function public.end_store_sale(p_sale uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  s public.store_sales;
  by_bao boolean;
  dash record;
begin
  select * into s from public.store_sales where id = p_sale for update;
  if not found then raise exception 'Sale not found.'; end if;
  by_bao := not public.store_access(s.store_id, 'products');
  if by_bao and not public.module_access('bao', 'marketplace') then raise exception 'Not allowed.'; end if;
  if s.ended_early_at is not null or s.ends_at <= now() then return; end if;
  update public.store_sales
  set ended_early_at = now(), ended_early_by = auth.uid(), ended_reason = nullif(left(trim(coalesce(p_reason, '')), 200), '')
  where id = p_sale;
  if by_bao then
    select * into dash from public.store_dashboard_path(s.store_id);
    if dash.dashboard_id is not null then
      perform public.notify_dashboard(dash.dashboard_id, 'products', 'product',
        'BAO ended your sale: ' || s.name,
        coalesce('Reason: ' || nullif(trim(p_reason), ''), 'Prices are back to normal.'), dash.base || '/sales');
    end if;
  end if;
end;
$$;
revoke all on function public.end_store_sale(uuid, text) from public, anon;
grant execute on function public.end_store_sale(uuid, text) to authenticated;

notify pgrst, 'reload schema';
commit;
