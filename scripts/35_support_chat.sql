-- ============================================================
-- UniMerch — Chat Support: users chat with the Verification Admin inside the system.
-- Run in Supabase SQL Editor AFTER 34_branch_names.sql. Paste the WHOLE file. Safe to re-run.
-- ============================================================

create table if not exists public.support_threads (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  topic           text not null default 'Other',
  status          text not null default 'open' check (status in ('open','resolved')),
  last_message    text,
  last_message_at timestamptz not null default now(),
  created_at      timestamptz not null default now()
);

create table if not exists public.support_messages (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null references public.support_threads(id) on delete cascade,
  sender_id  uuid not null references auth.users(id) on delete cascade,
  from_admin boolean not null default false,
  content    text not null check (length(trim(content)) > 0),
  created_at timestamptz not null default now()
);

create index if not exists support_threads_user_idx on public.support_threads(user_id, last_message_at desc);
create index if not exists support_messages_thread_idx on public.support_messages(thread_id, created_at);

alter table public.support_threads enable row level security;
alter table public.support_messages enable row level security;

drop policy if exists "support threads read" on public.support_threads;
create policy "support threads read" on public.support_threads for select
  using (user_id = auth.uid() or public.module_access('verification'));

drop policy if exists "support threads open" on public.support_threads;
create policy "support threads open" on public.support_threads for insert
  with check (user_id = auth.uid());

drop policy if exists "support threads update" on public.support_threads;
create policy "support threads update" on public.support_threads for update
  using (user_id = auth.uid() or public.module_access('verification'));

drop policy if exists "support messages read" on public.support_messages;
create policy "support messages read" on public.support_messages for select
  using (exists (select 1 from public.support_threads t where t.id = thread_id
                 and (t.user_id = auth.uid() or public.module_access('verification'))));

drop policy if exists "support messages send" on public.support_messages;
create policy "support messages send" on public.support_messages for insert
  with check (
    sender_id = auth.uid() and exists (
      select 1 from public.support_threads t where t.id = thread_id
      and ((not from_admin and t.user_id = auth.uid()) or (from_admin and public.module_access('verification')))
    )
  );

-- Keep the thread summary current, reopen it on a new message, and notify the other side.
create or replace function public.after_support_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t record;
  dash record;
begin
  select * into t from public.support_threads where id = new.thread_id;
  update public.support_threads
  set last_message = left(new.content, 120), last_message_at = new.created_at, status = 'open'
  where id = new.thread_id;

  if new.from_admin then
    perform public.notify_user(t.user_id, 'message', 'Support replied', left(new.content, 120), '/marketplace/support?t=' || t.id);
  else
    for dash in select id from public.dashboards where module = 'verification' loop
      perform public.notify_dashboard(dash.id, null, 'message', 'Support request: ' || t.topic, left(new.content, 120), '/admin/support?t=' || t.id);
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists after_support_message on public.support_messages;
create trigger after_support_message after insert on public.support_messages
  for each row execute procedure public.after_support_message();

do $$ begin
  alter publication supabase_realtime add table public.support_messages;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.support_threads;
exception when duplicate_object then null; when undefined_object then null; end $$;

notify pgrst, 'reload schema';
