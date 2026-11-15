-- ============================================================
-- UniMerch — full setup for a NEW, empty Supabase project · PART 5 of 6
-- Contains: 41_royalty_rate_new_sales_only.sql, 51_banner_image_position.sql, 44_organization_royalty.sql, 45_product_availability_interest.sql, 46_store_collections.sql, 47_product_change_requests.sql, 48_preorder_reminders_limits.sql, 49_verification_fix_items.sql, 50_saved_id_and_id_fixes.sql, 52_busy_times_notify.sql, 53_store_sales.sql, 54_sale_follower_alerts.sql, 55_max_per_buyer.sql, 56_more_nav_badges.sql
-- Run the parts IN ORDER (part 1, then 2, …). Each should end with "Success".
-- If a part shows an error, stop and send the error message. Don't skip ahead.
-- (Same content as scripts/setup_all.sql, split so each paste is small enough for the SQL Editor.)
-- ============================================================

-- ############################################################
-- ## 41_royalty_rate_new_sales_only.sql
-- ############################################################

-- ============================================================
-- UniMerch — a new royalty rate only affects products still on sale.
-- Run in Supabase SQL Editor AFTER 40_sale_end_notifications.sql. Safe to re-run.
--
-- When BAO changes the rate:
--   • official-logo products (the stock still left to sell) move to the new rate, and so does every
--     order placed from then on;
--   • orders and sales that already exist (pending, paid, remitted or not) keep the rate and the
--     royalty amount they were placed with.
-- Before this script a rate change also rewrote every sale not yet remitted (scripts/32).
-- ============================================================

create or replace function public.apply_royalty_rate()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.global_royalty_percentage is distinct from old.global_royalty_percentage then
    update public.products set royalty_percentage = new.global_royalty_percentage
    where is_royalty_product and royalty_percentage is distinct from new.global_royalty_percentage;
  end if;
  return new;
end;
$$;
drop trigger if exists apply_royalty_rate on public.bao_settings;
create trigger apply_royalty_rate after update on public.bao_settings
  for each row execute procedure public.apply_royalty_rate();

-- Product deletion requests and BAO notifications (scripts/42 and 43).
alter table public.products add column if not exists delete_requested_at timestamptz;
alter table public.products add column if not exists delete_request_reason text;
create index if not exists products_delete_requested_idx on public.products (delete_requested_at) where delete_requested_at is not null;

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
    into store_name from public.seller_profiles sp
    left join public.dashboards d on d.store_id = sp.id where sp.id = store_id;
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


-- ############################################################
-- ## 51_banner_image_position.sql
-- ############################################################

-- ============================================================
-- 51 · Banner image placement
--   Sellers drag their banner photo inside the frame to choose which part buyers see.
--   Stored as a CSS object-position, e.g. '50% 30%' (x% y%). Safe to run more than once.
-- ============================================================
begin;

alter table public.store_banners add column if not exists image_position text not null default '50% 50%';

alter table public.store_banners drop constraint if exists store_banners_image_position_check;
alter table public.store_banners add constraint store_banners_image_position_check
  check (image_position ~ '^(100|[0-9]{1,2})(\.[0-9]{1,2})?% (100|[0-9]{1,2})(\.[0-9]{1,2})?%$');

notify pgrst, 'reload schema';
commit;


-- ############################################################
-- ## 44_organization_royalty.sql
-- ############################################################

-- Organization-only royalties. Run after scripts 31, 32 and 41-43.
-- Existing order and supply-order snapshots are never rewritten.
begin;

create table if not exists public.seller_royalty_classifications (
  store_id uuid primary key references public.seller_profiles(id) on delete cascade,
  is_organization boolean not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.seller_royalty_classifications enable row level security;
drop policy if exists "read seller royalty classification" on public.seller_royalty_classifications;
create policy "read seller royalty classification" on public.seller_royalty_classifications
  for select using (true);
grant select on public.seller_royalty_classifications to anon, authenticated;

-- Only BAO members with Settings permission may change the shared financial rate.
drop policy if exists "staff manage bao settings" on public.bao_settings;
drop policy if exists "bao manages royalty settings" on public.bao_settings;
create policy "bao manages royalty settings" on public.bao_settings
  for all using (public.module_access('bao', 'settings'))
  with check (public.module_access('bao', 'settings'));
do $$
begin
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.bao_settings'::regclass
      and conname = 'bao_settings_royalty_rate_range'
  ) then
    alter table public.bao_settings add constraint bao_settings_royalty_rate_range
      check (global_royalty_percentage between 0 and 100) not valid;
  end if;
end;
$$;

-- A missing classification preserves the former seller behavior until an admin classifies it.
create or replace function public.store_royalty_eligible(p_store uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.dashboards where store_id = p_store and module = 'seller')
    and not exists (select 1 from public.dashboards where store_id = p_store and module in ('supply_office', 'cashier'))
    and coalesce((select is_organization from public.seller_royalty_classifications where store_id = p_store), true);
$$;

create or replace function public.products_royalty_fields()
returns trigger language plpgsql security definer set search_path = public as $$
declare rate numeric;
begin
  new.is_royalty_product := coalesce(new.has_logo, false)
    and not coalesce(new.supply_office_collab, false)
    and public.store_royalty_eligible(new.seller_id);
  if new.is_royalty_product then
    select global_royalty_percentage into rate from public.bao_settings where id = 1;
    if not found or rate is null or rate < 0 or rate > 100 then
      raise exception 'The BAO royalty rate is missing or invalid. Contact BAO to correct the settings.';
    end if;
    new.royalty_percentage := rate;
    new.royalty_amount := round(coalesce(new.price, 0) * new.royalty_percentage / 100, 2);
    new.final_price := new.price - new.royalty_amount;
  else
    new.royalty_percentage := 0;
    new.royalty_amount := 0;
    new.final_price := new.price;
  end if;
  return new;
end;
$$;
drop trigger if exists products_royalty_fields on public.products;
create trigger products_royalty_fields
  before insert or update of seller_id, price, has_logo, royalty_percentage, is_royalty_product, supply_office_collab
  on public.products for each row execute procedure public.products_royalty_fields();

-- A rate change updates current listings only, never existing sale snapshots.
create or replace function public.apply_royalty_rate()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.global_royalty_percentage is distinct from old.global_royalty_percentage then
    update public.products set royalty_percentage = new.global_royalty_percentage
    where is_royalty_product and royalty_percentage is distinct from new.global_royalty_percentage;
  end if;
  return new;
end;
$$;
drop trigger if exists apply_royalty_rate on public.bao_settings;
create trigger apply_royalty_rate after update on public.bao_settings
  for each row execute procedure public.apply_royalty_rate();

