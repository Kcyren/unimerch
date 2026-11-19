-- ============================================================
-- UniMerch — "Pasalo": someone else picks up the order for the buyer
-- Run in Supabase SQL Editor AFTER 75_pickup_reschedule.sql. Paste the WHOLE file. Safe to re-run.
--
--   • pickup_proxies        — one per order: a verified student (found by I.D. number, must accept) or a
--                             guest (full name + I.D. number typed by the buyer), protected by a 6-digit PIN
--   • set_pickup_proxy()    — the buyer names the person; returns the PIN once (only its hash is kept).
--                             Changing the person makes a new PIN and a new pick-up QR.
--   • revoke_pickup_proxy() — the buyer takes it back
--   • answer_pickup_proxy() — the named student accepts or declines
--   • my_pasalo()           — orders a student agreed to pick up for someone (with the QR while ready)
--   • claim_by_proxy()      — the store checks the PIN and hands over in one step; 5 wrong PINs lock it
--                             and tell the buyer; the buyer is told who picked it up and when
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.pickup_proxies (
  order_id      uuid primary key references public.orders(id) on delete cascade,
  kind          text not null check (kind in ('student', 'guest')),
  proxy_user_id uuid references auth.users(id) on delete set null,
  full_name     text not null check (char_length(btrim(full_name)) between 3 and 120),
  id_number     text not null check (char_length(btrim(id_number)) between 3 and 40),
  relation      text check (relation is null or char_length(relation) <= 60),
  status        text not null default 'active' check (status in ('pending', 'active', 'used', 'revoked', 'declined', 'locked')),
  accepted_at   timestamptz,
  used_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists pickup_proxies_user_idx on public.pickup_proxies(proxy_user_id) where proxy_user_id is not null;
alter table public.pickup_proxies enable row level security;

-- The buyer and the store see the person's name and I.D. number (never the PIN: it's only a hash)
drop policy if exists "buyer and shop see pasalo" on public.pickup_proxies;
create policy "buyer and shop see pasalo" on public.pickup_proxies for select
  using (public.auth_buyer_has_order(order_id)
         or proxy_user_id = auth.uid()
         or exists (select 1 from public.orders o where o.id = order_id and public.store_access(o.seller_id, 'orders')));
-- The PIN hash lives apart, readable by no one (RLS on, no policies): only the functions below use it
create table if not exists public.pickup_proxy_pins (
  order_id  uuid primary key references public.pickup_proxies(order_id) on delete cascade,
  pin_hash  text not null,
  pin_tries integer not null default 0
);
alter table public.pickup_proxy_pins enable row level security;
revoke all on public.pickup_proxy_pins from anon, authenticated;

