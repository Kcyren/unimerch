-- ============================================================
-- UniMerch — the buyer can see their pasalo PIN again
-- Run in Supabase SQL Editor AFTER 77_preorder_batches.sql. Paste the WHOLE file. Safe to re-run.
--
--   • pickup_proxy_pins.pin_plain — kept in the private PIN table (no one can read it directly)
--   • set_pickup_proxy()          — also keeps the PIN for the buyer (replaces 76_pickup_proxy.sql)
--   • my_pickup_proxy_pin()       — the buyer of the order (only) gets the current PIN back, so they
--                                   can send it again; the store still checks it against the hash
-- A pasalo named before this script has no PIN to show: the buyer names the person again for a new one.
-- ============================================================

alter table public.pickup_proxy_pins add column if not exists pin_plain text;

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
  insert into public.pickup_proxy_pins (order_id, pin_hash, pin_plain, pin_tries)
  values (p_order, extensions.crypt(pin, extensions.gen_salt('bf')), pin, 0)
  on conflict (order_id) do update set pin_hash = excluded.pin_hash, pin_plain = excluded.pin_plain, pin_tries = 0;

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

create or replace function public.my_pickup_proxy_pin(p_order uuid)
returns text language sql stable security definer set search_path = public as $$
  select k.pin_plain from public.pickup_proxy_pins k
  join public.pickup_proxies p on p.order_id = k.order_id
  join public.orders o on o.id = k.order_id
  where k.order_id = p_order and o.buyer_id = auth.uid() and p.status in ('pending', 'active');
$$;
revoke all on function public.my_pickup_proxy_pin(uuid) from public, anon;
grant execute on function public.my_pickup_proxy_pin(uuid) to authenticated;

notify pgrst, 'reload schema';

-- Check
select to_regprocedure('public.my_pickup_proxy_pin(uuid)') is not null as show_pin_fn;
