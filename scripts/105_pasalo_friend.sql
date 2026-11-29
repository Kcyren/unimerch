-- ============================================================
-- UniMerch — Pasalo with a verified friend: confirm the person, the PIN in their account, keep them told
-- Run in Supabase SQL Editor AFTER 104_product_orders_tools.sql. Paste the WHOLE file. Safe to re-run.
--
--   • pasalo_student_preview(id_number) — before the request is sent, the buyer sees who that I.D.
--                                          number belongs to, partly hidden (Ky•a G. Ch•a · college),
--                                          so a wrong digit doesn't send the request to someone else
--   • my_pasalo()                        — now also gives the friend the PIN (only after they accepted,
--                                          while the order is open) and the pick-up session
--   • the verified friend gets a copy of the buyer's pick-up notices for that order (ready, pick-up
--     today / tomorrow, session or day changes), and is told when the buyer picks a pick-up day or
--     session themselves. Guests have no account, so nothing changes for them.
-- ============================================================

-- "Kyla G. Chua" → "Ky•a G. Ch•a": enough to recognise a friend, not enough to learn a stranger's name
create or replace function public.mask_person_name(p_name text)
returns text language sql immutable as $$
  select string_agg(
           case when char_length(w) <= 2 then w
                else left(w, 2) || repeat('•', greatest(char_length(w) - 3, 1)) || right(w, 1) end,
           ' ' order by n)
  from unnest(regexp_split_to_array(btrim(coalesce(p_name, '')), '\s+')) with ordinality as t(w, n)
  where w <> ''
$$;

create or replace function public.pasalo_student_preview(p_id_number text)
returns table (masked_name text, college text)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_id_number is null or char_length(btrim(p_id_number)) < 3 then raise exception 'Enter their I.D. number.'; end if;
  return query
  select public.mask_person_name(p.full_name), p.department
  from public.profiles p
  where lower(btrim(p.student_employee_id)) = lower(btrim(p_id_number)) and p.is_identity_verified and p.id <> auth.uid()
  limit 1;
end;
$$;
revoke all on function public.pasalo_student_preview(text) from public, anon;
grant execute on function public.pasalo_student_preview(text) to authenticated;

-- ── What the friend sees: now with the PIN (after accepting) and the session ─
drop function if exists public.my_pasalo();
create or replace function public.my_pasalo()
returns table (order_id uuid, status text, order_status text, buyer_name text, store_name text, pickup_date date,
               pickup_token uuid, items text, created_at timestamptz, pin text, pickup_session text)
language sql stable security definer set search_path = public as $$
  select p.order_id, p.status, o.status, b.full_name, s.org_name, o.pickup_date,
         case when p.status = 'active' and o.status = 'ready_for_pickup' and o.pickup_date is not null then o.pickup_token end,
         (select string_agg(oi.quantity || '× ' || oi.product_name || coalesce(' (' || oi.variant || ')', ''), ', ') from public.order_items oi where oi.order_id = o.id),
         p.created_at,
         case when p.status = 'active' and o.status not in ('completed', 'cancelled', 'refunded') then k.pin_plain end,
         (select public.session_label(ps) from public.pickup_sessions ps where ps.id = o.pickup_session_id)
  from public.pickup_proxies p
  join public.orders o on o.id = p.order_id
  left join public.profiles b on b.id = o.buyer_id
  left join public.seller_profiles s on s.id = o.seller_id
  left join public.pickup_proxy_pins k on k.order_id = p.order_id
  where p.proxy_user_id = auth.uid() and p.status in ('pending', 'active', 'used')
  order by p.created_at desc
  limit 50;
$$;
revoke all on function public.my_pasalo() from public, anon;
grant execute on function public.my_pasalo() to authenticated;

-- ── Keep the friend told ────────────────────────────────────────────────────
-- The accepted verified friend of an order, if any
create or replace function public.pasalo_friend_of(p_order uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select p.proxy_user_id from public.pickup_proxies p
  where p.order_id = p_order and p.status = 'active' and p.kind = 'student' and p.proxy_user_id is not null
$$;
revoke all on function public.pasalo_friend_of(uuid) from public, anon, authenticated;

-- A pick-up notice to the buyer about an order → a copy to the friend (pointing to Pasalo for friends)
create or replace function public.copy_pickup_notice_to_pasalo()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  oid uuid;
  friend uuid;
  buyer_name text;
begin
  if new.kind <> 'order' or new.href !~ '^/marketplace/orders/[0-9a-f-]{36}$' then return new; end if;
  -- Pick-up notices only (not payments, refunds or chats); "Your pick-up:" is covered by the change below
  if not (new.title ilike '%pick-up%' or new.title ilike '%pick up%' or new.title like 'Ready!%' or new.title ilike 'Pre-order ready%')
     or new.title like 'Your pick-up:%' then
    return new;
  end if;
  oid := substring(new.href from 21)::uuid;
  friend := public.pasalo_friend_of(oid);
  if friend is null or friend = new.user_id then return new; end if;
  if not exists (select 1 from public.orders where id = oid and buyer_id = new.user_id) then return new; end if;
  select full_name into buyer_name from public.profiles where id = new.user_id;
  perform public.notify_user(friend, 'order', 'Pasalo: ' || new.title,
    'For ' || coalesce(buyer_name, 'the buyer') || '. ' || coalesce(new.body, ''), '/marketplace/pasalo');
  return new;
end;
$$;
drop trigger if exists copy_pickup_notice_to_pasalo on public.notifications;
create trigger copy_pickup_notice_to_pasalo after insert on public.notifications
  for each row execute function public.copy_pickup_notice_to_pasalo();

-- The pick-up day or session is set or changed (by the buyer, or the store booking a session)
create or replace function public.tell_pasalo_pickup_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  friend uuid;
  buyer_name text;
  shop text;
  label text;
begin
  -- Becoming ready already sends a notice the friend gets a copy of
  if new.status is distinct from old.status or new.pickup_date is null then return new; end if;
  if new.pickup_date is not distinct from old.pickup_date and new.pickup_session_id is not distinct from old.pickup_session_id then return new; end if;
  friend := public.pasalo_friend_of(new.id);
  if friend is null then return new; end if;
  select full_name into buyer_name from public.profiles where id = new.buyer_id;
  select org_name into shop from public.seller_profiles where id = new.seller_id;
  select public.session_label(ps) into label from public.pickup_sessions ps where ps.id = new.pickup_session_id;
  perform public.notify_user(friend, 'order',
    'Pasalo: pick-up ' || coalesce(label, to_char(new.pickup_date, 'Dy, Mon DD')),
    'For ' || coalesce(buyer_name, 'the buyer') || ', order #' || upper(left(new.id::text, 8)) || ' at ' || coalesce(shop, 'the shop')
      || '. Bring your I.D., the QR and the PIN (both are on Pasalo for friends).',
    '/marketplace/pasalo');
  return new;
end;
$$;
drop trigger if exists tell_pasalo_pickup_change on public.orders;
create trigger tell_pasalo_pickup_change after update of pickup_date, pickup_session_id on public.orders
  for each row execute function public.tell_pasalo_pickup_change();

notify pgrst, 'reload schema';

select 'scripts/105 done: pasalo friends are confirmed before the request, see the PIN after accepting, and get the pick-up notices' as result;
