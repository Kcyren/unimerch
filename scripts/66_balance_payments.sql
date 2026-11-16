-- ============================================================
-- UniMerch — Paying the rest of a part-paid order online. Run in Supabase SQL Editor AFTER 65.
-- Paste the WHOLE file. Safe to re-run.
--   • A buyer who paid half sends the balance (GCash receipt + reference) from the order page
--   • The shop checks it: approving adds it to the amount paid; once fully paid the order is "paid"
--   • Each side is notified
-- ============================================================

create table if not exists public.order_payments (
  id               uuid primary key default gen_random_uuid(),
  order_id         uuid not null references public.orders(id) on delete cascade,
  buyer_id         uuid not null references auth.users(id) on delete cascade,
  amount           numeric(10,2) not null check (amount > 0),
  method           text not null default 'gcash' check (method in ('gcash')),
  receipt_url      text not null,
  reference_number text,
  status           text not null default 'pending_review' check (status in ('pending_review', 'approved', 'rejected')),
  review_note      text,
  reviewed_by      uuid references auth.users(id) on delete set null,
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists order_payments_order_idx on public.order_payments(order_id, created_at desc);

alter table public.order_payments enable row level security;
drop policy if exists "buyer and store read order payments" on public.order_payments;
create policy "buyer and store read order payments" on public.order_payments for select using (
  buyer_id = auth.uid()
  or exists (select 1 from public.orders o where o.id = order_id and public.store_access(o.seller_id, 'orders'))
);
grant select on public.order_payments to authenticated;
-- Writes only go through the functions below

-- Buyer sends the balance
create or replace function public.submit_balance_payment(p_order uuid, p_receipt_url text, p_reference text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  o record;
  balance numeric;
  new_id uuid;
  dash uuid;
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
  insert into public.order_payments (order_id, buyer_id, amount, receipt_url, reference_number)
  values (p_order, auth.uid(), balance, p_receipt_url, nullif(btrim(p_reference), ''))
  returning id into new_id;

  select id into dash from public.dashboards where store_id = o.seller_id limit 1;
  if dash is not null then
    perform public.notify_dashboard(dash, 'orders', 'order', 'Balance payment to check: #' || left(o.id::text, 8),
      'The buyer sent ₱' || to_char(balance, 'FM999,999,990.00') || ' by GCash. Check the receipt and approve it.',
      case (select module from public.dashboards where id = dash) when 'supply_office' then '/supply-office/orders' when 'cashier' then '/supply-branch/orders' else '/seller/orders' end);
  end if;
  return new_id;
end;
$$;

-- The shop approves or rejects it
create or replace function public.review_balance_payment(p_payment uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  pay record;
  o record;
  paid numeric;
begin
  select * into pay from public.order_payments where id = p_payment for update;
  if not found then raise exception 'Payment not found.'; end if;
  select * into o from public.orders where id = pay.order_id for update;
  if not public.store_access(o.seller_id, 'orders') then raise exception 'You can''t review payments for this store.'; end if;
  if pay.status <> 'pending_review' then raise exception 'This payment was already reviewed.'; end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then raise exception 'Write a reason so the buyer knows what to fix.'; end if;

  update public.order_payments
  set status = case when p_approve then 'approved' else 'rejected' end,
      review_note = nullif(btrim(p_note), ''), reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_payment;

  if p_approve then
    paid := least(o.total, coalesce(o.amount_paid, 0) + pay.amount);
    update public.orders
    set amount_paid = paid,
        status = case when paid >= o.total and o.status = 'partially_paid' then 'paid' else o.status end
    where id = o.id;
    perform public.notify_user(o.buyer_id, 'order', 'Payment received: #' || left(o.id::text, 8),
      case when paid >= o.total then 'Your order is fully paid. Thank you!' else 'The shop recorded your payment.' end,
      '/marketplace/orders/' || o.id);
  else
    perform public.notify_user(o.buyer_id, 'order', 'Payment not accepted: #' || left(o.id::text, 8),
      left(btrim(p_note), 160) || ' Send it again from your order page.', '/marketplace/orders/' || o.id);
  end if;
end;
$$;

revoke all on function public.submit_balance_payment(uuid, text, text) from public, anon;
revoke all on function public.review_balance_payment(uuid, boolean, text) from public, anon;
grant execute on function public.submit_balance_payment(uuid, text, text) to authenticated;
grant execute on function public.review_balance_payment(uuid, boolean, text) to authenticated;
