-- ============================================================
-- UniMerch — Clean up what the automated tests left behind.  TEST DATABASE ONLY.
-- Paste into the Supabase SQL Editor of the TEST project and click Run. Safe to re-run.
--   • It stops straight away on any database without the test accounts (test-seller@example.com),
--     so it can't touch the real one.
--   • Removes: orders placed by the test accounts more than an hour ago, products the tests made
--     (names with "e2e-"), stores the tests made ("E2E …"), and logins the tests made
--     (…@unimerch-e2e.test). Keeps the test accounts, their stores and the click-through test shirt.
-- ============================================================
do $$
declare
  test_users uuid[];
  old_orders uuid[];
  test_products uuid[];
  test_stores uuid[];
  test_dashboards uuid[];
  t record;
begin
  if not exists (select 1 from auth.users where email = 'test-seller@example.com') then
    raise exception 'This is not the TEST database (no test-seller@example.com). Nothing was changed.';
  end if;

  select array_agg(id) into test_users from auth.users where email like 'test-%@example.com' or email like '%@unimerch-e2e.test';
  select array_agg(id) into old_orders from public.orders
    where buyer_id = any(test_users) and created_at < now() - interval '1 hour';
  select array_agg(id) into test_products from public.products where name like '%e2e-%';
  select array_agg(id) into test_stores from public.seller_profiles where org_name like 'E2E %';
  select array_agg(id) into test_dashboards from public.dashboards where store_id = any(test_stores);

  -- Orders on the test products too
  select array_agg(distinct x) into old_orders from (
    select unnest(coalesce(old_orders, '{}')) x
    union select order_id from public.order_items where product_id = any(test_products)
  ) s;

  -- Rows that point at those orders / products / stores (only the tables this database has)
  for t in
    select c.table_name, c.column_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name in ('order_id', 'product_id')
      and c.table_name not in ('orders', 'products')
  loop
    if t.column_name = 'order_id' then
      execute format('delete from public.%I where order_id = any($1)', t.table_name) using old_orders;
    else
      execute format('delete from public.%I where product_id = any($1)', t.table_name) using test_products;
    end if;
  end loop;

  delete from public.orders where id = any(old_orders);
  -- Stock must be 0 before a product can be deleted
  update public.products set stock = 0 where id = any(test_products);
  update public.product_variants set stock = 0 where product_id = any(test_products);
  delete from public.product_variants where product_id = any(test_products);
  delete from public.products where id = any(test_products);

  -- Stores the tests made, with their dashboards and products
  delete from public.dashboard_members where dashboard_id = any(test_dashboards);
  delete from public.dashboards where id = any(test_dashboards);
  update public.products set stock = 0 where seller_id = any(test_stores);
  delete from public.products where seller_id = any(test_stores);
  if to_regclass('public.seller_royalty_classifications') is not null then
    delete from public.seller_royalty_classifications where store_id = any(test_stores);
  end if;
  delete from public.seller_profiles where id = any(test_stores);

  -- Logins the tests made (the fixed test-…@example.com accounts stay)
  delete from auth.users where email like '%@unimerch-e2e.test';

  raise notice 'Removed % orders, % products, % stores.',
    coalesce(array_length(old_orders, 1), 0), coalesce(array_length(test_products, 1), 0), coalesce(array_length(test_stores, 1), 0);
end $$;
