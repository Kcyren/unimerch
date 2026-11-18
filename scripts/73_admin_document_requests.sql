-- ============================================================
-- UniMerch — The Verification Admin can ask a verified person for a newer I.D., COR, or both.
-- Run in Supabase SQL Editor AFTER 72. Paste the WHOLE file. Safe to re-run.
--   • One open request per person, with the reason the person sees on their Verify page.
--   • No deadline: the person stays verified while it's open. When they send their update
--     (Verify → Update my I.D. or COR), the request is marked as sent and the update goes to the
--     Verification Queue like any other.
--   • The Verification Admin can cancel an open request.
-- ============================================================

create table if not exists public.verification_doc_requests (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  items        text[] not null check (cardinality(items) > 0 and items <@ array['id', 'cor']),
  reason       text not null check (length(trim(reason)) > 0),
  status       text not null default 'open' check (status in ('open', 'sent', 'cancelled')),
  requested_by uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz,
  request_id   uuid references public.verification_requests(id) on delete set null,
  closed_by    uuid references auth.users(id) on delete set null
);
alter table public.verification_doc_requests enable row level security;
create unique index if not exists verification_doc_requests_one_open
  on public.verification_doc_requests (user_id) where status = 'open';

drop policy if exists "read own or admin doc requests" on public.verification_doc_requests;
create policy "read own or admin doc requests" on public.verification_doc_requests for select
  using (user_id = auth.uid() or public.is_verification_admin());
drop policy if exists "admin asks for documents" on public.verification_doc_requests;
create policy "admin asks for documents" on public.verification_doc_requests for insert
  with check (public.is_verification_admin() and status = 'open');
drop policy if exists "admin closes doc requests" on public.verification_doc_requests;
create policy "admin closes doc requests" on public.verification_doc_requests for update
  using (public.is_verification_admin()) with check (public.is_verification_admin());

-- When the person sends newer documents, their open request is answered
create or replace function public.answer_doc_request()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.verification_doc_requests
     set status = 'sent', sent_at = now(), request_id = new.id
   where user_id = new.user_id and status = 'open';
  return new;
end $$;
drop trigger if exists answer_doc_request on public.verification_requests;
create trigger answer_doc_request after insert on public.verification_requests
  for each row execute function public.answer_doc_request();

select count(*) as open_document_requests from public.verification_doc_requests where status = 'open';
