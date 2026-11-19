-- ============================================================
-- UniMerch — review moderation (store reports, admin decides), rating reminders,
--            BAO refund report, return condition
-- Run in Supabase SQL Editor AFTER 82_reviews_refund_rules.sql. Paste the WHOLE file. Safe to re-run.
--
--   • review_reports + report_review()       — a store reports an abusive / fake review
--   • decide_review_report() / restore_review() — the Verification Admin hides or keeps it (not BAO)
--   • product_reviews.hidden_*                — hidden reviews leave the product page and the averages
--   • notify_rating_reminders()               — one "Rate it" notification a day after pick-up
--   • bao_refund_summary()                    — refunds per store per month, for BAO
--   • order_refunds.return_condition          — unused / opened / damaged (damaged isn't restocked)
-- ============================================================

-- ── Hidden reviews ──────────────────────────────────────────────────────────
alter table public.product_reviews add column if not exists hidden_at timestamptz;
alter table public.product_reviews add column if not exists hidden_reason text;
alter table public.product_reviews add column if not exists hidden_by uuid references auth.users(id) on delete set null;

-- Everyone sees visible reviews; the buyer, the store and the Verification Admin also see hidden ones
drop policy if exists "reviews are public" on public.product_reviews;
create policy "reviews are public" on public.product_reviews for select
  using (hidden_at is null or buyer_id = auth.uid() or public.store_access(seller_id, 'products') or public.module_access('verification', 'reports'));
-- Moderation is the Verification Admin's job (through the functions below), not BAO's
drop policy if exists "bao removes reviews" on public.product_reviews;

-- Buyers can't un-hide their own review by editing it
create or replace function public.guard_review_update()
returns trigger language plpgsql as $$
begin
  new.product_id := old.product_id; new.seller_id := old.seller_id;
  new.buyer_id := old.buyer_id; new.order_id := old.order_id;
  if coalesce(current_setting('app.review_moderation', true), '') <> new.id::text then
    new.hidden_at := old.hidden_at; new.hidden_reason := old.hidden_reason; new.hidden_by := old.hidden_by;
  end if;
  if coalesce(current_setting('app.review_reply', true), '') <> new.id::text then
    new.seller_reply := old.seller_reply; new.seller_replied_at := old.seller_replied_at; new.seller_replied_by := old.seller_replied_by;
    if coalesce(current_setting('app.review_moderation', true), '') <> new.id::text then new.updated_at := now(); end if;
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;

-- Averages count visible reviews only
create or replace function public.refresh_ratings()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p uuid := coalesce(new.product_id, old.product_id);
  s uuid := coalesce(new.seller_id, old.seller_id);
begin
  update public.products set
    rating_avg = coalesce((select round(avg(rating)::numeric, 2) from public.product_reviews where product_id = p and hidden_at is null), 0),
    rating_count = (select count(*) from public.product_reviews where product_id = p and hidden_at is null)
  where id = p;
  update public.seller_profiles set
    rating = coalesce((select round(avg(rating)::numeric, 2) from public.product_reviews where seller_id = s and hidden_at is null), 0),
    rating_count = (select count(*) from public.product_reviews where seller_id = s and hidden_at is null)
  where id = s;
  return null;
end;
$$;
drop trigger if exists refresh_ratings on public.product_reviews;
create trigger refresh_ratings after insert or update of rating, hidden_at or delete on public.product_reviews
  for each row execute procedure public.refresh_ratings();

-- The product page list leaves hidden reviews out (the buyer's own review always shows to them)
create or replace function public.product_review_list(p_product uuid, p_limit int default 20, p_offset int default 0)
returns table (id uuid, rating smallint, comment text, created_at timestamptz, reviewer text, mine boolean,
               images text[], seller_reply text, seller_replied_at timestamptz)
language sql security definer set search_path = public stable as $$
  select r.id, r.rating, r.comment, r.created_at,
         coalesce(split_part(trim(b.full_name), ' ', 1) || ' ' || left(split_part(trim(b.full_name), ' ', array_length(string_to_array(trim(b.full_name), ' '), 1)), 1) || '.', 'Buyer'),
         r.buyer_id = auth.uid(), r.images, r.seller_reply, r.seller_replied_at
  from public.product_reviews r left join public.profiles b on b.id = r.buyer_id
  where r.product_id = p_product and r.hidden_at is null
  order by r.created_at desc
  limit least(p_limit, 50) offset p_offset;
$$;

-- ── Review reports ──────────────────────────────────────────────────────────
create table if not exists public.review_reports (
  id          uuid primary key default gen_random_uuid(),
  review_id   uuid not null references public.product_reviews(id) on delete cascade,
  store_id    uuid not null references public.seller_profiles(id) on delete cascade,
  reason      text not null check (reason in ('abusive', 'fake', 'not_about_item', 'personal_info', 'other')),
  details     text check (details is null or char_length(details) <= 300),
  status      text not null default 'open' check (status in ('open', 'hidden', 'kept')),
  admin_note  text check (admin_note is null or char_length(admin_note) <= 300),
  reported_by uuid default auth.uid() references auth.users(id) on delete set null,
  decided_by  uuid references auth.users(id) on delete set null,
  decided_at  timestamptz,
  created_at  timestamptz not null default now()
);
create unique index if not exists review_reports_one_open on public.review_reports(review_id) where status = 'open';
create index if not exists review_reports_status_idx on public.review_reports(status, created_at desc);
alter table public.review_reports enable row level security;
drop policy if exists "store and admin see review reports" on public.review_reports;
create policy "store and admin see review reports" on public.review_reports for select
  using (public.store_access(store_id, 'products') or public.module_access('verification', 'reports'));

create or replace function public.review_report_reason(p text)
returns text language sql immutable as $$
  select case p when 'abusive' then 'Abusive or offensive' when 'fake' then 'Fake (not a real buyer experience)'
                when 'not_about_item' then 'Not about the item' when 'personal_info' then 'Shares personal information'
                else 'Other' end;
$$;

create or replace function public.report_review(p_review uuid, p_reason text, p_details text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  r public.product_reviews;
  rid uuid;
  shop text;
  admin_dash uuid;
begin
  select * into r from public.product_reviews where id = p_review;
  if not found or not public.store_access(r.seller_id, 'products') then raise exception 'Review not found.'; end if;
  if r.hidden_at is not null then raise exception 'This review is already hidden.'; end if;
  if p_reason not in ('abusive', 'fake', 'not_about_item', 'personal_info', 'other') then raise exception 'Choose a reason.'; end if;
  if p_reason = 'other' and char_length(btrim(coalesce(p_details, ''))) < 5 then raise exception 'Say briefly what''s wrong.'; end if;
  if exists (select 1 from public.review_reports where review_id = p_review and status = 'open') then
    raise exception 'Already reported. The admin will look at it.';
  end if;
  insert into public.review_reports (review_id, store_id, reason, details)
  values (p_review, r.seller_id, p_reason, nullif(left(btrim(coalesce(p_details, '')), 300), ''))
  returning id into rid;
  select org_name into shop from public.seller_profiles where id = r.seller_id;
  for admin_dash in select id from public.dashboards where module = 'verification' loop
    perform public.notify_dashboard(admin_dash, 'reports', 'report', 'Review reported',
      coalesce(shop, 'A store') || ': ' || public.review_report_reason(p_reason), '/admin/review-reports');
  end loop;
  return rid;
end;
$$;
revoke all on function public.report_review(uuid, text, text) from public, anon;
grant execute on function public.report_review(uuid, text, text) to authenticated;

create or replace function public.decide_review_report(p_report uuid, p_hide boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  rep public.review_reports;
  r public.product_reviews;
  pname text;
  dash record;
  note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
begin
  if not public.module_access('verification', 'reports') then raise exception 'Only the Verification Admin can decide.'; end if;
  select * into rep from public.review_reports where id = p_report for update;
  if not found or rep.status <> 'open' then raise exception 'This report was already decided.'; end if;
  select * into r from public.product_reviews where id = rep.review_id;
  select name into pname from public.products where id = r.product_id;
  update public.review_reports set status = case when p_hide then 'hidden' else 'kept' end,
    admin_note = note, decided_by = auth.uid(), decided_at = now() where id = rep.id;
  if p_hide then
    perform set_config('app.review_moderation', r.id::text, true);
    update public.product_reviews set hidden_at = now(), hidden_by = auth.uid(),
      hidden_reason = public.review_report_reason(rep.reason) || coalesce(' — ' || note, '') where id = r.id;
    perform set_config('app.review_moderation', '', true);
    perform public.notify_system(r.buyer_id, 'review', 'Your review was hidden',
      coalesce(pname, 'Your review') || ': ' || public.review_report_reason(rep.reason) || coalesce('. ' || note, '') || '. You can edit it or message support.',
      '/marketplace/orders/' || r.order_id || '#rate');
  end if;
  select * into dash from public.store_dashboard_path(rep.store_id);
  if dash.dashboard_id is not null then
    perform public.notify_dashboard(dash.dashboard_id, 'products', 'review',
      case when p_hide then 'Reported review hidden' else 'Reported review kept' end,
      coalesce(pname, 'Review') || coalesce(': ' || note, case when p_hide then '' else ': it follows the review rules.' end),
      dash.base || '/reviews');
  end if;
end;
$$;
revoke all on function public.decide_review_report(uuid, boolean, text) from public, anon;
grant execute on function public.decide_review_report(uuid, boolean, text) to authenticated;

create or replace function public.restore_review(p_review uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.module_access('verification', 'reports') then raise exception 'Only the Verification Admin can restore reviews.'; end if;
  perform set_config('app.review_moderation', p_review::text, true);
  update public.product_reviews set hidden_at = null, hidden_by = null, hidden_reason = null where id = p_review;
  perform set_config('app.review_moderation', '', true);
  update public.review_reports set status = 'kept', admin_note = coalesce(admin_note || ' · ', '') || 'Restored'
  where review_id = p_review and status = 'hidden';
end;
$$;
revoke all on function public.restore_review(uuid) from public, anon;
grant execute on function public.restore_review(uuid) to authenticated;

-- ── Rating reminders: one notification a day after pick-up ──────────────────
alter table public.orders add column if not exists rating_reminded_at timestamptz;

create or replace function public.notify_rating_reminders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  o record;
  n integer := 0;
begin
  for o in
    select ord.id, ord.buyer_id,
           (select oi.product_name from public.order_items oi where oi.order_id = ord.id order by oi.id limit 1) as item
    from public.orders ord
    where ord.status = 'completed' and ord.rating_reminded_at is null
      and coalesce(ord.picked_up_at, ord.updated_at) < now() - interval '1 day'
      and coalesce(ord.picked_up_at, ord.updated_at) > now() - interval '7 days'
      and not exists (select 1 from public.product_reviews r where r.order_id = ord.id)
      and not exists (select 1 from public.refund_requests q where q.order_id = ord.id and q.status = 'pending')
    limit 500
  loop
    update public.orders set rating_reminded_at = now() where id = o.id;
    perform public.notify_system(o.buyer_id, 'review', 'How was your ' || coalesce(o.item, 'order') || '?',
      'Rate it and add a photo. It helps other students choose.', '/marketplace/orders/' || o.id || '#rate');
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.notify_rating_reminders() from public, anon;
grant execute on function public.notify_rating_reminders() to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'rating-reminders';
    perform cron.schedule('rating-reminders', '15 * * * *', 'select public.notify_rating_reminders()');
  end if;
end;
$$;

-- ── BAO refund report ───────────────────────────────────────────────────────
create or replace function public.bao_refund_summary(p_from date, p_to date)
returns table (month date, store_id uuid, refunds integer, amount numeric, royalty_credit numeric)
language plpgsql security definer set search_path = public stable as $$
begin
  if not public.module_access('bao', 'reports') then raise exception 'Only BAO can see the refund report.'; end if;
  return query
  select date_trunc('month', r.created_at at time zone 'Asia/Manila')::date, r.store_id, count(*)::integer,
         coalesce(sum(r.amount), 0), coalesce(sum(c.amount), 0)
  from public.order_refunds r
  left join public.royalty_credits c on c.refund_id = r.id
  where (r.created_at at time zone 'Asia/Manila')::date between p_from and p_to
  group by 1, 2
  order by 1 desc, 4 desc;
end;
$$;
revoke all on function public.bao_refund_summary(date, date) from public, anon;
grant execute on function public.bao_refund_summary(date, date) to authenticated;

-- ── What came back with a refund ───────────────────────────────────────────
alter table public.order_refunds add column if not exists return_condition text;
alter table public.order_refunds drop constraint if exists order_refunds_return_condition_check;
alter table public.order_refunds add constraint order_refunds_return_condition_check
  check (return_condition is null or return_condition in ('unused', 'opened', 'damaged'));

create or replace function public.set_refund_condition(p_refund uuid, p_condition text)
returns void language plpgsql security definer set search_path = public as $$
declare
  st uuid;
begin
  select store_id into st from public.order_refunds where id = p_refund;
  if st is null or not public.store_access(st, 'orders') then raise exception 'Refund not found.'; end if;
  if p_condition not in ('unused', 'opened', 'damaged') then raise exception 'Choose what came back.'; end if;
  update public.order_refunds set return_condition = p_condition where id = p_refund;
end;
$$;
revoke all on function public.set_refund_condition(uuid, text) from public, anon;
grant execute on function public.set_refund_condition(uuid, text) to authenticated;

notify pgrst, 'reload schema';

-- Check
select to_regclass('public.review_reports') is not null as review_reports,
       to_regprocedure('public.notify_rating_reminders()') is not null as rating_reminders,
       to_regprocedure('public.bao_refund_summary(date,date)') is not null as refund_report,
       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'order_refunds' and column_name = 'return_condition') as return_condition;
