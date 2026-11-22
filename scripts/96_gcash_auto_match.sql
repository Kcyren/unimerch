-- ============================================================
-- UniMerch — GCash payments checked automatically
-- Run in Supabase SQL Editor AFTER 95_extra_categories.sql. Paste the WHOLE file. Safe to re-run.
--
-- !! Re-running this file puts back its OLD GCash rules. If 99, 100 or 101 were already run, run
-- !! 99_gcash_optional_fields.sql, 100_gcash_fixes.sql and 101_gcash_bank_payments.sql again after it.
--
--   • store_gcash_accounts        — up to 3 GCash accounts per store: the name as registered in GCash,
--                                   the number, the QR code and the monthly limit (from the GCash app)
--   • checkout_gcash_account()    — the account buyers pay into; it moves to the next account when the
--                                   current one reaches 90% of its monthly limit, and tells the store
--   • orders / order_payments     — what the buyer's receipt screenshot says (read on the buyer's phone):
--                                   reference no., amount, date and time, number and name it was sent to
--   • import_gcash_statement()    — the store's GCash Transaction History (the PDF is read in the
--                                   browser; only its CREDIT rows are sent here). A payment whose
--                                   reference, amount, date and time and receiver all match exactly is
--                                   marked paid (a 50% down payment → Partially Paid). Anything else is
--                                   left for the store with the reason. Money with no order is listed.
-- ============================================================

-- ── GCash accounts of a store ─────────────────────────────────────────────────
create table if not exists public.store_gcash_accounts (
  id                  uuid primary key default gen_random_uuid(),
  store_id            uuid not null references public.seller_profiles(id) on delete cascade,
  account_name        text check (account_name is null or char_length(btrim(account_name)) between 3 and 80),
  number              text not null check (number ~ '^09[0-9]{9}$'),
  qr_url              text,
  monthly_limit       numeric(12,2) check (monthly_limit is null or monthly_limit > 0),
  position            smallint not null default 1 check (position between 1 and 3),
  is_active           boolean not null default true,
  near_limit_notified text,  -- 'YYYY-MM': the month the store was told this account is near its limit
  created_at          timestamptz not null default now(),
  unique (store_id, number)
);
create index if not exists store_gcash_accounts_store_idx on public.store_gcash_accounts(store_id, position);

alter table public.store_gcash_accounts enable row level security;
drop policy if exists "store reads its gcash accounts" on public.store_gcash_accounts;
create policy "store reads its gcash accounts" on public.store_gcash_accounts for select using (public.store_access(store_id));
drop policy if exists "store manages its gcash accounts" on public.store_gcash_accounts;
create policy "store manages its gcash accounts" on public.store_gcash_accounts for all
  using (public.store_access(store_id, 'storefront')) with check (public.store_access(store_id, 'storefront'));
grant select, insert, update, delete on public.store_gcash_accounts to authenticated;

create or replace function public.limit_store_gcash_accounts()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.store_gcash_accounts where store_id = new.store_id) >= 3 then
    raise exception 'A store can have up to 3 GCash accounts.';
  end if;
  return new;
end;
$$;
drop trigger if exists limit_store_gcash_accounts on public.store_gcash_accounts;
create trigger limit_store_gcash_accounts before insert on public.store_gcash_accounts
  for each row execute procedure public.limit_store_gcash_accounts();

-- The first active account is also kept on seller_profiles, so older pages keep showing a QR
create or replace function public.sync_store_gcash()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  sid uuid := coalesce(new.store_id, old.store_id);
  a record;
begin
  select number, qr_url into a from public.store_gcash_accounts
  where store_id = sid and is_active order by position, created_at limit 1;
  update public.seller_profiles
  set gcash_number = a.number, gcash_qr_url = a.qr_url,
      qr_status = case when a.qr_url is not null then 'active' else 'inactive' end, qr_updated_at = now()
  where id = sid;
  return null;
end;
$$;
drop trigger if exists sync_store_gcash on public.store_gcash_accounts;
create trigger sync_store_gcash after insert or update or delete on public.store_gcash_accounts
  for each row execute procedure public.sync_store_gcash();

-- Stores that already have a GCash QR: it becomes account 1 (the store adds the registered name)
insert into public.store_gcash_accounts (store_id, number, qr_url, position)
select s.id,
       case when regexp_replace(s.gcash_number, '\D', '', 'g') ~ '^639[0-9]{9}$' then '0' || substr(regexp_replace(s.gcash_number, '\D', '', 'g'), 3)
            else regexp_replace(s.gcash_number, '\D', '', 'g') end,
       s.gcash_qr_url, 1
from public.seller_profiles s
where s.gcash_number is not null
  and (regexp_replace(s.gcash_number, '\D', '', 'g') ~ '^09[0-9]{9}$' or regexp_replace(s.gcash_number, '\D', '', 'g') ~ '^639[0-9]{9}$')
  and not exists (select 1 from public.store_gcash_accounts g where g.store_id = s.id)
on conflict do nothing;

