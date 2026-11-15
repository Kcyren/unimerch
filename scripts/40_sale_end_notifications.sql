-- ============================================================
-- UniMerch — tell sellers when a product's "sell until" date has passed.
-- Run in Supabase SQL Editor AFTER 38_both_downpayment_sell_until.sql. Safe to re-run.
-- The seller portals call notify_ended_sales() when the Products page opens, so no scheduler is needed.
-- ============================================================

alter table public.products add column if not exists sale_end_notified boolean not null default false;

-- A seller who extends the date should be told again when the new date passes
create or replace function public.reset_sale_end_notified()
returns trigger language plpgsql as $$
begin
  if new.sell_until is distinct from old.sell_until then new.sale_end_notified := false; end if;
  return new;
end;
$$;
drop trigger if exists reset_sale_end_notified on public.products;
create trigger reset_sale_end_notified before update of sell_until on public.products
  for each row execute procedure public.reset_sale_end_notified();

create or replace function public.notify_ended_sales()
returns void language plpgsql security definer set search_path = public as $$
declare
  p record;
begin
  for p in
    select pr.id, pr.name, pr.seller_id
    from public.products pr
    where pr.sell_until is not null and pr.sell_until <= now() and not pr.sale_end_notified
      and pr.seller_id in (
        select d.store_id from public.dashboards d
        join public.dashboard_members m on m.dashboard_id = d.id
        where m.user_id = auth.uid()
      )
  loop
    insert into public.notifications (user_id, kind, title, body, href)
    select m.user_id, 'product', 'Sale ended: ' || p.name,
           'The "sell until" date passed, so this item left the marketplace. Edit the product to extend it.',
           case d.module when 'cashier' then '/supply-branch' when 'supply_office' then '/supply-office' else '/seller' end || '/products'
    from public.dashboards d
    join public.dashboard_members m on m.dashboard_id = d.id
    where d.store_id = p.seller_id;
    update public.products set sale_end_notified = true where id = p.id;
  end loop;
end;
$$;
grant execute on function public.notify_ended_sales() to authenticated;

notify pgrst, 'reload schema';
