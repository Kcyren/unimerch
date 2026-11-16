-- ============================================================
-- UniMerch — Run in Supabase SQL Editor AFTER 61_interest_counts.sql. Paste the WHOLE file. Safe to re-run.
--  1. Chat Support can be about one of the buyer's orders ("Which order?")
--  2. Buyers who said "I'm interested" are notified once when the Interest Check goes on sale
--     (Available) or opens for pre-orders, however that happens (seller edit, BAO-approved change).
-- ============================================================

-- 1. Support chat ↔ order -------------------------------------------------------
alter table public.support_threads add column if not exists order_id uuid references public.orders(id) on delete set null;

-- Only your own order can be attached to your own chat
drop policy if exists "support threads open" on public.support_threads;
create policy "support threads open" on public.support_threads for insert
  with check (
    user_id = auth.uid()
    and (order_id is null or exists (select 1 from public.orders o where o.id = order_id and o.buyer_id = auth.uid()))
  );

-- 2. Interest Check → on sale: tell the interested buyers -------------------------
alter table public.product_interests add column if not exists notified_at timestamptz;

create or replace function public.notify_interest_now_open()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
  shop text;
begin
  if new.status <> 'approved' or new.badge not in ('Available', 'Pre-Order') then return new; end if;
  -- Only when it just became buyable (badge changed, or it was just approved)
  if old.badge is not distinct from new.badge and old.status is not distinct from new.status then return new; end if;

  select org_name into shop from public.seller_profiles where id = new.seller_id;
  for r in
    update public.product_interests set notified_at = now()
    where product_id = new.id and notified_at is null
    returning user_id
  loop
    insert into public.notifications (user_id, kind, title, body, href)
    values (
      r.user_id, 'promo',
      case when new.badge = 'Pre-Order' then 'Pre-orders are open: ' else 'Now available: ' end || left(new.name, 80),
      coalesce(shop, 'The seller') || case when new.badge = 'Pre-Order'
        then ' opened pre-orders for an item you were interested in.'
        else ' is now selling an item you were interested in.' end,
      '/marketplace/product/' || new.id
    );
  end loop;
  return new;
end;
$$;

drop trigger if exists notify_interest_now_open on public.products;
create trigger notify_interest_now_open after update of badge, status on public.products
  for each row execute function public.notify_interest_now_open();
