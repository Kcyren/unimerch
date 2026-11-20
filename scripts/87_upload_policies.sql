-- ============================================================
-- UniMerch — upload rules for product photos and receipts
-- Run in Supabase SQL Editor (any time after 2_storage.sql). Paste the WHOLE file. Safe to re-run.
--
-- "Image upload failed" when adding a product: the bucket exists, but the rule that lets a
-- signed-in user upload into it lives only in 2_storage.sql. If that script stopped early (for
-- example because the buckets were created by hand in the dashboard), the rules were never added
-- and Supabase refuses every upload.
--
-- This re-creates ONLY the product-images and order-receipts rules. Don't re-run 2_storage.sql
-- for this: it would also reset the verification-document rules that later scripts changed.
-- ============================================================

insert into storage.buckets (id, name, public) values ('product-images', 'product-images', true) on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('order-receipts', 'order-receipts', true) on conflict (id) do nothing;

drop policy if exists "authenticated can upload product images" on storage.objects;
create policy "authenticated can upload product images"
  on storage.objects for insert
  with check (bucket_id = 'product-images' and auth.role() = 'authenticated');

drop policy if exists "product images are public" on storage.objects;
create policy "product images are public"
  on storage.objects for select using (bucket_id = 'product-images');

drop policy if exists "authenticated can upload receipts" on storage.objects;
create policy "authenticated can upload receipts"
  on storage.objects for insert
  with check (bucket_id = 'order-receipts' and auth.role() = 'authenticated');

drop policy if exists "receipts are public" on storage.objects;
create policy "receipts are public"
  on storage.objects for select using (bucket_id = 'order-receipts');
