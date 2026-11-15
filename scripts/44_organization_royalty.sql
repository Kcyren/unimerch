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
