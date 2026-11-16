-- ============================================================
-- UniMerch — "Ask the buyer for an I.D." on ANY pending order (not only pre-orders).
-- Run in Supabase SQL Editor AFTER 66. Paste the WHOLE file. Safe to re-run.
--   • A guest buys a restricted item with no I.D. on file: instead of cancelling, the shop asks for one
--   • The buyer uploads it (or uses their saved I.D.) from the order page; the shop checks it
-- Same functions as scripts/50, without the pre-order-only limit.
-- ============================================================

-- Shop: ask for an I.D. / reject the one sent (the order stays pending; the buyer is told why)
create or replace function public.reject_preorder_id(p_order uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order for update;
  if not found or auth.uid() is null or not public.store_access(o.seller_id, 'orders') then
    raise exception 'Order not found.';
  end if;
  if o.status <> 'pending' then
    raise exception 'Only a pending order can ask for an I.D.';
  end if;
  update public.orders
    set id_status = 'rejected', id_reject_reason = nullif(left(btrim(coalesce(p_reason, '')), 300), ''), id_rejected_at = now()
    where id = p_order;
  perform public.notify_user(o.buyer_id, 'order', 'The shop needs your I.D.',
    'Order #' || upper(left(o.id::text, 8)) || ': '
      || coalesce(nullif(left(btrim(coalesce(p_reason, '')), 300), ''), 'please send a clear photo of a valid I.D.')
      || ' Upload it from your order page within 3 days to keep your order.',
    '/marketplace/orders/' || o.id);
end;
$$;
revoke all on function public.reject_preorder_id(uuid, text) from public, anon;
grant execute on function public.reject_preorder_id(uuid, text) to authenticated;

-- Buyer: send the I.D. on the same order
create or replace function public.replace_preorder_id(p_order uuid, p_path text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders; dash record;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status <> 'pending' or o.id_status is distinct from 'rejected' then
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
      'I.D. sent · #' || upper(left(o.id::text, 8)),
      'The buyer sent an I.D. for their order. Check it in the order''s I.D. check.', dash.base || '/orders');
  end if;
end;
$$;
revoke all on function public.replace_preorder_id(uuid, text) from public, anon;
grant execute on function public.replace_preorder_id(uuid, text) to authenticated;
