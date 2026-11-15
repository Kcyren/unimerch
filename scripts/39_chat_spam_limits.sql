-- ============================================================
-- UniMerch — anti-spam limits for chat. Run in Supabase SQL Editor. Safe to re-run.
-- Buyers/senders: max 5 messages per 15 seconds, 40 per 10 minutes, and the same text
-- cannot be sent twice within 1 minute. Store staff replies and admin support replies are not limited.
-- ============================================================

create or replace function public.limit_conversation_messages()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'system' or new.from_store then return new; end if;
  if (select count(*) from public.conversation_messages
      where sender_id = new.sender_id and not from_store and created_at > now() - interval '15 seconds') >= 5 then
    raise exception 'You are sending messages too fast. Please wait a few seconds.';
  end if;
  if (select count(*) from public.conversation_messages
      where sender_id = new.sender_id and not from_store and created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'Message limit reached. Please try again in a few minutes.';
  end if;
  if new.kind = 'text' and exists (
      select 1 from public.conversation_messages
      where sender_id = new.sender_id and conversation_id = new.conversation_id and kind = 'text'
        and content = new.content and created_at > now() - interval '1 minute') then
    raise exception 'You already sent that message.';
  end if;
  return new;
end;
$$;

drop trigger if exists limit_conversation_messages on public.conversation_messages;
create trigger limit_conversation_messages before insert on public.conversation_messages
  for each row execute procedure public.limit_conversation_messages();

create or replace function public.limit_support_messages()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.from_admin then return new; end if;
  if (select count(*) from public.support_messages
      where sender_id = new.sender_id and not from_admin and created_at > now() - interval '15 seconds') >= 5 then
    raise exception 'You are sending messages too fast. Please wait a few seconds.';
  end if;
  if (select count(*) from public.support_messages
      where sender_id = new.sender_id and not from_admin and created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'Message limit reached. Please try again in a few minutes.';
  end if;
  if exists (
      select 1 from public.support_messages
      where sender_id = new.sender_id and thread_id = new.thread_id and content = new.content
        and created_at > now() - interval '1 minute') then
    raise exception 'You already sent that message.';
  end if;
  return new;
end;
$$;

drop trigger if exists limit_support_messages on public.support_messages;
create trigger limit_support_messages before insert on public.support_messages
  for each row execute procedure public.limit_support_messages();

notify pgrst, 'reload schema';
