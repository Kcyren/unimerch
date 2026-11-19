-- ============================================================
-- UniMerch — refunds that come out of sales (full or partial, any paid order), buyer refund requests,
-- royalty credits for refunded money, and an estimated price range on Interest Checks
-- Run in Supabase SQL Editor AFTER 80_pickup_sessions.sql. Paste the WHOLE file. Safe to re-run.
--
--   • orders.refunded_amount      — money given back so far (reports subtract it)
--   • order_refunds               — each refund: amount, reason, method, reference, receipt, units given back
--   • record_refund()             — the store records a refund; all of what was paid → "Returned / Refunded"
--                                   (stock back as before); part of it → the order stays, chosen units back
--   • royalty_credits             — royalty on refunded money, taken off the store's next remittance
--   • submit_ / review_royalty_remittance() — credits applied to the next remittance; released if rejected
--   • refund_requests             — the buyer asks (not to my liking, wrong size, defective…); the store
--                                   refunds or declines with a note; within 7 days of pick-up
--   • products.est_price_min/max/note — Interest Check: "Est. ₱120 – ₱180" (an estimate, not a price)
-- ============================================================

-- ── Refunds ──────────────────────────────────────────────────────────────
alter table public.orders add column if not exists refunded_amount numeric(10,2) not null default 0;

