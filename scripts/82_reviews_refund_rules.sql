-- ============================================================
-- UniMerch — review photos and store replies; rating closes refunds
-- Run in Supabase SQL Editor AFTER 81_refunds_deals.sql. Paste the WHOLE file. Safe to re-run.
--
--   • product_reviews.images       — up to 3 photos the buyer adds as proof (bucket review-images)
--   • product_reviews.seller_reply — the store's public answer (+ when and who); only the store sets it
--   • reply_to_review()            — the store replies, edits or removes its reply; the buyer is notified
--   • product_review_list()        — also returns the photos and the store's reply
--   • request_refund()             — refused once the buyer rated the order (rating = happy with it)
--   • can_review()                 — refused while a refund request on the order is waiting
-- ============================================================

alter table public.product_reviews add column if not exists images text[] not null default '{}';
alter table public.product_reviews add column if not exists seller_reply text;
alter table public.product_reviews add column if not exists seller_replied_at timestamptz;
alter table public.product_reviews add column if not exists seller_replied_by uuid references auth.users(id) on delete set null;
alter table public.product_reviews drop constraint if exists product_reviews_extra_check;
alter table public.product_reviews add constraint product_reviews_extra_check
  check (coalesce(array_length(images, 1), 0) <= 3 and (seller_reply is null or char_length(seller_reply) <= 500)) not valid;

-- Buyers edit their review, never the store's reply (only reply_to_review() changes it)
create or replace function public.guard_review_update()
returns trigger language plpgsql as $$
begin
  new.product_id := old.product_id; new.seller_id := old.seller_id;
  new.buyer_id := old.buyer_id; new.order_id := old.order_id;
  if coalesce(current_setting('app.review_reply', true), '') <> new.id::text then
    new.seller_reply := old.seller_reply; new.seller_replied_at := old.seller_replied_at; new.seller_replied_by := old.seller_replied_by;
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;  -- a reply isn't an edit of the review
  end if;
  return new;
end;
$$;