-- ── What the buyer's receipt says ────────────────────────────────────────────
alter table public.orders add column if not exists gcash_account_id uuid references public.store_gcash_accounts(id) on delete set null;
alter table public.orders add column if not exists receipt_ref text;
alter table public.orders add column if not exists receipt_amount numeric(12,2);
alter table public.orders add column if not exists receipt_paid_at timestamptz;
alter table public.orders add column if not exists receipt_to_number text;
alter table public.orders add column if not exists receipt_to_name text;
alter table public.orders add column if not exists receipt_problems text;
alter table public.orders add column if not exists match_status text not null default 'unchecked';
alter table public.orders add column if not exists match_note text;
alter table public.orders add column if not exists matched_at timestamptz;
alter table public.orders drop constraint if exists orders_match_status_check;
alter table public.orders add constraint orders_match_status_check check (match_status in ('unchecked', 'matched', 'mismatch', 'not_found'));
create index if not exists orders_receipt_ref_idx on public.orders(seller_id, receipt_ref) where receipt_ref is not null;
create index if not exists orders_gcash_account_idx on public.orders(gcash_account_id, created_at) where gcash_account_id is not null;

alter table public.order_payments add column if not exists gcash_account_id uuid references public.store_gcash_accounts(id) on delete set null;
alter table public.order_payments add column if not exists receipt_ref text;
alter table public.order_payments add column if not exists receipt_amount numeric(12,2);
alter table public.order_payments add column if not exists receipt_paid_at timestamptz;
alter table public.order_payments add column if not exists receipt_to_number text;
alter table public.order_payments add column if not exists receipt_to_name text;
alter table public.order_payments add column if not exists receipt_problems text;
alter table public.order_payments add column if not exists match_status text not null default 'unchecked';
alter table public.order_payments add column if not exists match_note text;
alter table public.order_payments add column if not exists matched_at timestamptz;
alter table public.order_payments drop constraint if exists order_payments_match_status_check;
alter table public.order_payments add constraint order_payments_match_status_check check (match_status in ('unchecked', 'matched', 'mismatch', 'not_found'));
create index if not exists order_payments_receipt_ref_idx on public.order_payments(receipt_ref) where receipt_ref is not null;
create index if not exists order_payments_gcash_account_idx on public.order_payments(gcash_account_id, created_at) where gcash_account_id is not null;

-- Does the masked receiver name fit the account holder? GCash shows the first two letters of the
-- first name and the last-name initial ("CY•••E JA•E T."); the dots in between are unreliable after OCR.
create or replace function public.gcash_name_fits(p_masked text, p_name text)
returns boolean language plpgsql immutable as $$
declare
  m text := upper(regexp_replace(coalesce(p_masked, ''), '[^A-Za-z .]', '', 'g'));
  w text[] := regexp_split_to_array(upper(btrim(regexp_replace(coalesce(p_name, ''), '[^A-Za-z ]', ' ', 'g'))), '\s+');
begin
  if coalesce(array_length(w, 1), 0) < 2 or length(btrim(m)) < 3 then return false; end if;
  return left(m, 2) = left(w[1], 2) and right(rtrim(m, '. '), 1) = left(w[array_length(w, 1)], 1);
end;
$$;

-- The money rule, in one place (lib/gcash-match.ts follows the same rule and is unit-tested):
-- received must equal due exactly. Returns the reasons it doesn't (empty = it does).
create or replace function public.gcash_amount_problems(p_received numeric, p_due numeric, p_what text)
returns text[] language plpgsql immutable as $$
declare
  f text := 'FM999,999,990.00';
begin
  if p_due is null or p_due <= 0 then
    return array['The amount due for this order is ₱0.00 or unknown, so it can''t be marked paid automatically.'];
  end if;
  if p_received is null or p_received <= 0 then
    return array['No amount was received in GCash for this reference.'];
  end if;
  if round(p_received, 2) < round(p_due, 2) then
    return array['Short by ₱' || to_char(round(p_due - p_received, 2), f) || ': GCash received ₱' || to_char(p_received, f)
      || ', but the ' || p_what || ' is ₱' || to_char(p_due, f) || '.'];
  end if;
  if round(p_received, 2) > round(p_due, 2) then
    return array['₱' || to_char(round(p_received - p_due, 2), f) || ' more than due: GCash received ₱' || to_char(p_received, f)
      || ', but the ' || p_what || ' is ₱' || to_char(p_due, f) || '. Check with the buyer before marking it.'];
  end if;
  return '{}';
end;
$$;

-- The receipt must agree with the store's GCash history on EVERYTHING, and every part must be
-- readable: amount, date and time (to the minute), the number it was sent to, and the receiver's name.
-- Anything missing or different = not marked paid automatically. Returns the reasons (empty = all agree).
create or replace function public.gcash_receipt_vs_row(
  p_amount numeric, p_paid_at timestamptz, p_to_number text, p_to_name text,
  p_row_amount numeric, p_row_at timestamptz, p_acc_number text, p_acc_name text)
returns text[] language plpgsql immutable as $$
declare
  why text[] := '{}';
  f text := 'FM999,999,990.00';
  t text := 'Mon DD, YYYY HH12:MI AM';
