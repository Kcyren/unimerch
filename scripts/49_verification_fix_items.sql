-- Run after scripts/48_preorder_reminders_limits.sql. Safe to re-run.
--   • Verification: the reviewer marks WHAT needs fixing (School I.D., COR, details); the person
--     resends only that and keeps the rest. A resubmission links to the request it replaces.
--   • Pre-orders: verified buyers don't upload an I.D. at checkout (the shop sees the approved one).
--     Only verified buyers may skip it; anyone else's I.D.-less pre-order is left for the shop to check.
begin;

alter table public.verification_requests add column if not exists fix_items text[] not null default '{}';
alter table public.verification_requests drop constraint if exists verification_requests_fix_items_check;
alter table public.verification_requests add constraint verification_requests_fix_items_check
  check (fix_items <@ array['id', 'cor', 'details']::text[]);

alter table public.verification_requests add column if not exists previous_request uuid
  references public.verification_requests(id) on delete set null;

-- A resubmission may only point at the same person's own earlier request
create or replace function public.check_previous_request()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.previous_request is not null and not exists (
    select 1 from public.verification_requests r where r.id = new.previous_request and r.user_id = new.user_id
  ) then
    new.previous_request := null;
  end if;
  return new;
end;
$$;
drop trigger if exists check_previous_request on public.verification_requests;
create trigger check_previous_request before insert on public.verification_requests
  for each row execute function public.check_previous_request();

-- Pre-order I.D.: "approved" without an uploaded photo only for verified buyers
create or replace function public.preorder_id_for_verified()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.is_preorder and new.buyer_id_path is null and new.id_status = 'approved'
     and not exists (select 1 from public.profiles p where p.id = new.buyer_id and p.is_identity_verified) then
    new.id_status := 'pending';
  end if;
  return new;
end;
$$;
drop trigger if exists preorder_id_for_verified on public.orders;
create trigger preorder_id_for_verified before insert on public.orders
  for each row execute function public.preorder_id_for_verified();

notify pgrst, 'reload schema';
commit;
