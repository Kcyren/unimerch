-- ============================================================
-- UniMerch — faster one-step checkout
-- Run in Supabase SQL Editor AFTER 93_fast_stock_updates.sql. Paste the WHOLE file. Safe to re-run.
--
-- Found by the load test: place_orders (scripts/86) looked up the orders and order_items columns
-- in information_schema.columns, a slow catalog view, for every order and every item. One checkout
-- took ~0.6 s with nobody else buying (the two-step save took ~0.3 s), and in a rush every buyer
-- queued behind that. Same function, same checks; the column lists now come from pg_attribute,
-- read once per checkout.
-- ============================================================

create or replace function public.place_orders(p_orders jsonb)
returns uuid[]
language plpgsql security invoker set search_path = public as $$
declare
  o jsonb;
  item jsonb;
  order_cols text[];
  item_cols text[];
  ocols text;
  icols text;
  new_id uuid;
  ids uuid[] := '{}';
begin
  if auth.uid() is null then raise exception 'Sign in to place an order.'; end if;
  if jsonb_typeof(p_orders) <> 'array' or jsonb_array_length(p_orders) = 0 then raise exception 'Your cart is empty.'; end if;
  if jsonb_array_length(p_orders) > 20 then raise exception 'Too many stores in one checkout.'; end if;

  -- The real columns of each table, once (only these are written, named exactly with quote_ident)
  select array_agg(attname::text) into order_cols from pg_attribute
  where attrelid = 'public.orders'::regclass and attnum > 0 and not attisdropped and attname not in ('id', 'created_at', 'updated_at');
  select array_agg(attname::text) into item_cols from pg_attribute
  where attrelid = 'public.order_items'::regclass and attnum > 0 and not attisdropped and attname not in ('id', 'created_at');

  for o in select * from jsonb_array_elements(p_orders) loop
    if jsonb_typeof(o -> 'items') <> 'array' or jsonb_array_length(o -> 'items') = 0 then
      raise exception 'An order has no items.';
    end if;
    select string_agg(quote_ident(k), ', ') into ocols from jsonb_object_keys(o -> 'order') k where k = any(order_cols);
    execute format('insert into public.orders (%s) select %s from jsonb_populate_record(null::public.orders, $1) returning id', ocols, ocols)
      into new_id using o -> 'order';

    for item in select * from jsonb_array_elements(o -> 'items') loop
      item := item || jsonb_build_object('order_id', new_id);
      select string_agg(quote_ident(k), ', ') into icols from jsonb_object_keys(item) k where k = any(item_cols);
      execute format('insert into public.order_items (%s) select %s from jsonb_populate_record(null::public.order_items, $1)', icols, icols)
        using item;
    end loop;
    ids := ids || new_id;
  end loop;
  return ids;
end;
$$;
revoke all on function public.place_orders(jsonb) from public, anon;
grant execute on function public.place_orders(jsonb) to authenticated;
