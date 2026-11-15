-- ============================================================
-- UniMerch — full setup for a NEW, empty Supabase project · PART 4 of 6
-- Contains: 32_performance.sql, 33_busy_days_downpayment.sql, 34_branch_names.sql, 35_support_chat.sql, 36_variant_options.sql, 37_bao_payment_options.sql, 38_both_downpayment_sell_until.sql, 39_chat_spam_limits.sql, 40_sale_end_notifications.sql
-- Run the parts IN ORDER (part 1, then 2, …). Each should end with "Success".
-- If a part shows an error, stop and send the error message. Don't skip ahead.
-- (Same content as scripts/setup_all.sql, split so each paste is small enough for the SQL Editor.)
-- ============================================================

-- ############################################################
-- ## 32_performance.sql
-- ############################################################

-- ============================================================
-- UniMerch — speed-up (indexes, faster row-level security) + royalty remittance
-- Run in Supabase SQL Editor AFTER 31_supply_office_branches.sql. Paste and run the WHOLE file. Safe to re-run.
-- Nothing is deleted. Section 3 adds the royalty remittance feature (see its notes); the rest only adds
-- indexes and rewrites how the security policies are evaluated (same rules, same results).
--
-- 1. Indexes for the queries the app runs most (marketplace listing, order lines, banners, chats).
--    order_items had none at all, yet every order permission check looks rows up by order_id.
-- 2. Security policies called functions such as auth.uid(), module_access('bao') and
--    store_access(seller_id) once PER ROW. On the products table every marketplace page ran a
--    dashboard lookup for every product. The policies are rewritten so each check runs ONCE per
--    query (Supabase advisor lint 0003 "auth_rls_initplan"):
--      auth.uid()                     → (select auth.uid())
--      is_staff() / is_admin() / …    → (select public.is_staff())
--      module_access('bao')           → (select public.module_access('bao'))
--      store_access(seller_id, 'x')   → seller_id in (select public.my_store_ids('x'))
--
-- If you re-run an older script that recreates policies, run this one again afterwards.
-- ============================================================

-- ── 1. Indexes ───────────────────────────────────────────────

-- Marketplace home, search and category pages: newest approved products
create index if not exists products_approved_created_idx on public.products (created_at desc) where status = 'approved';
create index if not exists products_approved_category_idx on public.products (category, created_at desc) where status = 'approved';

-- Order lines: permission checks (by order), store dashboards (by store), product history
create index if not exists order_items_order_idx   on public.order_items (order_id);
create index if not exists order_items_seller_idx  on public.order_items (seller_id);
create index if not exists order_items_product_idx on public.order_items (product_id);

-- "Near me" campus filter, banners per store, product chat, dashboards by module
create index if not exists seller_profiles_campus_idx  on public.seller_profiles (campus);
create index if not exists store_banners_seller_idx    on public.store_banners (seller_id);
create index if not exists product_messages_product_idx on public.product_messages (product_id, created_at);
create index if not exists dashboards_module_idx       on public.dashboards (module);
create index if not exists dashboard_members_dashboard_idx on public.dashboard_members (dashboard_id);

-- ── 2. Helper: the signed-in user's stores (used by the policies below) ──

-- The stores the signed-in user may act for (optionally: with permission p_perm).
-- Same rule as store_access(), but returned as one list so a policy can check it once per query.
create or replace function public.my_store_ids(p_perm text default null)
returns setof uuid language sql security definer set search_path = public stable as $$
  select d.store_id
  from public.dashboards d
  join public.dashboard_members m on m.dashboard_id = d.id
  where m.user_id = auth.uid() and d.store_id is not null
    and (m.is_main or p_perm is null or p_perm = any(m.permissions));
$$;