create table if not exists public.order_refunds (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders(id) on delete cascade,
  store_id       uuid references public.seller_profiles(id) on delete set null,
  amount         numeric(10,2) not null check (amount > 0),
  reason         text not null check (char_length(btrim(reason)) between 3 and 300),
  method         text not null check (method in ('cash', 'gcash', 'bank')),
  reference      text check (reference is null or char_length(reference) <= 80),
  receipt_url    text,
  items          jsonb not null default '[]'::jsonb,   -- [{"order_item_id","qty"}] units given back
  restocked      boolean not null default false,
  royalty_amount numeric(10,2) not null default 0,
  created_by     uuid default auth.uid() references auth.users(id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists order_refunds_order_idx on public.order_refunds(order_id, created_at);
create index if not exists order_refunds_store_idx on public.order_refunds(store_id, created_at desc);
alter table public.order_refunds enable row level security;
drop policy if exists "buyer and shop see refunds" on public.order_refunds;
create policy "buyer and shop see refunds" on public.order_refunds for select
  using (public.auth_buyer_has_order(order_id) or public.store_access(store_id, 'orders') or public.store_access(store_id, 'reports'));

create table if not exists public.royalty_credits (
  id                    uuid primary key default gen_random_uuid(),
  store_id              uuid not null references public.seller_profiles(id) on delete cascade,
  refund_id             uuid references public.order_refunds(id) on delete set null,
  order_id              uuid references public.orders(id) on delete set null,
  amount                numeric(10,2) not null check (amount > 0),
  applied_remittance_id uuid references public.royalty_remittances(id) on delete set null,
  created_at            timestamptz not null default now()
);
create index if not exists royalty_credits_open_idx on public.royalty_credits(store_id) where applied_remittance_id is null;
alter table public.royalty_credits enable row level security;
drop policy if exists "shop and bao see royalty credits" on public.royalty_credits;
create policy "shop and bao see royalty credits" on public.royalty_credits for select
  using (public.store_access(store_id, 'reports') or public.module_access('bao', 'royalty'));

-- A full refund handles its own stock (units already given back by a partial refund aren't added twice)
create or replace function public.stock_back_on_cancel()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  item record;
begin
  if coalesce(current_setting('app.refund_restock', true), '') = new.id::text then return new; end if;
  -- Only stock that was taken goes back (a pre-order's stock is taken at pick-up)
  if new.status in ('cancelled', 'refunded') and old.status not in ('cancelled', 'refunded') and old.stock_taken then
    for item in select * from public.order_items where order_id = new.id and product_id is not null loop
      if item.variant_id is not null then
        update public.product_variants set stock = stock + item.quantity, updated_at = now() where id = item.variant_id;
      else
        update public.products set stock = stock + item.quantity, updated_at = now() where id = item.product_id;
      end if;
      if exists (select 1 from public.seller_profiles where id = item.seller_id) then
        insert into public.inventory_movements (store_id, product_id, variant_id, product_name, change, reason, order_id, created_by)
        values (item.seller_id, item.product_id, item.variant_id,
                item.product_name || coalesce(' (' || item.variant || ')', ''), item.quantity, 'cancellation', new.id, auth.uid());
      end if;
    end loop;
  end if;
  return new;
end;
$$;

-- Units of one order line already given back by earlier refunds
create or replace function public.refunded_units(p_item uuid)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(sum((e ->> 'qty')::int), 0)::integer
  from public.order_refunds r, jsonb_array_elements(r.items) e
  where (e ->> 'order_item_id')::uuid = p_item;
$$;
revoke all on function public.refunded_units(uuid) from public, anon, authenticated;

create or replace function public.record_refund(
  p_order uuid, p_amount numeric, p_reason text, p_method text,
  p_reference text default null, p_receipt text default null, p_items jsonb default '[]'::jsonb,
  p_restock boolean default true, p_request uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  remaining numeric;
  it record;
  line public.order_items;
  back integer;
  roy numeric := 0;
  remitted boolean := false;
  whole boolean;
  rid uuid;
  owner uuid;
  given jsonb := '[]'::jsonb;
  code text;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or not public.store_access(o.seller_id, 'orders') then raise exception 'Order not found.'; end if;
  if o.status not in ('paid', 'partially_paid', 'ready_for_pickup', 'completed') then
    raise exception 'Only paid orders can be refunded (this one is %).', o.status;
  end if;
  remaining := coalesce(o.amount_paid, 0) - o.refunded_amount;
  if remaining <= 0 then raise exception 'Everything paid on this order was already refunded.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount to give back.'; end if;
  if p_amount > remaining + 0.005 then raise exception 'You can refund up to ₱%.', to_char(remaining, 'FM999,999,990.00'); end if;
  if p_method not in ('cash', 'gcash', 'bank') then raise exception 'Choose how the money is given back (cash, GCash or bank).'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'Say briefly why (e.g. wrong size, defective).'; end if;
  code := upper(left(o.id::text, 8));

  -- Units given back, never more than were bought minus earlier refunds
  for it in select * from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as x(order_item_id uuid, qty int) loop
    continue when coalesce(it.qty, 0) <= 0;
    select * into line from public.order_items where id = it.order_item_id and order_id = o.id;
    if not found then raise exception 'That item isn''t in this order.'; end if;
    back := public.refunded_units(line.id);
    if back + it.qty > line.quantity then
      raise exception 'Only % of % can still be given back.', line.quantity - back, line.product_name;
    end if;
    roy := roy + coalesce(line.royalty_amount, 0) * it.qty;
    remitted := remitted or line.remittance_id is not null;
    owner := coalesce(owner, line.royalty_store_id);
    given := given || jsonb_build_object('order_item_id', line.id, 'qty', it.qty);
  end loop;
  -- Money only (no units picked): royalty in proportion to the amount
  if jsonb_array_length(given) = 0 then
    select round(coalesce(sum(royalty_amount * quantity), 0) * p_amount / nullif(o.total, 0), 2),
           bool_or(remittance_id is not null), max(royalty_store_id::text)::uuid
      into roy, remitted, owner
    from public.order_items where order_id = o.id and royalty_store_id is not null;
  end if;
  roy := coalesce(roy, 0);
  whole := p_amount >= remaining - 0.005;

  insert into public.order_refunds (order_id, store_id, amount, reason, method, reference, receipt_url, items, restocked, royalty_amount)
  values (o.id, o.seller_id, round(p_amount, 2), btrim(p_reason), p_method, nullif(btrim(coalesce(p_reference, '')), ''),
          nullif(btrim(coalesce(p_receipt, '')), ''), given, p_restock and o.stock_taken, roy)
  returning id into rid;
  update public.orders set refunded_amount = refunded_amount + round(p_amount, 2) where id = o.id;

  -- Units back to stock (only stock that was taken: a pre-order not yet picked up has none)
  if p_restock and o.stock_taken then
    for it in
      select oi.*, case when whole and jsonb_array_length(given) = 0 then oi.quantity - public.refunded_units(oi.id)
                        else coalesce((select (g ->> 'qty')::int from jsonb_array_elements(given) g where (g ->> 'order_item_id')::uuid = oi.id), 0) end as give
      from public.order_items oi where oi.order_id = o.id and oi.product_id is not null
    loop
      continue when it.give <= 0;
      if it.variant_id is not null then
        update public.product_variants set stock = stock + it.give, updated_at = now() where id = it.variant_id;
      else
        update public.products set stock = stock + it.give, updated_at = now() where id = it.product_id;
      end if;
      if exists (select 1 from public.seller_profiles where id = it.seller_id) then
        insert into public.inventory_movements (store_id, product_id, variant_id, product_name, change, reason, note, order_id, created_by)
        values (it.seller_id, it.product_id, it.variant_id, it.product_name || coalesce(' (' || it.variant || ')', ''),
                it.give, 'cancellation', 'Refund', o.id, auth.uid());
      end if;
    end loop;
  end if;

  -- Royalty: a full refund of unremitted sales simply drops out of what is owed; otherwise a credit
  if roy > 0 and owner is not null and (remitted or not whole) then
    insert into public.royalty_credits (store_id, refund_id, order_id, amount) values (owner, rid, o.id, roy);
  end if;

  if whole then
    perform set_config('app.refund_restock', o.id::text, true);  -- stock handled above
    update public.orders set status = 'refunded' where id = o.id;
    perform set_config('app.refund_restock', '', true);
  end if;

  if p_request is not null then
    update public.refund_requests set status = 'approved', refund_id = rid, decided_at = now(), decided_by = auth.uid()
    where id = p_request and order_id = o.id and status = 'pending';
  end if;

  perform public.notify_user(o.buyer_id, 'order', 'Refund recorded',
    format('₱%s for order #%s, given back by %s. %s', to_char(p_amount, 'FM999,999,990.00'), code,
           case p_method when 'gcash' then 'GCash' when 'bank' then 'bank transfer' else 'cash' end, btrim(p_reason)),
    '/marketplace/orders/' || o.id);
  return rid;
end;
$$;
revoke all on function public.record_refund(uuid, numeric, text, text, text, text, jsonb, boolean, uuid) from public, anon;
grant execute on function public.record_refund(uuid, numeric, text, text, text, text, jsonb, boolean, uuid) to authenticated;

-- ── Buyer refund requests ────────────────────────────────────────────────
create table if not exists public.refund_requests (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.orders(id) on delete cascade,
  reason      text not null check (reason in ('not_liking', 'wrong_size', 'defective', 'changed_mind', 'other')),
  details     text check (details is null or char_length(details) <= 500),
  items       jsonb not null default '[]'::jsonb,
  photo_path  text,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  store_note  text check (store_note is null or char_length(store_note) <= 300),
  refund_id   uuid references public.order_refunds(id) on delete set null,
  decided_by  uuid references auth.users(id) on delete set null,
  decided_at  timestamptz,
  created_at  timestamptz not null default now()
);
create unique index if not exists refund_requests_one_pending on public.refund_requests(order_id) where status = 'pending';
alter table public.refund_requests enable row level security;
drop policy if exists "buyer and shop see refund requests" on public.refund_requests;
create policy "buyer and shop see refund requests" on public.refund_requests for select
  using (public.auth_buyer_has_order(order_id)
         or exists (select 1 from public.orders o where o.id = order_id and public.store_access(o.seller_id, 'orders')));

create or replace function public.request_refund(p_order uuid, p_reason text, p_details text default null, p_items jsonb default '[]'::jsonb, p_photo text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  rid uuid;
  dash record;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status not in ('paid', 'partially_paid', 'ready_for_pickup', 'completed') or coalesce(o.amount_paid, 0) - o.refunded_amount <= 0 then
    raise exception 'Only a paid order can be refunded.';
  end if;
  if o.status = 'completed' and coalesce(o.picked_up_at, o.updated_at, o.created_at) < now() - interval '7 days' then
    raise exception 'Refunds can be asked within 7 days of pick-up. Message the shop.';
  end if;
  if exists (select 1 from public.refund_requests where order_id = p_order and status = 'pending') then
    raise exception 'You already asked for a refund. Wait for the shop to answer.';
  end if;
  if p_reason not in ('not_liking', 'wrong_size', 'defective', 'changed_mind', 'other') then raise exception 'Choose a reason.'; end if;
  if p_reason = 'other' and char_length(btrim(coalesce(p_details, ''))) < 5 then raise exception 'Say briefly what''s wrong.'; end if;
  if p_photo is not null and split_part(p_photo, '/', 2) <> auth.uid()::text then raise exception 'Invalid photo.'; end if;
  insert into public.refund_requests (order_id, reason, details, items, photo_path)
  values (p_order, p_reason, nullif(left(btrim(coalesce(p_details, '')), 500), ''), coalesce(p_items, '[]'::jsonb), p_photo)
  returning id into rid;
  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order', 'Refund requested · #' || upper(left(o.id::text, 8)),
      case p_reason when 'not_liking' then 'Not to their liking' when 'wrong_size' then 'Wrong size' when 'defective' then 'Defective'
                    when 'changed_mind' then 'Changed their mind' else 'Other' end
        || coalesce(': ' || nullif(btrim(coalesce(p_details, '')), ''), ''),
      dash.base || '/orders');
  end if;
  return rid;
end;
$$;
revoke all on function public.request_refund(uuid, text, text, jsonb, text) from public, anon;
grant execute on function public.request_refund(uuid, text, text, jsonb, text) to authenticated;

create or replace function public.decline_refund_request(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.refund_requests;
  o public.orders;
begin
  select * into r from public.refund_requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  select * into o from public.orders where id = r.order_id;
  if not public.store_access(o.seller_id, 'orders') then raise exception 'Not allowed.'; end if;
  if r.status <> 'pending' then raise exception 'This request was already answered.'; end if;
  if p_note is null or char_length(btrim(p_note)) < 3 then raise exception 'Tell the buyer why.'; end if;
  update public.refund_requests set status = 'declined', store_note = left(btrim(p_note), 300), decided_by = auth.uid(), decided_at = now()
  where id = p_id;
  perform public.notify_user(o.buyer_id, 'order', 'Refund not approved',
    format('Order #%s: %s', upper(left(o.id::text, 8)), btrim(p_note)), '/marketplace/orders/' || o.id);
end;
$$;
revoke all on function public.decline_refund_request(uuid, text) from public, anon;
grant execute on function public.decline_refund_request(uuid, text) to authenticated;

-- ── Royalty: credits from refunds lower the next remittance ──────────────
create or replace function public.submit_royalty_remittance(
  p_store uuid, p_method text, p_receipt_url text, p_reference text default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  rid uuid;
  total numeric;
  credit numeric;
  n integer;
  first_at timestamptz;
  last_at timestamptz;
  parts jsonb;
  bao uuid;
  store_name text;
begin
  if not public.store_access(p_store, 'reports') then
    raise exception 'You don''t have access to this store''s royalty.';
  end if;
  if p_method not in ('gcash', 'bank') then raise exception 'Choose GCash or bank transfer.'; end if;
  if coalesce(trim(p_receipt_url), '') = '' then raise exception 'Upload the payment receipt.'; end if;
  if exists (select 1 from public.royalty_remittances where store_id = p_store and status = 'pending') then
    raise exception 'A remittance is already waiting for BAO''s review.';
  end if;

  insert into public.royalty_remittances (store_id, method, receipt_url, reference_number, notes, submitted_by)
  values (p_store, p_method, trim(p_receipt_url), nullif(trim(p_reference), ''), nullif(trim(p_notes), ''), auth.uid())
  returning id into rid;

  update public.order_items oi set remittance_id = rid
  from public.orders o
  where o.id = oi.order_id
    and oi.royalty_store_id = p_store and oi.remittance_id is null
    and (o.status in ('paid', 'completed') or (o.status = 'ready_for_pickup' and coalesce(o.amount_paid, o.total) >= o.total));

  if p_store = public.main_supply_store() then
    update public.supply_request_items si set remittance_id = rid
    from public.supply_requests sr
    where sr.id = si.request_id and si.remittance_id is null and si.royalty_amount > 0
      and sr.status in ('paid', 'preparing', 'ready', 'out_for_delivery', 'completed');
  end if;

  select coalesce(sum(x.amt), 0), count(*), min(x.at), max(x.at) into total, n, first_at, last_at from (
    select oi.royalty_amount * oi.quantity as amt, o.created_at as at
    from public.order_items oi join public.orders o on o.id = oi.order_id where oi.remittance_id = rid
    union all
    select si.royalty_amount * si.quantity, coalesce(sr.paid_at, sr.created_at)
    from public.supply_request_items si join public.supply_requests sr on sr.id = si.request_id where si.remittance_id = rid
  ) x;
  if n = 0 or total <= 0 then
    raise exception 'There is no royalty from paid sales to remit yet.';
  end if;

  -- Royalty on money refunded since: taken off this remittance
  update public.royalty_credits set applied_remittance_id = rid where store_id = p_store and applied_remittance_id is null;
  select coalesce(sum(amount), 0) into credit from public.royalty_credits where applied_remittance_id = rid;

  select coalesce(jsonb_agg(x.b order by x.b->>'product', (x.b->>'rate')::numeric), '[]'::jsonb) into parts
  from (
    select jsonb_build_object(
      'product', oi.product_name,
      'rate',    oi.royalty_percentage,
      'items',   sum(oi.quantity),
      'gross',   sum(oi.unit_price * oi.quantity),
      'royalty', sum(oi.royalty_amount * oi.quantity),
      'collab',  oi.royalty_store_id is distinct from oi.seller_id and not public.is_branch_store(oi.seller_id),
      'branch',  public.is_branch_store(oi.seller_id),
      'store',   max(sp.org_name)) as b
    from public.order_items oi
    left join public.seller_profiles sp on sp.id = oi.seller_id
    where oi.remittance_id = rid
    group by oi.product_name, oi.royalty_percentage, oi.seller_id, oi.royalty_store_id
    union all
    select jsonb_build_object(
      'product', si.name || coalesce(' (' || si.size || ')', ''),
      'rate',    si.royalty_percentage,
      'items',   sum(si.quantity),
      'gross',   sum(si.unit_price * si.quantity),
      'royalty', sum(si.royalty_amount * si.quantity),
      'collab',  false,
      'branch',  public.is_branch_store(sr.requester_store_id),
      'supply',  true,
      'store',   max(sp.org_name))
    from public.supply_request_items si
    join public.supply_requests sr on sr.id = si.request_id
    left join public.seller_profiles sp on sp.id = sr.requester_store_id
    where si.remittance_id = rid
    group by si.name, si.size, si.royalty_percentage, sr.requester_store_id
    union all
    select jsonb_build_object('product', 'Credit for refunds', 'rate', null, 'items', count(*), 'gross', 0, 'royalty', -sum(amount),
                              'collab', false, 'branch', false, 'credit', true, 'store', null)
    from public.royalty_credits where applied_remittance_id = rid having count(*) > 0
  ) x;

  update public.royalty_remittances
  set amount = greatest(total - credit, 0), items_count = n, period_start = first_at, period_end = last_at, breakdown = parts
  where id = rid;

  select id into bao from public.dashboards where module = 'bao' limit 1;
  select org_name into store_name from public.seller_profiles where id = p_store;
  if bao is not null then
    perform public.notify_dashboard(bao, 'royalty', 'royalty', 'Royalty remittance to review',
      coalesce(store_name, 'A store') || ' remitted ₱' || to_char(greatest(total - credit, 0), 'FM999,999,990.00')
        || case when credit > 0 then ' (after ₱' || to_char(credit, 'FM999,999,990.00') || ' credit for refunds)' else '' end || '.',
      '/bao/remittances');
  end if;
  return rid;
end;
$$;

create or replace function public.review_royalty_remittance(p_id uuid, p_decision text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r record;
  dash record;
begin
  if not public.module_access('bao', 'royalty') then raise exception 'Only BAO can review remittances.'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Choose approve or reject.'; end if;

  update public.royalty_remittances
  set status = p_decision, bao_note = nullif(trim(p_note), ''), reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_id and status = 'pending'
  returning store_id, amount into r;
  if not found then raise exception 'This remittance was already reviewed.'; end if;

  if p_decision = 'rejected' then
    update public.order_items set remittance_id = null where remittance_id = p_id;
    if to_regclass('public.supply_request_items') is not null then
      update public.supply_request_items set remittance_id = null where remittance_id = p_id;
    end if;
    update public.royalty_credits set applied_remittance_id = null where applied_remittance_id = p_id; -- back for the next one
  end if;

  select * into dash from public.store_dashboard_path(r.store_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'reports', 'royalty',
      case p_decision when 'approved' then 'Royalty remittance approved' else 'Royalty remittance rejected' end,
      '₱' || to_char(r.amount, 'FM999,999,990.00') || coalesce(' — ' || nullif(trim(p_note), ''), ''),
      dash.base || '/royalty');
  end if;
end;
$$;

-- ── Interest Check: estimated price range ────────────────────────────────
alter table public.products add column if not exists est_price_min numeric(10,2);
alter table public.products add column if not exists est_price_max numeric(10,2);
alter table public.products add column if not exists est_price_note text;
alter table public.products drop constraint if exists products_est_price_check;
alter table public.products add constraint products_est_price_check check (
  (est_price_min is null or est_price_min >= 0) and (est_price_max is null or est_price_max >= 0)
  and (est_price_min is null or est_price_max is null or est_price_min <= est_price_max)
  and (est_price_note is null or char_length(est_price_note) <= 200)) not valid;

notify pgrst, 'reload schema';

-- Check
select to_regprocedure('public.record_refund(uuid,numeric,text,text,text,text,jsonb,boolean,uuid)') is not null as refund_fn,
       to_regclass('public.refund_requests') is not null as requests_table,
       to_regclass('public.royalty_credits') is not null as credits_table,
       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'products' and column_name = 'est_price_min') as estimate_cols;
