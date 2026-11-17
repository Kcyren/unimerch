-- ============================================================
-- UniMerch — One "Buyer account: Yes / No" setting per person who works on a dashboard.
-- Run in Supabase SQL Editor AFTER 71. Paste the WHOLE file. Safe to re-run.
--   • It's chosen the first time someone is added to any dashboard (an organization / seller, the
--     Supply Office, a branch, the BAO or the Verification Admin). Adding them to more dashboards
--     later keeps it, so two stores can never disagree about the same person.
--   • Logins made with "Create new login" are always No.
--   • The Verification Admin can change it any time. The person can ask for it to be turned on
--     or off; the Verification Admin approves or declines.
--   • Everyone already on a dashboard gets Yes when they're a verified student / faculty / staff
--     member or it's their own Gmail / Google account, otherwise No.
-- ============================================================

create table if not exists public.buyer_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  allowed boolean not null,
  set_by  uuid references auth.users(id) on delete set null,
  set_at  timestamptz not null default now()
);
alter table public.buyer_access enable row level security;

create table if not exists public.buyer_access_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  want        boolean not null,
  reason      text,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  created_at  timestamptz not null default now(),
  decided_by  uuid references auth.users(id) on delete set null,
  decided_at  timestamptz
);
alter table public.buyer_access_requests enable row level security;
-- One open request per person
create unique index if not exists buyer_access_requests_one_pending
  on public.buyer_access_requests (user_id) where status = 'pending';

-- Reading: the person, the Verification Admin, and people who share a dashboard with them
drop policy if exists "buyer access readable" on public.buyer_access;
create policy "buyer access readable" on public.buyer_access for select using (
  user_id = auth.uid() or public.is_verification_admin()
  or exists (
    select 1 from public.dashboard_members mine
    join public.dashboard_members theirs on theirs.dashboard_id = mine.dashboard_id
    where mine.user_id = auth.uid() and theirs.user_id = buyer_access.user_id
  )
);
-- Writing: the Verification Admin only (the first choice goes through set_first_buyer_access)
drop policy if exists "verification admin writes buyer access" on public.buyer_access;
create policy "verification admin writes buyer access" on public.buyer_access for all
  using (public.is_verification_admin()) with check (public.is_verification_admin());

drop policy if exists "own buyer access requests" on public.buyer_access_requests;
create policy "own buyer access requests" on public.buyer_access_requests for select
  using (user_id = auth.uid() or public.is_verification_admin());
drop policy if exists "ask for buyer access change" on public.buyer_access_requests;
create policy "ask for buyer access change" on public.buyer_access_requests for insert
  with check (user_id = auth.uid() and status = 'pending' and decided_by is null);

-- The first choice, made by whoever adds the person (a dashboard's Main Admin or the Verification
-- Admin). Later calls keep the stored value. Returns the value that's stored.
create or replace function public.set_first_buyer_access(p_user uuid, p_allowed boolean)
returns boolean language plpgsql security definer set search_path = public, auth as $$
declare v boolean;
begin
  if not (public.is_verification_admin() or exists (
    select 1 from public.dashboard_members where user_id = auth.uid() and is_main)) then
    raise exception 'Only a Main Admin or the Verification Admin can add members.';
  end if;
  -- Store logins never buy, whatever the box says
  if exists (select 1 from auth.users where id = p_user and raw_app_meta_data ->> 'store_login' = 'true') then
    p_allowed := false;
  end if;
  insert into public.buyer_access (user_id, allowed, set_by) values (p_user, p_allowed, auth.uid())
    on conflict (user_id) do nothing;
  select allowed into v from public.buyer_access where user_id = p_user;
  return v;
end $$;
grant execute on function public.set_first_buyer_access(uuid, boolean) to authenticated;

-- The Verification Admin approves or declines a request
create or replace function public.decide_buyer_access_request(p_request uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = public, auth as $$
declare r public.buyer_access_requests;
begin
  if not public.is_verification_admin() then
    raise exception 'Only the Verification Admin can decide buyer account requests.';
  end if;
  select * into r from public.buyer_access_requests where id = p_request and status = 'pending' for update;
  if not found then raise exception 'This request was already decided.'; end if;
  if p_approve and r.want and exists (select 1 from auth.users where id = r.user_id and raw_app_meta_data ->> 'store_login' = 'true') then
    raise exception 'This is a store login made with "Create new login". It can never have a buyer account.';
  end if;
  update public.buyer_access_requests
     set status = case when p_approve then 'approved' else 'declined' end, decided_by = auth.uid(), decided_at = now()
   where id = p_request;
  if p_approve then
    insert into public.buyer_access (user_id, allowed, set_by) values (r.user_id, r.want, auth.uid())
      on conflict (user_id) do update set allowed = excluded.allowed, set_by = excluded.set_by, set_at = now();
  end if;
end $$;
grant execute on function public.decide_buyer_access_request(uuid, boolean) to authenticated;

-- Everyone already on a dashboard, and every store login
insert into public.buyer_access (user_id, allowed)
select u.id,
       coalesce(u.raw_app_meta_data ->> 'store_login', '') <> 'true'
       and (
         (coalesce(p.is_identity_verified, false) and p.affiliation in ('student', 'faculty', 'staff'))
         or u.email ilike '%@gmail.com'
         or u.raw_app_meta_data ->> 'provider' = 'google'
         or coalesce(u.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google'
       )
  from auth.users u
  left join public.profiles p on p.id = u.id
 where u.id in (select user_id from public.dashboard_members)
    or u.raw_app_meta_data ->> 'store_login' = 'true'
on conflict (user_id) do nothing;

-- How it came out
select count(*) filter (where allowed) as buyer_yes, count(*) filter (where not allowed) as work_only
  from public.buyer_access;
