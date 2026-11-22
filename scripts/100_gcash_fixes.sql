-- 100: GCash fixes found in a code review. Run after 99. Safe to run more than once.
--  • A Reference No. typed in (no screenshot) is checked for reuse at once, like one read from a screenshot.
--  • A store paid through its old single QR (no GCash account saved) isn't told "paid into the wrong account".
--  • Import: "not in this history" is decided only after the LAST part of a big file, and never when the
--    file's dates couldn't be read (it marked every waiting order "not found").
--  • Import: money with no order is counted by the references in the upload, so importing the same file
--    again still lists it.

-- ── New orders: a used or missing reference is flagged at once (screenshot or typed) ──
create or replace function public.guard_order_receipt()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  used text;
begin
  if auth.uid() is null or new.buyer_id is distinct from auth.uid() then return new; end if;
  new.match_status := 'unchecked';
  new.match_note := null;
  new.matched_at := null;
  new.receipt_ref := nullif(regexp_replace(coalesce(new.receipt_ref, ''), '\D', '', 'g'), '');
  new.receipt_problems := null;  -- worked out by check_order_receipt() once the order total is final
  if new.receipt_to_number is not null and new.receipt_to_number !~ '^09[0-9]{9}$' then new.receipt_to_number := null; end if;
  new.receipt_to_name := nullif(left(btrim(coalesce(new.receipt_to_name, '')), 80), '');
  if new.gcash_account_id is not null
     and not exists (select 1 from public.store_gcash_accounts where id = new.gcash_account_id and store_id = new.seller_id) then
    new.gcash_account_id := null;
  end if;
  if new.payment_method = 'gcash' then
    if new.receipt_url is not null and new.receipt_ref is null then
      new.match_status := 'mismatch';
      new.match_note := 'The receipt couldn''t be read (no reference no.), so it can''t be checked automatically.';
    elsif new.receipt_ref is not null then
      used := public.gcash_ref_used_by(new.seller_id, new.receipt_ref, new.id);
      if used is not null then
        new.match_status := 'mismatch';
        new.match_note := 'Reference no. ' || new.receipt_ref || ' was already used for order #' || used || '.';
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- ── After the order is saved: what the proof says vs what is due (typed proof too) ──
create or replace function public.check_order_receipt()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  due numeric;
  problems text;
begin
  select * into o from public.orders where id = new.id;
  if not found or o.payment_method <> 'gcash' or (o.receipt_url is null and o.receipt_ref is null) or o.match_status <> 'unchecked' then return null; end if;
  perform set_config('unimerch.gcash_check', 'on', true);  -- this transaction only (see protect_gcash_check)
  due := case when o.payment_plan = 'half' then round(o.total * 0.5, 2) else o.total end;
  problems := public.gcash_receipt_problems(o.receipt_amount, due, o.receipt_to_number, o.receipt_to_name, o.gcash_account_id, o.seller_id);
  if problems is not null then
    update public.orders set receipt_problems = problems, match_status = 'mismatch', match_note = problems where id = o.id;
  end if;
  return null;
end;
$$;