-- ── The buyer names the person ────────────────────────────────────────────
create or replace function public.set_pickup_proxy(p_order uuid, p_kind text, p_id_number text, p_full_name text default null, p_relation text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  friend_id uuid;
  friend_name text;
  -- 6 digits from a secure random source
  pin text := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000))::text, 6, '0');
  had boolean;
  me text;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status in ('completed', 'cancelled', 'refunded') then raise exception 'This order is closed.'; end if;
  if p_kind not in ('student', 'guest') then raise exception 'Choose a student or a guest.'; end if;
  if p_id_number is null or char_length(btrim(p_id_number)) < 3 then raise exception 'Enter their I.D. number.'; end if;
  had := exists (select 1 from public.pickup_proxies where order_id = p_order and status in ('pending', 'active', 'locked'));

  if p_kind = 'student' then
    select id, full_name into friend_id, friend_name from public.profiles
    where lower(btrim(student_employee_id)) = lower(btrim(p_id_number)) and is_identity_verified and id <> auth.uid()
    limit 1;
    if friend_id is null then
      raise exception 'No verified UniMerch account has that I.D. number. Add them as a guest instead.';
    end if;
  else
    if p_full_name is null or char_length(btrim(p_full_name)) < 5 or position(' ' in btrim(p_full_name)) = 0 then
      raise exception 'Enter their full name (first and last name), as it is on their I.D.';
    end if;
  end if;

  insert into public.pickup_proxies (order_id, kind, proxy_user_id, full_name, id_number, relation, status, accepted_at, used_at, created_at, updated_at)
  values (p_order, p_kind, friend_id, case when p_kind = 'student' then coalesce(friend_name, 'Student') else btrim(p_full_name) end,
          upper(btrim(p_id_number)), nullif(btrim(coalesce(p_relation, '')), ''),
          case when p_kind = 'student' then 'pending' else 'active' end, null, null, now(), now())
  on conflict (order_id) do update set
    kind = excluded.kind, proxy_user_id = excluded.proxy_user_id, full_name = excluded.full_name, id_number = excluded.id_number,
    relation = excluded.relation, status = excluded.status, accepted_at = null, used_at = null, updated_at = now();
  insert into public.pickup_proxy_pins (order_id, pin_hash, pin_tries)
  values (p_order, extensions.crypt(pin, extensions.gen_salt('bf')), 0)
  on conflict (order_id) do update set pin_hash = excluded.pin_hash, pin_tries = 0;

  -- A different person: the old QR (maybe already sent to someone) stops working
  if had then update public.orders set pickup_token = gen_random_uuid() where id = p_order; end if;

  if p_kind = 'student' then
    select full_name into me from public.profiles where id = auth.uid();
    perform public.notify_user(friend_id, 'order', 'Pasalo request',
      format('%s asks you to pick up their order #%s. Accept to get the pick-up QR.', coalesce(me, 'A buyer'), upper(left(o.id::text, 8))),
      '/marketplace/pasalo');
  end if;
  return pin;
end;
$$;
revoke all on function public.set_pickup_proxy(uuid, text, text, text, text) from public, anon;
grant execute on function public.set_pickup_proxy(uuid, text, text, text, text) to authenticated;