create or replace function public.order_items_royalty_owner()
returns trigger language plpgsql security definer set search_path = public as $$
declare p record;
begin
  new.remittance_id := null;
  select seller_id, has_logo, supply_office_collab, royalty_percentage into p
  from public.products where id = new.product_id;
  if not found or p.seller_id is distinct from new.seller_id then
    raise exception 'The product and seller do not match.';
  end if;
  if coalesce(p.has_logo, false) and not coalesce(p.supply_office_collab, false)
     and public.store_royalty_eligible(p.seller_id) then
    new.royalty_percentage := coalesce(p.royalty_percentage, 0);
    new.royalty_amount := round(new.unit_price * new.royalty_percentage / 100, 2);
    new.royalty_store_id := p.seller_id;
  else
    new.royalty_percentage := null;
    new.royalty_amount := 0;
    new.royalty_store_id := null;
  end if;
  return new;
end;
$$;

-- Only new supply quotes are affected. Remittance updates do not touch these columns.
create or replace function public.supply_item_no_new_royalty()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.product_id is not null then
    select has_logo into new.uses_logo from public.products where id = new.product_id;
  end if;
  if tg_op = 'INSERT' or exists (
    select 1 from public.supply_requests where id = new.request_id and status = 'submitted'
  ) then
    new.royalty_percentage := null;
    new.royalty_amount := 0;
  end if;
  return new;
end;
$$;
drop trigger if exists supply_item_no_new_royalty on public.supply_request_items;
create trigger supply_item_no_new_royalty
  before insert or update of royalty_percentage, royalty_amount on public.supply_request_items
  for each row execute procedure public.supply_item_no_new_royalty();

create or replace function public.collab_inventory()
returns table (store_id uuid, store_name text, product_id uuid, product_name text, image_url text, product_status text,
               price numeric, logo boolean, product_stock integer, variant_id uuid, variant_name text, variant_price numeric, variant_stock integer)
language sql security definer set search_path = public stable as $$
  select p.seller_id, sp.org_name, p.id, p.name, p.image_url, p.status, p.price, p.has_logo, p.stock, v.id, v.name, v.price, v.stock
  from public.products p
  join public.seller_profiles sp on sp.id = p.seller_id
  left join public.product_variants v on v.product_id = p.id
  where p.supply_office_collab and p.status <> 'draft'
    and (public.module_access('supply_office', 'inventory') or public.module_access('supply_office', 'supply'))
  order by sp.org_name, p.name, v.position, v.name;
$$;
grant execute on function public.collab_inventory() to authenticated;

create or replace function public.supply_quote_no_new_royalty()
returns trigger language plpgsql set search_path = public as $$
begin
  new.royalty_percentage := null;
  return new;
end;
$$;
drop trigger if exists supply_quote_no_new_royalty on public.supply_requests;
create trigger supply_quote_no_new_royalty
  before insert or update of royalty_percentage on public.supply_requests
  for each row execute procedure public.supply_quote_no_new_royalty();

