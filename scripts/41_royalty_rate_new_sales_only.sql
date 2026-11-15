-- ============================================================
-- UniMerch — a new royalty rate only affects products still on sale.
-- Run in Supabase SQL Editor AFTER 40_sale_end_notifications.sql. Safe to re-run.
--
-- When BAO changes the rate:
--   • official-logo products (the stock still left to sell) move to the new rate, and so does every
--     order placed from then on;
--   • orders and sales that already exist (pending, paid, remitted or not) keep the rate and the
--     royalty amount they were placed with.
-- Before this script a rate change also rewrote every sale not yet remitted (scripts/32).
-- ============================================================

create or replace function public.apply_royalty_rate()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.global_royalty_percentage is distinct from old.global_royalty_percentage then
    update public.products set royalty_percentage = new.global_royalty_percentage
    where is_royalty_product and royalty_percentage is distinct from new.global_royalty_percentage;
  end if;
  return new;
end;
$$;
drop trigger if exists apply_royalty_rate on public.bao_settings;
create trigger apply_royalty_rate after update on public.bao_settings
  for each row execute procedure public.apply_royalty_rate();

notify pgrst, 'reload schema';