-- ── 3. Royalty: remittance to BAO, rate changes, Supply Office collaborations ──
--
-- How royalty works: BAO sets one rate (bao_settings.global_royalty_percentage). A product with the
-- official university logo carries that rate; buyers pay the listed price and, per unit sold,
-- round(price × rate ÷ 100, 2) goes to BAO (taken from the store's earnings).
--   • Each royalty sale line records its rate and the store that OWES it (royalty_store_id): the
--     selling store, or the Main Supply Office for products made in collaboration with it.
--   • A store remits the royalty of its PAID sales (paid / ready for pickup / completed) with a
--     receipt; BAO approves (those sales leave the balance, which resets) or rejects (they return).
--   • When BAO changes the rate, every logo listing and every sale not yet remitted moves to the
--     new rate. Sales inside a remittance (waiting or approved) keep the rate they were remitted at.

-- Products made with the Main Supply Office: the Supply Office pays the royalty, not the seller
alter table public.products add column if not exists supply_office_collab boolean not null default false;

create table if not exists public.royalty_remittances (
  id               uuid primary key default gen_random_uuid(),
  store_id         uuid not null references public.seller_profiles(id) on delete cascade,  -- the paying store
  amount           numeric(12,2) not null default 0,
  items_count      integer not null default 0,
  period_start     timestamptz,                         -- first and last sale included
  period_end       timestamptz,
  breakdown        jsonb not null default '[]'::jsonb,  -- per product and rate: product, rate, items, gross, royalty, collab, store
  method           text not null check (method in ('gcash','bank')),
  receipt_url      text not null,
  reference_number text,
  notes            text,
  status           text not null default 'pending' check (status in ('pending','approved','rejected')),
  submitted_by     uuid references auth.users(id) on delete set null,
  reviewed_by      uuid references auth.users(id) on delete set null,
  reviewed_at      timestamptz,
  bao_note         text,
  created_at       timestamptz not null default now()
);
create index if not exists royalty_remittances_store_idx  on public.royalty_remittances (store_id, created_at desc);
create index if not exists royalty_remittances_status_idx on public.royalty_remittances (status, created_at desc);
-- At most one remittance waiting for BAO per store
create unique index if not exists royalty_remittances_one_pending on public.royalty_remittances (store_id) where status = 'pending';

alter table public.royalty_remittances enable row level security;
-- Read only: remittances are created and reviewed through the functions below
drop policy if exists "stores read own remittances" on public.royalty_remittances;
create policy "stores read own remittances" on public.royalty_remittances
  for select using (store_id in (select public.my_store_ids()));
drop policy if exists "bao reads remittances" on public.royalty_remittances;
create policy "bao reads remittances" on public.royalty_remittances
  for select using ((select public.module_access('bao')));

-- Sale lines: the rate used, the store that owes the royalty, the remittance that paid it
alter table public.order_items add column if not exists royalty_percentage numeric(5,2);
alter table public.order_items add column if not exists royalty_store_id   uuid;
alter table public.order_items add column if not exists remittance_id      uuid references public.royalty_remittances(id) on delete set null;
create index if not exists order_items_royalty_open_idx on public.order_items (royalty_store_id) where remittance_id is null;
create index if not exists order_items_remittance_idx   on public.order_items (remittance_id);
-- Royalty collected in supply orders (scripts/31) is remitted by the Main office the same way
do $$ begin
  if to_regclass('public.supply_request_items') is not null then
    alter table public.supply_request_items add column if not exists remittance_id uuid references public.royalty_remittances(id) on delete set null;
  end if;
end $$;

-- Past royalty sales: owed by the store that sold them, at the rate they were recorded with
update public.order_items oi set
  royalty_store_id   = oi.seller_id,
  royalty_percentage = coalesce(
    (select p.royalty_percentage from public.products p where p.id = oi.product_id and p.is_royalty_product),
    round(oi.royalty_amount * 100 / nullif(oi.unit_price, 0), 2))
where oi.royalty_amount > 0 and oi.royalty_store_id is null;

-- Supply Office branches (module 'cashier') are supplied by the Main Supply Office, which pays the
-- royalty on everything they sell
create or replace function public.is_branch_store(p_store uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.dashboards where store_id = p_store and module = 'cashier');
$$;
create or replace function public.main_supply_store()
returns uuid language sql security definer set search_path = public stable as $$
  select store_id from public.dashboards where module = 'supply_office' and store_id is not null limit 1;
$$;

-- Product royalty fields always follow price and rate (also when size prices change)
create or replace function public.products_royalty_fields()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.is_royalty_product then
    new.royalty_amount := round(coalesce(new.price, 0) * coalesce(new.royalty_percentage, 0) / 100, 2);
    -- Collaborations and branch products: the Main Supply Office pays the royalty, so the seller
    -- receives the full price
    new.final_price := new.price - case when new.supply_office_collab or public.is_branch_store(new.seller_id) then 0 else new.royalty_amount end;
  else
    new.royalty_amount := 0;
    new.final_price := new.price;
  end if;
  return new;
end;
$$;
drop trigger if exists products_royalty_fields on public.products;
create trigger products_royalty_fields
  before insert or update of price, royalty_percentage, is_royalty_product, supply_office_collab on public.products
  for each row execute procedure public.products_royalty_fields();

-- Each new sale line of a logo product: record its rate and who owes the royalty
create or replace function public.order_items_royalty_owner()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p record;
begin
  new.remittance_id := null;  -- only submit_royalty_remittance() attaches lines to a remittance
  select is_royalty_product, royalty_percentage, supply_office_collab into p
  from public.products where id = new.product_id;
  if coalesce(p.is_royalty_product, false) then
    new.royalty_percentage := p.royalty_percentage;
    new.royalty_store_id := new.seller_id;
    -- Every branch sale: owed by the Main Supply Office
    if public.is_branch_store(new.seller_id) then
      new.royalty_store_id := coalesce(public.main_supply_store(), new.seller_id);
    end if;
    -- Collaboration products: the royalty was paid up front, per unit, in the supply order that
    -- brought their stock (scripts/31), so their sales carry none
    if p.supply_office_collab then
      new.royalty_store_id := null;
      new.royalty_percentage := null;
      new.royalty_amount := 0;
    end if;
  else
    new.royalty_store_id := null;
  end if;
  return new;
end;
$$;
drop trigger if exists order_items_royalty_owner on public.order_items;
create trigger order_items_royalty_owner before insert on public.order_items
  for each row execute procedure public.order_items_royalty_owner();

-- Branch sales not remitted yet move to the Main Supply Office (remittances already sent stay)
update public.order_items oi set royalty_store_id = public.main_supply_store()
where oi.royalty_store_id is not null and oi.remittance_id is null
  and public.is_branch_store(oi.seller_id) and public.main_supply_store() is not null
  and oi.royalty_store_id is distinct from public.main_supply_store();
-- Branch logo products: the branch keeps the full price
update public.products set price = price where is_royalty_product and public.is_branch_store(seller_id);

-- BAO changes the rate → every logo listing and every sale not yet remitted uses the new rate
create or replace function public.apply_royalty_rate()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.global_royalty_percentage is distinct from old.global_royalty_percentage then
    update public.products set royalty_percentage = new.global_royalty_percentage
    where is_royalty_product and royalty_percentage is distinct from new.global_royalty_percentage;

    update public.order_items set
      royalty_percentage = new.global_royalty_percentage,
      royalty_amount     = round(unit_price * new.global_royalty_percentage / 100, 2)
    where royalty_store_id is not null and remittance_id is null;
  end if;
  return new;
end;
$$;
drop trigger if exists apply_royalty_rate on public.bao_settings;
create trigger apply_royalty_rate after update on public.bao_settings
  for each row execute procedure public.apply_royalty_rate();

-- A store's royalty sales that are not remitted yet (or waiting in its pending remittance).
-- A function because the Supply Office owes royalty on other stores' orders, which it can't read.
drop function if exists public.royalty_lines(uuid);
create or replace function public.royalty_lines(p_store uuid)
returns table (
  item_id uuid, order_id uuid, ordered_at timestamptz, order_status text, product_name text,
  quantity integer, unit_price numeric, royalty_percentage numeric, royalty_amount numeric,
  origin_store uuid, origin_name text, collab boolean, remittance_id uuid, origin_branch boolean, fully_paid boolean,
  supply boolean
)
language plpgsql security definer set search_path = public stable as $$
#variable_conflict use_column
begin
  if not public.store_access(p_store, 'reports') then
    raise exception 'You don''t have access to this store''s royalty.';
  end if;
  return query
    select oi.id, oi.order_id, o.created_at, o.status, oi.product_name,
           oi.quantity, oi.unit_price, oi.royalty_percentage, oi.royalty_amount,
           oi.seller_id, sp.org_name, oi.royalty_store_id is distinct from oi.seller_id, oi.remittance_id,
           public.is_branch_store(oi.seller_id),
           o.status in ('paid', 'completed') or (o.status = 'ready_for_pickup' and coalesce(o.amount_paid, o.total) >= o.total),
           false
    from public.order_items oi
    join public.orders o on o.id = oi.order_id
    left join public.seller_profiles sp on sp.id = oi.seller_id
    left join public.royalty_remittances r on r.id = oi.remittance_id
    where oi.royalty_store_id = p_store
      and o.status not in ('cancelled', 'refunded')
      and (oi.remittance_id is null or r.status = 'pending')
    union all
    -- Paid supply orders' royalty (per unit × units ordered), owed by the Main office
    select si.id, si.request_id, coalesce(sr.paid_at, sr.created_at), 'paid'::text, si.name || coalesce(' (' || si.size || ')', ''),
           si.quantity, si.unit_price, si.royalty_percentage, si.royalty_amount,
           sr.requester_store_id, sp.org_name, false, si.remittance_id, public.is_branch_store(sr.requester_store_id), true, true
    from public.supply_request_items si
    join public.supply_requests sr on sr.id = si.request_id
    left join public.seller_profiles sp on sp.id = sr.requester_store_id
    left join public.royalty_remittances r on r.id = si.remittance_id
    where p_store = public.main_supply_store() and si.royalty_amount > 0
      and sr.status in ('paid', 'preparing', 'ready', 'out_for_delivery', 'completed')
      and (si.remittance_id is null or r.status = 'pending')
    order by 3 desc;
end;
$$;

-- A store remits the royalty of all its paid, not-yet-remitted sales (amount computed here, never sent)
create or replace function public.submit_royalty_remittance(
  p_store uuid, p_method text, p_receipt_url text, p_reference text default null, p_notes text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  rid uuid;
  total numeric;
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
    -- Fully paid sales only (a partly paid pre-order ready for pick up waits for its balance)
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
  ) x;

  update public.royalty_remittances
  set amount = total, items_count = n, period_start = first_at, period_end = last_at, breakdown = parts
  where id = rid;

  select id into bao from public.dashboards where module = 'bao' limit 1;
  select org_name into store_name from public.seller_profiles where id = p_store;
  if bao is not null then
    perform public.notify_dashboard(bao, 'royalty', 'royalty', 'Royalty remittance to review',
      coalesce(store_name, 'A store') || ' remitted ₱' || to_char(total, 'FM999,999,990.00') || '.', '/bao/remittances');
  end if;
  return rid;
end;
$$;

-- BAO approves (the sales stay remitted: the store's balance resets) or rejects (they return to the balance)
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

-- Product notifications (from 17_notifications.sql) + the Main Supply Office hears about
-- collaboration products the moment they go live
create or replace function public.notify_product_events()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  dash record;
  bao uuid;
  office uuid;
  store_name text;
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'pending' then
      select id into bao from public.dashboards where module = 'bao';
      if bao is not null then
        perform public.notify_dashboard(bao, 'approvals', 'product', 'Product awaiting approval', new.name, '/bao/approvals');
      end if;
    elsif tg_op = 'UPDATE' and new.status in ('approved','rejected','pulled') then
      select * into dash from public.store_dashboard_path(new.seller_id);
      if dash.dashboard_id is not null then
        perform public.notify_dashboard(dash.dashboard_id, 'products', 'product',
          case new.status when 'approved' then 'Product approved — now live' when 'rejected' then 'Product rejected by BAO' else 'Product pulled out by BAO' end,
          new.name || coalesce(' — ' || new.bao_comment, ''), dash.base || '/products');
      end if;
      if new.status = 'approved' and new.supply_office_collab then
        select id into office from public.dashboards where module = 'supply_office' limit 1;
        select org_name into store_name from public.seller_profiles where id = new.seller_id;
        if office is not null then
          perform public.notify_dashboard(office, 'products', 'product', 'Collaboration product now live',
            new.name || ' by ' || coalesce(store_name, 'an organization') || ' — its royalty is paid by the Supply Office.',
            '/supply-office/royalty');
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists notify_product_events on public.products;
create trigger notify_product_events after insert or update of status on public.products
  for each row execute procedure public.notify_product_events();

-- ── 3b. Message a store without picking a product ─────────────
-- The storefront's "Contact Seller" button opens a general chat with the store (start_conversation
-- needs a product). One general conversation per buyer and store; products can be shared inside it.
create or replace function public.start_store_conversation(p_store uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  store_name text;
  conv uuid;
begin
  if me is null then raise exception 'Sign in to message the seller.'; end if;
  select coalesce(org_name, 'the seller') into store_name
  from public.seller_profiles where id = p_store and status = 'active';
  if store_name is null then raise exception 'This store is not available.'; end if;
  if public.store_access(p_store) then raise exception 'You can''t message your own store.'; end if;

  -- unique (buyer, store, product) doesn't match rows without a product, so look it up here
  select id into conv from public.conversations where buyer_id = me and seller_id = p_store and product_id is null;
  if conv is not null then return conv; end if;

  insert into public.conversations (buyer_id, seller_id, product_id, status)
  values (me, p_store, null, 'open')
  returning id into conv;

  insert into public.conversation_messages (conversation_id, kind, content, is_read)
  values (conv, 'system', 'You are now chatting with ' || store_name || '.', true);
  return conv;
end;
$$;
grant execute on function public.start_store_conversation(uuid) to authenticated;

-- ── 3c. Log every login-email change (Verification Admin → Activity Logs) ──
-- Store accounts (Seller, Supply Office and its branches) change their email instantly; other users
-- confirm it from the new address first. Either way this records the change the moment it actually
-- happens. Logging never blocks the change itself.
create or replace function public.log_email_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email then
    begin
      insert into public.verification_audit_log (user_id, action, reason)
      select new.id, 'email_changed', coalesce(old.email, '—') || ' → ' || coalesce(new.email, '—')
      where exists (select 1 from public.profiles where id = new.id);
    exception when others then
      raise warning 'Email change not logged for %: %', new.id, sqlerrm;
    end;
  end if;
  return new;
end;
$$;
drop trigger if exists log_email_change on auth.users;
create trigger log_email_change after update of email on auth.users
  for each row execute procedure public.log_email_change();

-- ── 3d. Official Campus → College → Program catalog ─────────────────────
-- Profiles keep their campus / department / course columns, which now hold catalog codes
-- (lib/campus-catalog.ts): department = college code ("bulan.cict"), course = program code ("bulan.bsit").
-- Baribag Extension is part of the Main campus: shown separately only for a student's identity;
-- for stores, product restrictions and filters it counts as Main.

-- A store's college (optional: campus-wide organizations have none)
alter table public.seller_profiles add column if not exists department text;

-- Stores and branches on Baribag belong to the Main campus
update public.seller_profiles set campus = 'sorsogon_city_main' where campus = 'sorsogon_city_baribag';
update public.dashboards set campus = 'sorsogon_city_main' where campus = 'sorsogon_city_baribag';

-- Restricted products: products.allowed_roles holds role tokens (student, faculty, staff, guest) and,
-- optionally, "campus:<campus>", "college:<code>", "program:<code>". A buyer must match a role AND,
-- when places are listed, be verified with a matching campus, college or program.
create or replace function public.viewer_role_allowed(allowed text[])
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (
        (coalesce(p.is_identity_verified, false) and p.affiliation = any(allowed))
        or ('guest' = any(allowed) and (not coalesce(p.is_identity_verified, false) or p.affiliation = 'external'))
      )
      and (
        not exists (select 1 from unnest(allowed) t where t like '%:%')
        or (coalesce(p.is_identity_verified, false) and (
             ('campus:' || case when p.campus = 'sorsogon_city_baribag' then 'sorsogon_city_main' else p.campus end) = any(allowed)
          or ('college:' || p.department) = any(allowed)
          or ('program:' || p.course) = any(allowed)
        ))
      )
  );
$$;

-- Users can't change their own account standing; verified users change identity only through
-- re-verification — except replacing old typed-in course / department text with the official
-- catalog entry (a catalog code looks like "bulan.bsit"), which keeps them verified and is
-- still recorded in profile_change_log.
create or replace function public.guard_profile_verification()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  code_re constant text := '^[a-z]+\.[a-z0-9-]+$';
begin
  if auth.uid() is null or public.is_staff() then
    return new;
  end if;
  if new.role is distinct from old.role then
    raise exception 'Only an administrator can change account roles';
  end if;
  if new.account_status is distinct from old.account_status then
    raise exception 'Only the Verification Admin can change account standing';
  end if;
  if new.is_identity_verified is distinct from old.is_identity_verified
     or (new.verification_status = 'approved' and old.verification_status is distinct from 'approved') then
    raise exception 'Only a Verification Admin can verify an account';
  end if;
  if coalesce(old.is_identity_verified, false) and (
       new.affiliation is distinct from old.affiliation
    or new.full_name is distinct from old.full_name
    or new.student_employee_id is distinct from old.student_employee_id
    or (new.course is distinct from old.course
        and not (coalesce(old.course, '') !~ code_re and coalesce(new.course, '') ~ code_re))
    or (new.department is distinct from old.department
        and not (coalesce(old.department, '') !~ code_re and coalesce(new.department, '') ~ code_re))
  ) then
    raise exception 'Changing your name, I.D. number, course or department requires re-verification';
  end if;
  return new;
end;
$$;

-- One-time match of old typed-in values to the catalog (only when exactly one entry fits;
-- Main and Baribag count as one campus). Generated from lib/campus-catalog.ts.
create temp table if not exists _catalog_colleges (code text, campus text, keys text[]);
create temp table if not exists _catalog_programs (code text, college text, campus text, keys text[]);
truncate _catalog_colleges;
truncate _catalog_programs;
insert into _catalog_colleges (code, campus, keys) values
  ('main.coted', 'sorsogon_city_main', array['coted','collegeofteachereducation','collegeofteachereducationcoted','cotedcollegeofteachereducation']),
  ('main.chs', 'sorsogon_city_main', array['chs','collegeofhealthsciences','collegeofhealthscienceschs','chscollegeofhealthsciences']),
  ('main.cot', 'sorsogon_city_main', array['cot','collegeoftechnology','collegeoftechnologycot','cotcollegeoftechnology']),
  ('main.cbm', 'sorsogon_city_main', array['cbm','collegeofbusinessandmanagement','collegeofbusinessandmanagementcbm','cbmcollegeofbusinessandmanagement']),
  ('main.cs', 'sorsogon_city_main', array['cs','collegeofscience','collegeofsciencecs','cscollegeofscience']),
  ('main.sgs', 'sorsogon_city_main', array['sgs','schoolofgraduatestudies','schoolofgraduatestudiessgs','sgsschoolofgraduatestudies']),
  ('baribag.cea', 'sorsogon_city_baribag', array['cea','collegeofengineeringandarchitecture','collegeofengineeringandarchitecturecea','ceacollegeofengineeringandarchitecture']),
  ('bulan.cict', 'bulan', array['cict','collegeofinformationandcommunicationstechnology','collegeofinformationandcommunicationstechnologycict','cictcollegeofinformationandcommunicationstechnology']),
  ('bulan.cbme', 'bulan', array['cbme','collegeofbusinessmanagementandeducation','collegeofbusinessmanagementandeducationcbme','cbmecollegeofbusinessmanagementandeducation']),
  ('castilla.ca', 'castilla', array['ca','collegeofagriculture','collegeofagricultureca','cacollegeofagriculture']),
  ('magallanes.cfms', 'magallanes', array['cfms','collegeoffisheriesandmarinesciences','collegeoffisheriesandmarinesciencescfms','cfmscollegeoffisheriesandmarinesciences']),
  ('magallanes.coed', 'magallanes', array['coed','collegeofeducation','collegeofeducationcoed','coedcollegeofeducation']);
insert into _catalog_programs (code, college, campus, keys) values
  ('main.beed', 'main.coted', 'sorsogon_city_main', array['beed','bachelorofelementaryeducation','bachelorofelementaryeducationbeed','belementaryeducation']),
  ('main.bcaed', 'main.coted', 'sorsogon_city_main', array['bcaed','bachelorofcultureandartseducation','bachelorofcultureandartseducationbcaed','bcultureandartseducation']),
  ('main.bped', 'main.coted', 'sorsogon_city_main', array['bped','bachelorofphysicaleducation','bachelorofphysicaleducationbped','bphysicaleducation']),
  ('main.bsed-english', 'main.coted', 'sorsogon_city_main', array['bsedenglish','bachelorofsecondaryeducationmajorinenglish','bachelorofsecondaryeducationmajorinenglishbsedenglish','bsecondaryeducationmajorinenglish','bachelorofsecondaryeducationenglish']),
  ('main.bsed-math', 'main.coted', 'sorsogon_city_main', array['bsedmath','bachelorofsecondaryeducationmajorinmathematics','bachelorofsecondaryeducationmajorinmathematicsbsedmath','bsecondaryeducationmajorinmathematics','bachelorofsecondaryeducationmathematics']),
  ('main.bsed-science', 'main.coted', 'sorsogon_city_main', array['bsedscience','bachelorofsecondaryeducationmajorinscience','bachelorofsecondaryeducationmajorinsciencebsedscience','bsecondaryeducationmajorinscience','bachelorofsecondaryeducationscience']),
  ('main.bsed-filipino', 'main.coted', 'sorsogon_city_main', array['bsedfilipino','bachelorofsecondaryeducationmajorinfilipino','bachelorofsecondaryeducationmajorinfilipinobsedfilipino','bsecondaryeducationmajorinfilipino','bachelorofsecondaryeducationfilipino']),
  ('main.bsed-socstud', 'main.coted', 'sorsogon_city_main', array['bsedsocialstudies','bachelorofsecondaryeducationmajorinsocialstudies','bachelorofsecondaryeducationmajorinsocialstudiesbsedsocialstudies','bsecondaryeducationmajorinsocialstudies','bachelorofsecondaryeducationsocialstudies']),
  ('main.bs-midwifery', 'main.coted', 'sorsogon_city_main', array['bsmidwifery','bachelorofscienceinmidwifery','bachelorofscienceinmidwiferybsmidwifery']),
  ('main.bsn', 'main.chs', 'sorsogon_city_main', array['bsn','bachelorofscienceinnursing','bachelorofscienceinnursingbsn','bsnursing']),
  ('main.btvte', 'main.cot', 'sorsogon_city_main', array['btvte','bacheloroftechnicalvocationalteachereducation','bacheloroftechnicalvocationalteachereducationbtvte','btechnicalvocationalteachereducation']),
  ('main.bt-drafting', 'main.cot', 'sorsogon_city_main', array['btdrafting','bacheloroftechnologymajorinarchitecturaldrafting','bacheloroftechnologymajorinarchitecturaldraftingbtdrafting','btechnologymajorinarchitecturaldrafting','bacheloroftechnologyarchitecturaldrafting']),
  ('main.bt-automotive', 'main.cot', 'sorsogon_city_main', array['btautomotive','bacheloroftechnologymajorinautomotivetechnology','bacheloroftechnologymajorinautomotivetechnologybtautomotive','btechnologymajorinautomotivetechnology','bacheloroftechnologyautomotivetechnology']),
  ('main.bt-civil', 'main.cot', 'sorsogon_city_main', array['btcivil','bacheloroftechnologymajorinciviltechnology','bacheloroftechnologymajorinciviltechnologybtcivil','btechnologymajorinciviltechnology','bacheloroftechnologyciviltechnology']),
  ('main.bt-electrical', 'main.cot', 'sorsogon_city_main', array['btelectrical','bacheloroftechnologymajorinelectricaltechnology','bacheloroftechnologymajorinelectricaltechnologybtelectrical','btechnologymajorinelectricaltechnology','bacheloroftechnologyelectricaltechnology']),
  ('main.bt-electronics', 'main.cot', 'sorsogon_city_main', array['btelectronics','bacheloroftechnologymajorinelectronicstechnology','bacheloroftechnologymajorinelectronicstechnologybtelectronics','btechnologymajorinelectronicstechnology','bacheloroftechnologyelectronicstechnology']),
  ('main.bt-garment', 'main.cot', 'sorsogon_city_main', array['btgarment','bacheloroftechnologymajoringarmenttechnology','bacheloroftechnologymajoringarmenttechnologybtgarment','btechnologymajoringarmenttechnology','bacheloroftechnologygarmenttechnology']),
  ('main.bt-mechanical', 'main.cot', 'sorsogon_city_main', array['btmechanical','bacheloroftechnologymajorinmechanicaltechnology','bacheloroftechnologymajorinmechanicaltechnologybtmechanical','btechnologymajorinmechanicaltechnology','bacheloroftechnologymechanicaltechnology']),
  ('main.bt-welding', 'main.cot', 'sorsogon_city_main', array['btwelding','bacheloroftechnologymajorinweldingfabrication','bacheloroftechnologymajorinweldingfabricationbtwelding','btechnologymajorinweldingfabrication','bacheloroftechnologyweldingfabrication']),
  ('main.bsa', 'main.cbm', 'sorsogon_city_main', array['bsa','bachelorofscienceinaccountancy','bachelorofscienceinaccountancybsa','bsaccountancy']),
  ('main.bs-entrep', 'main.cbm', 'sorsogon_city_main', array['bsentrep','bachelorofscienceinentrepreneurship','bachelorofscienceinentrepreneurshipbsentrep','bsentrepreneurship']),
  ('main.bstm', 'main.cbm', 'sorsogon_city_main', array['bstm','bachelorofscienceintourismmanagement','bachelorofscienceintourismmanagementbstm','bstourismmanagement']),
  ('main.bshm', 'main.cbm', 'sorsogon_city_main', array['bshm','bachelorofscienceinhospitalitymanagement','bachelorofscienceinhospitalitymanagementbshm','bshospitalitymanagement']),
  ('main.bs-bio', 'main.cs', 'sorsogon_city_main', array['bsbiology','bachelorofscienceinbiology','bachelorofscienceinbiologybsbiology']),
  ('main.dpa', 'main.sgs', 'sorsogon_city_main', array['dpa','doctorofpublicadministration','doctorofpublicadministrationdpa']),
  ('main.edd-elm', 'main.sgs', 'sorsogon_city_main', array['eddelm','doctorofeducationmajorineducationalleadershipandmanagement','doctorofeducationmajorineducationalleadershipandmanagementeddelm','doctorofeducationeducationalleadershipandmanagement']),
  ('main.phd-langed', 'main.sgs', 'sorsogon_city_main', array['phdlanguageed','doctorofphilosophymajorinlanguageeducation','doctorofphilosophymajorinlanguageeducationphdlanguageed','doctorofphilosophylanguageeducation']),
  ('main.phd-filipino', 'main.sgs', 'sorsogon_city_main', array['phdfilipino','doctorofphilosophymajorinfilipino','doctorofphilosophymajorinfilipinophdfilipino','doctorofphilosophyfilipino']),
  ('main.phd-mathed', 'main.sgs', 'sorsogon_city_main', array['phdmathed','doctorofphilosophymajorinmathematicseducation','doctorofphilosophymajorinmathematicseducationphdmathed','doctorofphilosophymathematicseducation']),
  ('main.maed-math', 'main.sgs', 'sorsogon_city_main', array['maedmath','masterofartsineducationmajorinmathematics','masterofartsineducationmajorinmathematicsmaedmath','masterofartsineducationmathematics']),
  ('main.maed-english', 'main.sgs', 'sorsogon_city_main', array['maedenglish','masterofartsineducationmajorinenglish','masterofartsineducationmajorinenglishmaedenglish','masterofartsineducationenglish']),
  ('main.maed-filipino', 'main.sgs', 'sorsogon_city_main', array['maedfilipino','masterofartsineducationmajorinfilipino','masterofartsineducationmajorinfilipinomaedfilipino','masterofartsineducationfilipino']),
  ('main.maed-science', 'main.sgs', 'sorsogon_city_main', array['maedscienceed','masterofartsineducationmajorinscienceeducation','masterofartsineducationmajorinscienceeducationmaedscienceed','masterofartsineducationscienceeducation']),
  ('main.mat-tech', 'main.sgs', 'sorsogon_city_main', array['mattechnologyed','masterofartsinteachingmajorintechnologyeducation','masterofartsinteachingmajorintechnologyeducationmattechnologyed','masterofartsinteachingtechnologyeducation']),
  ('main.mat-the', 'main.sgs', 'sorsogon_city_main', array['matthe','masterofartsinteachingmajorintechnologyandhomeeconomics','masterofartsinteachingmajorintechnologyandhomeeconomicsmatthe','masterofartsinteachingtechnologyandhomeeconomics']),
  ('main.mpa', 'main.sgs', 'sorsogon_city_main', array['mpa','masterofpublicadministration','masterofpublicadministrationmpa']),
  ('main.mam', 'main.sgs', 'sorsogon_city_main', array['mam','masterofartsinmanagement','masterofartsinmanagementmam']),
  ('baribag.bs-archi', 'baribag.cea', 'sorsogon_city_baribag', array['bsarchi','bachelorofscienceinarchitecture','bachelorofscienceinarchitecturebsarchi','bsarchitecture']),
  ('baribag.bsce', 'baribag.cea', 'sorsogon_city_baribag', array['bsce','bachelorofscienceincivilengineering','bachelorofscienceincivilengineeringbsce','bscivilengineering']),
  ('baribag.bsee', 'baribag.cea', 'sorsogon_city_baribag', array['bsee','bachelorofscienceinelectricalengineering','bachelorofscienceinelectricalengineeringbsee','bselectricalengineering']),
  ('baribag.bsece', 'baribag.cea', 'sorsogon_city_baribag', array['bsece','bachelorofscienceinelectronicsengineering','bachelorofscienceinelectronicsengineeringbsece','bselectronicsengineering']),
  ('baribag.bsme', 'baribag.cea', 'sorsogon_city_baribag', array['bsme','bachelorofscienceinmechanicalengineering','bachelorofscienceinmechanicalengineeringbsme','bsmechanicalengineering']),
  ('bulan.bscs', 'bulan.cict', 'bulan', array['bscs','bachelorofscienceincomputerscience','bachelorofscienceincomputersciencebscs','bscomputerscience']),
  ('bulan.bsit', 'bulan.cict', 'bulan', array['bsit','bachelorofscienceininformationtechnology','bachelorofscienceininformationtechnologybsit','bsinformationtechnology']),
  ('bulan.bsis', 'bulan.cict', 'bulan', array['bsis','bachelorofscienceininformationsystems','bachelorofscienceininformationsystemsbsis','bsinformationsystems']),
  ('bulan.bsais', 'bulan.cict', 'bulan', array['bsais','bachelorofscienceinaccountinginformationsystem','bachelorofscienceinaccountinginformationsystembsais','bsaccountinginformationsystem']),
  ('bulan.bsa', 'bulan.cbme', 'bulan', array['bsa','bachelorofscienceinaccountancy','bachelorofscienceinaccountancybsa','bsaccountancy']),
  ('bulan.bpa', 'bulan.cbme', 'bulan', array['bpa','bachelorinpublicadministration','bachelorinpublicadministrationbpa']),
  ('bulan.bsed', 'bulan.cbme', 'bulan', array['bsed','bachelorofsecondaryeducation','bachelorofsecondaryeducationbsed','bsecondaryeducation']),
  ('castilla.bsa-crop', 'castilla.ca', 'castilla', array['bsacropscience','bachelorofscienceinagriculturemajorincropscience','bachelorofscienceinagriculturemajorincropsciencebsacropscience','bsagriculturemajorincropscience','bachelorofscienceinagriculturecropscience','bsagriculturecropscience']),
  ('castilla.bsa-animal', 'castilla.ca', 'castilla', array['bsaanimalscience','bachelorofscienceinagriculturemajorinanimalscience','bachelorofscienceinagriculturemajorinanimalsciencebsaanimalscience','bsagriculturemajorinanimalscience','bachelorofscienceinagricultureanimalscience','bsagricultureanimalscience']),
  ('castilla.bsa-aged', 'castilla.ca', 'castilla', array['bsaagrieducation','bachelorofscienceinagriculturemajorinagriculturaleducation','bachelorofscienceinagriculturemajorinagriculturaleducationbsaagrieducation','bsagriculturemajorinagriculturaleducation','bachelorofscienceinagricultureagriculturaleducation','bsagricultureagriculturaleducation']),
  ('castilla.bsab', 'castilla.ca', 'castilla', array['bsab','bachelorofscienceinagribusiness','bachelorofscienceinagribusinessbsab','bsagribusiness']),
  ('castilla.bsabe', 'castilla.ca', 'castilla', array['bsabe','bachelorofscienceinagriculturalandbiosystemsengineering','bachelorofscienceinagriculturalandbiosystemsengineeringbsabe','bsagriculturalandbiosystemsengineering']),
  ('magallanes.bsfi', 'magallanes.cfms', 'magallanes', array['bsfi','bachelorofscienceinfisheries','bachelorofscienceinfisheriesbsfi','bsfisheries']),
  ('magallanes.bs-marbio', 'magallanes.cfms', 'magallanes', array['bsmarinebiology','bachelorofscienceinmarinebiology','bachelorofscienceinmarinebiologybsmarinebiology']),
  ('magallanes.bs-entrep-fish', 'magallanes.cfms', 'magallanes', array['bsentrepfisheriesbusiness','bachelorofscienceinentrepreneurshipfisheriesbusiness','bachelorofscienceinentrepreneurshipfisheriesbusinessbsentrepfisheriesbusiness','bsentrepreneurshipfisheriesbusiness']),
  ('magallanes.beed', 'magallanes.coed', 'magallanes', array['beed','bachelorofelementaryeducation','bachelorofelementaryeducationbeed','belementaryeducation']),
  ('magallanes.bsed-science', 'magallanes.coed', 'magallanes', array['bsedsciences','bachelorofsecondaryeducationmajorinsciences','bachelorofsecondaryeducationmajorinsciencesbsedsciences','bsecondaryeducationmajorinsciences','bachelorofsecondaryeducationsciences']);

create or replace function pg_temp.norm(t text) returns text language sql immutable as
  $$ select lower(regexp_replace(coalesce(t, ''), '[^a-zA-Z0-9]', '', 'g')) $$;
create or replace function pg_temp.same_campus(a text, b text) returns boolean language sql immutable as
  $$ select a is null or b is null
            or replace(a, 'sorsogon_city_baribag', 'sorsogon_city_main') = replace(b, 'sorsogon_city_baribag', 'sorsogon_city_main') $$;

-- Programs (and the campus that goes with them)
with m as (
  select p.id, min(c.code) as code, min(c.campus) as campus
  from public.profiles p
  join _catalog_programs c on pg_temp.norm(p.course) = any(c.keys) and pg_temp.same_campus(p.campus, c.campus)
  where p.course is not null and p.course !~ '^[a-z]+\.[a-z0-9-]+$'
  group by p.id having count(*) = 1
)
update public.profiles p set course = m.code, campus = m.campus from m where p.id = m.id;

-- Colleges: typed name/abbreviation, or the college of the matched program
with m as (
  select p.id, min(c.code) as code, min(c.campus) as campus
  from public.profiles p
  join _catalog_colleges c on pg_temp.norm(p.department) = any(c.keys) and pg_temp.same_campus(p.campus, c.campus)
  where p.department is not null and p.department !~ '^[a-z]+\.[a-z0-9-]+$'
  group by p.id having count(*) = 1
)
update public.profiles p set department = m.code, campus = m.campus from m where p.id = m.id;
update public.profiles p set department = c.college
from _catalog_programs c
where c.code = p.course and (p.department is null or p.department !~ '^[a-z]+\.[a-z0-9-]+$');

-- Verification requests (shown to the Verification Admin) — matched within the applicant's campus
with m as (
  select r.id, min(c.code) as code
  from public.verification_requests r
  join public.profiles p on p.id = r.user_id
  join _catalog_programs c on pg_temp.norm(r.course) = any(c.keys) and pg_temp.same_campus(p.campus, c.campus)
  where r.course is not null and r.course !~ '^[a-z]+\.[a-z0-9-]+$'
  group by r.id having count(*) = 1
)
update public.verification_requests r set course = m.code from m where r.id = m.id;
with m as (
  select r.id, min(c.code) as code
  from public.verification_requests r
  join public.profiles p on p.id = r.user_id
  join _catalog_colleges c on pg_temp.norm(r.department) = any(c.keys) and pg_temp.same_campus(p.campus, c.campus)
  where r.department is not null and r.department !~ '^[a-z]+\.[a-z0-9-]+$'
  group by r.id having count(*) = 1
)
update public.verification_requests r set department = m.code from m where r.id = m.id;

-- Supply Office branches that serve one department
with m as (
  select d.id, min(c.code) as code
  from public.dashboards d
  join _catalog_colleges c on pg_temp.norm(d.department) = any(c.keys) and pg_temp.same_campus(d.campus, c.campus)
  where d.department is not null and d.department !~ '^[a-z]+\.[a-z0-9-]+$'
  group by d.id having count(*) = 1
)
update public.dashboards d set department = m.code from m where d.id = m.id;

-- Everyone whose identity still isn't on the official list is asked (once) to update it
insert into public.notifications (user_id, kind, title, body, href)
select p.id, 'info', 'Update your campus, college and course',
       'SorSU''s official list of campuses, colleges and programs is now used for your identity and for items limited to a campus, college or program. Please choose yours in My Account.',
       '/marketplace/account'
from public.profiles p
where p.affiliation in ('student', 'faculty', 'staff')
  and not (
    p.campus in ('sorsogon_city_main', 'sorsogon_city_baribag', 'bulan', 'castilla', 'magallanes')
    and exists (select 1 from _catalog_colleges c where c.code = p.department and c.campus = p.campus)
    and (p.affiliation <> 'student' or exists (select 1 from _catalog_programs c where c.code = p.course and c.college = p.department))
  )
  and not exists (select 1 from public.notifications n where n.user_id = p.id and n.title = 'Update your campus, college and course');

-- ── 3e. Number badges on the menus ─────────────────────────────────────────
-- What's new or waiting for this dashboard (or this buyer). Keys are the page paths under the
-- dashboard (e.g. "orders" → /seller/orders). The menu asks once per page, after the page shows.
-- Each count is skipped (left out) if its table isn't there yet.
create or replace function public.nav_badges(p_dashboard uuid)
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare
  d record;
  out jsonb := '{}'::jsonb;
  n integer;
begin
  select dd.id, dd.module, dd.store_id into d
  from public.dashboards dd join public.dashboard_members m on m.dashboard_id = dd.id
  where dd.id = p_dashboard and m.user_id = auth.uid();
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
    begin
      select count(*) into n from public.products where status = 'pending';
      out := out || jsonb_build_object('approvals', n);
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
  end if;
  return out;
end;
$$;
grant execute on function public.nav_badges(uuid) to authenticated;

-- Buyers: orders to pick up (or to choose a pick-up day for) and conversations with unread replies
create or replace function public.buyer_badges()
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare
  out jsonb := '{}'::jsonb;
  n integer;
begin
  if auth.uid() is null then return out; end if;
  begin
    select count(*) into n from public.orders where buyer_id = auth.uid() and status = 'ready_for_pickup';
    out := out || jsonb_build_object('orders', n);
  exception when others then null; end;
  begin
    select count(distinct c.id) into n from public.conversations c
    join public.conversation_messages cm on cm.conversation_id = c.id
    where c.buyer_id = auth.uid() and not cm.is_read and cm.from_store and cm.kind <> 'system';
    out := out || jsonb_build_object('messages', n);
  exception when others then null; end;
  return out;
end;
$$;
grant execute on function public.buyer_badges() to authenticated;

-- ── 3f. Internal helpers can't be called from the app ─────────────────────────
-- These run with the owner's rights and take their message / recipients as arguments, so called
-- directly they would let anyone send any notification (with any link) to any user or dashboard.
-- Only the database's own functions (all SECURITY DEFINER) call them, and those still can.
revoke all on function public.notify_user(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.notify_dashboard(uuid, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.wants_notification(uuid, text) from public, anon, authenticated;
revoke all on function public.store_dashboard_path(uuid) from public, anon, authenticated;
-- Housekeeping the app runs for signed-in people only
revoke all on function public.expire_overdue_preorders() from public, anon;
grant execute on function public.expire_overdue_preorders() to authenticated;
revoke all on function public.close_inactive_conversations() from public, anon;
grant execute on function public.close_inactive_conversations() to authenticated;

-- ── 4. Faster security checks for every policy ───────────────

-- Rewrites one policy expression (temporary helper, gone when this run ends)
create or replace function pg_temp.fast_policy_expr(e text)
returns text language plpgsql immutable as $$
begin
  if e is null then return null; end if;

  -- auth.uid() / auth.role(): once per query (skip ones already wrapped in a SELECT)
  e := regexp_replace(e, '(?<!SELECT )auth\.(uid|role)\(\)', '(select auth.\1())', 'g');

  -- Helpers that only look at the signed-in user
  e := regexp_replace(e,
    '(?<!SELECT )(?<![[:alnum:]_.])(public\.)?(is_staff|is_admin|is_verification_admin|is_verification_main|account_in_good_standing)\(\)',
    '(select public.\2())', 'g');

  -- module_access('<module>'[, '<perm>']) with fixed arguments
  e := regexp_replace(e,
    '(?<!SELECT )(?<![[:alnum:]_.])(public\.)?module_access\((''[a-z_]+''::text(, (''[a-z_]+''|NULL)::text)?)\)',
    '(select public.module_access(\2))', 'g');

  -- store_access(<column>[, '<perm>']) → one list of the user's stores. Left alone under NOT,
  -- where "unknown" (a NULL column) would behave differently from false.
  if e !~* 'not\s+\(?\s*(public\.)?store_access' then
    e := regexp_replace(e,
      '(?<![[:alnum:]_.])(public\.)?store_access\(([a-z_][[:alnum:]_.]*)\)',
      '(\2 in (select public.my_store_ids()))', 'g');
    e := regexp_replace(e,
      '(?<![[:alnum:]_.])(public\.)?store_access\(([a-z_][[:alnum:]_.]*), (''[a-z_]+''::text)\)',
      '(\2 in (select public.my_store_ids(\3)))', 'g');
  end if;
  return e;
end;
$$;

do $$
declare
  p record;
  new_using text;
  new_check text;
  changed int := 0;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname in ('public', 'storage')
  loop
    new_using := pg_temp.fast_policy_expr(p.qual);
    new_check := pg_temp.fast_policy_expr(p.with_check);
    if new_using is distinct from p.qual or new_check is distinct from p.with_check then
      begin
        if new_using is distinct from p.qual then
          execute format('alter policy %I on %I.%I using (%s)', p.policyname, p.schemaname, p.tablename, new_using);
        end if;
        if new_check is distinct from p.with_check then
          execute format('alter policy %I on %I.%I with check (%s)', p.policyname, p.schemaname, p.tablename, new_check);
        end if;
        changed := changed + 1;
      exception when others then
        raise notice 'Skipped "%" on %.%: %', p.policyname, p.schemaname, p.tablename, sqlerrm;
      end;
    end if;
  end loop;
  raise notice 'Policies sped up: %', changed;
end $$;

-- Fresh planner statistics for the new indexes
analyze public.products;
analyze public.order_items;
analyze public.orders;
analyze public.seller_profiles;
analyze public.dashboards;
analyze public.dashboard_members;
analyze public.profiles;

notify pgrst, 'reload schema';

-- Check: policies that still run a check per row (should only list row-specific ones, such as
-- conversation_role(conversation_id) or viewer_role_allowed(allowed_roles))
select tablename, policyname, coalesce(qual, with_check) as rule
from pg_policies
where schemaname in ('public', 'storage')
  and (
    (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ '(?<!SELECT )auth\.uid\(\)'
    or (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ '(?<![[:alnum:]_.])(public\.)?store_access\([a-z_]'
  )
order by tablename, policyname;


-- ############################################################
-- ## 33_busy_days_downpayment.sql
-- ############################################################

-- ============================================================
-- UniMerch — pre-order busy days, seller-chosen downpayment, 3% royalty
-- Run in Supabase SQL Editor AFTER 32_performance.sql. Paste the WHOLE file. Safe to re-run.
--
--   • seller_profiles.preorder_downpayment — 50 or 100 (% paid online), chosen by the pre-order seller
--   • seller_busy_dates                    — days (or ranges) the shop can't serve pick-ups; the seller sets and cancels them
--   • set_preorder_pickup()                — buyers can't choose a busy day; if every day in the window is busy, they may choose up to 7 days later
--   • expire_overdue_preorders()           — a pick-up deadline that falls on a busy day moves to the next free day: no cancellation, no penalty
--   • bao_settings                         — royalty back to 3%
-- ============================================================

alter table public.seller_profiles add column if not exists preorder_downpayment integer not null default 100;
alter table public.seller_profiles drop constraint if exists seller_preorder_downpayment_check;
alter table public.seller_profiles add constraint seller_preorder_downpayment_check check (preorder_downpayment in (50, 100));

-- ── Busy days ─────────────────────────────────────────────────────────────
create table if not exists public.seller_busy_dates (
  id         uuid primary key default gen_random_uuid(),
  store_id   uuid not null references public.seller_profiles(id) on delete cascade,
  start_date date not null,
  end_date   date not null,
  note       text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date and end_date - start_date <= 31)
);
create index if not exists seller_busy_dates_store_idx on public.seller_busy_dates(store_id, end_date);
alter table public.seller_busy_dates enable row level security;

drop policy if exists "anyone can see busy days" on public.seller_busy_dates;
create policy "anyone can see busy days" on public.seller_busy_dates for select using (true);

drop policy if exists "shops manage their busy days" on public.seller_busy_dates;
create policy "shops manage their busy days" on public.seller_busy_dates for all
  using (public.store_access(store_id, 'orders')) with check (public.store_access(store_id, 'orders'));

create or replace function public.store_busy(p_store uuid, p_day date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.seller_busy_dates where store_id = p_store and p_day between start_date and end_date);
$$;
grant execute on function public.store_busy(uuid, date) to authenticated;

-- ── The buyer picks a pick-up day (never a busy one) ──────────────────────
create or replace function public.set_preorder_pickup(p_order uuid, p_date date)
returns void language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  today date := (now() at time zone 'Asia/Manila')::date;
  last_day date;
  dash record;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if not o.is_preorder or o.status <> 'ready_for_pickup' then
    raise exception 'You can choose a pick-up day once your pre-order is ready for pick up.';
  end if;
  if o.pickup_deadline is not null and o.pickup_deadline < now() then
    raise exception 'The pick-up period has ended. Message the shop.';
  end if;
  last_day := coalesce((o.pickup_deadline at time zone 'Asia/Manila')::date, today + 7);
  -- The shop is busy for the whole window: the buyer may schedule up to a week later
  if o.pickup_date is null and not exists (
    select 1 from generate_series(today, last_day, interval '1 day') d where not public.store_busy(o.seller_id, d::date)
  ) then
    last_day := last_day + 7;
  end if;
  if p_date is null or p_date < today or p_date > last_day then
    raise exception 'Choose a day from today up to %.', to_char(last_day, 'Mon DD');
  end if;
  if public.store_busy(o.seller_id, p_date) then
    raise exception 'The shop is busy on that day. Choose another day.';
  end if;
  update public.orders
  set pickup_date = p_date, pickup_deadline = (p_date::timestamp + time '23:59:59') at time zone 'Asia/Manila'
  where id = p_order;
  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
      'Pick-up day set · #' || upper(left(o.id::text, 8)),
      'The buyer will pick up their pre-order on ' || to_char(p_date, 'Dy, Mon DD') || '.', dash.base || '/orders');
  end if;
end;
$$;
grant execute on function public.set_preorder_pickup(uuid, date) to authenticated;

-- ── Missed pick-up day: a busy shop never causes a cancellation or a penalty ──
create or replace function public.expire_overdue_preorders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  o record;
  n integer := 0;
  fee numeric;
  shop text;
  d date;
  guard integer;
begin
  -- 1. Deadlines that fall on a busy day move to the next free day
  for o in
    select ord.id, ord.buyer_id, ord.seller_id, ord.pickup_date,
           (ord.pickup_deadline at time zone 'Asia/Manila')::date as deadline_day
    from public.orders ord
    where (ord.is_preorder or ord.pickup_date is not null) and ord.pickup_deadline is not null and ord.pickup_deadline < now()
      and ord.status in ('pending', 'ready_for_pickup')
      and public.store_busy(ord.seller_id, (ord.pickup_deadline at time zone 'Asia/Manila')::date)
    for update of ord skip locked
  loop
    d := o.deadline_day;
    guard := 0;
    while public.store_busy(o.seller_id, d) and guard < 60 loop d := d + 1; guard := guard + 1; end loop;
    update public.orders
    set pickup_deadline = (d::timestamp + time '23:59:59') at time zone 'Asia/Manila',
        pickup_date = case when o.pickup_date is not null then d else null end
    where id = o.id;
    perform public.notify_user(o.buyer_id, 'order', 'Pick-up day moved',
      format('The shop is busy on your pick-up day, so it was moved to %s. No penalty applies.', to_char(d, 'Dy, Mon DD')),
      '/marketplace/orders/' || o.id);
  end loop;

  -- 2. Everything else that's overdue is discarded (with the penalty when it was ready)
  for o in
    select ord.id, ord.buyer_id, ord.seller_id, ord.status from public.orders ord
    where (ord.is_preorder or ord.pickup_date is not null) and ord.pickup_deadline is not null and ord.pickup_deadline < now()
      and ord.status in ('pending', 'ready_for_pickup')
      and coalesce(ord.amount_paid, 0) <= 0
      and not exists (select 1 from public.order_status_history h where h.order_id = ord.id and h.status in ('paid', 'partially_paid'))
    for update of ord skip locked
  loop
    update public.orders set status = 'cancelled' where id = o.id;
    if o.status = 'ready_for_pickup' then
      select preorder_penalty, org_name into fee, shop from public.seller_profiles where id = o.seller_id;
      if coalesce(fee, 0) > 0 then
        insert into public.buyer_penalties (buyer_id, store_id, order_id, amount)
        values (o.buyer_id, o.seller_id, o.id, fee)
        on conflict (order_id) do nothing;
        perform public.notify_user(o.buyer_id, 'order', 'Pre-order not picked up',
          format('Your pre-order from %s wasn''t picked up by your pick-up day, so it was cancelled and a ₱%s penalty was added. Pay it to order from this shop again.', coalesce(shop, 'the shop'), fee),
          '/marketplace/account#penalties');
      end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.expire_overdue_preorders() from public, anon;
grant execute on function public.expire_overdue_preorders() to authenticated;

-- ── Royalty: 3% ───────────────────────────────────────────────────────────
update public.bao_settings set global_royalty_percentage = 3 where id = 1 and global_royalty_percentage is distinct from 3;

notify pgrst, 'reload schema';


-- ############################################################
-- ## 34_branch_names.sql
-- ############################################################

-- ============================================================
-- UniMerch — "Cashier" is gone: Supply Office (main) + Supply Office Branches per campus
-- Run in Supabase SQL Editor AFTER 33_busy_days_downpayment.sql. Paste the WHOLE file. Safe to re-run.
--
--   • Branch dashboards:  "Supply Office — Bulan Campus"  →  "Supply Office Branch — Bulan Campus"
--   • Branch stores:      "University Supply Office — …"  →  "Supply Office Branch — …"
--   • Links:              branch pages moved from /cashier to /supply-branch (existing links redirect)
--   • The internal module key stays 'cashier' (it's never shown to anyone).
-- ============================================================

-- Branch dashboards and their stores
update public.dashboards
set name = regexp_replace(name, '^(University )?Supply Office( —)', 'Supply Office Branch\2')
where module = 'cashier' and name ~ '^(University )?Supply Office —' and name not like 'Supply Office Branch%';

update public.seller_profiles sp
set org_name = regexp_replace(sp.org_name, '^University Supply Office( —)', 'Supply Office Branch\1'),
    category = case when sp.category = 'University Supply Office' then 'Supply Office Branch' else sp.category end,
    description = case when sp.description = 'Official university supply office store' then 'Official supply office branch store' else sp.description end
from public.dashboards d
where d.module = 'cashier' and d.store_id = sp.id
  and (sp.org_name ~ '^University Supply Office —' or sp.category = 'University Supply Office' or sp.description = 'Official university supply office store');

-- New branches get a "Supply Office Branch" store
create or replace function public.ensure_dashboard_store()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.module in ('seller','cashier') and new.store_id is null then
    insert into public.seller_profiles (org_name, status, created_by, campus, category)
    values (new.name, 'active', auth.uid(), new.campus, case when new.module = 'cashier' then 'Supply Office Branch' end)
    returning id into new.store_id;
  end if;
  return new;
end;
$$;

-- Where a store's dashboard lives (used by notifications)
create or replace function public.store_dashboard_path(p_store uuid)
returns table (dashboard_id uuid, base text)
language sql security definer set search_path = public stable as $$
  select d.id, case d.module when 'cashier' then '/supply-branch' when 'supply_office' then '/supply-office' else '/seller' end
  from public.dashboards d where d.store_id = p_store limit 1;
$$;

-- Notification links inside any function that still points at the old branch path
do $$
declare
  f record;
  def text;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) like '%/cashier/%'
  loop
    def := replace(pg_get_functiondef(f.oid), '/cashier/', '/supply-branch/');
    execute def;
  end loop;
end $$;

-- Links already saved in notifications
update public.notifications set href = replace(href, '/cashier', '/supply-branch') where href like '/cashier%';

notify pgrst, 'reload schema';

-- Check: every Supply Office Branch
select d.name, d.campus, d.scope from public.dashboards d where d.module = 'cashier' order by d.campus, d.name;


-- ############################################################
-- ## 35_support_chat.sql
-- ############################################################

-- ============================================================
-- UniMerch — Chat Support: users chat with the Verification Admin inside the system.
-- Run in Supabase SQL Editor AFTER 34_branch_names.sql. Paste the WHOLE file. Safe to re-run.
-- ============================================================

create table if not exists public.support_threads (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  topic           text not null default 'Other',
  status          text not null default 'open' check (status in ('open','resolved')),
  last_message    text,
  last_message_at timestamptz not null default now(),
  created_at      timestamptz not null default now()
);

create table if not exists public.support_messages (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null references public.support_threads(id) on delete cascade,
  sender_id  uuid not null references auth.users(id) on delete cascade,
  from_admin boolean not null default false,
  content    text not null check (length(trim(content)) > 0),
  created_at timestamptz not null default now()
);

create index if not exists support_threads_user_idx on public.support_threads(user_id, last_message_at desc);
create index if not exists support_messages_thread_idx on public.support_messages(thread_id, created_at);

alter table public.support_threads enable row level security;
alter table public.support_messages enable row level security;

drop policy if exists "support threads read" on public.support_threads;
create policy "support threads read" on public.support_threads for select
  using (user_id = auth.uid() or public.module_access('verification'));

drop policy if exists "support threads open" on public.support_threads;
create policy "support threads open" on public.support_threads for insert
  with check (user_id = auth.uid());

drop policy if exists "support threads update" on public.support_threads;
create policy "support threads update" on public.support_threads for update
  using (user_id = auth.uid() or public.module_access('verification'));

drop policy if exists "support messages read" on public.support_messages;
create policy "support messages read" on public.support_messages for select
  using (exists (select 1 from public.support_threads t where t.id = thread_id
                 and (t.user_id = auth.uid() or public.module_access('verification'))));

drop policy if exists "support messages send" on public.support_messages;
create policy "support messages send" on public.support_messages for insert
  with check (
    sender_id = auth.uid() and exists (
      select 1 from public.support_threads t where t.id = thread_id
      and ((not from_admin and t.user_id = auth.uid()) or (from_admin and public.module_access('verification')))
    )
  );

-- Keep the thread summary current, reopen it on a new message, and notify the other side.
create or replace function public.after_support_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t record;
  dash record;
begin
  select * into t from public.support_threads where id = new.thread_id;
  update public.support_threads
  set last_message = left(new.content, 120), last_message_at = new.created_at, status = 'open'
  where id = new.thread_id;

  if new.from_admin then
    perform public.notify_user(t.user_id, 'message', 'Support replied', left(new.content, 120), '/marketplace/support?t=' || t.id);
  else
    for dash in select id from public.dashboards where module = 'verification' loop
      perform public.notify_dashboard(dash.id, null, 'message', 'Support request: ' || t.topic, left(new.content, 120), '/admin/support?t=' || t.id);
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists after_support_message on public.support_messages;
create trigger after_support_message after insert on public.support_messages
  for each row execute procedure public.after_support_message();

do $$ begin
  alter publication supabase_realtime add table public.support_messages;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.support_threads;
exception when duplicate_object then null; when undefined_object then null; end $$;

notify pgrst, 'reload schema';


-- ############################################################
-- ## 36_variant_options.sql
-- ############################################################

-- ============================================================
-- UniMerch — Variant options (Design / Color / Size …) for the variant matrix
-- Run in Supabase SQL Editor AFTER 35_support_chat.sql. Paste the WHOLE file. Safe to re-run.
--
--   product_variants.options  — {"Design":"Seal","Color":"Beige","Size":"Standard"} for each variant.
--   The variant's name is still its combination label ("Seal / Beige / Standard"), so carts, orders and
--   stock keep working unchanged.
-- ============================================================

alter table public.product_variants add column if not exists options jsonb;

notify pgrst, 'reload schema';


-- ############################################################
-- ## 37_bao_payment_options.sql
-- ############################################################

-- ============================================================
-- UniMerch — how sellers pay BAO (royalty remittance): GCash (BAO's QR) or manual (at BAO's office).
-- Bank transfer is removed. Run in Supabase SQL Editor AFTER 36_variant_options.sql. Safe to re-run.
-- ============================================================

create table if not exists public.bao_payment_options (
  id                  integer primary key default 1 check (id = 1),
  gcash_enabled       boolean not null default false,
  gcash_number        text,
  gcash_account_name  text,
  gcash_qr_url        text,
  manual_enabled      boolean not null default true,
  manual_location     text,
  manual_instructions text,
  updated_at          timestamptz not null default now()
);

insert into public.bao_payment_options (id) values (1) on conflict (id) do nothing;

alter table public.bao_payment_options enable row level security;

drop policy if exists "anyone signed in reads bao payment options" on public.bao_payment_options;
create policy "anyone signed in reads bao payment options" on public.bao_payment_options
  for select to authenticated using (true);

drop policy if exists "bao manages payment options" on public.bao_payment_options;
create policy "bao manages payment options" on public.bao_payment_options
  for all to authenticated
  using ((select public.module_access('bao', 'settings')))
  with check ((select public.module_access('bao', 'settings')));

-- Remittance method: 'manual' joins 'gcash' ('bank' stays valid only for old rows).
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.royalty_remittances'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%method%' and pg_get_constraintdef(oid) ilike '%gcash%'
  loop
    execute format('alter table public.royalty_remittances drop constraint %I', c.conname);
  end loop;
  alter table public.royalty_remittances
    add constraint royalty_remittances_method_check check (method in ('gcash', 'manual', 'bank'));
end $$;

-- The remittance function only accepts the options BAO has switched on.
do $$
declare def text; fixed text;
begin
  select pg_get_functiondef(p.oid) into def
  from pg_proc p where p.proname = 'submit_royalty_remittance' and p.pronamespace = 'public'::regnamespace limit 1;
  if def is null then raise exception 'submit_royalty_remittance not found: run scripts/32_performance.sql first.'; end if;
  fixed := replace(def,
    $a$if p_method not in ('gcash', 'bank') then raise exception 'Choose GCash or bank transfer.'; end if;$a$,
    $b$if not exists (select 1 from public.bao_payment_options o where o.id = 1
         and ((p_method = 'gcash' and o.gcash_enabled) or (p_method = 'manual' and o.manual_enabled))) then
      raise exception 'Choose one of the payment options BAO accepts.';
    end if;$b$);
  if fixed <> def then execute fixed; end if;
end $$;

notify pgrst, 'reload schema';


-- ############################################################
-- ## 38_both_downpayment_sell_until.sql
-- ############################################################

-- ============================================================
-- UniMerch — "both" downpayment choice for pre-orders + "sell until" date for products.
-- Run in Supabase SQL Editor AFTER 37_bao_payment_options.sql. Safe to re-run.
-- ============================================================

-- seller_profiles.preorder_downpayment: 50 = 50% only, 100 = full only, 0 = buyer chooses (50% or full)
alter table public.seller_profiles drop constraint if exists seller_preorder_downpayment_check;
alter table public.seller_profiles add constraint seller_preorder_downpayment_check check (preorder_downpayment in (0, 50, 100));

-- products.sell_until: the seller's last selling moment; empty = sold until the seller removes it
alter table public.products add column if not exists sell_until timestamptz;
create index if not exists products_sell_until_idx on public.products (sell_until) where sell_until is not null;

notify pgrst, 'reload schema';


-- ############################################################
-- ## 39_chat_spam_limits.sql
-- ############################################################

-- ============================================================
-- UniMerch — anti-spam limits for chat. Run in Supabase SQL Editor. Safe to re-run.
-- Buyers/senders: max 5 messages per 15 seconds, 40 per 10 minutes, and the same text
-- cannot be sent twice within 1 minute. Store staff replies and admin support replies are not limited.
-- ============================================================

create or replace function public.limit_conversation_messages()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'system' or new.from_store then return new; end if;
  if (select count(*) from public.conversation_messages
      where sender_id = new.sender_id and not from_store and created_at > now() - interval '15 seconds') >= 5 then
    raise exception 'You are sending messages too fast. Please wait a few seconds.';
  end if;
  if (select count(*) from public.conversation_messages
      where sender_id = new.sender_id and not from_store and created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'Message limit reached. Please try again in a few minutes.';
  end if;
  if new.kind = 'text' and exists (
      select 1 from public.conversation_messages
      where sender_id = new.sender_id and conversation_id = new.conversation_id and kind = 'text'
        and content = new.content and created_at > now() - interval '1 minute') then
    raise exception 'You already sent that message.';
  end if;
  return new;
end;
$$;

drop trigger if exists limit_conversation_messages on public.conversation_messages;
create trigger limit_conversation_messages before insert on public.conversation_messages
  for each row execute procedure public.limit_conversation_messages();

create or replace function public.limit_support_messages()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.from_admin then return new; end if;
  if (select count(*) from public.support_messages
      where sender_id = new.sender_id and not from_admin and created_at > now() - interval '15 seconds') >= 5 then
    raise exception 'You are sending messages too fast. Please wait a few seconds.';
  end if;
  if (select count(*) from public.support_messages
      where sender_id = new.sender_id and not from_admin and created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'Message limit reached. Please try again in a few minutes.';
  end if;
  if exists (
      select 1 from public.support_messages
      where sender_id = new.sender_id and thread_id = new.thread_id and content = new.content
        and created_at > now() - interval '1 minute') then
    raise exception 'You already sent that message.';
  end if;
  return new;
end;
$$;

drop trigger if exists limit_support_messages on public.support_messages;
create trigger limit_support_messages before insert on public.support_messages
  for each row execute procedure public.limit_support_messages();

notify pgrst, 'reload schema';


-- ############################################################
-- ## 40_sale_end_notifications.sql
-- ############################################################

-- ============================================================
-- UniMerch — tell sellers when a product's "sell until" date has passed.
-- Run in Supabase SQL Editor AFTER 38_both_downpayment_sell_until.sql. Safe to re-run.
-- The seller portals call notify_ended_sales() when the Products page opens, so no scheduler is needed.
-- ============================================================

alter table public.products add column if not exists sale_end_notified boolean not null default false;

-- A seller who extends the date should be told again when the new date passes
create or replace function public.reset_sale_end_notified()
returns trigger language plpgsql as $$
begin
  if new.sell_until is distinct from old.sell_until then new.sale_end_notified := false; end if;
  return new;
end;
$$;
drop trigger if exists reset_sale_end_notified on public.products;
create trigger reset_sale_end_notified before update of sell_until on public.products
  for each row execute procedure public.reset_sale_end_notified();

create or replace function public.notify_ended_sales()
returns void language plpgsql security definer set search_path = public as $$
declare
  p record;
begin
  for p in
    select pr.id, pr.name, pr.seller_id
    from public.products pr
    where pr.sell_until is not null and pr.sell_until <= now() and not pr.sale_end_notified
      and pr.seller_id in (
        select d.store_id from public.dashboards d
        join public.dashboard_members m on m.dashboard_id = d.id
        where m.user_id = auth.uid()
      )
  loop
    insert into public.notifications (user_id, kind, title, body, href)
    select m.user_id, 'product', 'Sale ended: ' || p.name,
           'The "sell until" date passed, so this item left the marketplace. Edit the product to extend it.',
           case d.module when 'cashier' then '/supply-branch' when 'supply_office' then '/supply-office' else '/seller' end || '/products'
    from public.dashboards d
    join public.dashboard_members m on m.dashboard_id = d.id
    where d.store_id = p.seller_id;
    update public.products set sale_end_notified = true where id = p.id;
  end loop;
end;
$$;
grant execute on function public.notify_ended_sales() to authenticated;

notify pgrst, 'reload schema';