create or replace function public.notify_supply_request(p_request uuid, p_to text, p_title text, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.supply_requests;
  dash record;
  office uuid;
begin
  select * into r from public.supply_requests where id = p_request;
  if not found then return; end if;
  if coalesce(r.royalty_total, 0) = 0 and p_title in
    ('Supply request approved — please pay', 'Stock order from the Main Supply Office — please pay') then
    p_body := replace(p_body, ' including royalty.', '.');
  end if;
  if p_to = 'main' then
    select id into office from public.dashboards where module = 'supply_office' limit 1;
    if office is not null then
      perform public.notify_dashboard(office, 'supply', 'supply', p_title, p_body, '/supply-office/special-orders/' || r.id);
    end if;
  else
    select * into dash from public.store_dashboard_path(r.requester_store_id);
    if dash.dashboard_id is not null then
      perform public.notify_dashboard(dash.dashboard_id, 'supply', 'supply', p_title, p_body, dash.base || '/supply-requests/' || r.id);
    end if;
  end if;
end;
$$;
revoke all on function public.notify_supply_request(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.set_seller_royalty_classification(p_store uuid, p_is_organization boolean, p_campus text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.module_access('verification', 'organizations'), false) then
    raise exception 'Only an authorized Verification Admin can classify sellers.';
  end if;
  if p_is_organization is null or p_campus not in ('sorsogon_city_main', 'bulan', 'castilla', 'magallanes') or p_campus is null then
    raise exception 'Choose a seller type and a valid campus.';
  end if;
  if not exists (select 1 from public.dashboards where store_id = p_store and module = 'seller')
     or exists (select 1 from public.dashboards where store_id = p_store and module in ('cashier', 'supply_office')) then
    raise exception 'Select a seller dashboard, not a Supply Office or branch.';
  end if;
  update public.seller_profiles set department = case when campus is distinct from p_campus then null else department end,
    campus = p_campus where id = p_store;
  if not found then raise exception 'Store not found.'; end if;
  insert into public.seller_royalty_classifications(store_id, is_organization, updated_by)
  values (p_store, p_is_organization, auth.uid())
  on conflict (store_id) do update set is_organization = excluded.is_organization,
    updated_by = excluded.updated_by, updated_at = now();
  update public.products set price = price where seller_id = p_store;
end;
$$;
revoke all on function public.set_seller_royalty_classification(uuid, boolean, text) from public;
grant execute on function public.set_seller_royalty_classification(uuid, boolean, text) to authenticated;

-- Store, dashboard, classification and membership must be created atomically.
create or replace function public.create_classified_seller(
  p_name text, p_description text, p_category text, p_campus text, p_department text,
  p_main_admin uuid, p_is_organization boolean
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  store uuid;
  dashboard uuid;
begin
  if not coalesce(public.module_access('verification', 'organizations'), false) then
    raise exception 'Only an authorized Verification Admin can create sellers.';
  end if;
  if nullif(trim(p_name), '') is null or nullif(trim(p_category), '') is null or p_main_admin is null then
    raise exception 'Seller name, category and Main Admin are required.';
  end if;
  insert into public.seller_profiles(org_name, description, category, campus, department, created_by, status)
  values (trim(p_name), p_description, p_category, p_campus, p_department, auth.uid(), 'active') returning id into store;
  insert into public.dashboards(module, name, store_id, created_by)
  values ('seller', trim(p_name), store, auth.uid()) returning id into dashboard;
  perform public.set_seller_royalty_classification(store, p_is_organization, p_campus);
  insert into public.dashboard_members(dashboard_id, user_id, is_main, added_by)
  values (dashboard, p_main_admin, true, auth.uid());
  return store;
end;
$$;
revoke all on function public.create_classified_seller(text, text, text, text, text, uuid, boolean) from public;
grant execute on function public.create_classified_seller(text, text, text, text, text, uuid, boolean) to authenticated;

-- Refresh current listings only; past order and supply snapshots remain untouched.
update public.products set price = price
where supply_office_collab or not public.store_royalty_eligible(seller_id);

notify pgrst, 'reload schema';
commit;


-- ############################################################
-- ## 45_product_availability_interest.sql
-- ############################################################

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


-- ############################################################
-- ## 46_store_collections.sql
-- ############################################################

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


-- ############################################################
-- ## 47_product_change_requests.sql
-- ############################################################

-- Run after scripts/46_store_collections.sql. Safe to re-run.
-- LIVE product rules:
--   • Photos and price of a live product save directly; BAO is notified.
--   • Any other change is an EDIT REQUEST with a reason; it applies only when BAO approves it.
--   • Deleting a live product needs a reason (products.delete_reason) and BAO's confirmation.
--   • Stock on a live product changes only through Inventory (restocks are logged; BAO is notified).
begin;

alter table public.products add column if not exists delete_reason text;

create table if not exists public.product_change_requests (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  store_id uuid not null references public.seller_profiles(id) on delete cascade,
  requested_by uuid references auth.users(id) on delete set null,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  -- Only the changed product fields: { "name": "...", "category": "...", ... }
  changes jsonb not null default '{}'::jsonb,
  -- The full new variant list when variants change (id kept for existing ones), else null
  variants jsonb,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  bao_comment text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null
);
create unique index if not exists product_change_requests_one_pending on public.product_change_requests (product_id) where status = 'pending';
create index if not exists product_change_requests_status on public.product_change_requests (status, created_at);

alter table public.product_change_requests enable row level security;
drop policy if exists "stores read own change requests" on public.product_change_requests;
create policy "stores read own change requests" on public.product_change_requests for select to authenticated
  using (public.store_access(store_id, 'products') or public.module_access('bao'));
drop policy if exists "stores request changes" on public.product_change_requests;
create policy "stores request changes" on public.product_change_requests for insert to authenticated
  with check (
    public.store_access(store_id, 'products') and requested_by = auth.uid() and status = 'pending'
    and exists (select 1 from public.products p where p.id = product_id and p.seller_id = store_id and p.status = 'approved')
  );
drop policy if exists "stores cancel own pending requests" on public.product_change_requests;
create policy "stores cancel own pending requests" on public.product_change_requests for update to authenticated
  using (public.store_access(store_id, 'products') and status = 'pending')
  with check (public.store_access(store_id, 'products') and status = 'cancelled');
grant select, insert, update on public.product_change_requests to authenticated;

-- ── Notify BAO about a live product ────────────────────────────────────────
create or replace function public.notify_bao_about_product(p_product uuid, p_title text, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare
  bao uuid;
  store_name text;
  product_name text;
  store uuid;
begin
  select p.name, p.seller_id into product_name, store from public.products p where p.id = p_product;
  if not found then return; end if;
  select coalesce(nullif(trim(sp.org_name), ''), d.name, 'Unknown store') into store_name
    from public.seller_profiles sp left join public.dashboards d on d.store_id = sp.id where sp.id = store;
  for bao in select id from public.dashboards where module = 'bao' loop
    perform public.notify_dashboard(bao, 'approvals', 'product', p_title,
      coalesce(store_name, 'Unknown store') || ': ' || product_name || coalesce(' — ' || nullif(p_body, ''), ''), '/bao/approvals');
  end loop;
end;
$$;
revoke all on function public.notify_bao_about_product(uuid, text, text) from public, anon, authenticated;

-- Called by the store after it updates a live product's photos, price or stock
create or replace function public.notify_bao_product_change(p_product uuid, p_what text)
returns void language plpgsql security definer set search_path = public as $$
declare st text; store uuid;
begin
  select status, seller_id into st, store from public.products where id = p_product;
  if not found or auth.uid() is null or not public.store_access(store, 'products') then
    raise exception 'You do not have permission to update this product.';
  end if;
  if st <> 'approved' then return; end if;
  perform public.notify_bao_about_product(p_product, 'Live product updated', left(coalesce(p_what, 'updated'), 200));
end;
$$;
revoke all on function public.notify_bao_product_change(uuid, text) from public, anon;
grant execute on function public.notify_bao_product_change(uuid, text) to authenticated;

-- New edit request → BAO
create or replace function public.notify_product_change_request()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.notify_bao_about_product(new.product_id, 'Product edit requested', left(new.reason, 200));
  return new;
end;
$$;
drop trigger if exists notify_product_change_request on public.product_change_requests;
create trigger notify_product_change_request after insert on public.product_change_requests
  for each row execute function public.notify_product_change_request();

-- Deletion requests carry the reason in the BAO notice (replaces scripts/43's update branch body)
create or replace function public.notify_product_deletion()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  bao uuid;
  store_name text;
  product_name text;
  store_id uuid;
  notice_title text;
  notice_reason text;
begin
  if tg_op = 'UPDATE' then
    if new.delete_requested_at is null or old.delete_requested_at is not null then
      return new;
    end if;
    product_name := new.name;
    store_id := new.seller_id;
    notice_title := 'Product deletion requested';
    notice_reason := new.delete_reason;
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
      coalesce(store_name, 'Unknown store') || ': ' || product_name || coalesce(' — ' || nullif(notice_reason, ''), ''), '/bao/approvals');
  end loop;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- ── Guard: a live product's reviewed details change only through an approved edit request ──
create or replace function public.guard_live_product_edit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status <> 'approved' or new.status <> 'approved'
     or public.module_access('bao') or public.module_access('supply_office')
     or current_setting('unimerch.apply_change', true) = 'yes' then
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
drop trigger if exists guard_live_product_edit on public.products;
create trigger guard_live_product_edit before update on public.products
  for each row execute function public.guard_live_product_edit();

-- Live products' variants: price, photo and stock may change; adding, removing or renaming needs BAO
create or replace function public.guard_live_variant_edit()
returns trigger language plpgsql security definer set search_path = public as $$
declare st text;
begin
  select status into st from public.products where id = coalesce(new.product_id, old.product_id);
  if st is distinct from 'approved'
     or public.module_access('bao') or public.module_access('supply_office')
     or current_setting('unimerch.apply_change', true) = 'yes' then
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
drop trigger if exists guard_live_variant_edit on public.product_variants;
create trigger guard_live_variant_edit before insert or update or delete on public.product_variants
  for each row execute function public.guard_live_variant_edit();

-- ── BAO: approve / decline an edit request ────────────────────────────────
create or replace function public.approve_product_change(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.product_change_requests%rowtype;
  c jsonb;
  v jsonb;
  keep uuid[];
  pos int := 0;
  d record;
  pname text;
begin
  if auth.uid() is null or not public.module_access('bao', 'approvals') then
    raise exception 'Only BAO can approve product edits.';
  end if;
  select * into r from public.product_change_requests where id = p_request for update;
  if not found or r.status <> 'pending' then raise exception 'This edit request is no longer pending.'; end if;
  c := r.changes;
  perform set_config('unimerch.apply_change', 'yes', true);

  update public.products p set
    name = case when c ? 'name' then c->>'name' else p.name end,
    description = case when c ? 'description' then c->>'description' else p.description end,
    category = case when c ? 'category' then c->>'category' else p.category end,
    badge = case when c ? 'badge' then c->>'badge' else p.badge end,
    sku = case when c ? 'sku' then nullif(c->>'sku', '') else p.sku end,
    tags = case when c ? 'tags' then array(select jsonb_array_elements_text(c->'tags')) else p.tags end,
    sell_until = case when c ? 'sell_until' then (c->>'sell_until')::timestamptz else p.sell_until end,
    payment_modes = case when c ? 'payment_modes' then array(select jsonb_array_elements_text(c->'payment_modes')) else p.payment_modes end,
    is_restricted = case when c ? 'is_restricted' then (c->>'is_restricted')::boolean else p.is_restricted end,
    allowed_roles = case when c ? 'allowed_roles' then array(select jsonb_array_elements_text(c->'allowed_roles')) else p.allowed_roles end,
    has_logo = case when c ? 'has_logo' then (c->>'has_logo')::boolean else p.has_logo end,
    supply_office_collab = case when c ? 'supply_office_collab' then (c->>'supply_office_collab')::boolean else p.supply_office_collab end,
    updated_at = now()
  where p.id = r.product_id;

  if r.variants is not null then
    keep := array(select (x->>'id')::uuid from jsonb_array_elements(r.variants) x where coalesce(x->>'id', '') <> '');
    if exists (select 1 from public.product_variants where product_id = r.product_id and not (id = any(keep)) and stock > 0) then
      raise exception 'A variant being removed still has stock. Ask the store to set it to zero in Inventory first.';
    end if;
    delete from public.product_variants where product_id = r.product_id and not (id = any(keep));
    for v in select * from jsonb_array_elements(r.variants) loop
      if coalesce(v->>'id', '') <> '' and exists (select 1 from public.product_variants where id = (v->>'id')::uuid and product_id = r.product_id) then
        -- Stock is never changed here: it moves through Inventory
        update public.product_variants set
          name = v->>'name', size = nullif(v->>'size', ''), color = nullif(v->>'color', ''),
          price = (v->>'price')::numeric, sku = nullif(v->>'sku', ''), image_url = nullif(v->>'image_url', ''),
          options = coalesce(v->'options', '{}'::jsonb), position = pos, updated_at = now()
        where id = (v->>'id')::uuid;
      else
        insert into public.product_variants (product_id, name, size, color, price, stock, sku, image_url, options, position)
        values (r.product_id, v->>'name', nullif(v->>'size', ''), nullif(v->>'color', ''), (v->>'price')::numeric, 0,
          nullif(v->>'sku', ''), nullif(v->>'image_url', ''), coalesce(v->'options', '{}'::jsonb), pos);
      end if;
      pos := pos + 1;
    end loop;
  end if;

  update public.product_change_requests set status = 'approved', reviewed_at = now(), reviewed_by = auth.uid() where id = p_request;

  select name into pname from public.products where id = r.product_id;
  for d in select id, module from public.dashboards where store_id = r.store_id loop
    perform public.notify_dashboard(d.id, 'products', 'product', 'Edit approved', coalesce(pname, 'Your product') || ' was updated on the marketplace.', case d.module when 'supply_office' then '/supply-office/products' when 'cashier' then '/dashboards/switch?id=' || d.id || '&next=%2Fsupply-branch%2Fproducts' else '/dashboards/switch?id=' || d.id || '&next=%2Fseller%2Fproducts' end);
  end loop;
end;
$$;
revoke all on function public.approve_product_change(uuid) from public, anon;
grant execute on function public.approve_product_change(uuid) to authenticated;

create or replace function public.decline_product_change(p_request uuid, p_comment text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.product_change_requests%rowtype; d record; pname text;
begin
  if auth.uid() is null or not public.module_access('bao', 'approvals') then
    raise exception 'Only BAO can decline product edits.';
  end if;
  if coalesce(btrim(p_comment), '') = '' then raise exception 'Give the store a reason.'; end if;
  update public.product_change_requests set status = 'declined', bao_comment = btrim(p_comment), reviewed_at = now(), reviewed_by = auth.uid()
    where id = p_request and status = 'pending' returning * into r;
  if not found then raise exception 'This edit request is no longer pending.'; end if;
  select name into pname from public.products where id = r.product_id;
  for d in select id, module from public.dashboards where store_id = r.store_id loop
    perform public.notify_dashboard(d.id, 'products', 'product', 'Edit declined', coalesce(pname, 'Your product') || ': ' || btrim(p_comment), case d.module when 'supply_office' then '/supply-office/products' when 'cashier' then '/dashboards/switch?id=' || d.id || '&next=%2Fsupply-branch%2Fproducts' else '/dashboards/switch?id=' || d.id || '&next=%2Fseller%2Fproducts' end);
  end loop;
end;
$$;
revoke all on function public.decline_product_change(uuid, text) from public, anon;
grant execute on function public.decline_product_change(uuid, text) to authenticated;

notify pgrst, 'reload schema';
commit;


-- ############################################################
-- ## 48_preorder_reminders_limits.sql
-- ############################################################

-- Run after scripts/47_product_change_requests.sql. Safe to re-run.
-- Pre-orders:
--   • Pick-up reminders: buyers marked ready get one reminder when their pick-up period ends within a day.
--   • Pre-order limit: a Pre-Order product can stop taking pre-orders after N units (e.g. 200 shirts).
begin;

-- ── Pick-up reminders ──────────────────────────────────────────────────────
alter table public.orders add column if not exists pickup_reminded_at timestamptz;
create index if not exists orders_pickup_reminder on public.orders (pickup_deadline)
  where is_preorder and status = 'ready_for_pickup' and pickup_reminded_at is null;

-- Sends any due reminders. Runs when store pre-order pages or the buyer's Orders page open
-- (like notify_ended_sales); each order is reminded once.
create or replace function public.notify_pickup_reminders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  o record;
  sent integer := 0;
begin
  if auth.uid() is null then return 0; end if;
  for o in
    select id, buyer_id, pickup_date, pickup_deadline, total, coalesce(amount_paid, 0) as paid
    from public.orders
    where is_preorder and status = 'ready_for_pickup' and pickup_reminded_at is null
      and pickup_deadline is not null and pickup_deadline > now() and pickup_deadline <= now() + interval '1 day'
    for update skip locked
  loop
    update public.orders set pickup_reminded_at = now() where id = o.id;
    perform public.notify_user(o.buyer_id, 'order', 'Pick up your pre-order',
      'Order #' || upper(left(o.id::text, 8)) || ' is waiting for you until '
        || to_char(o.pickup_deadline at time zone 'Asia/Manila', 'Dy, Mon DD HH12:MI AM')
        || case when o.total > o.paid then '. Bring ₱' || to_char(o.total - o.paid, 'FM999,999,990.00') || ' for the balance.' else '.' end,
      '/marketplace/orders/' || o.id);
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;
revoke all on function public.notify_pickup_reminders() from public, anon;
grant execute on function public.notify_pickup_reminders() to authenticated;

-- ── Pre-order limit ────────────────────────────────────────────────────────
alter table public.products add column if not exists preorder_limit integer;
alter table public.products drop constraint if exists products_preorder_limit_positive;
alter table public.products add constraint products_preorder_limit_positive check (preorder_limit is null or preorder_limit > 0);

-- Units already pre-ordered (not cancelled / refunded), for "N slots left"
create or replace function public.preorder_taken(p_product uuid)
returns integer language sql security definer set search_path = public stable as $$
  select coalesce(sum(oi.quantity), 0)::integer
  from public.order_items oi join public.orders o on o.id = oi.order_id
  where oi.product_id = p_product and o.is_preorder and o.status not in ('cancelled', 'refunded');
$$;
grant execute on function public.preorder_taken(uuid) to anon, authenticated;

create or replace function public.check_preorder_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim integer;
  badge text;
  pname text;
  taken integer;
begin
  if new.product_id is null then return new; end if;
  -- Lock the product so two buyers can't take the last slot at the same time
  select p.preorder_limit, p.badge, p.name into lim, badge, pname from public.products p where p.id = new.product_id for update;
  if lim is null or badge is distinct from 'Pre-Order' then return new; end if;
  taken := public.preorder_taken(new.product_id);
  if taken + new.quantity > lim then
    if taken >= lim then
      raise exception 'Pre-orders for % are full.', pname;
    end if;
    raise exception 'Only % pre-order slot(s) left for %.', lim - taken, pname;
  end if;
  return new;
end;
$$;
drop trigger if exists check_preorder_limit on public.order_items;
create trigger check_preorder_limit before insert on public.order_items
  for each row execute function public.check_preorder_limit();

notify pgrst, 'reload schema';
commit;


-- ############################################################
-- ## 49_verification_fix_items.sql
-- ############################################################

-- Run after scripts/48_preorder_reminders_limits.sql. Safe to re-run.
--   • Verification: the reviewer marks WHAT needs fixing (School I.D., COR, details); the person
--     resends only that and keeps the rest. A resubmission links to the request it replaces.
--   • Pre-orders: verified buyers don't upload an I.D. at checkout (the shop sees the approved one).
--     Only verified buyers may skip it; anyone else's I.D.-less pre-order is left for the shop to check.
begin;

alter table public.verification_requests add column if not exists fix_items text[] not null default '{}';
alter table public.verification_requests drop constraint if exists verification_requests_fix_items_check;
alter table public.verification_requests add constraint verification_requests_fix_items_check
  check (fix_items <@ array['id', 'cor', 'details']::text[]);

alter table public.verification_requests add column if not exists previous_request uuid
  references public.verification_requests(id) on delete set null;

-- A resubmission may only point at the same person's own earlier request
create or replace function public.check_previous_request()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.previous_request is not null and not exists (
    select 1 from public.verification_requests r where r.id = new.previous_request and r.user_id = new.user_id
  ) then
    new.previous_request := null;
  end if;
  return new;
end;
$$;
drop trigger if exists check_previous_request on public.verification_requests;
create trigger check_previous_request before insert on public.verification_requests
  for each row execute function public.check_previous_request();

-- Pre-order I.D.: "approved" without an uploaded photo only for verified buyers
create or replace function public.preorder_id_for_verified()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.is_preorder and new.buyer_id_path is null and new.id_status = 'approved'
     and not exists (select 1 from public.profiles p where p.id = new.buyer_id and p.is_identity_verified) then
    new.id_status := 'pending';
  end if;
  return new;
end;
$$;
drop trigger if exists preorder_id_for_verified on public.orders;
create trigger preorder_id_for_verified before insert on public.orders
  for each row execute function public.preorder_id_for_verified();

notify pgrst, 'reload schema';
commit;


-- ############################################################
-- ## 50_saved_id_and_id_fixes.sql
-- ############################################################

-- Run after scripts/49_verification_fix_items.sql. Safe to re-run.
--   • Saved I.D. (guests): one I.D. photo kept on the profile and attached to pre-orders automatically.
--     Stored privately at preorder-ids/saved/{user_id}/…  (only the owner can open it; at checkout a
--     copy goes to {store_id}/{user_id}/… for that shop, exactly as before).
--   • "I.D. needs fixing": a shop that rejects a pre-order I.D. no longer cancels the order. It gives
--     an optional reason; the buyer sends a new I.D. on the same order. Unfixed after 3 days → cancelled.
begin;

alter table public.profiles add column if not exists saved_id_path text;
alter table public.orders add column if not exists id_reject_reason text;
alter table public.orders add column if not exists id_rejected_at timestamptz;

-- ── Storage: saved/{user}/… is the owner's; {store}/{user}/… stays buyer + that shop ──
drop policy if exists "pre-order ids readable by buyer and shop" on storage.objects;
create policy "pre-order ids readable by buyer and shop" on storage.objects for select
  using (bucket_id = 'preorder-ids' and (
    (storage.foldername(name))[2] = auth.uid()::text
    or (
      (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and public.store_access(((storage.foldername(name))[1])::uuid, 'orders')
    )
  ));
drop policy if exists "buyers remove saved ids" on storage.objects;
create policy "buyers remove saved ids" on storage.objects for delete
  using (bucket_id = 'preorder-ids' and (storage.foldername(name))[1] = 'saved' and (storage.foldername(name))[2] = auth.uid()::text);

-- ── Shop: reject the I.D. (order stays pending, buyer is told why) ──
create or replace function public.reject_preorder_id(p_order uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or auth.uid() is null or not public.store_access(o.seller_id, 'orders') then
    raise exception 'Order not found.';
  end if;
  if not o.is_preorder or o.status <> 'pending' then
    raise exception 'Only a pending pre-order''s I.D. can be rejected.';
  end if;
  update public.orders
    set id_status = 'rejected', id_reject_reason = nullif(left(btrim(coalesce(p_reason, '')), 300), ''), id_rejected_at = now()
    where id = p_order;
  perform public.notify_user(o.buyer_id, 'order', 'Your I.D. needs fixing',
    'Order #' || upper(left(o.id::text, 8)) || ': the shop couldn''t accept your I.D.'
      || coalesce(' (' || nullif(left(btrim(coalesce(p_reason, '')), 300), '') || ')', '')
      || '. Send a new one within 3 days to keep your pre-order.',
    '/marketplace/orders/' || o.id);
end;
$$;
revoke all on function public.reject_preorder_id(uuid, text) from public, anon;
grant execute on function public.reject_preorder_id(uuid, text) to authenticated;

-- ── Buyer: send a new I.D. on the same order ──
create or replace function public.replace_preorder_id(p_order uuid, p_path text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; dash record;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if not o.is_preorder or o.status <> 'pending' or o.id_status is distinct from 'rejected' then
    raise exception 'This order doesn''t need a new I.D.';
  end if;
  if p_path is null or left(p_path, length(o.seller_id::text || '/' || auth.uid()::text || '/')) <> o.seller_id::text || '/' || auth.uid()::text || '/' then
    raise exception 'Upload the I.D. again.';
  end if;
  update public.orders
    set buyer_id_path = p_path, id_status = 'pending', id_reject_reason = null, id_rejected_at = null
    where id = p_order;
  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
      'New I.D. sent · #' || upper(left(o.id::text, 8)),
      'The buyer sent a new I.D. for their pre-order. Check it again.', dash.base || '/orders');
  end if;
end;
$$;
revoke all on function public.replace_preorder_id(uuid, text) from public, anon;
grant execute on function public.replace_preorder_id(uuid, text) to authenticated;

-- ── Reminders (scripts/48) + cancel pre-orders whose I.D. wasn't fixed within 3 days ──
create or replace function public.notify_pickup_reminders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  o record;
  sent integer := 0;
begin
  if auth.uid() is null then return 0; end if;

  update public.orders set status = 'cancelled'
    where is_preorder and status = 'pending' and id_status = 'rejected'
      and id_rejected_at is not null and id_rejected_at < now() - interval '3 days';

  for o in
    select id, buyer_id, pickup_date, pickup_deadline, total, coalesce(amount_paid, 0) as paid
    from public.orders
    where is_preorder and status = 'ready_for_pickup' and pickup_reminded_at is null
      and pickup_deadline is not null and pickup_deadline > now() and pickup_deadline <= now() + interval '1 day'
    for update skip locked
  loop
    update public.orders set pickup_reminded_at = now() where id = o.id;
    perform public.notify_user(o.buyer_id, 'order', 'Pick up your pre-order',
      'Order #' || upper(left(o.id::text, 8)) || ' is waiting for you until '
        || to_char(o.pickup_deadline at time zone 'Asia/Manila', 'Dy, Mon DD HH12:MI AM')
        || case when o.total > o.paid then '. Bring ₱' || to_char(o.total - o.paid, 'FM999,999,990.00') || ' for the balance.' else '.' end,
      '/marketplace/orders/' || o.id);
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;
revoke all on function public.notify_pickup_reminders() from public, anon;
grant execute on function public.notify_pickup_reminders() to authenticated;

notify pgrst, 'reload schema';
commit;


-- ############################################################
-- ## 52_busy_times_notify.sql
-- ############################################################

-- ============================================================
-- 52 · Busy / closed times (after 33)
--   • seller_busy_dates gets optional start_time / end_time, so a shop can say
--     "closed Nov 20, 1:00 PM – 5:00 PM" instead of only whole days.
--   • store_busy() still means "busy the WHOLE day": only fully covered days block pick-up
--     dates and move deadlines. Part-day closures are shown to buyers as a notice.
--   • When a closure is added, buyers with an active order at that shop are notified.
--   Safe to run more than once.
-- ============================================================
begin;

alter table public.seller_busy_dates add column if not exists start_time time;
alter table public.seller_busy_dates add column if not exists end_time   time;

alter table public.seller_busy_dates drop constraint if exists seller_busy_dates_times_check;
alter table public.seller_busy_dates add constraint seller_busy_dates_times_check
  check (start_date <> end_date or start_time is null or end_time is null or end_time > start_time);
alter table public.seller_busy_dates drop constraint if exists seller_busy_dates_note_check;
alter table public.seller_busy_dates add constraint seller_busy_dates_note_check
  check (note is null or length(note) <= 120) not valid;

-- A day counts as busy only when the closure covers all of it
create or replace function public.store_busy(p_store uuid, p_day date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.seller_busy_dates
    where store_id = p_store
      and p_day between start_date and end_date
      and (p_day > start_date or start_time is null)
      and (p_day < end_date or end_time is null)
  );
$$;
grant execute on function public.store_busy(uuid, date) to authenticated;

-- "Nov 20, 1:00 PM – Nov 21, 10:00 AM", "Nov 20 – Nov 22", "Nov 20"
create or replace function public.busy_period_label(b public.seller_busy_dates)
returns text language sql immutable set search_path = public as $$
  select case
    when b.start_date = b.end_date and b.start_time is null and b.end_time is null then to_char(b.start_date, 'Dy, Mon DD')
    when b.start_date = b.end_date then to_char(b.start_date, 'Dy, Mon DD') || ', '
      || coalesce(trim(to_char(b.start_time, 'HH12:MI AM')), 'opening') || ' – ' || coalesce(trim(to_char(b.end_time, 'HH12:MI AM')), 'closing')
    else to_char(b.start_date, 'Mon DD') || coalesce(' ' || trim(to_char(b.start_time, 'HH12:MI AM')), '')
      || ' – ' || to_char(b.end_date, 'Mon DD') || coalesce(' ' || trim(to_char(b.end_time, 'HH12:MI AM')), '')
  end;
$$;

-- When the shop closes, buyers never lose pick-up time:
--   1. Orders waiting for pick-up whose window overlaps the closure get the closed days added to
--      their deadline (the "excused" days). A pick-up day chosen inside the closure is cleared, so
--      the buyer chooses again, up to the new deadline, with no penalty.
--   2. Everyone else with an open order at the shop gets a heads-up.
create or replace function public.notify_busy_period()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  shop text;
  buyer uuid;
  o record;
  today date := (now() at time zone 'Asia/Manila')::date;
  ov_start date;
  ov_end date;
  d date;
  guard integer;
  moved uuid[] := '{}';
begin
  select org_name into shop from public.seller_profiles where id = new.store_id;

  for o in
    select ord.id, ord.buyer_id, ord.pickup_date,
           (ord.pickup_deadline at time zone 'Asia/Manila')::date as deadline_day
    from public.orders ord
    where ord.seller_id = new.store_id
      and (ord.is_preorder or ord.pickup_date is not null)
      and ord.status in ('pending', 'ready_for_pickup')
      and ord.pickup_deadline is not null and ord.pickup_deadline >= now()
      and ord.buyer_id is not null
    for update of ord skip locked
  loop
    ov_start := greatest(new.start_date, today);
    ov_end := least(new.end_date, o.deadline_day);
    continue when ov_start > ov_end;            -- the closure doesn't touch this buyer's window
    -- A pick-up day already chosen outside the closure still works: leave it alone
    continue when o.pickup_date is not null and not (o.pickup_date between new.start_date and new.end_date);
    d := o.deadline_day + (ov_end - ov_start + 1);
    guard := 0;
    while public.store_busy(new.store_id, d) and guard < 60 loop d := d + 1; guard := guard + 1; end loop;
    update public.orders
    set pickup_deadline = (d::timestamp + time '23:59:59') at time zone 'Asia/Manila',
        pickup_date = case when o.pickup_date between new.start_date and new.end_date then null else o.pickup_date end
    where id = o.id;
    perform public.notify_user(o.buyer_id, 'order',
      coalesce(shop, 'The shop') || ' is closed ' || public.busy_period_label(new),
      case when o.pickup_date between new.start_date and new.end_date
        then format('Your pick-up day falls on this closure. Choose a new day, up to %s. No penalty.', to_char(d, 'Dy, Mon DD'))
        else format('You have extra time: pick up any day up to %s. No penalty.', to_char(d, 'Dy, Mon DD'))
      end || coalesce(' Reason: ' || nullif(trim(new.note), ''), ''),
      '/marketplace/orders/' || o.id);
    moved := moved || o.buyer_id;
  end loop;

  for buyer in
    select distinct ord.buyer_id from public.orders ord
    where ord.seller_id = new.store_id
      and ord.status in ('pending', 'paid', 'partially_paid', 'ready_for_pickup')
      and ord.buyer_id is not null
      and not (ord.buyer_id = any(moved))
    limit 500
  loop
    perform public.notify_user(buyer, 'order',
      coalesce(shop, 'A shop') || ' is closed ' || public.busy_period_label(new),
      'Please don''t visit for pick-up during this time.' || coalesce(' Reason: ' || nullif(trim(new.note), ''), ''),
      '/marketplace/orders');
  end loop;
  return new;
end;
$$;
revoke all on function public.notify_busy_period() from public, anon, authenticated;

drop trigger if exists notify_busy_period on public.seller_busy_dates;
create trigger notify_busy_period after insert on public.seller_busy_dates
  for each row execute procedure public.notify_busy_period();

notify pgrst, 'reload schema';
commit;


-- ############################################################
-- ## 53_store_sales.sql
-- ############################################################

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


-- ############################################################
-- ## 54_sale_follower_alerts.sql
-- ############################################################

-- ============================================================
-- 54 · Sale alerts for followers (after 53)
--   • Buyers who follow a shop are told when its sale starts ("CICT Council: Anniversary Sale −20%
--     is on now"), and again when more products are added to a running sale.
--   • notify_sale_followers() sends what's due. There is no scheduler, so the app calls it as pages
--     open (marketplace, the Sales page); it's cheap and safe to call often.
--   • Buyers can turn these off: Settings → Notifications → Sale alerts (notification_preferences.promotions).
--   Safe to run more than once.
-- ============================================================
begin;

alter table public.store_sales add column if not exists followers_notified_at timestamptz;
alter table public.store_sale_products add column if not exists followers_notified boolean not null default false;
create index if not exists store_sale_products_unnotified_idx on public.store_sale_products(sale_id) where not followers_notified;

-- Sales that already started (or ended) before this script: no late alerts about them
update public.store_sale_products sp set followers_notified = true
from public.store_sales s
where s.id = sp.sale_id and not sp.followers_notified and s.starts_at <= now();
update public.store_sales set followers_notified_at = coalesce(followers_notified_at, now())
where starts_at <= now() and followers_notified_at is null;

-- Buyers can switch sale alerts off
alter table public.notification_preferences add column if not exists promotions boolean not null default true;
create or replace function public.wants_notification(p_user uuid, p_kind text)
returns boolean language sql security definer set search_path = public stable as $$
  select coalesce((
    select case p_kind when 'message' then np.messages when 'order' then np.order_updates when 'promo' then np.promotions else true end
    from public.notification_preferences np where np.user_id = p_user
  ), true);
$$;
revoke all on function public.wants_notification(uuid, text) from public, anon, authenticated;

-- Sends every alert that's due; returns how many sales it announced
create or replace function public.notify_sale_followers()
returns integer language plpgsql security definer set search_path = public as $$
declare
  s record;
  shop text;
  n integer;
  first_time boolean;
  done integer := 0;
begin
  for s in
    select ss.* from public.store_sales ss
    where ss.ended_early_at is null and ss.starts_at <= now() and ss.ends_at > now()
      and exists (select 1 from public.store_sale_products sp where sp.sale_id = ss.id and not sp.followers_notified)
    order by ss.starts_at
    limit 20
    for update skip locked
  loop
    -- Claim the products first, so two page loads at once never send the same alert twice
    with claimed as (
      update public.store_sale_products set followers_notified = true
      where sale_id = s.id and not followers_notified
      returning product_id
    )
    select count(*) into n from claimed join public.products p on p.id = claimed.product_id where p.status = 'approved';
    continue when n = 0;  -- only hidden or pulled products were added: nothing worth telling
    first_time := s.followers_notified_at is null;
    update public.store_sales set followers_notified_at = coalesce(followers_notified_at, now()) where id = s.id;

    select coalesce(nullif(trim(org_name), ''), 'A shop') into shop from public.seller_profiles where id = s.store_id;
    -- Written directly (not notify_user, which skips the caller): whoever's page load sends the
    -- alerts may be a follower too
    insert into public.notifications (user_id, kind, title, body, href)
    select f.follower_id, 'promo',
      case when first_time
        then shop || ': ' || s.name || ' −' || s.percent_off || '% is on now'
        else shop || ' added ' || n || ' more product' || case when n = 1 then '' else 's' end || ' to ' || s.name || ' −' || s.percent_off || '%'
      end,
      n || ' product' || case when n = 1 then '' else 's' end || ' on sale until '
        || to_char(s.ends_at at time zone 'Asia/Manila', 'Mon DD, HH12:MI AM') || '.',
      '/seller/' || s.store_id
    from (select distinct sf.follower_id from public.seller_follows sf
          join public.profiles pr on pr.id = sf.follower_id   -- notifications belong to a profile
          where sf.seller_id = s.store_id limit 2000) f
    where public.wants_notification(f.follower_id, 'promo');
    done := done + 1;
  end loop;
  return done;
end;
$$;
revoke all on function public.notify_sale_followers() from public, anon;
grant execute on function public.notify_sale_followers() to authenticated;

notify pgrst, 'reload schema';
commit;


-- ############################################################
-- ## 55_max_per_buyer.sql
-- ############################################################

-- ============================================================
-- 55 · How many of a product one buyer can get (after 48)
--   • products.max_per_buyer — optional, set by the seller (e.g. 2 per buyer). Counts every order
--     of that buyer for that product that isn't cancelled or refunded, across all sizes.
--   • Enforced by the database when an order is saved, so it can't be bypassed from the browser.
--   (products.preorder_limit from scripts/48 is different: the TOTAL pre-order slots for everyone.)
--   Safe to run more than once.
-- ============================================================
begin;

alter table public.products add column if not exists max_per_buyer integer;
alter table public.products drop constraint if exists products_max_per_buyer_positive;
alter table public.products add constraint products_max_per_buyer_positive check (max_per_buyer is null or max_per_buyer > 0);

-- Pieces of a product the signed-in buyer already has (orders not cancelled / refunded)
create or replace function public.bought_by_me(p_product uuid)
returns integer language sql security definer set search_path = public stable as $$
  select coalesce(sum(oi.quantity), 0)::integer
  from public.order_items oi join public.orders o on o.id = oi.order_id
  where oi.product_id = p_product and o.buyer_id = auth.uid() and o.status not in ('cancelled', 'refunded');
$$;
revoke all on function public.bought_by_me(uuid) from public, anon;
grant execute on function public.bought_by_me(uuid) to authenticated;

create or replace function public.check_max_per_buyer()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  lim integer;
  pname text;
  buyer uuid;
  had integer;
begin
  if new.product_id is null then return new; end if;
  select p.max_per_buyer, p.name into lim, pname from public.products p where p.id = new.product_id;
  if lim is null then return new; end if;
  select o.buyer_id into buyer from public.orders o where o.id = new.order_id;
  if buyer is null then return new; end if;
  -- Earlier lines of the same order are already counted (a sale can split one item into two lines)
  select coalesce(sum(oi.quantity), 0) into had
  from public.order_items oi join public.orders o on o.id = oi.order_id
  where oi.product_id = new.product_id and o.buyer_id = buyer and o.status not in ('cancelled', 'refunded');
  if had + new.quantity > lim then
    if had >= lim then
      raise exception 'You can only buy % of % per person, and you already have %.', lim, pname, had;
    end if;
    raise exception 'You can only buy % of % per person. You can add % more.', lim, pname, lim - had;
  end if;
  return new;
end;
$$;
drop trigger if exists check_max_per_buyer on public.order_items;
create trigger check_max_per_buyer before insert on public.order_items
  for each row execute function public.check_max_per_buyer();

notify pgrst, 'reload schema';
commit;


-- ############################################################
-- ## 56_more_nav_badges.sql
-- ############################################################

-- ============================================================
-- 56 · More "waiting for you" numbers on the dashboard menus (after 32, 35, 47)
--   Same nav_badges() as scripts/32, plus:
--   • Stores (seller, Supply Office, branches)
--       products   — products BAO declined or pulled out (need fixing)
--       inventory  — live "Available" products that ran out of stock
--   • BAO
--       approvals  — new products AND live-product edit / delete requests waiting
--   • Verification Admin
--       support    — open Support Chat conversations waiting for an admin reply
--   Every count is skipped quietly if its table isn't set up yet. Safe to run more than once.
-- ============================================================
begin;

create or replace function public.nav_badges(p_dashboard uuid)
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare
  d record;
  out jsonb := '{}'::jsonb;
  n integer;
  m integer;
begin
  select dd.id, dd.module, dd.store_id into d
  from public.dashboards dd join public.dashboard_members mm on mm.dashboard_id = dd.id
  where dd.id = p_dashboard and mm.user_id = auth.uid();
  if d.id is null then return out; end if;

  if d.module in ('seller', 'supply_office', 'cashier') and d.store_id is not null then
    -- New orders waiting for the store
    begin
      select count(*) into n from public.orders where seller_id = d.store_id and status = 'pending';
      out := out || jsonb_build_object('orders', n);
    exception when others then null; end;
    -- Paid pre-orders on the waitlist (to mark ready)
    begin
      select count(*) into n from public.orders where seller_id = d.store_id and is_preorder and status in ('paid', 'partially_paid');
      out := out || jsonb_build_object('preorders', n);
    exception when others then null; end;
    -- Buyer conversations with unread messages
    begin
      select count(distinct c.id) into n from public.conversations c
      join public.conversation_messages cm on cm.conversation_id = c.id
      where c.seller_id = d.store_id and not cm.is_read and not cm.from_store and cm.kind <> 'system';
      out := out || jsonb_build_object('messages', n);
    exception when others then null; end;
    -- Products BAO declined or pulled out: they need fixing
    begin
      select count(*) into n from public.products where seller_id = d.store_id and status in ('rejected', 'pulled');
      out := out || jsonb_build_object('products', n);
    exception when others then null; end;
    -- Live products for sale now that ran out of stock (not pre-orders or interest checks)
    begin
      select count(*) into n from public.products
      where seller_id = d.store_id and status = 'approved' and badge = 'Available' and coalesce(stock, 0) <= 0
        and (sell_until is null or sell_until > now());
      out := out || jsonb_build_object('inventory', n);
    exception when others then null; end;
    -- Organizations / branches: supply requests waiting for them (changes, payment, pick-up)
    if d.module in ('seller', 'cashier') then
      begin
        select count(*) into n from public.supply_requests
        where requester_store_id = d.store_id and status in ('changes_requested', 'approved', 'ready');
        out := out || jsonb_build_object('supply-requests', n);
      exception when others then null; end;
    end if;
    -- Main Supply Office: special orders to review / payments to check, and branch requests
    if d.module = 'supply_office' then
      begin
        select count(*) into n from public.supply_requests where status in ('submitted', 'payment_review');
        out := out || jsonb_build_object('special-orders', n);
      exception when others then null; end;
      begin
        select count(*) into n from public.branch_stock_requests where status = 'pending';
        out := out || jsonb_build_object('branch-inventory', n);
      exception when others then null; end;
    end if;
  elsif d.module = 'bao' then
    -- New products, plus edit / delete requests on live products (scripts/47)
    begin
      select count(*) into n from public.products where status = 'pending';
      begin
        select count(*) into m from public.product_change_requests where status = 'pending';
      exception when others then m := 0; end;
      out := out || jsonb_build_object('approvals', n + m);
    exception when others then null; end;
    begin
      select count(*) into n from public.royalty_remittances where status = 'pending';
      out := out || jsonb_build_object('remittances', n);
    exception when others then null; end;
    begin
      select count(*) into n from public.sales_reports where status = 'submitted';
      out := out || jsonb_build_object('reports', n);
    exception when others then null; end;
  elsif d.module = 'verification' then
    begin
      select count(*) into n from public.verification_requests where status in ('pending', 'under_review');
      out := out || jsonb_build_object('queue', n);
    exception when others then null; end;
    begin
      select count(*) into n from public.account_reports where status = 'open';
      out := out || jsonb_build_object('reports', n);
    exception when others then null; end;
    -- Support Chat: open conversations whose newest message is from the user (waiting for a reply)
    begin
      select count(*) into n from public.support_threads t
      where t.status = 'open'
        and coalesce((select not sm.from_admin from public.support_messages sm where sm.thread_id = t.id order by sm.created_at desc limit 1), false);
      out := out || jsonb_build_object('support', n);
    exception when others then null; end;
  end if;
  return out;
end;
$$;
grant execute on function public.nav_badges(uuid) to authenticated;

create index if not exists support_messages_thread_latest_idx on public.support_messages(thread_id, created_at desc);

notify pgrst, 'reload schema';
commit;


