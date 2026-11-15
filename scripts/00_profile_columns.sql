-- ============================================================
-- UniMerch — make sure the profiles table has every column the app uses.
-- Fixes errors like: "Could not find the 'campus' column of 'profiles' in the schema cache".
-- Run in Supabase SQL Editor (paste the WHOLE file). Safe to re-run any time.
-- ============================================================

-- The profiles table itself (fresh projects don't have it yet).
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade
);
alter table public.profiles enable row level security;

drop policy if exists "users read own profile" on public.profiles;
create policy "users read own profile" on public.profiles for select using (auth.uid() = id);
drop policy if exists "users insert own profile" on public.profiles;
create policy "users insert own profile" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles for update using (auth.uid() = id);

-- Every new sign-up gets a profile row.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Profiles for accounts that already exist
insert into public.profiles (id) select id from auth.users on conflict (id) do nothing;

alter table public.profiles add column if not exists full_name            text;
alter table public.profiles add column if not exists role                 text not null default 'buyer';
alter table public.profiles add column if not exists affiliation          text not null default 'external';
alter table public.profiles add column if not exists verification_status  text not null default 'unverified';
alter table public.profiles add column if not exists is_identity_verified boolean not null default false;
alter table public.profiles add column if not exists student_employee_id  text;
alter table public.profiles add column if not exists course               text;
alter table public.profiles add column if not exists department           text;
alter table public.profiles add column if not exists campus               text;
alter table public.profiles add column if not exists contact              text;
alter table public.profiles add column if not exists birthday             date;
alter table public.profiles add column if not exists avatar_url           text;
alter table public.profiles add column if not exists account_status       text not null default 'active';
alter table public.profiles add column if not exists created_at           timestamptz not null default now();

-- Tell Supabase's API to pick up the new columns immediately (clears the "schema cache" error).
notify pgrst, 'reload schema';
