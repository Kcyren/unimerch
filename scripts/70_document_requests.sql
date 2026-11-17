-- ============================================================
-- UniMerch — Shops can ask any buyer (verified too) for their I.D., COR or both on an order.
-- Run in Supabase SQL Editor AFTER 69. Paste the WHOLE file. Safe to re-run.
--   • The shop picks what it needs (I.D. / COR / both) and says why; the buyer is notified
--   • The buyer sends it from the order page within 3 days; the shop can send a reminder
--   • The shop accepts what was sent, or asks again
--   • No reply in 3 days: an unpaid order is cancelled (the buyer is told); a paid one is left to
--     the shop, who is told the time is up
-- ============================================================

alter table public.orders add column if not exists doc_request text;          -- 'id' | 'cor' | 'both'
alter table public.orders add column if not exists buyer_cor_path text;       -- COR sent for this order (preorder-ids bucket)
alter table public.orders add column if not exists doc_reminded_at timestamptz;

-- ── Shop: ask for documents ──────────────────────────────────────────────────
create or replace function public.request_buyer_documents(p_order uuid, p_docs text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; what text; why text;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or auth.uid() is null or not public.store_access(o.seller_id, 'orders') then
    raise exception 'Order not found.';
  end if;
  if p_docs not in ('id', 'cor', 'both') then raise exception 'Choose what the buyer should send.'; end if;
  if o.status not in ('pending', 'paid', 'partially_paid', 'ready_for_pickup') then
    raise exception 'Only an open order can ask for documents.';
  end if;
  why := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
  what := case p_docs when 'id' then 'your I.D.' when 'cor' then 'your COR' else 'your I.D. and COR' end;
  update public.orders
    set id_status = 'rejected', doc_request = p_docs, id_reject_reason = why, id_rejected_at = now(), doc_reminded_at = null
    where id = p_order;
  perform public.notify_user(o.buyer_id, 'order', 'The shop needs ' || what,
    'Order #' || upper(left(o.id::text, 8)) || ': ' || coalesce(why || ' ', '')
      || 'Send ' || what || ' from your order page within 3 days'
      || case when coalesce(o.amount_paid, 0) = 0 then ' to keep your order.' else '.' end,
    '/marketplace/orders/' || o.id);
end;
$$;
revoke all on function public.request_buyer_documents(uuid, text, text) from public, anon;
grant execute on function public.request_buyer_documents(uuid, text, text) to authenticated;

-- ── Shop: remind the buyer (at most once an hour) ────────────────────────────
create or replace function public.remind_document_request(p_order uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; left_text text; what text;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or auth.uid() is null or not public.store_access(o.seller_id, 'orders') then
    raise exception 'Order not found.';
  end if;
  if o.id_status is distinct from 'rejected' or o.id_rejected_at is null then
    raise exception 'This order isn''t waiting for documents.';
  end if;
  if o.doc_reminded_at is not null and o.doc_reminded_at > now() - interval '1 hour' then
    raise exception 'A reminder was sent less than an hour ago.';
  end if;
  what := case coalesce(o.doc_request, 'id') when 'id' then 'your I.D.' when 'cor' then 'your COR' else 'your I.D. and COR' end;
  left_text := case
    when o.id_rejected_at + interval '3 days' <= now() then 'The time to send it is up'
    when o.id_rejected_at + interval '3 days' - now() < interval '1 day' then 'Less than a day left'
    else extract(day from (o.id_rejected_at + interval '3 days' - now()))::int || ' day(s) left' end;
  update public.orders set doc_reminded_at = now() where id = p_order;
  perform public.notify_user(o.buyer_id, 'order', 'Reminder: the shop is waiting for ' || what,
    'Order #' || upper(left(o.id::text, 8)) || ': ' || left_text || '. Send it from your order page.',
    '/marketplace/orders/' || o.id);
end;
$$;
revoke all on function public.remind_document_request(uuid) from public, anon;
grant execute on function public.remind_document_request(uuid) to authenticated;

-- ── Buyer: send what was asked for ───────────────────────────────────────────
create or replace function public.send_requested_documents(p_order uuid, p_id_path text, p_cor_path text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; prefix text; dash record; need text;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.id_status is distinct from 'rejected' then raise exception 'This order doesn''t need documents.'; end if;
  need := coalesce(o.doc_request, 'id');
  if need in ('id', 'both') and p_id_path is null then raise exception 'Add a photo of your I.D.'; end if;
  if need in ('cor', 'both') and p_cor_path is null then raise exception 'Add a photo of your COR.'; end if;
  prefix := o.seller_id::text || '/' || auth.uid()::text || '/';
  if (p_id_path is not null and left(p_id_path, length(prefix)) <> prefix)
     or (p_cor_path is not null and left(p_cor_path, length(prefix)) <> prefix) then
    raise exception 'Upload the photos again.';
  end if;
  update public.orders
    set buyer_id_path = coalesce(p_id_path, buyer_id_path), buyer_cor_path = coalesce(p_cor_path, buyer_cor_path),
        id_status = 'pending', id_reject_reason = null, id_rejected_at = null
    where id = p_order;
  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
      'Documents sent · #' || upper(left(o.id::text, 8)),
      'The buyer sent what you asked for. Check it in the order''s I.D. check.', dash.base || '/orders');
  end if;
end;
$$;
revoke all on function public.send_requested_documents(uuid, text, text) from public, anon;
grant execute on function public.send_requested_documents(uuid, text, text) to authenticated;

-- The I.D.-only path (scripts/67) for buyers whose app is older: unchanged behaviour
-- (replace_preorder_id stays as it is)

-- ── No reply in 3 days ───────────────────────────────────────────────────────
-- Called when the buyer's or the shop's order pages open (like notify_pickup_reminders).
create or replace function public.expire_document_requests()
returns integer language plpgsql security definer set search_path = public as $$
declare o record; n integer := 0; dash record;
begin
  if auth.uid() is null then return 0; end if;
  for o in
    select id, buyer_id, seller_id, coalesce(amount_paid, 0) as paid from public.orders
    where id_status = 'rejected' and id_rejected_at is not null and id_rejected_at < now() - interval '3 days'
      and status in ('pending', 'paid', 'partially_paid', 'ready_for_pickup')
    for update skip locked
  loop
    if o.paid = 0 then
      update public.orders set status = 'cancelled' where id = o.id;
      perform public.notify_user(o.buyer_id, 'order', 'Order cancelled',
        'Order #' || upper(left(o.id::text, 8)) || ' was cancelled: the documents the shop asked for weren''t sent within 3 days.',
        '/marketplace/orders/' || o.id);
    else
      -- Paid: the shop decides (refund or wait); tell it once
      update public.orders set id_rejected_at = null where id = o.id;
      select * into dash from public.store_dashboard_path(o.seller_id);
      if dash.dashboard_id is not null then
        perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order',
          'No documents · #' || upper(left(o.id::text, 8)),
          'The buyer didn''t send the documents within 3 days. The order is paid, so decide: refund or wait.', dash.base || '/orders');
      end if;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.expire_document_requests() from public, anon;
grant execute on function public.expire_document_requests() to authenticated;