-- ── The proof vs the account: no account saved (paid through the store's old QR) isn't "wrong account" ──
create or replace function public.gcash_receipt_problems(p_amount numeric, p_due numeric, p_to_number text, p_to_name text, p_account uuid, p_store uuid)
returns text language plpgsql security definer set search_path = public stable as $$
declare
  acc record;
  out text[] := '{}';
  f text := 'FM999,999,990.00';
begin
  if p_amount is null then out := out || 'Couldn''t read the amount on the receipt.'::text;
  elsif round(p_amount, 2) <> round(p_due, 2) then
    out := out || ('The receipt shows ₱' || to_char(p_amount, f) || ', but ₱' || to_char(p_due, f) || ' is due.');
  end if;
  if p_account is not null then
    select number, account_name into acc from public.store_gcash_accounts where id = p_account and store_id = p_store;
    if acc.number is null then out := out || 'The GCash account the buyer paid into isn''t this store''s.'::text;
    elsif p_to_number is not null and p_to_number <> acc.number then
      out := out || ('The money was sent to ' || p_to_number || ', not to the store''s GCash ' || acc.number || '.');
    end if;
    if acc.account_name is not null and p_to_name is not null and not public.gcash_name_fits(p_to_name, acc.account_name) then
      out := out || ('The receiver “' || p_to_name || '” doesn''t match the store''s GCash name.');
    end if;
  end if;
  return nullif(array_to_string(out, ' '), '');
end;
$$;
revoke all on function public.gcash_receipt_problems(numeric, numeric, text, text, uuid, uuid) from public, anon, authenticated;

-- ── Import (from scripts/96, with the changes above) ──
drop function if exists public.import_gcash_statement(uuid, date, date, jsonb);
create or replace function public.import_gcash_statement(p_account uuid, p_from date, p_to date, p_rows jsonb, p_final boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  acc public.store_gcash_accounts;
  imp uuid;
  o record;
  p record;
  due numeric;
  why text[];
  paid jsonb := '[]';
  check_list jsonb := '[]';
  unclaimed jsonb := '[]';
  n_paid integer := 0;
  n_check integer := 0;
  n_rows integer;
  dash record;
  who text;
  plan_label text;
  money text;
  claimed uuid;
begin
  -- Two imports of the same account (two staff at once) run one after the other. "no key update", not
  -- "update": new orders that pay into this account (which only reference it) are never held up.
  select * into acc from public.store_gcash_accounts where id = p_account for no key update;
  if not found or not public.store_access(acc.store_id, 'orders') then raise exception 'GCash account not found.'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Nothing to import.'; end if;
  perform set_config('unimerch.gcash_check', 'on', true);  -- this transaction only (see protect_gcash_check)
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Import at most 5,000 payments at a time (choose a shorter date range in GCash).'; end if;

  insert into public.gcash_imports (store_id, account_id, period_from, period_to, credit_rows, imported_by)
  values (acc.store_id, acc.id, p_from, p_to, jsonb_array_length(p_rows), auth.uid())
  returning id into imp;

  -- Rows already imported before (same reference) are kept as they were
  insert into public.gcash_statement_rows (import_id, account_id, ref_no, paid_at, amount, from_number, to_number, description)
  select imp, acc.id, x.ref, (x.at || ':00+08')::timestamptz, round(x.amount, 2), nullif(x."from", ''), nullif(x."to", ''), left(x.description, 300)
  from jsonb_to_recordset(p_rows) as x(ref text, at text, amount numeric, "from" text, "to" text, description text)
  where x.ref ~ '^[0-9]{10,16}$' and x.at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' and x.amount > 0
    -- ONLY money a buyer sent TO this account ("Transfer from 09… to <this number>", a credit).
    -- Anything else (money sent out, remittances, bank / ShopeePay / GSave transfers) is never stored.
    and x."to" = acc.number
    and coalesce(x."from", '') ~ '^09[0-9]{9}$' and x."from" <> acc.number
    and coalesce(x.description, '') ~ '^Transfer from 09[0-9]{9} to 09[0-9]{9}$'
  on conflict (account_id, ref_no) do nothing;

  -- 1. Orders paid by GCash, still waiting for the store
  for o in
    select xo.*, xr.id as row_id, xr.ref_no, xr.paid_at as row_at, xr.amount as row_amount, xr.to_number as row_to,
           coalesce(nullif(btrim(pr.full_name), ''), 'A buyer') as buyer_name
    from public.orders xo
    join public.gcash_statement_rows xr on xr.account_id = acc.id and xr.ref_no = xo.receipt_ref
      and (xr.matched_id is null or (xr.matched_kind = 'order' and xr.matched_id = xo.id and xr.result = 'mismatch'))
    left join public.profiles pr on pr.id = xo.buyer_id
    where xo.seller_id = acc.store_id and xo.payment_method = 'gcash' and xo.status = 'pending' and xo.match_status <> 'matched'
    order by xo.created_at  -- the first order that sent this reference claims it
  loop
    due := case when o.payment_plan = 'half' then round(o.total * 0.5, 2) else o.total end;
    plan_label := case when o.payment_plan = 'half' then '50% down payment' else 'full payment' end;
    why := '{}';
    -- One GCash payment pays ONE order: the row is claimed in one step, so two orders (or an order and
    -- a balance payment) with the same reference can never both be paid from it
    claimed := null;
    update public.gcash_statement_rows set matched_kind = 'order', matched_id = o.id
    where id = o.row_id and (matched_id is null or (matched_kind = 'order' and matched_id = o.id and result = 'mismatch'))
    returning id into claimed;
    if claimed is null then
      why := array['Reference no. ' || o.ref_no || ' was already counted for another payment. One GCash payment can only pay one order.'];
      update public.orders set match_status = 'mismatch', match_note = why[1] where id = o.id and match_status <> 'matched';
      n_check := n_check + 1;
      check_list := check_list || jsonb_build_object('kind', 'order', 'orderId', o.id, 'code', upper(left(o.id::text, 8)), 'buyer', o.buyer_name,
        'ref', o.ref_no, 'amount', o.row_amount, 'reasons', to_jsonb(why));
      continue;
    end if;
    -- Money rule: the amount in the store's own GCash history must equal, to the centavo, what is
    -- due for the plan the buyer chose (full = the order total, 50% = exactly half). What the buyer's
    -- screenshot claims is never used to decide. Short, over, or a total of zero → never marked paid.
    why := why || public.gcash_amount_problems(o.row_amount, due, plan_label);
    why := why || public.gcash_receipt_vs_row(o.receipt_amount, o.receipt_paid_at, o.receipt_to_number, o.receipt_to_name, o.row_amount, o.row_at, acc.number, acc.account_name);

    if cardinality(why) = 0 then
      update public.orders
      set status = case when o.payment_plan = 'half' then 'partially_paid' else 'paid' end,
          amount_paid = due, reference_number = coalesce(nullif(reference_number, ''), o.ref_no),
          match_status = 'matched', match_note = null, matched_at = now(), gcash_account_id = acc.id
      where id = o.id and status = 'pending';
      update public.gcash_statement_rows set matched_kind = 'order', matched_id = o.id, result = 'matched' where id = o.row_id;
      n_paid := n_paid + 1;
      if n_paid <= 300 then
        paid := paid || jsonb_build_object('kind', 'order', 'orderId', o.id, 'code', upper(left(o.id::text, 8)), 'buyer', o.buyer_name, 'amount', due, 'plan', plan_label);
      end if;
    else
      update public.orders set match_status = 'mismatch', match_note = array_to_string(why, ' ') where id = o.id;
      update public.gcash_statement_rows set matched_kind = 'order', matched_id = o.id, result = 'mismatch' where id = o.row_id;
      n_check := n_check + 1;
      check_list := check_list || jsonb_build_object('kind', 'order', 'orderId', o.id, 'code', upper(left(o.id::text, 8)), 'buyer', o.buyer_name,
        'ref', o.ref_no, 'amount', o.row_amount, 'reasons', to_jsonb(why));
    end if;
  end loop;

  -- 2. Balance payments sent from the order page
  for p in
    select xp.*, xo.seller_id, xo.total, xo.amount_paid as order_paid, xr.id as row_id, xr.ref_no, xr.paid_at as row_at, xr.amount as row_amount,
           coalesce(nullif(btrim(pr.full_name), ''), 'A buyer') as buyer_name
    from public.order_payments xp
    join public.orders xo on xo.id = xp.order_id
    join public.gcash_statement_rows xr on xr.account_id = acc.id and xr.ref_no = xp.receipt_ref
      and (xr.matched_id is null or (xr.matched_kind = 'payment' and xr.matched_id = xp.id and xr.result = 'mismatch'))
    left join public.profiles pr on pr.id = xp.buyer_id
    where xo.seller_id = acc.store_id and xp.status = 'pending_review' and xp.match_status <> 'matched'
    order by xp.created_at
  loop
    why := '{}';
    claimed := null;
    update public.gcash_statement_rows set matched_kind = 'payment', matched_id = p.id
    where id = p.row_id and (matched_id is null or (matched_kind = 'payment' and matched_id = p.id and result = 'mismatch'))
    returning id into claimed;
    if claimed is null then
      why := array['Reference no. ' || p.ref_no || ' was already counted for another payment. One GCash payment can only pay one order.'];
      update public.order_payments set match_status = 'mismatch', match_note = why[1] where id = p.id;
      n_check := n_check + 1;
      check_list := check_list || jsonb_build_object('kind', 'payment', 'orderId', p.order_id, 'code', upper(left(p.order_id::text, 8)), 'buyer', p.buyer_name,
        'ref', p.ref_no, 'amount', p.row_amount, 'reasons', to_jsonb(why));
      continue;
    end if;
    -- The balance still owed right now (not only what was owed when it was sent)
    why := why || public.gcash_amount_problems(p.row_amount, least(p.amount, p.total - coalesce(p.order_paid, 0)), 'balance');
    why := why || public.gcash_receipt_vs_row(p.receipt_amount, p.receipt_paid_at, p.receipt_to_number, p.receipt_to_name, p.row_amount, p.row_at, acc.number, acc.account_name);

    if cardinality(why) = 0 then
      perform public.review_balance_payment(p.id, true, null);
      update public.order_payments set match_status = 'matched', match_note = null, matched_at = now(), gcash_account_id = acc.id where id = p.id;
      update public.gcash_statement_rows set matched_kind = 'payment', matched_id = p.id, result = 'matched' where id = p.row_id;
      n_paid := n_paid + 1;
      if n_paid <= 300 then
        paid := paid || jsonb_build_object('kind', 'payment', 'orderId', p.order_id, 'code', upper(left(p.order_id::text, 8)), 'buyer', p.buyer_name, 'amount', p.amount, 'plan', 'balance');
      end if;
    else
      update public.order_payments set match_status = 'mismatch', match_note = array_to_string(why, ' ') where id = p.id;
      update public.gcash_statement_rows set matched_kind = 'payment', matched_id = p.id, result = 'mismatch' where id = p.row_id;
      n_check := n_check + 1;
      check_list := check_list || jsonb_build_object('kind', 'payment', 'orderId', p.order_id, 'code', upper(left(p.order_id::text, 8)), 'buyer', p.buyer_name,
        'ref', p.ref_no, 'amount', p.row_amount, 'reasons', to_jsonb(why));
    end if;
  end loop;

  -- 3. GCash orders paid within this period that aren't in the file (or whose receipt couldn't be read).
  --    Only after the last part of a big file, and only when the file's dates were read: without them
  --    every waiting order of this account would be called "not found".
  if p_final and p_from is not null and p_to is not null then
  for o in
    select xo.*, coalesce(nullif(btrim(pr.full_name), ''), 'A buyer') as buyer_name
    from public.orders xo
    left join public.profiles pr on pr.id = xo.buyer_id
    where xo.seller_id = acc.store_id and xo.payment_method = 'gcash' and xo.status = 'pending' and xo.match_status in ('unchecked', 'mismatch', 'not_found')
      and (xo.gcash_account_id = acc.id or (xo.gcash_account_id is null and (select count(*) from public.store_gcash_accounts where store_id = acc.store_id) = 1))
      and (xo.created_at at time zone 'Asia/Manila')::date between p_from and p_to
      and not exists (select 1 from public.gcash_statement_rows xr where xr.account_id = acc.id and xr.matched_id = xo.id)
  loop
    update public.orders
    set match_status = 'not_found',
        match_note = case when o.receipt_ref is null
          then 'The receipt couldn''t be read, so it can''t be found in the GCash history. Check it by hand.'
          else 'Reference no. ' || o.receipt_ref || ' isn''t in this GCash history (' || coalesce(to_char(p_from, 'Mon DD'), '…') || '–' || coalesce(to_char(p_to, 'Mon DD, YYYY'), '…') || ').' end
    where id = o.id and match_status <> 'mismatch';
    n_check := n_check + 1;
    if n_check <= 500 then
      check_list := check_list || jsonb_build_object('kind', 'order', 'orderId', o.id, 'code', upper(left(o.id::text, 8)), 'buyer', o.buyer_name,
        'ref', o.receipt_ref, 'amount', o.receipt_amount,
        'reasons', to_jsonb(array[coalesce(case when o.match_status = 'mismatch' then o.match_note end,
          case when o.receipt_ref is null then 'The receipt couldn''t be read, so it can''t be found in the GCash history.'
               else 'Reference no. ' || o.receipt_ref || ' isn''t in this GCash history.' end)]));
    end if;
  end loop;
  end if;

  -- 4. Money in the file that belongs to no order (counted by the references in this upload, so rows
  --    saved by an earlier import of the same file still show when no order claims them)
  select count(*) into n_rows from public.gcash_statement_rows
  where account_id = acc.id and matched_id is null
    and ref_no in (select x.ref from jsonb_to_recordset(p_rows) as x(ref text));
  select coalesce(jsonb_agg(jsonb_build_object('ref', ref_no, 'at', to_char(paid_at at time zone 'Asia/Manila', 'YYYY-MM-DD"T"HH24:MI'), 'amount', amount, 'from', from_number, 'description', description) order by paid_at), '[]')
  into unclaimed from (select * from public.gcash_statement_rows
    where account_id = acc.id and matched_id is null
      and ref_no in (select x.ref from jsonb_to_recordset(p_rows) as x(ref text))
    order by paid_at limit 500) u;

  update public.gcash_imports set matched = n_paid, mismatched = n_check, unclaimed = n_rows where id = imp;

  select coalesce(nullif(btrim(full_name), ''), 'Someone') into who from public.profiles where id = auth.uid();
  money := 'GCash import: ' || n_paid || ' paid automatically, ' || n_check || ' to check, ' || n_rows || ' with no order';
  insert into public.activity_log (kind, actor_id, store_id, target_id, summary)
  values ('gcash_import', auth.uid(), acc.store_id, imp, money || ' (GCash ' || acc.number || ', by ' || coalesce(who, 'someone') || ').');
  select * into dash from public.store_dashboard_path(acc.store_id);
  if dash.dashboard_id is not null and n_check > 0 then
    perform public.notify_dashboard(dash.dashboard_id, 'orders', 'order', money,
      n_check || ' GCash payment(s) didn''t match exactly. Open Orders → Import GCash history to see why.', dash.base || '/orders');
  end if;

  return jsonb_build_object('importId', imp, 'creditRows', jsonb_array_length(p_rows), 'paidCount', n_paid, 'checkCount', n_check, 'unclaimedCount', n_rows,
    'paid', paid, 'check', check_list, 'unclaimed', unclaimed);
end;
$$;
revoke all on function public.import_gcash_statement(uuid, date, date, jsonb, boolean) from public, anon;
grant execute on function public.import_gcash_statement(uuid, date, date, jsonb, boolean) to authenticated;

notify pgrst, 'reload schema';
