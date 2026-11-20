-- ============================================================
-- UniMerch — checkout in one step
-- Run in Supabase SQL Editor AFTER 85_checkout_rush.sql. Paste the WHOLE file. Safe to re-run.
--
-- Before: checkout saved each store's order, then its items, as separate requests. If an item was
-- refused (sold out, over a limit) the empty order had to be removed afterwards, and with items
-- from two stores the first store's order could already be saved when the second one failed.
-- Now place_orders() saves every order and every item in ONE transaction: all of it, or nothing.
--
-- It runs as the buyer (security invoker), so the same row-level security and the same checks as
-- before apply: prices, stock (scripts/85), sale limits, pre-order limits, max per buyer…
-- ============================================================

create or replace function public.place_orders(p_orders jsonb)
returns uuid[]
language plpgsql security invoker set search_path = public as $$
declare
  o jsonb;
  item jsonb;
  ocols text;
  icols text;
  new_id uuid;
  ids uuid[] := '{}';
begin
  if auth.uid() is null then raise exception 'Sign in to place an order.'; end if;
  if jsonb_typeof(p_orders) <> 'array' or jsonb_array_length(p_orders) = 0 then raise exception 'Your cart is empty.'; end if;
  if jsonb_array_length(p_orders) > 20 then raise exception 'Too many stores in one checkout.'; end if;

  for o in select * from jsonb_array_elements(p_orders) loop
    if jsonb_typeof(o -> 'items') <> 'array' or jsonb_array_length(o -> 'items') = 0 then
      raise exception 'An order has no items.';
    end if;
    -- Only real columns of orders, named exactly (quote_ident), are written
    select string_agg(quote_ident(k), ', ') into ocols
    from jsonb_object_keys(o -> 'order') k
    where k in (select column_name from information_schema.columns where table_schema = 'public' and table_name = 'orders')
      and k not in ('id', 'created_at', 'updated_at');
    execute format('insert into public.orders (%s) select %s from jsonb_populate_record(null::public.orders, $1) returning id', ocols, ocols)
      into new_id using o -> 'order';

    for item in select * from jsonb_array_elements(o -> 'items') loop
      item := item || jsonb_build_object('order_id', new_id);
      select string_agg(quote_ident(k), ', ') into icols
      from jsonb_object_keys(item) k
      where k in (select column_name from information_schema.columns where table_schema = 'public' and table_name = 'order_items')
        and k not in ('id', 'created_at');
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
