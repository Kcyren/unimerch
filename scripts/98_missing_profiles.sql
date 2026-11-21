-- 98: every account has a profile row.
-- Verification requests, orders, carts… all point at public.profiles(id). An account whose profile row is
-- missing (the sign-up trigger was dropped, failed, or the account was made before it existed) gets
-- "violates foreign key constraint verification_requests_user_id_fkey" when it submits its I.D.
-- This puts the trigger back and gives every existing account its row. Safe to run more than once.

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

-- Accounts without a profile: give them one (the rest is filled in on My Account / Verify)
with added as (
  insert into public.profiles (id)
  select u.id from auth.users u
  where not exists (select 1 from public.profiles p where p.id = u.id)
  on conflict (id) do nothing
  returning id
)
select count(*) as profiles_added from added;
