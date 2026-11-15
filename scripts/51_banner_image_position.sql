-- ============================================================
-- 51 · Banner image placement
--   Sellers drag their banner photo inside the frame to choose which part buyers see.
--   Stored as a CSS object-position, e.g. '50% 30%' (x% y%). Safe to run more than once.
-- ============================================================
begin;

alter table public.store_banners add column if not exists image_position text not null default '50% 50%';

alter table public.store_banners drop constraint if exists store_banners_image_position_check;
alter table public.store_banners add constraint store_banners_image_position_check
  check (image_position ~ '^(100|[0-9]{1,2})(\.[0-9]{1,2})?% (100|[0-9]{1,2})(\.[0-9]{1,2})?%$');

notify pgrst, 'reload schema';
commit;
