-- ============================================================
-- UniMerch — "both" downpayment choice for pre-orders + "sell until" date for products.
-- Run in Supabase SQL Editor AFTER 37_bao_payment_options.sql. Safe to re-run.
-- ============================================================

-- seller_profiles.preorder_downpayment: 50 = 50% only, 100 = full only, 0 = buyer chooses (50% or full)
alter table public.seller_profiles drop constraint if exists seller_preorder_downpayment_check;
alter table public.seller_profiles add constraint seller_preorder_downpayment_check check (preorder_downpayment in (0, 50, 100));

-- products.sell_until: the seller's last selling moment; empty = sold until the seller removes it
alter table public.products add column if not exists sell_until timestamptz;
create index if not exists products_sell_until_idx on public.products (sell_until) where sell_until is not null;

notify pgrst, 'reload schema';