begin
  if p_amount is null then
    why := why || 'The amount on the receipt couldn''t be read.'::text;
  elsif round(p_amount, 2) <> round(p_row_amount, 2) then
    why := why || ('The receipt shows ₱' || to_char(p_amount, f) || ', but GCash shows ₱' || to_char(p_row_amount, f) || '.');
  end if;
  if p_paid_at is null then
    why := why || 'The date and time on the receipt couldn''t be read.'::text;
  elsif date_trunc('minute', p_paid_at) <> date_trunc('minute', p_row_at) then
    why := why || ('The receipt time (' || to_char(p_paid_at at time zone 'Asia/Manila', t) || ') isn''t the GCash time (' || to_char(p_row_at at time zone 'Asia/Manila', t) || ').');
  end if;
  if p_to_number is null then
    why := why || 'The number on the receipt couldn''t be read.'::text;
  elsif p_to_number <> p_acc_number then
    why := why || ('The receipt was sent to ' || p_to_number || ', not ' || p_acc_number || '.');
  end if;
  if p_acc_name is null then
    why := why || 'This GCash account has no registered name yet (Storefront → Edit → Payments), so receipts can''t be fully checked.'::text;
  elsif p_to_name is null then
    why := why || 'The receiver''s name on the receipt couldn''t be read.'::text;
  elsif not public.gcash_name_fits(p_to_name, p_acc_name) then
    why := why || ('The receiver on the receipt (' || p_to_name || ') isn''t ' || p_acc_name || '.');
  end if;
  return why;
end;
$$;

-- Which reference numbers are already used at this store (by another order or balance payment)
create or replace function public.gcash_ref_used_by(p_store uuid, p_ref text, p_except uuid default null)
returns text language sql security definer set search_path = public stable as $$
  select upper(left(o.id::text, 8)) from public.orders o
  where o.seller_id = p_store and o.receipt_ref = p_ref and o.id is distinct from p_except and o.status <> 'cancelled'
  union all
  select upper(left(p.order_id::text, 8)) from public.order_payments p join public.orders o on o.id = p.order_id
  where o.seller_id = p_store and p.receipt_ref = p_ref and p.id is distinct from p_except and p.status <> 'rejected'
  limit 1;
$$;
revoke all on function public.gcash_ref_used_by(uuid, text, uuid) from public, anon, authenticated;

-- A new order: the buyer can't mark it checked; a missing or used reference is flagged at once
create or replace function public.guard_order_receipt()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  used text;
begin
  if auth.uid() is null or new.buyer_id is distinct from auth.uid() then return new; end if;
  new.match_status := 'unchecked';
  new.match_note := null;
  new.matched_at := null;
  new.receipt_ref := nullif(regexp_replace(coalesce(new.receipt_ref, ''), '\D', '', 'g'), '');
  new.receipt_problems := null;  -- worked out by check_order_receipt() once the order total is final
  if new.receipt_to_number is not null and new.receipt_to_number !~ '^09[0-9]{9}$' then new.receipt_to_number := null; end if;
  new.receipt_to_name := nullif(left(btrim(coalesce(new.receipt_to_name, '')), 80), '');
  if new.gcash_account_id is not null
     and not exists (select 1 from public.store_gcash_accounts where id = new.gcash_account_id and store_id = new.seller_id) then
    new.gcash_account_id := null;
  end if;
  if new.payment_method = 'gcash' and new.receipt_url is not null then
    if new.receipt_ref is null then
      new.match_status := 'mismatch';
      new.match_note := 'The receipt couldn''t be read (no reference no.), so it can''t be checked automatically.';
    else
      used := public.gcash_ref_used_by(new.seller_id, new.receipt_ref, new.id);
      if used is not null then
        new.match_status := 'mismatch';
        new.match_note := 'Reference no. ' || new.receipt_ref || ' was already used for order #' || used || '.';
      end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists guard_order_receipt on public.orders;
create trigger guard_order_receipt before insert on public.orders
  for each row execute procedure public.guard_order_receipt();

-- Nobody edits the GCash check by hand: the receipt fields and the result (matched / mismatch) are only
-- set at checkout and by the GCash check itself, which switch this guard off for their own transaction.
-- So "Matched with your GCash history" on an order always means the GCash file really matched.
create or replace function public.protect_gcash_check()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('unimerch.gcash_check', true), '') = 'on' then return new; end if;
  new.match_status := old.match_status;
  new.match_note := old.match_note;
  new.matched_at := old.matched_at;
  new.receipt_ref := old.receipt_ref;
  new.receipt_amount := old.receipt_amount;
  new.receipt_paid_at := old.receipt_paid_at;
  new.receipt_to_number := old.receipt_to_number;
  new.receipt_to_name := old.receipt_to_name;
  new.receipt_problems := old.receipt_problems;
  new.gcash_account_id := old.gcash_account_id;
  return new;
end;
$$;
drop trigger if exists protect_gcash_check on public.orders;
create trigger protect_gcash_check before update on public.orders
  for each row execute procedure public.protect_gcash_check();
drop trigger if exists protect_gcash_check on public.order_payments;
create trigger protect_gcash_check before update on public.order_payments
  for each row execute procedure public.protect_gcash_check();

-- At the end of checkout (all items added, so the total is final): does the receipt fit what is due
-- and the account shown? Worked out here from the order itself, never from the buyer's phone.
create or replace function public.check_order_receipt()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  due numeric;
  problems text;
begin
  select * into o from public.orders where id = new.id;
  if not found or o.payment_method <> 'gcash' or o.receipt_url is null or o.match_status <> 'unchecked' then return null; end if;
  perform set_config('unimerch.gcash_check', 'on', true);  -- this transaction only (see protect_gcash_check)
  due := case when o.payment_plan = 'half' then round(o.total * 0.5, 2) else o.total end;
  problems := public.gcash_receipt_problems(o.receipt_amount, due, o.receipt_to_number, o.receipt_to_name, o.gcash_account_id, o.seller_id);
  if problems is not null then
    update public.orders set receipt_problems = problems, match_status = 'mismatch', match_note = problems where id = o.id;
  end if;
  return null;
