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
