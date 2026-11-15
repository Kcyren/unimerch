-- ============================================================
-- 54 · Sale alerts for followers (after 53)
--   • Buyers who follow a shop are told when its sale starts ("CICT Council: Anniversary Sale −20%
--     is on now"), and again when more products are added to a running sale.
--   • notify_sale_followers() sends what's due. There is no scheduler, so the app calls it as pages
--     open (marketplace, the Sales page); it's cheap and safe to call often.
--   • Buyers can turn these off: Settings → Notifications → Sale alerts (notification_preferences.promotions).
--   Safe to run more than once.
-- ============================================================
begin;

alter table public.store_sales add column if not exists followers_notified_at timestamptz;
alter table public.store_sale_products add column if not exists followers_notified boolean not null default false;
create index if not exists store_sale_products_unnotified_idx on public.store_sale_products(sale_id) where not followers_notified;

-- Sales that already started (or ended) before this script: no late alerts about them
update public.store_sale_products sp set followers_notified = true
from public.store_sales s
where s.id = sp.sale_id and not sp.followers_notified and s.starts_at <= now();
update public.store_sales set followers_notified_at = coalesce(followers_notified_at, now())
where starts_at <= now() and followers_notified_at is null;

-- Buyers can switch sale alerts off
alter table public.notification_preferences add column if not exists promotions boolean not null default true;
create or replace function public.wants_notification(p_user uuid, p_kind text)
returns boolean language sql security definer set search_path = public stable as $$
  select coalesce((
    select case p_kind when 'message' then np.messages when 'order' then np.order_updates when 'promo' then np.promotions else true end
    from public.notification_preferences np where np.user_id = p_user
  ), true);
$$;
revoke all on function public.wants_notification(uuid, text) from public, anon, authenticated;

-- Sends every alert that's due; returns how many sales it announced
create or replace function public.notify_sale_followers()
returns integer language plpgsql security definer set search_path = public as $$
declare
  s record;
  shop text;
  n integer;
  first_time boolean;
  done integer := 0;
begin
  for s in
    select ss.* from public.store_sales ss
    where ss.ended_early_at is null and ss.starts_at <= now() and ss.ends_at > now()
      and exists (select 1 from public.store_sale_products sp where sp.sale_id = ss.id and not sp.followers_notified)
    order by ss.starts_at
    limit 20
    for update skip locked
  loop
    -- Claim the products first, so two page loads at once never send the same alert twice
    with claimed as (
      update public.store_sale_products set followers_notified = true
      where sale_id = s.id and not followers_notified
      returning product_id
    )
    select count(*) into n from claimed join public.products p on p.id = claimed.product_id where p.status = 'approved';
    continue when n = 0;  -- only hidden or pulled products were added: nothing worth telling
    first_time := s.followers_notified_at is null;
    update public.store_sales set followers_notified_at = coalesce(followers_notified_at, now()) where id = s.id;

    select coalesce(nullif(trim(org_name), ''), 'A shop') into shop from public.seller_profiles where id = s.store_id;
    -- Written directly (not notify_user, which skips the caller): whoever's page load sends the
    -- alerts may be a follower too
    insert into public.notifications (user_id, kind, title, body, href)
    select f.follower_id, 'promo',
      case when first_time
        then shop || ': ' || s.name || ' −' || s.percent_off || '% is on now'
        else shop || ' added ' || n || ' more product' || case when n = 1 then '' else 's' end || ' to ' || s.name || ' −' || s.percent_off || '%'
      end,
      n || ' product' || case when n = 1 then '' else 's' end || ' on sale until '
        || to_char(s.ends_at at time zone 'Asia/Manila', 'Mon DD, HH12:MI AM') || '.',
      '/seller/' || s.store_id
    from (select distinct sf.follower_id from public.seller_follows sf
          join public.profiles pr on pr.id = sf.follower_id   -- notifications belong to a profile
          where sf.seller_id = s.store_id limit 2000) f
    where public.wants_notification(f.follower_id, 'promo');
    done := done + 1;
  end loop;
  return done;
end;
$$;
revoke all on function public.notify_sale_followers() from public, anon;
grant execute on function public.notify_sale_followers() to authenticated;

notify pgrst, 'reload schema';
commit;
