-- ============================================================
-- UniMerch — Low-stock alerts for stores. Run in Supabase SQL Editor AFTER 62. Paste the WHOLE file. Safe to re-run.
--  • When a live product (or one of its sizes/colors) drops to 3 or fewer, or sells out, the store's
--    dashboard members who manage inventory get a notification (once per drop).
--  • The Inventory menu number now counts products that are sold out OR running low.
-- ============================================================

create or replace function public.low_stock_threshold() returns integer language sql immutable as $$ select 3 $$;

-- Notify the store when stock crosses the threshold
create or replace function public.notify_low_stock()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p record;
  d record;
  what text;
  t integer := public.low_stock_threshold();
begin
  if new.stock is null or new.stock > t or coalesce(old.stock, 0) <= t then return new; end if;
  if tg_table_name = 'product_variants' then
    select id, name, seller_id, status, badge into p from public.products where id = new.product_id;
    what := p.name || ' — ' || new.name;
  else
    -- Products with sizes are tracked per size above
    if exists (select 1 from public.product_variants v where v.product_id = new.id) then return new; end if;
    p := new;
    what := new.name;
  end if;
  if p.id is null or p.status <> 'approved' or p.badge <> 'Available' then return new; end if;
  select id, module into d from public.dashboards where store_id = p.seller_id limit 1;
  if d.id is null then return new; end if;
  perform public.notify_dashboard(
    d.id, 'inventory', 'stock',
    case when new.stock = 0 then 'Sold out: ' else 'Low stock: ' end || left(what, 90),
    case when new.stock = 0 then 'Restock it or buyers can''t order it.' else 'Only ' || new.stock || ' left. Restock soon.' end,
    case d.module when 'supply_office' then '/supply-office/inventory' when 'cashier' then '/supply-branch/inventory' else '/seller/inventory' end
  );
  return new;
end;
$$;

drop trigger if exists notify_low_stock on public.product_variants;
create trigger notify_low_stock after update of stock on public.product_variants
  for each row execute function public.notify_low_stock();
drop trigger if exists notify_low_stock on public.products;
create trigger notify_low_stock after update of stock on public.products
  for each row execute function public.notify_low_stock();

-- Menu numbers (same as scripts/58, with the Inventory count widened to low stock)
create or replace function public.nav_badges(p_dashboard uuid)
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare
  d record;
  out jsonb := '{}'::jsonb;
  n integer;
  m integer;
begin
  select dd.id, dd.module, dd.store_id into d
  from public.dashboards dd join public.dashboard_members mm on mm.dashboard_id = dd.id
  where dd.id = p_dashboard and mm.user_id = auth.uid();
  if d.id is null then return out; end if;

  if d.module in ('seller', 'supply_office', 'cashier') and d.store_id is not null then
    -- New orders waiting for the store
    begin
      select count(*) into n from public.orders where seller_id = d.store_id and status = 'pending';
      out := out || jsonb_build_object('orders', n);
    exception when others then null; end;
    -- Paid pre-orders on the waitlist (to mark ready)
    begin
      select count(*) into n from public.orders where seller_id = d.store_id and is_preorder and status in ('paid', 'partially_paid');
      out := out || jsonb_build_object('preorders', n);
    exception when others then null; end;
    -- Buyer conversations with unread messages
    begin
      select count(distinct c.id) into n from public.conversations c
      join public.conversation_messages cm on cm.conversation_id = c.id
      where c.seller_id = d.store_id and not cm.is_read and not cm.from_store and cm.kind <> 'system';
      out := out || jsonb_build_object('messages', n);
    exception when others then null; end;
    -- Products BAO declined or pulled out: they need fixing
    begin
      select count(*) into n from public.products where seller_id = d.store_id and status in ('rejected', 'pulled');
      out := out || jsonb_build_object('products', n);
    exception when others then null; end;
    -- Live products for sale now that ran out of stock (not pre-orders or interest checks)
    begin
      -- Sold out or running low (3 or fewer left, overall or in any size/color) — scripts/63
      select count(*) into n from public.products p
      where p.seller_id = d.store_id and p.status = 'approved' and p.badge = 'Available'
        and (p.sell_until is null or p.sell_until > now())
        and (coalesce(p.stock, 0) <= 3
             or exists (select 1 from public.product_variants v where v.product_id = p.id and v.stock <= 3));
      out := out || jsonb_build_object('inventory', n);
    exception when others then null; end;
    -- BAO Messages: notes from BAO the store hasn't opened yet
    begin
      select count(*) into n from public.product_messages pm join public.products p on p.id = pm.product_id
      where p.seller_id = d.store_id and pm.read_by_store_at is null and not public.message_from_store(pm.sender_id, d.store_id);
      out := out || jsonb_build_object('chat', n);
    exception when others then null; end;
    -- Organizations / branches: supply requests waiting for them (changes, payment, pick-up)
    if d.module in ('seller', 'cashier') then
      begin
        select count(*) into n from public.supply_requests
        where requester_store_id = d.store_id and status in ('changes_requested', 'approved', 'ready');
        out := out || jsonb_build_object('supply-requests', n);
      exception when others then null; end;
    end if;
    -- Main Supply Office: special orders to review / payments to check, and branch requests
    if d.module = 'supply_office' then
      begin
        select count(*) into n from public.supply_requests where status in ('submitted', 'payment_review');
        out := out || jsonb_build_object('special-orders', n);
      exception when others then null; end;
      begin
        select count(*) into n from public.branch_stock_requests where status = 'pending';
        out := out || jsonb_build_object('branch-inventory', n);
      exception when others then null; end;
    end if;
  elsif d.module = 'bao' then
    -- New products, plus edit / delete requests on live products (scripts/47)
    begin
      select count(*) into n from public.products where status = 'pending';
      begin
        select count(*) into m from public.product_change_requests where status = 'pending';
      exception when others then m := 0; end;
      out := out || jsonb_build_object('approvals', n + m);
    exception when others then null; end;
    begin
      select count(*) into n from public.royalty_remittances where status = 'pending';
      out := out || jsonb_build_object('remittances', n);
    exception when others then null; end;
    begin
      select count(*) into n from public.sales_reports where status = 'submitted';
      out := out || jsonb_build_object('reports', n);
    exception when others then null; end;
  elsif d.module = 'verification' then
    begin
      select count(*) into n from public.verification_requests where status in ('pending', 'under_review');
      out := out || jsonb_build_object('queue', n);
    exception when others then null; end;
    begin
      select count(*) into n from public.account_reports where status = 'open';
      out := out || jsonb_build_object('reports', n);
    exception when others then null; end;
    -- Support Chat: open conversations whose newest message is from the user (waiting for a reply)
    begin
      select count(*) into n from public.support_threads t
      where t.status = 'open'
        and coalesce((select not sm.from_admin from public.support_messages sm where sm.thread_id = t.id order by sm.created_at desc limit 1), false);
      out := out || jsonb_build_object('support', n);
    exception when others then null; end;
  end if;
  return out;
end;
$$;
grant execute on function public.nav_badges(uuid) to authenticated;
