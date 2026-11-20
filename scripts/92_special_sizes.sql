-- ============================================================
-- UniMerch — special size requests, private sizes, and Stock / Special Size supply requests
-- Run in Supabase SQL Editor AFTER 91_org_products_reviewed.sql. Paste the WHOLE file. Safe to re-run.
--
-- A buyer who needs a size a pre-order product doesn't offer (8XL, a 40-inch waist…) asks the store
-- for it: the size (and color), measurements if they help (pants: waist and length; shirts: chest),
-- how many, and a note. The store accepts it at a price (or declines with a reason). Accepting adds
-- a PRIVATE size to the product: only that buyer sees it, and pre-orders it like any size, at that
-- price, through the normal checkout. If the Main Supply Office supplies it, the store sends it a
-- "Special Size" supply request (supply requests are now Stock or Special Size).
-- ============================================================

-- ── Private sizes: a variant made for one buyer ──
alter table public.product_variants add column if not exists for_buyer uuid references auth.users(id) on delete cascade;
alter table public.product_variants add column if not exists special_request_id uuid;

-- Everyone sees a product's normal sizes; a private size only its buyer (and the store, below)
drop policy if exists "variants follow their product" on public.product_variants;
create policy "variants follow their product" on public.product_variants for select
  using (exists (select 1 from public.products p where p.id = product_id)
         and (for_buyer is null or for_buyer = auth.uid()));

-- The product's price range, total stock and size list leave private sizes out
create or replace function public.sync_product_from_variants()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  pid uuid := coalesce(new.product_id, old.product_id);
begin
  update public.products p set
    price      = v.min_price,
    price_max  = v.max_price,
    stock      = v.total_stock,
    variations = v.names,
    updated_at = now()
  from (
    select min(price) as min_price, max(price) as max_price, sum(stock)::int as total_stock,
           jsonb_agg(name order by position, created_at) as names
    from public.product_variants where product_id = pid and for_buyer is null
  ) v
  where p.id = pid and v.min_price is not null;   -- last variant removed: leave the product as it is
  return null;
end;
$$;

-- ── The requests ──
create table if not exists public.special_size_requests (
  id            uuid primary key default gen_random_uuid(),
  product_id    uuid not null references public.products(id) on delete cascade,
  store_id      uuid references public.seller_profiles(id) on delete cascade,
  buyer_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  base_variant  text check (base_variant is null or char_length(base_variant) <= 100),
  size          text not null check (char_length(btrim(size)) between 1 and 40),
  color         text check (color is null or char_length(color) <= 40),
  measurements  text check (measurements is null or char_length(measurements) <= 300),
  quantity      integer not null default 1 check (quantity between 1 and 50),
  note          text check (note is null or char_length(note) <= 500),
  status        text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  price         numeric(10,2) check (price is null or price > 0),
  store_note    text check (store_note is null or char_length(store_note) <= 500),
  variant_id    uuid references public.product_variants(id) on delete set null,
  created_at    timestamptz not null default now(),
  decided_at    timestamptz,
  decided_by    uuid references auth.users(id) on delete set null
);
create index if not exists special_size_requests_store_idx on public.special_size_requests(store_id, created_at desc);
create index if not exists special_size_requests_buyer_idx on public.special_size_requests(buyer_id, created_at desc);

alter table public.special_size_requests enable row level security;
drop policy if exists "buyer and store read size requests" on public.special_size_requests;
create policy "buyer and store read size requests" on public.special_size_requests for select
  using (buyer_id = auth.uid() or public.store_access(store_id, 'orders') or public.store_access(store_id, 'products'));
drop policy if exists "buyers ask for a size" on public.special_size_requests;
create policy "buyers ask for a size" on public.special_size_requests for insert
  with check (buyer_id = auth.uid() and status = 'pending');

-- Only for a live pre-order product; the store is the product's; the store is told
create or replace function public.special_size_request_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p public.products;
  dash record;
begin
  select * into p from public.products where id = new.product_id;
  if not found or p.status <> 'approved' or p.badge is distinct from 'Pre-Order' then
    raise exception 'Special sizes can be asked for on pre-order products only.';
  end if;
  if exists (select 1 from public.special_size_requests where product_id = new.product_id and buyer_id = new.buyer_id and status = 'pending') then
    raise exception 'You already asked for a size on this product. Wait for the store''s answer.';
  end if;
  new.store_id := p.seller_id;
  new.size := btrim(new.size);
  select * into dash from public.store_dashboard_path(p.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order', 'Special size request · ' || p.name,
      new.size || coalesce(' / ' || nullif(btrim(new.color), ''), '') || ' × ' || new.quantity
        || coalesce(' · ' || nullif(btrim(new.measurements), ''), ''),
      dash.base || '/size-requests');
  end if;
  return new;