end;
$$;
drop trigger if exists check_order_receipt on public.orders;
create constraint trigger check_order_receipt after insert on public.orders
  deferrable initially deferred
  for each row execute procedure public.check_order_receipt();

-- ── Which account buyers pay into ────────────────────────────────────────────
-- A buyer shown an account at checkout "holds" that amount for 10 minutes, so in a rush the next buyers
-- already count it before the payment is saved (one hold per buyer and account, replaced each time)
create table if not exists public.gcash_account_holds (
  account_id  uuid not null references public.store_gcash_accounts(id) on delete cascade,
  user_id     uuid not null,
  amount      numeric(12,2) not null check (amount >= 0),
  created_at  timestamptz not null default now(),
  primary key (account_id, user_id)
);
alter table public.gcash_account_holds enable row level security;  -- only the functions below use it

-- Money received this month = what buyers' receipts say they sent to this account (cancelled orders
-- and rejected payments left out) + what other buyers at checkout right now are about to send.
-- A buyer who just paid is counted twice for up to 10 minutes: the account fills a little early, never late.
create or replace function public.gcash_account_month_total(p_account uuid)
returns numeric language sql security definer set search_path = public stable as $$
  select coalesce((select sum(h.amount) from public.gcash_account_holds h
                   where h.account_id = p_account and h.created_at > now() - interval '10 minutes'
                     and h.user_id is distinct from auth.uid()), 0)
       + coalesce((select sum(coalesce(o.receipt_amount, 0)) from public.orders o
                   where o.gcash_account_id = p_account and o.status <> 'cancelled'
                     and o.created_at >= date_trunc('month', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila'), 0)
       + coalesce((select sum(coalesce(p.receipt_amount, 0)) from public.order_payments p
                   where p.gcash_account_id = p_account and p.status <> 'rejected'
                     and p.created_at >= date_trunc('month', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila'), 0);
$$;
revoke all on function public.gcash_account_month_total(uuid) from public, anon, authenticated;

create or replace function public.checkout_gcash_account(p_store uuid, p_amount numeric default 0)
returns table (id uuid, account_name text, number text, qr_url text)
language plpgsql security definer set search_path = public as $$
declare
  -- Row types (not "record") so an account not found yet can be tested with "is null"
  a public.store_gcash_accounts;
  pick public.store_gcash_accounts;
  best public.store_gcash_accounts;
  skipped public.store_gcash_accounts;
  best_room numeric;
  room numeric;
  month text := to_char(now() at time zone 'Asia/Manila', 'YYYY-MM');
  dash record;
begin
  -- One checkout of this store at a time works out the room left (a few milliseconds each), so two
  -- buyers at the same instant can't both take the last room of an account
  perform pg_advisory_xact_lock(hashtextextended('gcash-account:' || p_store::text, 0));
  for a in select g.* from public.store_gcash_accounts g
           where g.store_id = p_store and g.is_active and g.qr_url is not null order by g.position, g.created_at loop
    room := case when a.monthly_limit is null then null
                 else a.monthly_limit * 0.9 - public.gcash_account_month_total(a.id) - coalesce(p_amount, 0) end;
    if room is null or room >= 0 then pick := a; exit; end if;
    if skipped.id is null then skipped := a; end if;
    if best.id is null or room > best_room then best := a; best_room := room; end if;
  end loop;

  -- Tell the store (once a month per account) that buyers were moved to another account
  if skipped.id is not null and skipped.near_limit_notified is distinct from month then
    update public.store_gcash_accounts set near_limit_notified = month where store_gcash_accounts.id = skipped.id;
    select * into dash from public.store_dashboard_path(p_store);
    if dash.dashboard_id is not null then
      perform public.notify_dashboard(dash.dashboard_id, 'storefront', 'order',
        'GCash account near its monthly limit',
        case when pick.id is not null
          then 'GCash ' || skipped.number || ' has reached 90% of its ₱' || to_char(skipped.monthly_limit, 'FM999,999,990') || ' monthly limit. Buyers now pay into ' || pick.number || '.'
          else 'All your GCash accounts are near their monthly limits. Buyers still pay into ' || best.number || '. Add another account or raise the limit in Payments.' end,
        dash.base || '/shop');
    end if;
  end if;

  if pick.id is null then pick := best; end if;
  if pick.id is null then return; end if;
  -- Hold what this buyer is about to send (replacing their earlier hold on any of this store's accounts)
  if auth.uid() is not null then
    delete from public.gcash_account_holds h using public.store_gcash_accounts g
    where h.account_id = g.id and g.store_id = p_store and (h.user_id = auth.uid() or h.created_at < now() - interval '1 day');
    insert into public.gcash_account_holds (account_id, user_id, amount) values (pick.id, auth.uid(), greatest(coalesce(p_amount, 0), 0));
  end if;
  return query select pick.id, pick.account_name, pick.number, pick.qr_url;
end;
$$;
revoke all on function public.checkout_gcash_account(uuid, numeric) from public, anon;
grant execute on function public.checkout_gcash_account(uuid, numeric) to authenticated;

-- The number and registered name of the account a buyer was shown (to check their receipt against)
create or replace function public.gcash_account_for_check(p_account uuid, p_store uuid)
returns table (number text, account_name text)
language sql security definer set search_path = public stable as $$
  select g.number, g.account_name from public.store_gcash_accounts g where g.id = p_account and g.store_id = p_store;
$$;
revoke all on function public.gcash_account_for_check(uuid, uuid) from public, anon;
grant execute on function public.gcash_account_for_check(uuid, uuid) to authenticated;

-- What a receipt says vs. what is due and the account shown (the early warning; the import decides)
create or replace function public.gcash_receipt_problems(p_amount numeric, p_due numeric, p_to_number text, p_to_name text, p_account uuid, p_store uuid)
returns text language plpgsql security definer set search_path = public stable as $$
declare
  acc record;
  out text[] := '{}';
  f text := 'FM999,999,990.00';
begin
  select number, account_name into acc from public.store_gcash_accounts where id = p_account and store_id = p_store;
  if p_amount is null then out := out || 'Couldn''t read the amount on the receipt.'::text;
  elsif round(p_amount, 2) <> round(p_due, 2) then
    out := out || ('The receipt shows ₱' || to_char(p_amount, f) || ', but ₱' || to_char(p_due, f) || ' is due.');
  end if;
  if acc.number is null then out := out || 'The GCash account the buyer paid into isn''t this store''s.'::text;
  elsif p_to_number is null then out := out || 'Couldn''t read the number it was sent to.'::text;
  elsif p_to_number <> acc.number then out := out || ('The money was sent to ' || p_to_number || ', not to the store''s GCash ' || acc.number || '.');
  end if;
  if acc.account_name is not null and p_to_name is not null and not public.gcash_name_fits(p_to_name, acc.account_name) then
    out := out || ('The receiver “' || p_to_name || '” doesn''t match the store''s GCash name.');
  end if;
  return nullif(array_to_string(out, ' '), '');
end;
$$;
revoke all on function public.gcash_receipt_problems(numeric, numeric, text, text, uuid, uuid) from public, anon, authenticated;

-- ── Balance payments now carry the receipt too ──────────────────────────────
drop function if exists public.submit_balance_payment(uuid, text, text);
create or replace function public.submit_balance_payment(p_order uuid, p_receipt_url text, p_reference text default null, p_receipt jsonb default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  o record;
  balance numeric;
  new_id uuid;
  dash uuid;
  ref text := nullif(regexp_replace(coalesce(p_receipt ->> 'ref', p_reference, ''), '\D', '', 'g'), '');
  acc uuid := nullif(p_receipt ->> 'accountId', '')::uuid;
  amt numeric := case when coalesce(p_receipt ->> 'amount', '') ~ '^[0-9]+(\.[0-9]{1,2})?$' then (p_receipt ->> 'amount')::numeric end;
  to_number text := case when coalesce(p_receipt ->> 'toNumber', '') ~ '^09[0-9]{9}$' then p_receipt ->> 'toNumber' end;
  to_name text := nullif(left(btrim(coalesce(p_receipt ->> 'toName', '')), 80), '');
  problems text;
  used text;
  st text := 'unchecked';
  note text;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status not in ('partially_paid', 'ready_for_pickup', 'paid') then raise exception 'This order can''t take a payment right now.'; end if;
  balance := o.total - coalesce(o.amount_paid, 0);
  if balance <= 0 then raise exception 'This order is already fully paid.'; end if;
  if coalesce(btrim(p_receipt_url), '') = '' then raise exception 'Upload your payment receipt.'; end if;
  if exists (select 1 from public.order_payments where order_id = p_order and status = 'pending_review') then
    raise exception 'Your last payment is still being checked by the shop.';
  end if;
  if acc is not null and not exists (select 1 from public.store_gcash_accounts where id = acc and store_id = o.seller_id) then acc := null; end if;
  -- Worked out here, not taken from the buyer's phone
  problems := public.gcash_receipt_problems(amt, balance, to_number, to_name, acc, o.seller_id);
  if ref is null then
    st := 'mismatch'; note := 'The receipt couldn''t be read (no reference no.), so it can''t be checked automatically.';
  else
    used := public.gcash_ref_used_by(o.seller_id, ref, null);
    if used is not null then st := 'mismatch'; note := 'Reference no. ' || ref || ' was already used for order #' || used || '.';
    elsif problems is not null then st := 'mismatch'; note := problems; end if;
  end if;

  insert into public.order_payments (order_id, buyer_id, amount, receipt_url, reference_number,
    gcash_account_id, receipt_ref, receipt_amount, receipt_paid_at, receipt_to_number, receipt_to_name, receipt_problems, match_status, match_note)
  values (p_order, auth.uid(), balance, p_receipt_url, ref,
    acc, ref, amt,
    case when coalesce(p_receipt ->> 'paidAt', '') ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' then ((p_receipt ->> 'paidAt') || ':00+08')::timestamptz end,
    to_number, to_name, problems, st, note)
  returning id into new_id;

  select id into dash from public.dashboards where store_id = o.seller_id limit 1;
  if dash is not null then
    perform public.notify_dashboard(dash, 'orders', 'order', 'Balance payment to check: #' || left(o.id::text, 8),
      'The buyer sent ₱' || to_char(balance, 'FM999,999,990.00') || ' by GCash. It is checked automatically when you import your GCash history, or approve it yourself.',
      case (select module from public.dashboards where id = dash) when 'supply_office' then '/supply-office/orders' when 'cashier' then '/supply-branch/orders' else '/seller/orders' end);
  end if;
  return new_id;
end;
$$;
revoke all on function public.submit_balance_payment(uuid, text, text, jsonb) from public, anon;
grant execute on function public.submit_balance_payment(uuid, text, text, jsonb) to authenticated;

-- ── Imports of the store's GCash Transaction History ─────────────────────────
create table if not exists public.gcash_imports (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null references public.seller_profiles(id) on delete cascade,
  account_id   uuid not null references public.store_gcash_accounts(id) on delete cascade,
  period_from  date,
  period_to    date,
  credit_rows  integer not null default 0,
  matched      integer not null default 0,
  mismatched   integer not null default 0,
  unclaimed    integer not null default 0,
  imported_by  uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists gcash_imports_store_idx on public.gcash_imports(store_id, created_at desc);

create table if not exists public.gcash_statement_rows (
  id            uuid primary key default gen_random_uuid(),
  import_id     uuid not null references public.gcash_imports(id) on delete cascade,
  account_id    uuid not null references public.store_gcash_accounts(id) on delete cascade,
  ref_no        text not null,
  paid_at       timestamptz not null,
  amount        numeric(12,2) not null check (amount > 0),
  from_number   text,
  to_number     text,
  description   text,
  matched_kind  text check (matched_kind in ('order', 'payment')),
  matched_id    uuid,
  result        text not null default 'unclaimed' check (result in ('matched', 'mismatch', 'unclaimed')),
  unique (account_id, ref_no)
);

alter table public.gcash_imports enable row level security;
alter table public.gcash_statement_rows enable row level security;
drop policy if exists "store reads its gcash imports" on public.gcash_imports;
create policy "store reads its gcash imports" on public.gcash_imports for select using (public.store_access(store_id, 'orders'));
drop policy if exists "store reads its gcash rows" on public.gcash_statement_rows;
create policy "store reads its gcash rows" on public.gcash_statement_rows for select using (
  exists (select 1 from public.store_gcash_accounts a where a.id = account_id and public.store_access(a.store_id, 'orders')));
grant select on public.gcash_imports, public.gcash_statement_rows to authenticated;
-- Writes only through import_gcash_statement()

-- The activity log keeps each import
alter table public.activity_log drop constraint if exists activity_log_kind_check;
alter table public.activity_log add constraint activity_log_kind_check
  check (kind in ('refund', 'review_reported', 'review_hidden', 'review_kept', 'review_restored', 'gcash_import'));

-- p_rows: [{ "ref": "0047485355295", "at": "2026-11-20T17:53", "amount": 80, "from": "09276279009",
--            "to": "09351682673", "description": "Transfer from … to …" }, …]  — CREDIT rows only
create or replace function public.import_gcash_statement(p_account uuid, p_from date, p_to date, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  acc public.store_gcash_accounts;
  imp uuid;
  o record;
  p record;
  due numeric;
  why text[];
  paid jsonb := '[]';
  check_list jsonb := '[]';
  unclaimed jsonb := '[]';
  n_paid integer := 0;
  n_check integer := 0;
  n_rows integer;
  dash record;
  who text;
  plan_label text;
  money text;
  claimed uuid;
begin
  -- Two imports of the same account (two staff at once) run one after the other. "no key update", not
  -- "update": new orders that pay into this account (which only reference it) are never held up.
  select * into acc from public.store_gcash_accounts where id = p_account for no key update;
  if not found or not public.store_access(acc.store_id, 'orders') then raise exception 'GCash account not found.'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Nothing to import.'; end if;
  perform set_config('unimerch.gcash_check', 'on', true);  -- this transaction only (see protect_gcash_check)
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Import at most 5,000 payments at a time (choose a shorter date range in GCash).'; end if;

  insert into public.gcash_imports (store_id, account_id, period_from, period_to, credit_rows, imported_by)
  values (acc.store_id, acc.id, p_from, p_to, jsonb_array_length(p_rows), auth.uid())
  returning id into imp;

  -- Rows already imported before (same reference) are kept as they were
  insert into public.gcash_statement_rows (import_id, account_id, ref_no, paid_at, amount, from_number, to_number, description)
  select imp, acc.id, x.ref, (x.at || ':00+08')::timestamptz, round(x.amount, 2), nullif(x."from", ''), nullif(x."to", ''), left(x.description, 300)
  from jsonb_to_recordset(p_rows) as x(ref text, at text, amount numeric, "from" text, "to" text, description text)
  where x.ref ~ '^[0-9]{10,16}$' and x.at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' and x.amount > 0
    -- ONLY money a buyer sent TO this account ("Transfer from 09… to <this number>", a credit).
    -- Anything else (money sent out, remittances, bank / ShopeePay / GSave transfers) is never stored.
    and x."to" = acc.number
    and coalesce(x."from", '') ~ '^09[0-9]{9}$' and x."from" <> acc.number
    and coalesce(x.description, '') ~ '^Transfer from 09[0-9]{9} to 09[0-9]{9}$'
  on conflict (account_id, ref_no) do nothing;

  -- 1. Orders paid by GCash, still waiting for the store
  for o in
    select xo.*, xr.id as row_id, xr.ref_no, xr.paid_at as row_at, xr.amount as row_amount, xr.to_number as row_to,
           coalesce(nullif(btrim(pr.full_name), ''), 'A buyer') as buyer_name
    from public.orders xo
    join public.gcash_statement_rows xr on xr.account_id = acc.id and xr.ref_no = xo.receipt_ref
      and (xr.matched_id is null or (xr.matched_kind = 'order' and xr.matched_id = xo.id and xr.result = 'mismatch'))
    left join public.profiles pr on pr.id = xo.buyer_id
    where xo.seller_id = acc.store_id and xo.payment_method = 'gcash' and xo.status = 'pending' and xo.match_status <> 'matched'
    order by xo.created_at  -- the first order that sent this reference claims it
  loop
    due := case when o.payment_plan = 'half' then round(o.total * 0.5, 2) else o.total end;
    plan_label := case when o.payment_plan = 'half' then '50% down payment' else 'full payment' end;
    why := '{}';
    -- One GCash payment pays ONE order: the row is claimed in one step, so two orders (or an order and
    -- a balance payment) with the same reference can never both be paid from it
    claimed := null;
    update public.gcash_statement_rows set matched_kind = 'order', matched_id = o.id
    where id = o.row_id and (matched_id is null or (matched_kind = 'order' and matched_id = o.id and result = 'mismatch'))
    returning id into claimed;
    if claimed is null then
      why := array['Reference no. ' || o.ref_no || ' was already counted for another payment. One GCash payment can only pay one order.'];
      update public.orders set match_status = 'mismatch', match_note = why[1] where id = o.id and match_status <> 'matched';
      n_check := n_check + 1;
      check_list := check_list || jsonb_build_object('kind', 'order', 'orderId', o.id, 'code', upper(left(o.id::text, 8)), 'buyer', o.buyer_name,
        'ref', o.ref_no, 'amount', o.row_amount, 'reasons', to_jsonb(why));
      continue;
    end if;
    -- Money rule: the amount in the store's own GCash history must equal, to the centavo, what is
    -- due for the plan the buyer chose (full = the order total, 50% = exactly half). What the buyer's
    -- screenshot claims is never used to decide. Short, over, or a total of zero → never marked paid.
    why := why || public.gcash_amount_problems(o.row_amount, due, plan_label);
    why := why || public.gcash_receipt_vs_row(o.receipt_amount, o.receipt_paid_at, o.receipt_to_number, o.receipt_to_name, o.row_amount, o.row_at, acc.number, acc.account_name);

    if cardinality(why) = 0 then
      update public.orders
      set status = case when o.payment_plan = 'half' then 'partially_paid' else 'paid' end,
          amount_paid = due, reference_number = coalesce(nullif(reference_number, ''), o.ref_no),
          match_status = 'matched', match_note = null, matched_at = now(), gcash_account_id = acc.id
      where id = o.id and status = 'pending';
      update public.gcash_statement_rows set matched_kind = 'order', matched_id = o.id, result = 'matched' where id = o.row_id;
      n_paid := n_paid + 1;
      if n_paid <= 300 then
        paid := paid || jsonb_build_object('kind', 'order', 'orderId', o.id, 'code', upper(left(o.id::text, 8)), 'buyer', o.buyer_name, 'amount', due, 'plan', plan_label);
      end if;
    else
      update public.orders set match_status = 'mismatch', match_note = array_to_string(why, ' ') where id = o.id;
      update public.gcash_statement_rows set matched_kind = 'order', matched_id = o.id, result = 'mismatch' where id = o.row_id;
      n_check := n_check + 1;
      check_list := check_list || jsonb_build_object('kind', 'order', 'orderId', o.id, 'code', upper(left(o.id::text, 8)), 'buyer', o.buyer_name,
        'ref', o.ref_no, 'amount', o.row_amount, 'reasons', to_jsonb(why));
    end if;
  end loop;

  -- 2. Balance payments sent from the order page
  for p in
    select xp.*, xo.seller_id, xo.total, xo.amount_paid as order_paid, xr.id as row_id, xr.ref_no, xr.paid_at as row_at, xr.amount as row_amount,
           coalesce(nullif(btrim(pr.full_name), ''), 'A buyer') as buyer_name
    from public.order_payments xp
    join public.orders xo on xo.id = xp.order_id
    join public.gcash_statement_rows xr on xr.account_id = acc.id and xr.ref_no = xp.receipt_ref
      and (xr.matched_id is null or (xr.matched_kind = 'payment' and xr.matched_id = xp.id and xr.result = 'mismatch'))
    left join public.profiles pr on pr.id = xp.buyer_id
    where xo.seller_id = acc.store_id and xp.status = 'pending_review' and xp.match_status <> 'matched'
    order by xp.created_at
  loop
    why := '{}';
    claimed := null;
    update public.gcash_statement_rows set matched_kind = 'payment', matched_id = p.id
    where id = p.row_id and (matched_id is null or (matched_kind = 'payment' and matched_id = p.id and result = 'mismatch'))
    returning id into claimed;
    if claimed is null then
      why := array['Reference no. ' || p.ref_no || ' was already counted for another payment. One GCash payment can only pay one order.'];
      update public.order_payments set match_status = 'mismatch', match_note = why[1] where id = p.id;
      n_check := n_check + 1;
      check_list := check_list || jsonb_build_object('kind', 'payment', 'orderId', p.order_id, 'code', upper(left(p.order_id::text, 8)), 'buyer', p.buyer_name,
        'ref', p.ref_no, 'amount', p.row_amount, 'reasons', to_jsonb(why));
      continue;
    end if;
    -- The balance still owed right now (not only what was owed when it was sent)
    why := why || public.gcash_amount_problems(p.row_amount, least(p.amount, p.total - coalesce(p.order_paid, 0)), 'balance');
    why := why || public.gcash_receipt_vs_row(p.receipt_amount, p.receipt_paid_at, p.receipt_to_number, p.receipt_to_name, p.row_amount, p.row_at, acc.number, acc.account_name);

    if cardinality(why) = 0 then
      perform public.review_balance_payment(p.id, true, null);
      update public.order_payments set match_status = 'matched', match_note = null, matched_at = now(), gcash_account_id = acc.id where id = p.id;
      update public.gcash_statement_rows set matched_kind = 'payment', matched_id = p.id, result = 'matched' where id = p.row_id;
      n_paid := n_paid + 1;
      if n_paid <= 300 then
        paid := paid || jsonb_build_object('kind', 'payment', 'orderId', p.order_id, 'code', upper(left(p.order_id::text, 8)), 'buyer', p.buyer_name, 'amount', p.amount, 'plan', 'balance');
      end if;
    else
      update public.order_payments set match_status = 'mismatch', match_note = array_to_string(why, ' ') where id = p.id;
      update public.gcash_statement_rows set matched_kind = 'payment', matched_id = p.id, result = 'mismatch' where id = p.row_id;
      n_check := n_check + 1;
      check_list := check_list || jsonb_build_object('kind', 'payment', 'orderId', p.order_id, 'code', upper(left(p.order_id::text, 8)), 'buyer', p.buyer_name,
        'ref', p.ref_no, 'amount', p.row_amount, 'reasons', to_jsonb(why));
    end if;
  end loop;

  -- 3. GCash orders paid within this period that aren't in the file (or whose receipt couldn't be read)
  for o in
    select xo.*, coalesce(nullif(btrim(pr.full_name), ''), 'A buyer') as buyer_name
    from public.orders xo
    left join public.profiles pr on pr.id = xo.buyer_id
    where xo.seller_id = acc.store_id and xo.payment_method = 'gcash' and xo.status = 'pending' and xo.match_status in ('unchecked', 'mismatch', 'not_found')
      and (xo.gcash_account_id = acc.id or (xo.gcash_account_id is null and (select count(*) from public.store_gcash_accounts where store_id = acc.store_id) = 1))
      and (xo.created_at at time zone 'Asia/Manila')::date between coalesce(p_from, '-infinity'::date) and coalesce(p_to, 'infinity'::date)
      and not exists (select 1 from public.gcash_statement_rows xr where xr.account_id = acc.id and xr.matched_id = xo.id)
  loop
    update public.orders
    set match_status = 'not_found',
        match_note = case when o.receipt_ref is null
          then 'The receipt couldn''t be read, so it can''t be found in the GCash history. Check it by hand.'
          else 'Reference no. ' || o.receipt_ref || ' isn''t in this GCash history (' || coalesce(to_char(p_from, 'Mon DD'), '…') || '–' || coalesce(to_char(p_to, 'Mon DD, YYYY'), '…') || ').' end
    where id = o.id and match_status <> 'mismatch';
    n_check := n_check + 1;
    if n_check <= 500 then
      check_list := check_list || jsonb_build_object('kind', 'order', 'orderId', o.id, 'code', upper(left(o.id::text, 8)), 'buyer', o.buyer_name,
        'ref', o.receipt_ref, 'amount', o.receipt_amount,
        'reasons', to_jsonb(array[coalesce(case when o.match_status = 'mismatch' then o.match_note end,
          case when o.receipt_ref is null then 'The receipt couldn''t be read, so it can''t be found in the GCash history.'
               else 'Reference no. ' || o.receipt_ref || ' isn''t in this GCash history.' end)]));
    end if;
  end loop;

  -- 4. Money in the file that belongs to no order
  select count(*) into n_rows from public.gcash_statement_rows where import_id = imp and matched_id is null;
  select coalesce(jsonb_agg(jsonb_build_object('ref', ref_no, 'at', to_char(paid_at at time zone 'Asia/Manila', 'YYYY-MM-DD"T"HH24:MI'), 'amount', amount, 'from', from_number, 'description', description) order by paid_at), '[]')
  into unclaimed from (select * from public.gcash_statement_rows where import_id = imp and matched_id is null order by paid_at limit 500) u;

  update public.gcash_imports set matched = n_paid, mismatched = n_check, unclaimed = n_rows where id = imp;

  select coalesce(nullif(btrim(full_name), ''), 'Someone') into who from public.profiles where id = auth.uid();
  money := 'GCash import: ' || n_paid || ' paid automatically, ' || n_check || ' to check, ' || n_rows || ' with no order';
  insert into public.activity_log (kind, actor_id, store_id, target_id, summary)
  values ('gcash_import', auth.uid(), acc.store_id, imp, money || ' (GCash ' || acc.number || ', by ' || coalesce(who, 'someone') || ').');
  select * into dash from public.store_dashboard_path(acc.store_id);
  if dash.dashboard_id is not null and n_check > 0 then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order', money,
      n_check || ' GCash payment(s) didn''t match exactly. Open Orders → Import GCash history to see why.', dash.base || '/orders');
  end if;

  return jsonb_build_object('importId', imp, 'creditRows', jsonb_array_length(p_rows), 'paidCount', n_paid, 'checkCount', n_check, 'unclaimedCount', n_rows,
    'paid', paid, 'check', check_list, 'unclaimed', unclaimed);
end;
$$;
revoke all on function public.import_gcash_statement(uuid, date, date, jsonb) from public, anon;
grant execute on function public.import_gcash_statement(uuid, date, date, jsonb) to authenticated;
