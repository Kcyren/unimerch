-- ============================================================
-- UniMerch — Variant options (Design / Color / Size …) for the variant matrix
-- Run in Supabase SQL Editor AFTER 35_support_chat.sql. Paste the WHOLE file. Safe to re-run.
--
--   product_variants.options  — {"Design":"Seal","Color":"Beige","Size":"Standard"} for each variant.
--   The variant's name is still its combination label ("Seal / Beige / Standard"), so carts, orders and
--   stock keep working unchanged.
-- ============================================================

alter table public.product_variants add column if not exists options jsonb;

notify pgrst, 'reload schema';