-- Review photos: public to see, each buyer uploads into their own folder
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('review-images', 'review-images', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
drop policy if exists "buyers upload own review images" on storage.objects;
create policy "buyers upload own review images" on storage.objects for insert
  with check (bucket_id = 'review-images' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "buyers remove own review images" on storage.objects;
create policy "buyers remove own review images" on storage.objects for delete
  using (bucket_id = 'review-images' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "review images are public" on storage.objects;
create policy "review images are public" on storage.objects for select using (bucket_id = 'review-images');

-- The store answers a review (an empty reply removes it)
create or replace function public.reply_to_review(p_review uuid, p_reply text)
returns void language plpgsql security definer set search_path = public as $$
declare
  r public.product_reviews;
  shop text;
  pname text;
  txt text := nullif(btrim(coalesce(p_reply, '')), '');
begin
  select * into r from public.product_reviews where id = p_review for update;
  if not found or not public.store_access(r.seller_id, 'products') then raise exception 'Review not found.'; end if;
  if txt is not null and char_length(txt) > 500 then raise exception 'Keep the reply under 500 characters.'; end if;
  perform set_config('app.review_reply', r.id::text, true);
  update public.product_reviews
  set seller_reply = txt, seller_replied_at = case when txt is null then null else now() end,
      seller_replied_by = case when txt is null then null else auth.uid() end
  where id = r.id;
  perform set_config('app.review_reply', '', true);
  if txt is not null and r.seller_reply is distinct from txt then
    select org_name into shop from public.seller_profiles where id = r.seller_id;
    select name into pname from public.products where id = r.product_id;
    perform public.notify_user(r.buyer_id, 'review', coalesce(shop, 'The shop') || ' replied to your review',
      coalesce(pname, 'Your review') || ': ' || left(txt, 140), '/marketplace/product/' || r.product_id || '#reviews');
  end if;
end;
$$;
revoke all on function public.reply_to_review(uuid, text) from public, anon;
grant execute on function public.reply_to_review(uuid, text) to authenticated;

drop function if exists public.product_review_list(uuid, int, int);
create or replace function public.product_review_list(p_product uuid, p_limit int default 20, p_offset int default 0)
returns table (id uuid, rating smallint, comment text, created_at timestamptz, reviewer text, mine boolean,
               images text[], seller_reply text, seller_replied_at timestamptz)
language sql security definer set search_path = public stable as $$
  select r.id, r.rating, r.comment, r.created_at,
         coalesce(split_part(trim(b.full_name), ' ', 1) || ' ' || left(split_part(trim(b.full_name), ' ', array_length(string_to_array(trim(b.full_name), ' '), 1)), 1) || '.', 'Buyer'),
         r.buyer_id = auth.uid(), r.images, r.seller_reply, r.seller_replied_at
  from public.product_reviews r left join public.profiles b on b.id = r.buyer_id
  where r.product_id = p_product
  order by r.created_at desc
  limit least(p_limit, 50) offset p_offset;
$$;
grant execute on function public.product_review_list(uuid, int, int) to anon, authenticated;

-- Rating while a refund request waits: not yet (the two would contradict each other)
create or replace function public.can_review(p_order uuid, p_product uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.orders o join public.order_items oi on oi.order_id = o.id
    where o.id = p_order and o.buyer_id = auth.uid() and o.status = 'completed' and oi.product_id = p_product
  ) and not exists (select 1 from public.refund_requests q where q.order_id = p_order and q.status = 'pending');
$$;

-- Asking for a refund: not after rating the order (the store can still refund on its own)
create or replace function public.request_refund(p_order uuid, p_reason text, p_details text default null, p_items jsonb default '[]'::jsonb, p_photo text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  rid uuid;
  dash record;
begin
  select * into o from public.orders where id = p_order and buyer_id = auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status not in ('paid', 'partially_paid', 'ready_for_pickup', 'completed') or coalesce(o.amount_paid, 0) - o.refunded_amount <= 0 then
    raise exception 'Only a paid order can be refunded.';
  end if;
  if exists (select 1 from public.product_reviews where order_id = p_order and buyer_id = auth.uid()) then
    raise exception 'You rated this order, so a refund can''t be requested. Message the shop.';
  end if;
  if o.status = 'completed' and coalesce(o.picked_up_at, o.updated_at, o.created_at) < now() - interval '7 days' then
    raise exception 'Refunds can be asked within 7 days of pick-up. Message the shop.';
  end if;
  if exists (select 1 from public.refund_requests where order_id = p_order and status = 'pending') then
    raise exception 'You already asked for a refund. Wait for the shop to answer.';
  end if;
  if p_reason not in ('not_liking', 'wrong_size', 'defective', 'changed_mind', 'other') then raise exception 'Choose a reason.'; end if;
  if p_reason = 'other' and char_length(btrim(coalesce(p_details, ''))) < 5 then raise exception 'Say briefly what''s wrong.'; end if;
  if p_photo is not null and split_part(p_photo, '/', 2) <> auth.uid()::text then raise exception 'Invalid photo.'; end if;
  insert into public.refund_requests (order_id, reason, details, items, photo_path)
  values (p_order, p_reason, nullif(left(btrim(coalesce(p_details, '')), 500), ''), coalesce(p_items, '[]'::jsonb), p_photo)
  returning id into rid;
  select * into dash from public.store_dashboard_path(o.seller_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order', 'Refund requested · #' || upper(left(o.id::text, 8)),
      case p_reason when 'not_liking' then 'Not to their liking' when 'wrong_size' then 'Wrong size' when 'defective' then 'Defective'
                    when 'changed_mind' then 'Changed their mind' else 'Other' end
        || coalesce(': ' || nullif(btrim(coalesce(p_details, '')), ''), ''),
      dash.base || '/refunds');
  end if;
  return rid;
end;
$$;
revoke all on function public.request_refund(uuid, text, text, jsonb, text) from public, anon;
grant execute on function public.request_refund(uuid, text, text, jsonb, text) to authenticated;

notify pgrst, 'reload schema';

-- Check
select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'product_reviews' and column_name = 'seller_reply') as reply_col,
       to_regprocedure('public.reply_to_review(uuid,text)') is not null as reply_fn,
       exists (select 1 from storage.buckets where id = 'review-images') as photos_bucket;
