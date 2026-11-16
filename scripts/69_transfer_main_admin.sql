-- ============================================================
-- UniMerch — "Make Main Admin" in one step.
-- Run in Supabase SQL Editor AFTER 68. Paste the WHOLE file. Safe to re-run.
--   • Handing over Main Admin used to take it away from you first, then the database refused to
--     give it to the new person (you were no longer Main Admin): "new row violates row-level
--     security policy for table dashboard_members", and the dashboard was left with no Main Admin.
--   • Now the handover happens in one step, and only when you're allowed to make it.
--   • Repair: a dashboard left with no Main Admin gets one back (the member who was added first).
-- ============================================================

-- p_pages: the pages the old Main Admin keeps as a regular member (all of the dashboard's pages)
create or replace function public.transfer_main_admin(p_dashboard uuid, p_user uuid, p_pages text[] default array[]::text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not (
    public.is_dashboard_main(p_dashboard) or public.is_verification_main()
    or public.module_access('verification', 'dashboards') or public.module_access('verification', 'organizations')
    or public.module_access('verification', 'cashiers')
  ) then
    raise exception 'Only this dashboard''s Main Admin can manage its members.';
  end if;
  if not exists (select 1 from public.dashboards where id = p_dashboard) then raise exception 'Dashboard not found'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'That account was not found.'; end if;

  -- The old Main Admin stays on as a member with every page of the dashboard
  update public.dashboard_members set is_main = false, permissions = coalesce(p_pages, array[]::text[])
    where dashboard_id = p_dashboard and is_main and user_id <> p_user;
  insert into public.dashboard_members (dashboard_id, user_id, is_main, added_by)
    values (p_dashboard, p_user, true, auth.uid())
    on conflict (dashboard_id, user_id) do update set is_main = true;
end;
$$;
revoke all on function public.transfer_main_admin(uuid, uuid, text[]) from public, anon;
grant execute on function public.transfer_main_admin(uuid, uuid, text[]) to authenticated;

-- Repair: dashboards left with no Main Admin get the member who was added first
update public.dashboard_members m set is_main = true
  from (
    select distinct on (dm.dashboard_id) dm.dashboard_id, dm.user_id
    from public.dashboard_members dm
    where not exists (select 1 from public.dashboard_members x where x.dashboard_id = dm.dashboard_id and x.is_main)
    order by dm.dashboard_id, dm.created_at, dm.user_id
  ) first_member
  where m.dashboard_id = first_member.dashboard_id and m.user_id = first_member.user_id;
