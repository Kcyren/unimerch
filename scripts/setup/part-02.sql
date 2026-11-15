-- ============================================================
-- UniMerch — full setup for a NEW, empty Supabase project · PART 2 of 6
-- Contains: 17_notifications.sql, 18_store_violations.sql, 19_cashier_branches.sql, 27_variant_prices_payment_modes.sql, 28_product_variants.sql
-- Run the parts IN ORDER (part 1, then 2, …). Each should end with "Success".
-- If a part shows an error, stop and send the error message. Don't skip ahead.
-- (Same content as scripts/setup_all.sql, split so each paste is small enough for the SQL Editor.)
-- ============================================================

-- ############################################################
-- ## 17_notifications.sql
-- ############################################################

-- ============================================================
-- UniMerch — In-app notifications (the bell icon)
-- Run in Supabase SQL Editor AFTER setup_all.sql. Paste and run the WHOLE file. Safe to re-run.
--
-- Notifications are created automatically by the database when something happens:
--   buyers      → their order status changes · their verification is decided
--   stores      → a new order arrives · BAO approves / rejects / pulls a product · BAO reviews a sales report
--   Verification Admin → new verification request · a seller reports an account
--   BAO         → a product awaits approval · a store submits a sales report
-- ============================================================

create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  kind        text not null default 'info',
  title       text not null,
  body        text,
  href        text,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications(user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications(user_id) where read_at is null;

alter table public.notifications enable row level security;

drop policy if exists "users read own notifications" on public.notifications;
create policy "users read own notifications" on public.notifications
  for select using (user_id = auth.uid());

drop policy if exists "users mark own notifications read" on public.notifications;
create policy "users mark own notifications read" on public.notifications
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "users delete own notifications" on public.notifications;
create policy "users delete own notifications" on public.notifications
  for delete using (user_id = auth.uid());

-- ── Helpers ─────────────────────────────────────────────────────────────────
create or replace function public.notify_user(p_user uuid, p_kind text, p_title text, p_body text, p_href text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, kind, title, body, href)
  select p_user, p_kind, p_title, p_body, p_href
  where p_user is not null and p_user is distinct from auth.uid();   -- don't notify people about their own actions
$$;

-- Everyone on a dashboard who can use `p_perm` (Main Admins always).
create or replace function public.notify_dashboard(p_dashboard uuid, p_perm text, p_kind text, p_title text, p_body text, p_href text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, kind, title, body, href)
  select m.user_id, p_kind, p_title, p_body, p_href
  from public.dashboard_members m
  where m.dashboard_id = p_dashboard
    and (m.is_main or p_perm is null or p_perm = any(m.permissions))
    and m.user_id is distinct from auth.uid();
$$;

create or replace function public.store_dashboard_path(p_store uuid)
returns table (dashboard_id uuid, base text)
language sql security definer set search_path = public stable as $$
  select d.id, case d.module when 'cashier' then '/cashier' when 'supply_office' then '/supply-office' else '/seller' end
  from public.dashboards d where d.store_id = p_store limit 1;
$$;

-- ── Orders ──────────────────────────────────────────────────────────────────
create or replace function public.notify_order_events()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  dash record;
  code text := upper(left(new.id::text, 8));
  label text;
begin
  if tg_op = 'INSERT' then
    if new.seller_id is not null then
      select * into dash from public.store_dashboard_path(new.seller_id);
      if dash.dashboard_id is not null then
        perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order', 'New order #' || code,
          'A buyer placed an order worth ₱' || to_char(new.total, 'FM999,999,990.00') || '.', dash.base || '/orders');
      end if;
    end if;
  elsif new.status is distinct from old.status then
    label := case new.status
      when 'paid' then 'Payment confirmed — your items are being prepared'
      when 'partially_paid' then 'Partial payment received'
      when 'ready_for_pickup' then 'Ready for pickup'
      when 'completed' then 'Order completed'
      when 'cancelled' then 'Order cancelled'
      else 'Order updated' end;
    perform public.notify_user(new.buyer_id, 'order', label, 'Order #' || code, '/marketplace/orders/' || new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists notify_order_events on public.orders;
create trigger notify_order_events after insert or update of status on public.orders for each row execute procedure public.notify_order_events();

-- ── Verification ────────────────────────────────────────────────────────────
create or replace function public.notify_verification_events()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  vdash uuid;
begin
  if tg_op = 'INSERT' then
    select id into vdash from public.dashboards where module = 'verification';
    if vdash is not null then
      perform public.notify_dashboard(vdash, 'queue', 'verification', 'New verification request',
        coalesce(new.full_name, 'A user') || ' applied as ' || new.claimed_affiliation || '.', '/admin/queue/' || new.id);
    end if;
  elsif new.status is distinct from old.status and new.status in ('approved','rejected','needs_resubmission') then
    perform public.notify_user(new.user_id, 'verification',
      case new.status when 'approved' then 'You are verified!' when 'rejected' then 'Verification declined' else 'Please resubmit your documents' end,
      coalesce(new.review_reason, case new.status when 'approved' then 'Restricted items for your group are now unlocked.' else 'Open your profile for details.' end),
      '/marketplace/account');
  end if;
  return new;
end;
$$;

drop trigger if exists notify_verification_events on public.verification_requests;
create trigger notify_verification_events after insert or update of status on public.verification_requests for each row execute procedure public.notify_verification_events();

-- ── Products (approval / rejection / pull-out) ──────────────────────────────
create or replace function public.notify_product_events()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  dash record;
  bao uuid;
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
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists notify_product_events on public.products;
create trigger notify_product_events after insert or update of status on public.products for each row execute procedure public.notify_product_events();

-- ── Sales reports ───────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.sales_reports') is not null then
    execute $f$
      create or replace function public.notify_report_events()
      returns trigger language plpgsql security definer set search_path = public as $b$
      declare
        bao uuid;
        dash record;
      begin
        if tg_op = 'INSERT' then
          select id into bao from public.dashboards where module = 'bao';
          if bao is not null then
            perform public.notify_dashboard(bao, 'reports', 'report', 'New sales report',
              'Period ' || new.period_start || ' to ' || new.period_end || '.', '/bao/reports?open=' || new.id);
          end if;
        elsif new.status is distinct from old.status then
          select * into dash from public.store_dashboard_path(new.store_id);
          perform public.notify_user(new.submitted_by, 'report',
            case new.status when 'acknowledged' then 'BAO acknowledged your sales report' else 'BAO flagged your sales report' end,
            coalesce(new.bao_note, 'Period ' || new.period_start || ' to ' || new.period_end || '.'),
            coalesce(dash.base, '/seller') || '/reports');
        end if;
        return new;
      end;
      $b$;
    $f$;
    execute 'drop trigger if exists notify_report_events on public.sales_reports';
    execute 'create trigger notify_report_events after insert or update of status on public.sales_reports for each row execute procedure public.notify_report_events()';
  end if;
end;
$$;

-- ── Account reports (dummy accounts) ────────────────────────────────────────
do $$
begin
  if to_regclass('public.account_reports') is not null then
    execute $f$
      create or replace function public.notify_account_report()
      returns trigger language plpgsql security definer set search_path = public as $b$
      declare
        vdash uuid;
      begin
        select id into vdash from public.dashboards where module = 'verification';
        if vdash is not null then
          perform public.notify_dashboard(vdash, 'reports', 'report', 'Account reported by a seller',
            replace(new.reason, '_', ' ') || coalesce(' — ' || new.details, ''), '/admin/reports');
        end if;
        return new;
      end;
      $b$;
    $f$;
    execute 'drop trigger if exists notify_account_report on public.account_reports';
    execute 'create trigger notify_account_report after insert on public.account_reports for each row execute procedure public.notify_account_report()';
  end if;
end;
$$;



-- ############################################################
-- ## 18_store_violations.sql
-- ############################################################

-- ============================================================
-- UniMerch — BAO flags sellers for violations
-- Run in Supabase SQL Editor AFTER 17_notifications.sql. Paste and run the WHOLE file. Safe to re-run.
--
--   • store_violations — BAO records a violation against a store (optionally for one product)
--   • the store's dashboard members are notified automatically
-- ============================================================

create table if not exists public.store_violations (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.seller_profiles(id) on delete cascade,
  product_id  uuid references public.products(id) on delete set null,
  product_name text,
  severity    text not null default 'warning' check (severity in ('warning','serious')),
  reason      text not null,
  flagged_by  uuid,
  created_at  timestamptz not null default now()
);
create index if not exists store_violations_store_idx on public.store_violations(store_id, created_at desc);

alter table public.store_violations enable row level security;

drop policy if exists "bao manages violations" on public.store_violations;
create policy "bao manages violations" on public.store_violations
  for all using (public.module_access('bao')) with check (public.module_access('bao') and flagged_by = auth.uid());

drop policy if exists "stores read own violations" on public.store_violations;
create policy "stores read own violations" on public.store_violations
  for select using (public.store_access(store_id));

-- Notify the store when BAO flags it
create or replace function public.notify_store_violation()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  dash record;
begin
  select * into dash from public.store_dashboard_path(new.store_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, null, 'violation',
      case new.severity when 'serious' then 'Serious violation flagged by BAO' else 'Violation warning from BAO' end,
      coalesce(new.product_name || ': ', '') || new.reason, dash.base || '/products');
  end if;
  return new;
end;
$$;

drop trigger if exists notify_store_violation on public.store_violations;
create trigger notify_store_violation after insert on public.store_violations for each row execute procedure public.notify_store_violation();



-- ############################################################
-- ## 19_cashier_branches.sql
-- ############################################################

-- ============================================================
-- UniMerch — Cashier branches (one Cashier dashboard + store per campus / department)
-- Run in Supabase SQL Editor AFTER setup_all.sql. Paste and run the WHOLE file. Safe to re-run.
--
-- The university has a cashier office per campus branch. Each branch is its own dashboard with
-- its own store (a secondary seller of uniforms and university merchandise), scoped to:
--   • campus       — serves the whole campus branch
--   • department   — serves one department of a campus
--   • centralized  — serves the university centrally (still tied to a campus location)
-- The Verification Admin creates branches. The existing Cashier becomes "Cashier — Bulan Campus".
-- ============================================================

-- Branch identity on the dashboard
alter table public.dashboards add column if not exists campus     text;
alter table public.dashboards add column if not exists scope      text;
alter table public.dashboards add column if not exists department text;
alter table public.dashboards drop constraint if exists dashboards_scope_check;
alter table public.dashboards add constraint dashboards_scope_check
  check (scope is null or scope in ('campus','department','centralized')) not valid;
alter table public.dashboards drop constraint if exists dashboards_cashier_campus_check;
alter table public.dashboards add constraint dashboards_cashier_campus_check
  check (module <> 'cashier' or campus is not null) not valid;

-- Cashier is no longer a single dashboard: many branches, like seller organizations
drop index if exists public.dashboards_single_module;
create unique index if not exists dashboards_single_module on public.dashboards(module)
  where module not in ('seller','cashier');

-- ── The existing Cashier becomes the Bulan Campus branch ───────────────────
update public.dashboards
set name = 'Cashier — Bulan Campus', campus = 'bulan', scope = 'campus'
where module = 'cashier' and campus is null;

update public.seller_profiles sp
set org_name = 'University Cashier — Bulan Campus', campus = 'bulan', category = coalesce(sp.category, 'University Cashier')
from public.dashboards d
where d.module = 'cashier' and d.store_id = sp.id and d.campus = 'bulan' and sp.org_name = 'University Cashier';

-- ── A new Cashier branch automatically gets its store (storefront) ─────────
create or replace function public.ensure_dashboard_store()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.module in ('seller','cashier') and new.store_id is null then
    insert into public.seller_profiles (org_name, status, created_by, campus, category)
    values (new.name, 'active', auth.uid(), new.campus, case when new.module = 'cashier' then 'University Cashier' end)
    returning id into new.store_id;
  end if;
  return new;
end;
$$;

-- ── The Verification Admin (Cashier Branches page) can create and staff branches ──
drop policy if exists "verification admin manages dashboards" on public.dashboards;
create policy "verification admin manages dashboards" on public.dashboards
  for all using (public.module_access('verification', 'organizations') or public.module_access('verification', 'cashiers'))
  with check (public.module_access('verification', 'organizations') or public.module_access('verification', 'cashiers'));

drop policy if exists "verification admin creates stores" on public.seller_profiles;
create policy "verification admin creates stores" on public.seller_profiles
  for insert with check (public.module_access('verification', 'organizations') or public.module_access('verification', 'cashiers'));

drop policy if exists "main admin manages members" on public.dashboard_members;
create policy "main admin manages members" on public.dashboard_members
  for all using (
    public.is_dashboard_main(dashboard_id) or public.is_verification_main()
    or public.module_access('verification', 'organizations') or public.module_access('verification', 'dashboards')
    or public.module_access('verification', 'cashiers')
  )
  with check (
    public.is_dashboard_main(dashboard_id) or public.is_verification_main()
    or public.module_access('verification', 'organizations') or public.module_access('verification', 'dashboards')
    or public.module_access('verification', 'cashiers')
  );

create or replace function public.find_user_by_email(p_email text)
returns table (id uuid, full_name text)
language sql security definer set search_path = public, auth stable as $$
  select u.id, p.full_name
  from auth.users u left join public.profiles p on p.id = u.id
  where lower(u.email) = lower(trim(p_email))
    and (
      exists (select 1 from public.dashboard_members m where m.user_id = auth.uid() and m.is_main)
      or public.module_access('verification', 'organizations')
      or public.module_access('verification', 'dashboards')
      or public.module_access('verification', 'cashiers')
    )
  limit 1;
$$;
grant execute on function public.find_user_by_email(text) to authenticated;


-- Check: every Cashier branch
select d.name, d.campus, d.scope, d.department, sp.org_name as store
from public.dashboards d left join public.seller_profiles sp on sp.id = d.store_id
where d.module = 'cashier' order by d.campus, d.name;


-- Refresh Supabase's API so the new tables/columns are visible immediately.
notify pgrst, 'reload schema';


-- ============================================================
-- UniMerch — Remove every Registrar leftover from the database
-- There is no Registrar in UniMerch. The old demo account registrar@unimerch.sorsu.edu.ph
-- ("Registrar Officer") was carried into the Cashier dashboard by earlier migrations, so
-- logging in with it opened a "Registrar" dashboard. This removes it for good.
-- Safe to re-run. Paste the WHOLE file into the Supabase SQL Editor and click Run.
-- ============================================================

-- 1. Registrar accounts: the old demo login, any profile still named/role "registrar".
drop table if exists pg_temp.registrar_accounts;
create temporary table registrar_accounts as
select u.id
from auth.users u
left join public.profiles p on p.id = u.id
where lower(u.email) like 'registrar%'
   or p.role = 'registrar'
   or p.full_name ilike '%registrar%';

-- 2. They lose every dashboard membership (no more "Registrar" dashboard on login).
delete from public.dashboard_members where user_id in (select id from registrar_accounts);

-- 3. Delete the accounts. If an account is still referenced (e.g. it created records),
--    it is banned and renamed instead so it can never log in to a dashboard again.
do $$
declare r record;
begin
  for r in select id from registrar_accounts loop
    begin
      delete from auth.users where id = r.id;
    exception when others then
      update public.profiles
      set role = 'buyer', full_name = 'Removed account', account_status = 'banned'
      where id = r.id;
      update auth.users set banned_until = 'infinity' where id = r.id;
    end;
  end loop;
end $$;

-- 4. Any dashboard still named "Registrar" is removed (members go with it).
--    Cashier branches were already renamed by 19_cashier_branches.sql.
update public.seller_profiles set status = 'suspended'
where id in (select store_id from public.dashboards where name ilike '%registrar%' and store_id is not null);
delete from public.dashboards where name ilike '%registrar%';

-- 5. Stores still called "Registrar" are hidden from the marketplace.
update public.seller_profiles set status = 'suspended' where org_name ilike '%registrar%';

-- 6. No "registrar" role value anywhere.
update public.profiles set role = 'buyer' where role = 'registrar';
drop policy if exists "registrar inserts seller profiles" on public.seller_profiles;

notify pgrst, 'reload schema';

-- Check: both should return no rows.
select u.email, p.full_name from auth.users u left join public.profiles p on p.id = u.id
where lower(u.email) like 'registrar%' and u.banned_until is null;
select module, name from public.dashboards where name ilike '%registrar%';


-- ============================================================
-- UniMerch — Walk-in pre-orders: store hours + claim deadlines
-- Run in Supabase SQL Editor AFTER 21_delete_user.sql. Paste and run the WHOLE file. Safe to re-run.
--
--   • seller_profiles.store_hours         — when the buyer can walk in to pay/claim (shown at checkout)
--   • seller_profiles.claim_window_days   — days a buyer has to claim an order after it is placed
--   • orders.pickup_deadline              — claim-by date, copied at checkout
-- ============================================================

alter table public.seller_profiles add column if not exists store_hours text;
alter table public.seller_profiles add column if not exists claim_window_days integer not null default 7;
alter table public.orders add column if not exists pickup_deadline timestamptz;

do $$ begin
  alter table public.seller_profiles add constraint seller_claim_window_days_check check (claim_window_days between 1 and 60);
exception when duplicate_object then null; end $$;

notify pgrst, 'reload schema';


-- ============================================================
-- UniMerch — Buyer ↔ seller chat on an order ("Chat with Seller")
-- Run in Supabase SQL Editor AFTER 22_preorder_pickup.sql. Paste and run the WHOLE file. Safe to re-run.
--
--   • order_messages — one conversation per order, between the buyer and the store's staff
--   • notifications  — a new message notifies the other side (bell icon)
-- ============================================================

create table if not exists public.order_messages (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.orders(id) on delete cascade,
  sender_id   uuid not null references auth.users(id) on delete cascade,
  from_store  boolean not null default false,   -- true when sent by the store's staff
  message     text not null check (length(trim(message)) between 1 and 2000),
  created_at  timestamptz not null default now()
);
create index if not exists order_messages_order_idx on public.order_messages(order_id, created_at);

alter table public.order_messages enable row level security;

drop policy if exists "order chat readers" on public.order_messages;
create policy "order chat readers" on public.order_messages for select using (
  exists (select 1 from public.orders o where o.id = order_id and o.buyer_id = auth.uid())
  or public.auth_seller_has_order(order_id)
);

-- Buyers post as themselves; store staff with the orders permission post as the store.
drop policy if exists "order chat senders" on public.order_messages;
create policy "order chat senders" on public.order_messages for insert with check (
  sender_id = auth.uid() and (
    (not from_store and exists (select 1 from public.orders o where o.id = order_id and o.buyer_id = auth.uid()))
    or (from_store and public.auth_seller_has_order(order_id))
  )
);

-- Live updates for open chat panels
do $$ begin
  alter publication supabase_realtime add table public.order_messages;
exception when duplicate_object or undefined_object then null; end $$;

-- ── Notifications ───────────────────────────────────────────────────────────
create or replace function public.notify_order_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o record;
  dash record;
  code text := upper(left(new.order_id::text, 8));
  preview text := left(new.message, 120);
begin
  select id, buyer_id, seller_id into o from public.orders where id = new.order_id;
  if new.from_store then
    perform public.notify_user(o.buyer_id, 'message', 'New message from the seller', 'Order #' || code || ': ' || preview,
      '/marketplace/orders/' || new.order_id || '#chat');
  elsif o.seller_id is not null then
    select * into dash from public.store_dashboard_path(o.seller_id);
    if dash.dashboard_id is not null then
      perform public.notify_dashboard(dash.dashboard_id, 'orders', 'message', 'Buyer message on order #' || code, preview,
        dash.base || '/orders?chat=' || new.order_id);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists notify_order_message on public.order_messages;
create trigger notify_order_message after insert on public.order_messages for each row execute procedure public.notify_order_message();

notify pgrst, 'reload schema';


-- ============================================================
-- UniMerch — Buyer ↔ seller messaging about a product ("Message Seller")
-- Run in Supabase SQL Editor AFTER 23_order_chat.sql. Paste and run the WHOLE file. Safe to re-run.
--
--   • conversations              — one per buyer + store + product; status open / pending / closed
--   • conversation_messages      — text, photo, product card (upsell) or system note; with read receipts
--   • notification_preferences   — per-user switches for order and message notifications
--   • chat-images bucket         — photos sent in chat
--
-- Lifecycle: buyer writes → pending (waiting for the store) · store replies → open ·
--            the buyer orders the product, either side closes it, or 14 days pass → closed.
--            Any new message reopens a closed conversation.
-- ============================================================

-- ── Tables ──────────────────────────────────────────────────────────────────
create table if not exists public.conversations (
  id               uuid primary key default gen_random_uuid(),
  buyer_id         uuid not null references public.profiles(id) on delete cascade,
  seller_id        uuid not null references public.seller_profiles(id) on delete cascade,  -- the store
  product_id       uuid references public.products(id) on delete set null,
  status           text not null default 'open' check (status in ('open','pending','closed')),
  closed_reason    text check (closed_reason in ('purchase','inactive','buyer','seller')),
  last_message     text,
  last_message_at  timestamptz not null default now(),
  last_from_store  boolean,
  created_at       timestamptz not null default now(),
  unique (buyer_id, seller_id, product_id)
);
create index if not exists conversations_buyer_idx on public.conversations(buyer_id, last_message_at desc);
create index if not exists conversations_seller_idx on public.conversations(seller_id, last_message_at desc);

create table if not exists public.conversation_messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  sender_id        uuid references auth.users(id) on delete set null,     -- null for system notes
  from_store       boolean not null default false,
  kind             text not null default 'text' check (kind in ('text','image','product','system')),
  content          text check (content is null or length(content) <= 2000),
  image_url        text,
  product_id       uuid references public.products(id) on delete set null, -- product card (kind = 'product')
  is_read          boolean not null default false,
  created_at       timestamptz not null default now(),
  check (kind <> 'text'    or length(trim(coalesce(content, ''))) > 0),
  check (kind <> 'image'   or image_url is not null),
  check (kind <> 'product' or product_id is not null)
);
create index if not exists conversation_messages_conv_idx on public.conversation_messages(conversation_id, created_at);
create index if not exists conversation_messages_unread_idx on public.conversation_messages(conversation_id) where not is_read;