end;
$$;
drop trigger if exists special_size_request_rules on public.special_size_requests;
create trigger special_size_request_rules before insert on public.special_size_requests
  for each row execute function public.special_size_request_rules();

-- The store accepts (at a price: adds the private size) or declines (with a reason)
create or replace function public.decide_special_size(p_request uuid, p_accept boolean, p_price numeric default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  r public.special_size_requests;
  p public.products;
  base public.product_variants;
  opts jsonb;
  size_key text;
  vname text;
  vid uuid;
begin
  select * into r from public.special_size_requests where id = p_request for update;
  if not found or not (public.store_access(r.store_id, 'orders') or public.store_access(r.store_id, 'products')) then
    raise exception 'Request not found.';
  end if;
  if r.status <> 'pending' then raise exception 'This request was already answered.'; end if;
  select * into p from public.products where id = r.product_id;

  if not p_accept then
    if char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Tell the buyer why (a few words).'; end if;
    update public.special_size_requests set status = 'declined', store_note = left(btrim(p_note), 500), decided_at = now(), decided_by = auth.uid()
    where id = r.id;
    perform public.notify_user(r.buyer_id, 'order', 'Special size not available · ' || p.name, left(btrim(p_note), 200),
      '/marketplace/product/' || p.id);
    return null;
  end if;

  if p_price is null or p_price <= 0 then raise exception 'Enter the price for this size.'; end if;
  -- Same choices as the size it's based on (design, color…), with the size the buyer needs
  select * into base from public.product_variants where product_id = p.id and for_buyer is null and name = r.base_variant limit 1;
  opts := coalesce(base.options, '{}'::jsonb);
  select k into size_key from jsonb_object_keys(opts) k where k ~* 'size' limit 1;
  opts := opts || jsonb_build_object(coalesce(size_key, 'Size'), r.size);
  if nullif(btrim(coalesce(r.color, '')), '') is not null then
    opts := opts || jsonb_build_object(coalesce((select k from jsonb_object_keys(opts) k where k ~* 'colou?r' limit 1), 'Color'), btrim(r.color));
  end if;
  vname := (select string_agg(value, ' / ' order by key) from jsonb_each_text(opts)) || ' (special)';
  if exists (select 1 from public.product_variants where product_id = p.id and name = vname) then
    vname := vname || ' #' || upper(left(r.id::text, 4));
  end if;

  perform set_config('unimerch.apply_change', 'yes', true);  -- a private size isn't a change BAO reviews
  insert into public.product_variants (product_id, name, size, color, price, stock, options, position, for_buyer, special_request_id, image_url)
  values (p.id, left(vname, 120), r.size, nullif(btrim(coalesce(r.color, '')), ''), round(p_price, 2), 0, opts, 9999, r.buyer_id, r.id, base.image_url)
  returning id into vid;

  update public.special_size_requests set status = 'accepted', price = round(p_price, 2), store_note = nullif(left(btrim(coalesce(p_note, '')), 500), ''),
    variant_id = vid, decided_at = now(), decided_by = auth.uid()
  where id = r.id;
  perform public.notify_user(r.buyer_id, 'order', 'Your special size is ready to pre-order · ' || p.name,
    r.size || ' at ₱' || to_char(round(p_price, 2), 'FM999,999,990.00') || ' each. Open the product and choose "' || vname || '".',
    '/marketplace/product/' || p.id);
  return vid;
end;
$$;
revoke all on function public.decide_special_size(uuid, boolean, numeric, text) from public, anon;
grant execute on function public.decide_special_size(uuid, boolean, numeric, text) to authenticated;

-- The buyer takes back a request the store hasn't answered
create or replace function public.cancel_special_size(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.special_size_requests set status = 'cancelled', decided_at = now()
  where id = p_request and buyer_id = auth.uid() and status = 'pending';
  if not found then raise exception 'This request can''t be cancelled any more.'; end if;
end;
$$;
revoke all on function public.cancel_special_size(uuid) from public, anon;
grant execute on function public.cancel_special_size(uuid) to authenticated;

-- ── Supply requests are Stock (a normal restock) or Special Size (unique sizes, measurements) ──
alter table public.supply_requests add column if not exists kind text not null default 'stock';
do $$ begin
  alter table public.supply_requests add constraint supply_requests_kind_check check (kind in ('stock', 'special'));
exception when duplicate_object then null; end $$;
