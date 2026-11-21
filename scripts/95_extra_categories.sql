-- ============================================================
-- UniMerch — a product can show in more than one category
-- Run in Supabase SQL Editor AFTER 94_faster_checkout.sql. Paste the WHOLE file. Safe to re-run.
--
-- A product keeps its main category and may also show in up to 3 others ("Also show in"), e.g. a
-- department shirt in "Merch & Souvenirs" that buyers also find under Shirts. Choosing where a
-- product is listed isn't something BAO reviews, so the live-edit guard (scripts/93) lets it pass.
-- ============================================================

alter table public.products add column if not exists extra_categories text[] not null default '{}';

-- Keep the list tidy: no blanks or repeats, never the main category (even after BAO approves a new
-- main category), at most 3
create or replace function public.tidy_extra_categories()
returns trigger language plpgsql set search_path = public as $$
begin
  new.extra_categories := coalesce((
    select array_agg(c order by first_at)
    from (
      select btrim(e) as c, min(ord) as first_at
      from unnest(coalesce(new.extra_categories, '{}'::text[])) with ordinality as t(e, ord)
      where btrim(e) <> '' and btrim(e) is distinct from new.category
      group by btrim(e)
      order by min(ord)
      limit 3
    ) kept
  ), '{}'::text[]);
  return new;
end;
$$;

drop trigger if exists tidy_extra_categories on public.products;
create trigger tidy_extra_categories
  before insert or update of extra_categories, category on public.products
  for each row execute function public.tidy_extra_categories();

-- Category pages look products up by these
create index if not exists products_extra_categories_idx on public.products using gin (extra_categories);
create index if not exists products_category_idx on public.products (category);
