-- ============================================================
-- UniMerch — refunds only after pick-up
-- Run in Supabase SQL Editor AFTER 88_review_only_royalty.sql. Paste the WHOLE file. Safe to re-run.
--
-- The buyer checks the items when picking them up, so a refund only makes sense after that:
--   • the buyer can ask for a refund only for a picked-up (completed) order, within 7 days and
--     before rating it (scripts/82), and
--   • the store records a refund only on a completed order, when they meet at the counter and both
--     check the items.
-- A paid order that is cancelled before pick-up uses Cancel order, and the store hands the payment
-- back then.
-- ============================================================

create or replace function public.refund_only_after_pickup()
returns trigger language plpgsql security definer set search_path = public as $$
declare st text;
begin
  select status into st from public.orders where id = new.order_id;
  if st is distinct from 'completed' then
    if tg_table_name = 'refund_requests' then
      raise exception 'You can ask for a refund after you pick up the order and check the items.';
    end if;
    raise exception 'Refunds are given after pick-up, when you and the buyer check the items together. To stop an order before pick-up, cancel it and hand back the payment.';
  end if;
  return new;
end;
$$;

drop trigger if exists refund_only_after_pickup on public.refund_requests;
create trigger refund_only_after_pickup before insert on public.refund_requests
  for each row execute function public.refund_only_after_pickup();

drop trigger if exists refund_only_after_pickup on public.order_refunds;
create trigger refund_only_after_pickup before insert on public.order_refunds
  for each row execute function public.refund_only_after_pickup();