create table if not exists public.notification_preferences (
  user_id        uuid primary key references public.profiles(id) on delete cascade,
  order_updates  boolean not null default true,
  messages       boolean not null default true,
  updated_at     timestamptz not null default now()
);

-- Columns from 11_storefront.sql / 13_orders_pickup.sql that the inbox functions read (no-ops if present)
alter table public.seller_profiles add column if not exists logo_url text;
alter table public.orders add column if not exists seller_id uuid references public.seller_profiles(id) on delete set null;

-- ── Notifications inbox (also created by 17_notifications.sql; repeated so this file works on its own) ──
create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  kind        text not null default 'info',
  title       text not null,
  body        text,
  href        text,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications(user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications(user_id) where read_at is null;
alter table public.notifications enable row level security;

drop policy if exists "users read own notifications" on public.notifications;
create policy "users read own notifications" on public.notifications
  for select using (user_id = auth.uid());
drop policy if exists "users mark own notifications read" on public.notifications;
create policy "users mark own notifications read" on public.notifications
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "users delete own notifications" on public.notifications;
create policy "users delete own notifications" on public.notifications
  for delete using (user_id = auth.uid());

create or replace function public.store_dashboard_path(p_store uuid)
returns table (dashboard_id uuid, base text)
language sql security definer set search_path = public stable as $$
  select d.id, case d.module when 'cashier' then '/cashier' when 'supply_office' then '/supply-office' else '/seller' end
  from public.dashboards d where d.store_id = p_store limit 1;
$$;

-- ── Access helpers ──────────────────────────────────────────────────────────
-- 'buyer', 'store' (staff with the Messages permission) or null for the signed-in user.
create or replace function public.conversation_role(p_conv uuid)
returns text language sql security definer set search_path = public stable as $$
  select case
    when c.buyer_id = auth.uid() then 'buyer'
    when public.store_access(c.seller_id, 'messages') then 'store'
  end
  from public.conversations c where c.id = p_conv;
$$;

alter table public.conversations enable row level security;
alter table public.conversation_messages enable row level security;
alter table public.notification_preferences enable row level security;

-- Conversations are created and changed only through the functions below.
drop policy if exists "conversation participants read" on public.conversations;
create policy "conversation participants read" on public.conversations for select
  using (buyer_id = auth.uid() or public.store_access(seller_id, 'messages'));

drop policy if exists "conversation participants read messages" on public.conversation_messages;
create policy "conversation participants read messages" on public.conversation_messages for select
  using (public.conversation_role(conversation_id) is not null);

drop policy if exists "conversation participants send" on public.conversation_messages;
create policy "conversation participants send" on public.conversation_messages for insert with check (
  sender_id = auth.uid() and kind <> 'system' and not is_read and (
    (not from_store and public.conversation_role(conversation_id) = 'buyer')
    or (from_store and public.conversation_role(conversation_id) = 'store')
  )
);

drop policy if exists "users manage own notification preferences" on public.notification_preferences;
create policy "users manage own notification preferences" on public.notification_preferences for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── Notification preferences (applied to every notification helper) ─────────
create or replace function public.wants_notification(p_user uuid, p_kind text)
returns boolean language sql security definer set search_path = public stable as $$
  select coalesce((
    select case p_kind when 'message' then np.messages when 'order' then np.order_updates else true end
    from public.notification_preferences np where np.user_id = p_user
  ), true);
$$;

create or replace function public.notify_user(p_user uuid, p_kind text, p_title text, p_body text, p_href text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, kind, title, body, href)
  select p_user, p_kind, p_title, p_body, p_href
  where p_user is not null and p_user is distinct from auth.uid()   -- don't notify people about their own actions
    and public.wants_notification(p_user, p_kind);
$$;

create or replace function public.notify_dashboard(p_dashboard uuid, p_perm text, p_kind text, p_title text, p_body text, p_href text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, kind, title, body, href)
  select m.user_id, p_kind, p_title, p_body, p_href
  from public.dashboard_members m
  where m.dashboard_id = p_dashboard
    and (m.is_main or p_perm is null or p_perm = any(m.permissions))
    and m.user_id is distinct from auth.uid()
    and public.wants_notification(m.user_id, p_kind);
$$;

-- ── Start (or reopen) a conversation from a product page ────────────────────
create or replace function public.start_conversation(p_product uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  prod record;
  store_name text;
  conv uuid;
begin
  if me is null then raise exception 'Sign in to message the seller.'; end if;
  select id, seller_id, name into prod from public.products where id = p_product and status = 'approved';
  if prod.id is null then raise exception 'This product is no longer available.'; end if;
  if public.store_access(prod.seller_id) then raise exception 'You can''t message your own store.'; end if;

  select id into conv from public.conversations where buyer_id = me and seller_id = prod.seller_id and product_id = p_product;
  if conv is not null then return conv; end if;

  select coalesce(org_name, 'the seller') into store_name from public.seller_profiles where id = prod.seller_id;
  insert into public.conversations (buyer_id, seller_id, product_id, status)
  values (me, prod.seller_id, p_product, 'open')
  on conflict (buyer_id, seller_id, product_id) do nothing
  returning id into conv;
  if conv is null then  -- created by a parallel request
    select id into conv from public.conversations where buyer_id = me and seller_id = prod.seller_id and product_id = p_product;
    return conv;
  end if;

  insert into public.conversation_messages (conversation_id, kind, content, is_read)
  values (conv, 'system', 'You are now discussing ' || prod.name || ' with ' || store_name || '.', true);
  return conv;
end;
$$;

-- Marks the other side's messages as read (read receipts).
create or replace function public.mark_conversation_read(p_conv uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  r text := public.conversation_role(p_conv);
begin
  if r is null then return; end if;
  update public.conversation_messages
  set is_read = true
  where conversation_id = p_conv and not is_read and kind <> 'system' and from_store = (r = 'buyer');
end;
$$;

-- Either side can close or reopen a conversation.
create or replace function public.set_conversation_status(p_conv uuid, p_close boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  r text := public.conversation_role(p_conv);
begin
  if r is null then raise exception 'Conversation not found.'; end if;
  update public.conversations
  set status = case when p_close then 'closed' else 'open' end,
      closed_reason = case when p_close then case r when 'store' then 'seller' else 'buyer' end end
  where id = p_conv and (status = 'closed') is distinct from p_close;
  if found then
    insert into public.conversation_messages (conversation_id, kind, content, is_read)
    values (p_conv, 'system', 'Conversation ' || case when p_close then 'closed' else 'reopened' end
      || ' by the ' || case r when 'store' then 'seller' else 'buyer' end || '.', true);
  end if;
end;
$$;

-- Closes conversations with no messages for 14 days. Called when an inbox loads (and daily by pg_cron if available).
create or replace function public.close_inactive_conversations()
returns void language plpgsql security definer set search_path = public as $$
declare
  c record;
begin
  for c in
    update public.conversations set status = 'closed', closed_reason = 'inactive'
    where status <> 'closed' and last_message_at < now() - interval '14 days'
    returning id
  loop
    insert into public.conversation_messages (conversation_id, kind, content, is_read)
    values (c.id, 'system', 'Conversation closed after 14 days without messages.', true);
  end loop;
end;
$$;

do $$ begin
  perform cron.schedule('close-inactive-conversations', '0 3 * * *', 'select public.close_inactive_conversations()');
exception when others then null;  -- pg_cron not enabled: inboxes close stale conversations when they load
end $$;

-- ── Inbox + conversation details (also returns the other side's name, which RLS would hide) ──
create or replace function public.list_conversations(p_store uuid default null)
returns table (
  id uuid, status text, closed_reason text, last_message text, last_message_at timestamptz, last_from_store boolean,
  product_id uuid, product_name text, product_image text, product_price numeric,
  seller_id uuid, store_name text, store_logo text,
  buyer_id uuid, buyer_name text, unread integer
) language sql security definer set search_path = public stable as $$
  select c.id, c.status, c.closed_reason, c.last_message, c.last_message_at, c.last_from_store,
         p.id, p.name, p.image_url, p.price,
         c.seller_id, s.org_name, s.logo_url,
         c.buyer_id, coalesce(nullif(trim(b.full_name), ''), 'Buyer'),
         (select count(*)::int from public.conversation_messages m
          where m.conversation_id = c.id and not m.is_read and m.kind <> 'system'
            and m.from_store = (p_store is null))
  from public.conversations c
  left join public.products p on p.id = c.product_id
  left join public.seller_profiles s on s.id = c.seller_id
  left join public.profiles b on b.id = c.buyer_id
  where case when p_store is null then c.buyer_id = auth.uid()
             else c.seller_id = p_store and public.store_access(p_store, 'messages') end
  order by c.last_message_at desc
  limit 200;
$$;

create or replace function public.conversation_details(p_conv uuid)
returns jsonb language sql security definer set search_path = public stable as $$
  select jsonb_build_object(
    'id', c.id, 'status', c.status, 'closed_reason', c.closed_reason, 'role', public.conversation_role(c.id),
    'product', case when p.id is null then null else jsonb_build_object(
      'id', p.id, 'name', p.name, 'price', p.price, 'image_url', p.image_url, 'badge', p.badge,
      'stock', p.stock, 'variations', coalesce(to_jsonb(p.variations), '[]'::jsonb), 'available', p.status = 'approved') end,
    'store', jsonb_build_object('id', s.id, 'name', s.org_name, 'logo_url', s.logo_url),
    'buyer', jsonb_build_object('id', b.id, 'name', coalesce(nullif(trim(b.full_name), ''), 'Buyer'),
      'verified', b.is_identity_verified, 'affiliation', b.affiliation, 'campus', b.campus,
      'course', b.course, 'department', b.department,
      'orders_with_store', (select count(*) from public.orders o where o.buyer_id = b.id and o.seller_id = c.seller_id and o.status = 'completed'))
  )
  from public.conversations c
  left join public.products p on p.id = c.product_id
  left join public.seller_profiles s on s.id = c.seller_id
  left join public.profiles b on b.id = c.buyer_id
  where c.id = p_conv and public.conversation_role(c.id) is not null;
$$;

-- Total unread messages for the header badge (buyer side) or a store's inbox.
create or replace function public.unread_message_count(p_store uuid default null)
returns integer language sql security definer set search_path = public stable as $$
  select count(*)::int
  from public.conversation_messages m
  join public.conversations c on c.id = m.conversation_id
  where not m.is_read and m.kind <> 'system'
    and case when p_store is null then c.buyer_id = auth.uid() and m.from_store
             else c.seller_id = p_store and not m.from_store and public.store_access(p_store, 'messages') end;
$$;

-- ── On every message: validate, update the conversation, notify the other side ──
create or replace function public.before_conversation_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Product cards may only show the conversation store's own products
  if new.kind = 'product' and not exists (
    select 1 from public.products p join public.conversations c on c.seller_id = p.seller_id
    where p.id = new.product_id and c.id = new.conversation_id
  ) then
    raise exception 'You can only share your own store''s products.';
  end if;
  return new;
end;
$$;

drop trigger if exists before_conversation_message on public.conversation_messages;
create trigger before_conversation_message before insert on public.conversation_messages
  for each row execute procedure public.before_conversation_message();

create or replace function public.after_conversation_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c record;
  dash record;
  preview text;
  product_name text;
begin
  if new.kind = 'system' then return new; end if;
  select * into c from public.conversations where id = new.conversation_id;
  select name into product_name from public.products where id = c.product_id;
  preview := case new.kind when 'image' then '📷 Photo' when 'product' then '🛍️ Shared a product' else left(new.content, 120) end;

  update public.conversations
  set last_message = preview, last_message_at = new.created_at, last_from_store = new.from_store,
      status = case when new.from_store then 'open' else 'pending' end, closed_reason = null
  where id = new.conversation_id;

  -- One unread notification per conversation: replace the previous one instead of stacking them
  if new.from_store then
    delete from public.notifications
    where user_id = c.buyer_id and kind = 'message' and read_at is null and href = '/marketplace/messages?c=' || c.id;
    perform public.notify_user(c.buyer_id, 'message', 'New reply about ' || coalesce(product_name, 'your inquiry'), preview,
      '/marketplace/messages?c=' || c.id);
  else
    select * into dash from public.store_dashboard_path(c.seller_id);
    if dash.dashboard_id is not null then
      delete from public.notifications
      where kind = 'message' and read_at is null and href = dash.base || '/messages?c=' || c.id;
      perform public.notify_dashboard(dash.dashboard_id, 'messages', 'message', 'Buyer message about ' || coalesce(product_name, 'a product'), preview,
        dash.base || '/messages?c=' || c.id);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists after_conversation_message on public.conversation_messages;
create trigger after_conversation_message after insert on public.conversation_messages
  for each row execute procedure public.after_conversation_message();

-- ── Close the conversation once the buyer orders the product ────────────────
create or replace function public.close_conversation_on_purchase()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c record;
begin
  for c in
    update public.conversations conv set status = 'closed', closed_reason = 'purchase'
    from public.orders o
    where o.id = new.order_id and conv.buyer_id = o.buyer_id and conv.product_id = new.product_id and conv.status <> 'closed'
    returning conv.id
  loop
    insert into public.conversation_messages (conversation_id, kind, content, is_read)
    values (c.id, 'system', 'Order #' || upper(left(new.order_id::text, 8)) || ' placed. Conversation closed. Send a message to reopen it.', true);
  end loop;
  return new;
end;
$$;

drop trigger if exists close_conversation_on_purchase on public.order_items;
create trigger close_conversation_on_purchase after insert on public.order_items
  for each row execute procedure public.close_conversation_on_purchase();

-- ── Realtime ────────────────────────────────────────────────────────────────
do $$ begin
  alter publication supabase_realtime add table public.conversations;
exception when duplicate_object or undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.conversation_messages;
exception when duplicate_object or undefined_object then null; end $$;

-- ── Photos sent in chat (namespaced by sender: "<user_id>/<file>") ───────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-images', 'chat-images', true, 5242880, array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do nothing;

drop policy if exists "users upload own chat images" on storage.objects;
create policy "users upload own chat images" on storage.objects for insert
  with check (bucket_id = 'chat-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "chat images are public" on storage.objects;
create policy "chat images are public" on storage.objects for select using (bucket_id = 'chat-images');

notify pgrst, 'reload schema';


-- ============================================================
-- UniMerch — SMS (OTP) verification for phone numbers
-- Run in Supabase SQL Editor AFTER 24_product_chat.sql. Paste and run the WHOLE file. Safe to re-run.
--
-- Users change or link their number from Settings → Account & Security: Supabase Auth texts a
-- 6-digit code to the new number (auth.users.phone / phone_confirmed_at). This script makes the
-- database refuse any self-made change to profiles.contact that doesn't match a confirmed phone.
--
-- CURRENTLY SWITCHED OFF (coming soon): numbers save without a code until an SMS provider is set up.
-- To switch it on later:
--   1. Supabase Dashboard → Authentication → Sign In / Providers → Phone → enable, and set up
--      Twilio, MessageBird, Vonage or Textlocal
--   2. Set NEXT_PUBLIC_PHONE_OTP_ENABLED=true in the app's environment (see lib/features.ts)
--   3. Run:  create or replace function public.phone_otp_required() returns boolean
--            language sql immutable as $$ select true $$;
-- ============================================================

alter table public.profiles add column if not exists contact_verified boolean not null default false;

-- The on/off switch for enforcement. Re-running this file switches it back OFF.
create or replace function public.phone_otp_required()
returns boolean language sql immutable as $$ select false $$;

-- '09171234567', '+63 917 123 4567', '639171234567' → '639171234567' (the format auth.users.phone uses)
create or replace function public.normalize_ph_phone(p text)
returns text language sql immutable as $$
  select case
    when d ~ '^09\d{9}$' then '63' || substr(d, 2)
    when d ~ '^9\d{9}$'  then '63' || d
    else d end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x;
$$;

create or replace function public.guard_profile_contact()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  confirmed text;
begin
  -- contact_verified is always recomputed, so it can't be set by hand
  if new.contact is not distinct from old.contact and new.contact_verified is not distinct from old.contact_verified then return new; end if;

  select u.phone into confirmed from auth.users u where u.id = new.id and u.phone_confirmed_at is not null;
  new.contact_verified := coalesce(new.contact, '') <> '' and public.normalize_ph_phone(new.contact) = public.normalize_ph_phone(confirmed);

  -- Users editing their own profile may only switch to a number they confirmed by SMS.
  -- (Admins and server-side jobs are not blocked; their changes are just marked unverified.)
  if public.phone_otp_required() and auth.uid() = new.id and new.contact is distinct from old.contact and coalesce(new.contact, '') <> '' and not new.contact_verified then
    raise exception 'Verify your new phone number with the SMS code first (Settings → Account & Security).';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_contact on public.profiles;
create trigger guard_profile_contact before update of contact, contact_verified on public.profiles
  for each row execute procedure public.guard_profile_contact();

-- Numbers already confirmed by SMS count as verified
update public.profiles p set contact_verified = true
from auth.users u
where u.id = p.id and u.phone_confirmed_at is not null and coalesce(p.contact, '') <> ''
  and public.normalize_ph_phone(p.contact) = public.normalize_ph_phone(u.phone) and not p.contact_verified;

-- Notification Center: new notifications show up live (RLS still limits each user to their own)
do $$ begin
  if to_regclass('public.notifications') is not null then
    alter publication supabase_realtime add table public.notifications;
  end if;
exception when duplicate_object or undefined_object then null; end $$;

notify pgrst, 'reload schema';


-- ============================================================
-- UniMerch — Reviews, seller banners, synced carts
-- Run in Supabase SQL Editor AFTER 25_phone_verification.sql. Paste and run the WHOLE file. Safe to re-run.
--
--   • product_reviews  — verified reviews: only buyers with a COMPLETED order containing the product
--                        can rate it (1–5 + comment); product and store averages update automatically
--   • store_banners    — promotional banners stores upload for the homepage carousel, shown only
--                        between starts_at and ends_at; BAO can take any banner down
--   • user_carts       — the signed-in user's cart, synced live across their devices
-- ============================================================

-- ── Reviews ─────────────────────────────────────────────────────────────────
create table if not exists public.product_reviews (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products(id) on delete cascade,
  seller_id   uuid not null references public.seller_profiles(id) on delete cascade,
  buyer_id    uuid not null references public.profiles(id) on delete cascade,
  order_id    uuid not null references public.orders(id) on delete cascade,
  rating      smallint not null check (rating between 1 and 5),
  comment     text check (comment is null or length(comment) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (order_id, product_id)
);
create index if not exists product_reviews_product_idx on public.product_reviews(product_id, created_at desc);
create index if not exists product_reviews_seller_idx on public.product_reviews(seller_id);

alter table public.products add column if not exists rating_avg numeric(3,2) not null default 0;
alter table public.products add column if not exists rating_count integer not null default 0;
alter table public.seller_profiles add column if not exists rating numeric(3,2) default 0;
alter table public.seller_profiles add column if not exists rating_count integer default 0;

-- The buyer must have a completed order from this store that contains the product.
create or replace function public.can_review(p_order uuid, p_product uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.orders o join public.order_items oi on oi.order_id = o.id
    where o.id = p_order and o.buyer_id = auth.uid() and o.status = 'completed' and oi.product_id = p_product
  );
$$;

alter table public.product_reviews enable row level security;

drop policy if exists "reviews are public" on public.product_reviews;
create policy "reviews are public" on public.product_reviews for select using (true);

drop policy if exists "verified buyers review" on public.product_reviews;
create policy "verified buyers review" on public.product_reviews for insert
  with check (buyer_id = auth.uid() and public.can_review(order_id, product_id)
    and seller_id = (select p.seller_id from public.products p where p.id = product_id));

drop policy if exists "buyers edit own reviews" on public.product_reviews;
create policy "buyers edit own reviews" on public.product_reviews for update
  using (buyer_id = auth.uid()) with check (buyer_id = auth.uid());

drop policy if exists "buyers delete own reviews" on public.product_reviews;
create policy "buyers delete own reviews" on public.product_reviews for delete using (buyer_id = auth.uid());

drop policy if exists "bao removes reviews" on public.product_reviews;
create policy "bao removes reviews" on public.product_reviews for delete using (public.module_access('bao'));

-- Buyers can't move a review to another product/order/store when editing
create or replace function public.guard_review_update()
returns trigger language plpgsql as $$
begin
  new.product_id := old.product_id; new.seller_id := old.seller_id;
  new.buyer_id := old.buyer_id; new.order_id := old.order_id;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists guard_review_update on public.product_reviews;
create trigger guard_review_update before update on public.product_reviews
  for each row execute procedure public.guard_review_update();

create or replace function public.refresh_ratings()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p uuid := coalesce(new.product_id, old.product_id);
  s uuid := coalesce(new.seller_id, old.seller_id);
begin
  update public.products set
    rating_avg = coalesce((select round(avg(rating)::numeric, 2) from public.product_reviews where product_id = p), 0),
    rating_count = (select count(*) from public.product_reviews where product_id = p)
  where id = p;
  update public.seller_profiles set
    rating = coalesce((select round(avg(rating)::numeric, 2) from public.product_reviews where seller_id = s), 0),
    rating_count = (select count(*) from public.product_reviews where seller_id = s)
  where id = s;
  return null;
end;
$$;
drop trigger if exists refresh_ratings on public.product_reviews;
create trigger refresh_ratings after insert or update of rating or delete on public.product_reviews
  for each row execute procedure public.refresh_ratings();

-- Tell the store about new reviews
create or replace function public.notify_new_review()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  dash record;
  pname text;
begin
  select name into pname from public.products where id = new.product_id;
  select * into dash from public.store_dashboard_path(new.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'products', 'product',
      'New ' || new.rating || '★ review', coalesce(pname, 'A product') || coalesce(' — ' || left(new.comment, 100), ''),
      '/marketplace/product/' || new.product_id || '#reviews');
  end if;
  return new;
end;
$$;
drop trigger if exists notify_new_review on public.product_reviews;
create trigger notify_new_review after insert on public.product_reviews
  for each row execute procedure public.notify_new_review();

-- Reviews show the buyer's first name + initial only
create or replace function public.product_review_list(p_product uuid, p_limit int default 20, p_offset int default 0)
returns table (id uuid, rating smallint, comment text, created_at timestamptz, reviewer text, mine boolean)
language sql security definer set search_path = public stable as $$
  select r.id, r.rating, r.comment, r.created_at,
         coalesce(split_part(trim(b.full_name), ' ', 1) || ' ' || left(split_part(trim(b.full_name), ' ', array_length(string_to_array(trim(b.full_name), ' '), 1)), 1) || '.', 'Buyer'),
         r.buyer_id = auth.uid()
  from public.product_reviews r left join public.profiles b on b.id = r.buyer_id
  where r.product_id = p_product
  order by r.created_at desc
  limit least(p_limit, 50) offset p_offset;
$$;

-- Units sold per product (completed orders), for "popular" sorting
alter table public.products add column if not exists sold_count integer not null default 0;
create or replace function public.refresh_sold_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and 'completed' in (new.status, old.status) then
    update public.products p set sold_count = (
      select coalesce(sum(oi.quantity), 0) from public.order_items oi join public.orders o on o.id = oi.order_id
      where oi.product_id = p.id and o.status = 'completed')
    where p.id in (select product_id from public.order_items where order_id = new.id);
  end if;
  return new;
end;
$$;
drop trigger if exists refresh_sold_count on public.orders;
create trigger refresh_sold_count after update of status on public.orders
  for each row execute procedure public.refresh_sold_count();

update public.products p set sold_count = s.qty
from (select oi.product_id, sum(oi.quantity)::int qty from public.order_items oi join public.orders o on o.id = oi.order_id
      where o.status = 'completed' group by oi.product_id) s
where s.product_id = p.id and p.sold_count <> s.qty;

-- ── Seller banners ──────────────────────────────────────────────────────────
create table if not exists public.store_banners (
  id          uuid primary key default gen_random_uuid(),
  seller_id   uuid not null references public.seller_profiles(id) on delete cascade,
  title       text not null check (length(trim(title)) between 1 and 80),
  subtitle    text check (subtitle is null or length(subtitle) <= 160),
  image_url   text,
  link_url    text check (link_url is null or link_url ~ '^/'),   -- in-app links only
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz not null,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (ends_at > starts_at),
  check (ends_at <= starts_at + interval '90 days')
);
create index if not exists store_banners_active_idx on public.store_banners(starts_at, ends_at);

alter table public.store_banners enable row level security;

drop policy if exists "running banners are public" on public.store_banners;
create policy "running banners are public" on public.store_banners for select
  using (now() between starts_at and ends_at
         and exists (select 1 from public.seller_profiles s where s.id = seller_id and coalesce(s.status, 'active') = 'active'));

drop policy if exists "stores manage own banners" on public.store_banners;
create policy "stores manage own banners" on public.store_banners for all
  using (public.store_access(seller_id, 'storefront')) with check (public.store_access(seller_id, 'storefront'));

drop policy if exists "bao reviews banners" on public.store_banners;
create policy "bao reviews banners" on public.store_banners for select using (public.module_access('bao'));
drop policy if exists "bao removes banners" on public.store_banners;
create policy "bao removes banners" on public.store_banners for delete using (public.module_access('bao'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('store-banners', 'store-banners', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- Files live under "<store id>/…" and only that store's staff may upload or remove them
drop policy if exists "stores upload banners" on storage.objects;
create policy "stores upload banners" on storage.objects for insert
  with check (bucket_id = 'store-banners' and public.store_access(((storage.foldername(name))[1])::uuid, 'storefront'));
drop policy if exists "stores delete banners" on storage.objects;
create policy "stores delete banners" on storage.objects for delete
  using (bucket_id = 'store-banners' and public.store_access(((storage.foldername(name))[1])::uuid, 'storefront'));
drop policy if exists "banner images are public" on storage.objects;
create policy "banner images are public" on storage.objects for select using (bucket_id = 'store-banners');

-- ── Cart synced across devices ──────────────────────────────────────────────
create table if not exists public.user_carts (
  user_id     uuid primary key references public.profiles(id) on delete cascade,
  items       jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 100),
  device      text,            -- which browser saved it last (so it ignores its own echo)
  updated_at  timestamptz not null default now()
);
alter table public.user_carts enable row level security;
drop policy if exists "users own their cart" on public.user_carts;
create policy "users own their cart" on public.user_carts for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── Realtime ────────────────────────────────────────────────────────────────
do $$ begin
  alter publication supabase_realtime add table public.user_carts;
exception when duplicate_object or undefined_object then null; end $$;
do $$ begin
  if to_regclass('public.notifications') is not null then
    alter publication supabase_realtime add table public.notifications;
  end if;
exception when duplicate_object or undefined_object then null; end $$;

notify pgrst, 'reload schema';


-- ############################################################
-- ## 27_variant_prices_payment_modes.sql
-- ############################################################

-- ============================================================
-- UniMerch — Per-size prices and payment modes per product
-- Run in Supabase SQL Editor AFTER 26_reviews_banners_cart.sql. Paste and run the WHOLE file. Safe to re-run.
--
--   • products.variant_prices — optional price per size/variant, e.g. {"S": 250, "XL": 300}.
--                               Sizes without a price use products.price (which is the lowest price).
--   • products.payment_modes  — how buyers may pay for this product: walk_in (cash at the counter),
--                               online (GCash / bank transfer) or both. Checkout only offers these.
--                               Existing products keep both; Cashier and Supply Office products
--                               default to walk-in in the Add Product form.
-- ============================================================

alter table public.products add column if not exists variant_prices jsonb  not null default '{}'::jsonb;
alter table public.products add column if not exists payment_modes  text[] not null default array['walk_in','online'];

alter table public.products drop constraint if exists products_payment_modes_check;
alter table public.products add constraint products_payment_modes_check
  check (cardinality(payment_modes) > 0 and payment_modes <@ array['walk_in','online']) not valid;

alter table public.products drop constraint if exists products_variant_prices_check;
alter table public.products add constraint products_variant_prices_check
  check (jsonb_typeof(variant_prices) = 'object') not valid;

notify pgrst, 'reload schema';

-- Check
select count(*) filter (where variant_prices <> '{}'::jsonb) as products_with_size_prices,
       count(*) filter (where payment_modes = array['walk_in'])  as walk_in_only,
       count(*) filter (where payment_modes = array['online'])   as online_only,
       count(*)                                                   as all_products
from public.products;


-- ############################################################
-- ## 28_product_variants.sql
-- ############################################################

-- ============================================================
-- UniMerch — Product variants (sizes): each size is its own purchasable option
-- Run in Supabase SQL Editor AFTER 27_variant_prices_payment_modes.sql. Paste and run the WHOLE file. Safe to re-run.
--
--   • product_variants — one row per size (and optional colour) of a product, each with its own
--                        price, stock, SKU and optional image. Buyers pick one; the cart, checkout,
--                        orders and stock all work on that exact variant.
--   • products.price / price_max / stock / variations are kept in sync automatically:
--       price = lowest variant price, price_max = highest, stock = total of all variants,
--       variations = the variant names (so lists, cards and search keep working)
--   • order_items.variant_id — the exact variant bought; a sale takes stock from that variant and
--     a cancelled order puts it back
--   • Existing products with sizes are converted: each size becomes a variant with its size price
--     (from scripts/27) or the product price, and the product's stock is split across its sizes —
--     sellers should check those numbers once.
-- ============================================================

create table if not exists public.product_variants (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products(id) on delete cascade,
  name        text not null,                 -- what the buyer picks, e.g. "M" or "M / Maroon"
  size        text,
  color       text,
  price       numeric(10,2) not null check (price >= 0),
  stock       integer not null default 0 check (stock >= 0),
  sku         text,
  image_url   text,
  position    integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (product_id, name)
);
create index if not exists product_variants_product_idx on public.product_variants(product_id, position);

alter table public.products            add column if not exists price_max  numeric(10,2);
alter table public.order_items         add column if not exists variant_id uuid references public.product_variants(id) on delete set null;
alter table public.inventory_movements add column if not exists variant_id uuid references public.product_variants(id) on delete set null;

-- ── Who can see / change variants ──────────────────────────────────────────
alter table public.product_variants enable row level security;

-- Visible exactly when the product itself is visible to this viewer (products RLS applies)
drop policy if exists "variants follow their product" on public.product_variants;
create policy "variants follow their product" on public.product_variants for select
  using (exists (select 1 from public.products p where p.id = product_id));

-- The store's members with Products (prices, sizes) or Inventory (stock) permission
drop policy if exists "store manages variants" on public.product_variants;
create policy "store manages variants" on public.product_variants for all
  using (exists (select 1 from public.products p where p.id = product_id
                 and (public.store_access(p.seller_id, 'products') or public.store_access(p.seller_id, 'inventory'))))
  with check (exists (select 1 from public.products p where p.id = product_id
                 and (public.store_access(p.seller_id, 'products') or public.store_access(p.seller_id, 'inventory'))));

-- ── Keep the product's price range, total stock and size list in sync ─────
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
    from public.product_variants where product_id = pid
  ) v
  where p.id = pid and v.min_price is not null;   -- last variant removed: leave the product as it is
  return null;
end;
$$;

drop trigger if exists sync_product_from_variants on public.product_variants;
create trigger sync_product_from_variants after insert or update or delete on public.product_variants
  for each row execute procedure public.sync_product_from_variants();

-- ── Sales take stock from the exact variant; cancellations put it back ────
create or replace function public.stock_out_on_sale()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.variant_id is not null then
    -- the variant sync trigger then updates the product's total stock
    update public.product_variants set stock = greatest(stock - new.quantity, 0), updated_at = now() where id = new.variant_id;
  elsif new.product_id is not null then
    update public.products set stock = greatest(stock - new.quantity, 0), updated_at = now() where id = new.product_id;
  end if;
  if new.product_id is not null and exists (select 1 from public.seller_profiles where id = new.seller_id) then
    insert into public.inventory_movements (store_id, product_id, variant_id, product_name, change, reason, order_id, created_by)
    values (new.seller_id, new.product_id, new.variant_id,
            new.product_name || coalesce(' (' || new.variant || ')', ''), -new.quantity, 'sale', new.order_id, auth.uid());
  end if;
  return new;
end;
$$;

create or replace function public.stock_back_on_cancel()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  item record;
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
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

drop trigger if exists stock_out_on_sale on public.order_items;
create trigger stock_out_on_sale after insert on public.order_items for each row execute procedure public.stock_out_on_sale();
drop trigger if exists stock_back_on_cancel on public.orders;
create trigger stock_back_on_cancel after update on public.orders for each row execute procedure public.stock_back_on_cancel();

-- ── Convert existing products that have sizes ─────────────────────────────
do $$
declare
  has_prices boolean := exists (select 1 from information_schema.columns
                                where table_schema = 'public' and table_name = 'products' and column_name = 'variant_prices');
  p record;
  n int;
  i int;
  size_name text;
  size_price numeric;
begin
  for p in
    select * from public.products pr
    where (case when jsonb_typeof(pr.variations) = 'array' then jsonb_array_length(pr.variations) else 0 end) > 0
      and not exists (select 1 from public.product_variants v where v.product_id = pr.id)
  loop
    n := jsonb_array_length(p.variations);
    for i in 0 .. n - 1 loop
      size_name := p.variations ->> i;
      continue when size_name is null or btrim(size_name) = '';
      size_price := null;
      if has_prices then
        execute 'select (variant_prices ->> $1)::numeric from public.products where id = $2' into size_price using size_name, p.id;
      end if;
      insert into public.product_variants (product_id, name, size, price, stock, position)
      values (p.id, size_name, size_name, coalesce(size_price, p.price),
              -- split the product's stock across its sizes; the first size takes the remainder
              (p.stock / n) + case when i = 0 then p.stock % n else 0 end, i)
      on conflict (product_id, name) do nothing;
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Check: products with variants, and their price range / total stock
select p.name, p.price as lowest, p.price_max as highest, p.stock as total_stock, count(v.*) as variants
from public.products p join public.product_variants v on v.product_id = p.id
group by p.id order by p.name;


