-- ============================================================
-- UniMerch — The Verification Admin can see and update every account. Run in Supabase SQL Editor
-- AFTER 64. Paste the WHOLE file. Safe to re-run.
--
-- Before this, the database only let the admin read their own profile and fellow dashboard members:
--   • Users & Accounts (and names in the queue, duplicates and reports) missed new sign-ups
--   • Approving a COR / I.D. marked the request approved but the account stayed "Guest",
--     because the profile update was silently refused; declining and suspending had the same problem
-- This adds the missing permissions, then repairs accounts that were already approved or declined.
-- (BAO already had read access, scripts/15. The verification guard trigger still applies.)
-- ============================================================

drop policy if exists "verification admin reads profiles" on public.profiles;
create policy "verification admin reads profiles" on public.profiles for select
  using ((select public.module_access('verification')));

drop policy if exists "verification admin updates profiles" on public.profiles;
create policy "verification admin updates profiles" on public.profiles for update
  using ((select public.module_access('verification')))
  with check ((select public.module_access('verification')));

-- Repair: each person's latest decided request decides their profile, if the profile never got it
with latest as (
  select distinct on (user_id) user_id, status, claimed_affiliation, student_employee_id
  from public.verification_requests
  where status in ('approved', 'rejected')
  order by user_id, updated_at desc nulls last, created_at desc
)
update public.profiles p
set verification_status = 'approved', is_identity_verified = true,
    affiliation = coalesce(l.claimed_affiliation, p.affiliation),
    student_employee_id = coalesce(l.student_employee_id, p.student_employee_id)
from latest l
where l.user_id = p.id and l.status = 'approved' and not coalesce(p.is_identity_verified, false)
  -- one verified account per I.D. number
  and (coalesce(l.student_employee_id, p.student_employee_id) is null
    or coalesce(l.student_employee_id, p.student_employee_id) not in (
      select o.student_employee_id from public.profiles o
      where o.id <> p.id and o.is_identity_verified and o.student_employee_id is not null
    ));

with latest as (
  select distinct on (user_id) user_id, status
  from public.verification_requests
  where status in ('approved', 'rejected')
  order by user_id, updated_at desc nulls last, created_at desc
)
update public.profiles p
set verification_status = 'rejected', is_identity_verified = false, affiliation = 'external'
from latest l
where l.user_id = p.id and l.status = 'rejected'
  and coalesce(p.verification_status, '') in ('pending', 'under_review', 'unverified', '')
  and not coalesce(p.is_identity_verified, false);