create or replace function public.revoke_pickup_proxy(p_order uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  p public.pickup_proxies;
begin
  if not exists (select 1 from public.orders where id = p_order and buyer_id = auth.uid()) then raise exception 'Order not found.'; end if;
  update public.pickup_proxies set status = 'revoked', updated_at = now()
  where order_id = p_order and status in ('pending', 'active', 'locked')
  returning * into p;
  if p.proxy_user_id is not null then
    perform public.notify_user(p.proxy_user_id, 'order', 'Pasalo cancelled',
      format('You no longer need to pick up order #%s.', upper(left(p_order::text, 8))), '/marketplace/pasalo');
  end if;
end;
$$;
revoke all on function public.revoke_pickup_proxy(uuid) from public, anon;
grant execute on function public.revoke_pickup_proxy(uuid) to authenticated;

-- ── The named student answers ─────────────────────────────────────────────
create or replace function public.answer_pickup_proxy(p_order uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  p public.pickup_proxies;
  buyer uuid;
begin
  update public.pickup_proxies
  set status = case when p_accept then 'active' else 'declined' end,
      accepted_at = case when p_accept then now() else null end, updated_at = now()
  where order_id = p_order and proxy_user_id = auth.uid() and status = 'pending'
  returning * into p;
  if p.order_id is null then raise exception 'Request not found.'; end if;
  select buyer_id into buyer from public.orders where id = p_order;
  perform public.notify_user(buyer, 'order', case when p_accept then 'Pasalo accepted' else 'Pasalo declined' end,
    format('%s %s to pick up order #%s.', p.full_name, case when p_accept then 'agreed' else 'can''t' end, upper(left(p_order::text, 8))),
    '/marketplace/orders/' || p_order);
end;
$$;
revoke all on function public.answer_pickup_proxy(uuid, boolean) from public, anon;
grant execute on function public.answer_pickup_proxy(uuid, boolean) to authenticated;

-- ── What a student agreed to pick up ──────────────────────────────────────
create or replace function public.my_pasalo()
returns table (order_id uuid, status text, order_status text, buyer_name text, store_name text, pickup_date date,
               pickup_token uuid, items text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.order_id, p.status, o.status, b.full_name, s.org_name, o.pickup_date,
         case when p.status = 'active' and o.status = 'ready_for_pickup' and o.pickup_date is not null then o.pickup_token end,
         (select string_agg(oi.quantity || '× ' || oi.product_name || coalesce(' (' || oi.variant || ')', ''), ', ') from public.order_items oi where oi.order_id = o.id),
         p.created_at
  from public.pickup_proxies p
  join public.orders o on o.id = p.order_id
  left join public.profiles b on b.id = o.buyer_id
  left join public.seller_profiles s on s.id = o.seller_id
  where p.proxy_user_id = auth.uid() and p.status in ('pending', 'active', 'used')
  order by p.created_at desc
  limit 50;
$$;
revoke all on function public.my_pasalo() from public, anon;
grant execute on function public.my_pasalo() to authenticated;

-- ── At the counter: PIN check and hand-over in one step ──────────────────
-- Returns 'ok', 'wrong_pin' (with tries left in the message), 'locked', 'not_active' or 'not_ready'.
create or replace function public.claim_by_proxy(p_order uuid, p_pin text, p_collected boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  p public.pickup_proxies;
  secret public.pickup_proxy_pins;
  balance numeric;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or not public.store_access(o.seller_id, 'orders') then raise exception 'Order not found.'; end if;
  if o.status <> 'ready_for_pickup' then return 'not_ready'; end if;
  select * into p from public.pickup_proxies where order_id = p_order for update;
  if not found then return 'not_active'; end if;
  if p.status = 'locked' then return 'locked'; end if;
  if p.status <> 'active' then return 'not_active'; end if;
  select * into secret from public.pickup_proxy_pins where order_id = p_order for update;
  if not found then return 'not_active'; end if;

  if p_pin is null or extensions.crypt(btrim(p_pin), secret.pin_hash) <> secret.pin_hash then
    update public.pickup_proxy_pins set pin_tries = pin_tries + 1 where order_id = p_order;
    if secret.pin_tries + 1 >= 5 then
      update public.pickup_proxies set status = 'locked', updated_at = now() where order_id = p_order;
      perform public.notify_user(o.buyer_id, 'order', 'Pasalo locked',
        format('Someone entered the wrong pasalo PIN 5 times for order #%s, so it was locked. Open the order to name the person again (a new PIN is made).', upper(left(o.id::text, 8))),
        '/marketplace/orders/' || o.id);
      return 'locked';
    end if;
    return 'wrong_pin:' || (5 - secret.pin_tries - 1);
  end if;

  balance := greatest(0, o.total - coalesce(o.amount_paid, case when o.payment_method = 'cash' and not o.is_preorder then 0 else o.total end));
  if balance > 0 and not p_collected then raise exception 'Collect the ₱% balance first.', to_char(balance, 'FM999,999,990.00'); end if;

  update public.orders set status = 'completed', amount_paid = case when balance > 0 then o.total else amount_paid end where id = p_order;
  update public.pickup_proxies set status = 'used', used_at = now(), updated_at = now() where order_id = p_order;
  perform public.notify_user(o.buyer_id, 'order', 'Picked up by ' || p.full_name,
    format('Order #%s was picked up by %s (I.D. %s) on %s.', upper(left(o.id::text, 8)), p.full_name, p.id_number,
           to_char(now() at time zone 'Asia/Manila', 'Mon DD, HH12:MI AM')),
    '/marketplace/orders/' || o.id);
  if p.proxy_user_id is not null then
    perform public.notify_user(p.proxy_user_id, 'order', 'Pasalo done',
      format('You picked up order #%s. Thank you!', upper(left(o.id::text, 8))), '/marketplace/pasalo');
  end if;
  return 'ok';
end;
$$;
revoke all on function public.claim_by_proxy(uuid, text, boolean) from public, anon;
grant execute on function public.claim_by_proxy(uuid, text, boolean) to authenticated;

notify pgrst, 'reload schema';

-- Check
select to_regclass('public.pickup_proxies') is not null as pasalo_table,
       to_regprocedure('public.claim_by_proxy(uuid,text,boolean)') is not null as claim_fn;
