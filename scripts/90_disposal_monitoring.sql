-- ============================================================
-- UniMerch — Disposal Monitoring (Supply Office)
-- Run in Supabase SQL Editor AFTER 89_refund_after_pickup.sql. Paste the WHOLE file. Safe to re-run.
--
-- Damaged items that can't be sold are kept track of until they're disposed of:
--   • damaged / defective units the branches sent back (approved branch returns),
--   • refunded items that came back damaged (not put back in stock), and
--   • items the Supply Office adds by hand (e.g. found damaged in storage).
-- Each one is "For Disposal" until staff mark it disposed: how (thrown away, recycled, returned to
-- the supplier, donated, repaired), when, by whom, with a note. The branch returns and refunds are
-- read from their own tables; a row here records the decision about them.
-- ============================================================

create table if not exists public.disposal_records (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.seller_profiles(id) on delete cascade,
  source      text not null check (source in ('branch_return', 'refund', 'manual')),
  source_id   uuid,
  product_id  uuid references public.products(id) on delete set null,
  item        text not null check (char_length(item) between 1 and 200),
  quantity    integer not null check (quantity > 0),
  reason      text check (reason is null or char_length(reason) <= 300),
  status      text not null default 'waiting' check (status in ('waiting', 'disposed')),
  method      text check (method is null or method in ('thrown_away', 'recycled', 'returned_to_supplier', 'donated', 'repaired', 'other')),
  note        text check (note is null or char_length(note) <= 500),
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  disposed_by uuid references auth.users(id) on delete set null,
  disposed_at timestamptz,
  check (status = 'waiting' or method is not null)
);
create unique index if not exists disposal_records_source_idx on public.disposal_records(source, source_id) where source_id is not null;
create index if not exists disposal_records_store_idx on public.disposal_records(store_id, created_at desc);

alter table public.disposal_records enable row level security;
drop policy if exists "supply office reads disposal" on public.disposal_records;
create policy "supply office reads disposal" on public.disposal_records for select
  using (public.store_access(store_id, 'inventory'));
drop policy if exists "supply office records disposal" on public.disposal_records;
create policy "supply office records disposal" on public.disposal_records for insert
  with check (public.store_access(store_id, 'inventory') and public.module_access('supply_office', 'inventory'));
drop policy if exists "supply office updates disposal" on public.disposal_records;
create policy "supply office updates disposal" on public.disposal_records for update
  using (public.store_access(store_id, 'inventory') and public.module_access('supply_office', 'inventory'))
  with check (public.store_access(store_id, 'inventory'));

-- Who disposed of it, and when, are stamped by the database
create or replace function public.stamp_disposal()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'disposed' and (tg_op = 'INSERT' or old.status is distinct from 'disposed') then
    new.disposed_at := now();
    new.disposed_by := auth.uid();
  elsif new.status = 'waiting' then
    new.disposed_at := null; new.disposed_by := null; new.method := null;
  end if;
  return new;
end;
$$;
drop trigger if exists stamp_disposal on public.disposal_records;
create trigger stamp_disposal before insert or update on public.disposal_records
  for each row execute function public.stamp_disposal();
