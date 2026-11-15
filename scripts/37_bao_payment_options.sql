-- ============================================================
-- UniMerch — how sellers pay BAO (royalty remittance): GCash (BAO's QR) or manual (at BAO's office).
-- Bank transfer is removed. Run in Supabase SQL Editor AFTER 36_variant_options.sql. Safe to re-run.
-- ============================================================

create table if not exists public.bao_payment_options (
  id                  integer primary key default 1 check (id = 1),
  gcash_enabled       boolean not null default false,
  gcash_number        text,
  gcash_account_name  text,
  gcash_qr_url        text,
  manual_enabled      boolean not null default true,
  manual_location     text,
  manual_instructions text,
  updated_at          timestamptz not null default now()
);

insert into public.bao_payment_options (id) values (1) on conflict (id) do nothing;

alter table public.bao_payment_options enable row level security;

drop policy if exists "anyone signed in reads bao payment options" on public.bao_payment_options;
create policy "anyone signed in reads bao payment options" on public.bao_payment_options
  for select to authenticated using (true);

drop policy if exists "bao manages payment options" on public.bao_payment_options;
create policy "bao manages payment options" on public.bao_payment_options
  for all to authenticated
  using ((select public.module_access('bao', 'settings')))
  with check ((select public.module_access('bao', 'settings')));

-- Remittance method: 'manual' joins 'gcash' ('bank' stays valid only for old rows).
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.royalty_remittances'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%method%' and pg_get_constraintdef(oid) ilike '%gcash%'
  loop
    execute format('alter table public.royalty_remittances drop constraint %I', c.conname);
  end loop;
  alter table public.royalty_remittances
    add constraint royalty_remittances_method_check check (method in ('gcash', 'manual', 'bank'));
end $$;

-- The remittance function only accepts the options BAO has switched on.
do $$
declare def text; fixed text;
begin
  select pg_get_functiondef(p.oid) into def
  from pg_proc p where p.proname = 'submit_royalty_remittance' and p.pronamespace = 'public'::regnamespace limit 1;
  if def is null then raise exception 'submit_royalty_remittance not found: run scripts/32_performance.sql first.'; end if;
  fixed := replace(def,
    $a$if p_method not in ('gcash', 'bank') then raise exception 'Choose GCash or bank transfer.'; end if;$a$,
    $b$if not exists (select 1 from public.bao_payment_options o where o.id = 1
         and ((p_method = 'gcash' and o.gcash_enabled) or (p_method = 'manual' and o.manual_enabled))) then
      raise exception 'Choose one of the payment options BAO accepts.';
    end if;$b$);
  if fixed <> def then execute fixed; end if;
end $$;

notify pgrst, 'reload schema';
