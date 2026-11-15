-- Run after scripts/49_verification_fix_items.sql. Safe to re-run.
--   • Saved I.D. (guests): one I.D. photo kept on the profile and attached to pre-orders automatically.
--     Stored privately at preorder-ids/saved/{user_id}/…  (only the owner can open it; at checkout a
--     copy goes to {store_id}/{user_id}/… for that shop, exactly as before).
--   • "I.D. needs fixing": a shop that rejects a pre-order I.D. no longer cancels the order. It gives
--     an optional reason; the buyer sends a new I.D. on the same order. Unfixed after 3 days → cancelled.
begin;

alter table public.profiles add column if not exists saved_id_path text;
alter table public.orders add column if not exists id_reject_reason text;
alter table public.orders add column if not exists id_rejected_at timestamptz;

-- ── Storage: saved/{user}/… is the owner's; {store}/{user}/… stays buyer + that shop ──
drop policy if exists "pre-order ids readable by buyer and shop" on storage.objects;
create policy "pre-order ids readable by buyer and shop" on storage.objects for select
  using (bucket_id = 'preorder-ids' and (
    (storage.foldername(name))[2] = auth.uid()::text
    or (
      (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and public.store_access(((storage.foldername(name))[1])::uuid, 'orders')
    )
  ));
drop policy if exists "buyers remove saved ids" on storage.objects;
create policy "buyers remove saved ids" on storage.objects for delete
  using (bucket_id = 'preorder-ids' and (storage.foldername(name))[1] = 'saved' and (storage.foldername(name))[2] = auth.uid()::text);

-- ── Shop: reject the I.D. (order stays pending, buyer is told why) ──
create or replace function public.reject_preorder_id(p_order uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or auth.uid() is null or not public.store_access(o.seller_id, 'orders') then
    raise exception 'Order not found.';
  end if;
  if not o.is_preorder or o.status <> 'pending' then
    raise exception 'Only a pending pre-order''s I.D. can be rejected.';
  end if;
  update public.orders
    set id_status = 'rejected', id_reject_reason = nullif(left(btrim(coalesce(p_reason, '')), 300), ''), id_rejected_at = now()
    where id = p_order;
  perform public.notify_user(o.buyer_id, 'order', 'Your I.D. needs fixing',
    'Order #' || upper(left(o.id::text, 8)) || ': the shop couldn''t accept your I.D.'
      || coalesce(' (' || nullif(left(btrim(coalesce(p_reason, '')), 300), '') || ')', '')
      || '. Send a new one within 3 days to keep your pre-order.',
    '/marketplace/orders/' || o.id);
end;
$$;
revoke all on function public.reject_preorder_id(uuid, text) from public, anon;
grant execute on function public.reject_preorder_id(uuid, text) to authenticated;

-- ── Buyer: send a new I.D. on the same order ──
create or replace function public.replace_preorder_id(p_order uuid, p_path text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; dash record;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if not o.is_preorder or o.status <> 'pending' or o.id_status is distinct from 'rejected' then
    raise exception 'This order doesn''t need a new I.D.';
  end if;
  if p_path is null or left(p_path, length(o.seller_id::text || '/' || auth.uid()::text || '/')) <> o.seller_id::text || '/' || auth.uid()::text || '/' then
    raise exception 'Upload the I.D. again.';
  end if;
  update public.orders
    set buyer_id_path = p_path, id_status = 'pending', id_reject_reason = null, id_rejected_at = null
    where id = p_order;
  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
      'New I.D. sent · #' || upper(left(o.id::text, 8)),
      'The buyer sent a new I.D. for their pre-order. Check it again.', dash.base || '/orders');
  end if;
end;
$$;
revoke all on function public.replace_preorder_id(uuid, text) from public, anon;
grant execute on function public.replace_preorder_id(uuid, text) to authenticated;

-- ── Reminders (scripts/48) + cancel pre-orders whose I.D. wasn't fixed within 3 days ──
create or replace function public.notify_pickup_reminders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  o record;
  sent integer := 0;
begin
  if auth.uid() is null then return 0; end if;

  update public.orders set status = 'cancelled'
    where is_preorder and status = 'pending' and id_status = 'rejected'
      and id_rejected_at is not null and id_rejected_at < now() - interval '3 days';

  for o in
    select id, buyer_id, pickup_date, pickup_deadline, total, coalesce(amount_paid, 0) as paid
    from public.orders
    where is_preorder and status = 'ready_for_pickup' and pickup_reminded_at is null
      and pickup_deadline is not null and pickup_deadline > now() and pickup_deadline <= now() + interval '1 day'
    for update skip locked
  loop
    update public.orders set pickup_reminded_at = now() where id = o.id;
    perform public.notify_user(o.buyer_id, 'order', 'Pick up your pre-order',
      'Order #' || upper(left(o.id::text, 8)) || ' is waiting for you until '
        || to_char(o.pickup_deadline at time zone 'Asia/Manila', 'Dy, Mon DD HH12:MI AM')
        || case when o.total > o.paid then '. Bring ₱' || to_char(o.total - o.paid, 'FM999,999,990.00') || ' for the balance.' else '.' end,
      '/marketplace/orders/' || o.id);
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;
revoke all on function public.notify_pickup_reminders() from public, anon;
grant execute on function public.notify_pickup_reminders() to authenticated;

notify pgrst, 'reload schema';
commit;
