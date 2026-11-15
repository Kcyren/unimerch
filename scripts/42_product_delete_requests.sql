-- ## 42_product_delete_requests.sql
-- Run in Supabase SQL Editor AFTER 41_royalty_rate_new_sales_only.sql. Safe to re-run.
-- Sellers ask to delete a live / rejected / pulled product; the BAO confirms (the product is
-- removed) or declines (it stays). Drafts and pending products can still be deleted instantly.
alter table public.products add column if not exists delete_requested_at timestamptz;
alter table public.products add column if not exists delete_request_reason text;
create index if not exists products_delete_requested_idx on public.products (delete_requested_at) where delete_requested_at is not null;
