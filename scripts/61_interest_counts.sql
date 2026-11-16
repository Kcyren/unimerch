-- ============================================================
-- UniMerch — Interest Checks for buyers: how many people are interested in each open interest check.
-- Run in Supabase SQL Editor AFTER 60_fix_product_delete_notice.sql. Safe to re-run.
-- Only counts are shared, never who is interested.
-- ============================================================

create or replace function public.interest_counts(p_products uuid[])
returns table(product_id uuid, interested bigint)
language sql stable security definer set search_path = public as $$
  select p.id, (select count(*) from public.product_interests i where i.product_id = p.id)
  from public.products p
  where p.id = any(p_products) and p.status = 'approved' and p.badge = 'Interest Check'
$$;

revoke all on function public.interest_counts(uuid[]) from public;
grant execute on function public.interest_counts(uuid[]) to anon, authenticated;
