-- 101: buyers can pay from a bank or e-wallet into the store's GCash (InstaPay). Run after 100. Safe to re-run.
-- GCash's history writes these as "Received GCash from MariBank with account ending in 7852 and invno:…" with
-- GCash's OWN reference (the bank's reference on the buyer's receipt isn't there). So a bank payment is matched
-- by: the exact amount due, the same bank, a time within 2 minutes, and the same account ending (or the bank's
-- reference inside GCash's "invno") — and only when exactly ONE unclaimed transfer fits. One transfer pays one
-- order. Anything less sure goes to the store to check, with the likely transfer named.

-- What the buyer's bank receipt says (read at checkout)
alter table public.orders add column if not exists receipt_bank text;
alter table public.orders add column if not exists receipt_from_last4 text;
-- What GCash's history says about a bank transfer
alter table public.gcash_statement_rows add column if not exists bank_name text;
alter table public.gcash_statement_rows add column if not exists from_last4 text;
alter table public.gcash_statement_rows add column if not exists invno text;
create index if not exists gcash_statement_rows_bank_idx on public.gcash_statement_rows (account_id, amount, paid_at) where bank_name is not null and matched_id is null;

-- New orders: keep the bank fields tidy (a buyer can't put anything else there)
create or replace function public.tidy_order_bank_receipt()
returns trigger language plpgsql set search_path = public as $$
begin
  new.receipt_bank := nullif(left(btrim(coalesce(new.receipt_bank, '')), 60), '');
  if new.receipt_from_last4 is not null and new.receipt_from_last4 !~ '^[0-9]{3,6}$' then new.receipt_from_last4 := null; end if;
  if new.payment_method is distinct from 'gcash' then new.receipt_bank := null; new.receipt_from_last4 := null; end if;
  return new;
end;
$$;
drop trigger if exists tidy_order_bank_receipt on public.orders;
create trigger tidy_order_bank_receipt before insert on public.orders
  for each row execute procedure public.tidy_order_bank_receipt();

-- ── Import (from scripts/100, with bank transfers) ──
-- The old 4-input version (scripts/96) must not stay next to this one: calls would be ambiguous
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
  cand record;
  n_cand integer;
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
  insert into public.gcash_statement_rows (import_id, account_id, ref_no, paid_at, amount, from_number, to_number, description, bank_name, from_last4, invno)
  select imp, acc.id, x.ref, (x.at || ':00+08')::timestamptz, round(x.amount, 2), nullif(x."from", ''), nullif(x."to", ''), left(x.description, 300),
         case when x.bank is not null then left(btrim(x.bank), 60) end, case when x.last4 ~ '^[0-9]{3,6}$' then x.last4 end, left(nullif(btrim(coalesce(x.invno, '')), ''), 80)
  from jsonb_to_recordset(p_rows) as x(ref text, at text, amount numeric, "from" text, "to" text, description text, bank text, last4 text, invno text)
  where x.ref ~ '^[0-9]{10,16}$' and x.at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' and x.amount > 0
    and (
      -- Money a buyer sent TO this account from GCash ("Transfer from 09… to <this number>", a credit)
      (x."to" = acc.number
        and coalesce(x."from", '') ~ '^09[0-9]{9}$' and x."from" <> acc.number
        and coalesce(x.description, '') ~ '^Transfer from 09[0-9]{9} to 09[0-9]{9}$')
      -- …or from a bank / e-wallet by InstaPay ("Received GCash from MariBank with account ending in 7852…")
      or (x.bank is not null and coalesce(x.description, '') ~* '^Received GCash from .+ with account ending in [0-9]{3,6}')
      -- …or a remittance (Western Union, Wise, Palawan…): GCash names no sender, so it is never paid automatically,
      -- only shown to the store as the likely payment
      or (x.bank = 'Remittance' and coalesce(x.description, '') ~* '^Received Remittance')
    )
    -- Anything else (money sent out, remittances, GSave, cash-in…) is never stored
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

  -- 1b. Orders paid from a bank or e-wallet into GCash (InstaPay). GCash gives the transfer its own
  --     reference, so the bank's reference on the buyer's receipt isn't in the history. An order is paid when
  --     exactly ONE unclaimed bank transfer in this history has: the exact amount due, the same bank, a time
  --     within 2 minutes of the receipt's, and the same account ending (or the bank's reference inside
  --     GCash's "invno"). Anything less sure is left for the store, with the likely transfer named.
  for o in
    select xo.*, coalesce(nullif(btrim(pr.full_name), ''), 'A buyer') as buyer_name
    from public.orders xo
    left join public.profiles pr on pr.id = xo.buyer_id
    where xo.seller_id = acc.store_id and xo.payment_method = 'gcash' and xo.status = 'pending' and xo.match_status <> 'matched'
      and xo.receipt_bank is not null
      and (xo.gcash_account_id = acc.id or (xo.gcash_account_id is null and (select count(*) from public.store_gcash_accounts where store_id = acc.store_id) = 1))
    order by xo.created_at
  loop
    due := case when o.payment_plan = 'half' then round(o.total * 0.5, 2) else o.total end;
    plan_label := case when o.payment_plan = 'half' then '50% down payment' else 'full payment' end;
    select count(*) into n_cand from public.gcash_statement_rows r
    where r.account_id = acc.id and r.matched_id is null and r.bank_name is not null
      and round(r.amount, 2) = round(due, 2)
      and lower(regexp_replace(r.bank_name, '[^a-zA-Z0-9]', '', 'g')) = lower(regexp_replace(o.receipt_bank, '[^a-zA-Z0-9]', '', 'g'))
      and o.receipt_paid_at is not null and abs(extract(epoch from (r.paid_at - o.receipt_paid_at))) <= 120
      and ((o.receipt_from_last4 is not null and r.from_last4 = o.receipt_from_last4)
        or (o.receipt_ref is not null and r.invno is not null and position(o.receipt_ref in r.invno) > 0));
    if n_cand = 1 then
      select r.* into cand from public.gcash_statement_rows r
      where r.account_id = acc.id and r.matched_id is null and r.bank_name is not null
        and round(r.amount, 2) = round(due, 2)
        and lower(regexp_replace(r.bank_name, '[^a-zA-Z0-9]', '', 'g')) = lower(regexp_replace(o.receipt_bank, '[^a-zA-Z0-9]', '', 'g'))
        and o.receipt_paid_at is not null and abs(extract(epoch from (r.paid_at - o.receipt_paid_at))) <= 120
        and ((o.receipt_from_last4 is not null and r.from_last4 = o.receipt_from_last4)
          or (o.receipt_ref is not null and r.invno is not null and position(o.receipt_ref in r.invno) > 0))
      limit 1;
      -- Claimed in one step: one transfer pays one order
      claimed := null;
      update public.gcash_statement_rows set matched_kind = 'order', matched_id = o.id, result = 'matched'
      where id = cand.id and matched_id is null returning id into claimed;
      if claimed is not null then
        update public.orders
        set status = case when o.payment_plan = 'half' then 'partially_paid' else 'paid' end,
            amount_paid = due, reference_number = coalesce(nullif(reference_number, ''), cand.ref_no),
            match_status = 'matched', match_note = null, matched_at = now(), gcash_account_id = acc.id
        where id = o.id and status = 'pending';
        n_paid := n_paid + 1;
        if n_paid <= 300 then
          paid := paid || jsonb_build_object('kind', 'order', 'orderId', o.id, 'code', upper(left(o.id::text, 8)), 'buyer', o.buyer_name, 'amount', due, 'plan', plan_label);
        end if;
        continue;
      end if;
    end if;
    -- Not sure enough: tell the store what was (or wasn't) found
    select r.* into cand from public.gcash_statement_rows r
    where r.account_id = acc.id and r.matched_id is null and r.bank_name is not null and round(r.amount, 2) = round(due, 2)
      and o.receipt_paid_at is not null and abs(extract(epoch from (r.paid_at - o.receipt_paid_at))) <= 600
    order by abs(extract(epoch from (r.paid_at - o.receipt_paid_at))) limit 1;
    if n_cand > 1 or cand.id is not null then
      why := array[case when n_cand > 1
        then n_cand || ' bank transfers of ₱' || to_char(due, 'FM999,999,990.00') || ' fit this receipt. Check which one is this order.'
        else 'Probably GCash ref ' || cand.ref_no || ' (₱' || to_char(cand.amount, 'FM999,999,990.00') || ' from ' || cand.bank_name
          || coalesce(' ending ' || cand.from_last4, '') || ', ' || to_char(cand.paid_at at time zone 'Asia/Manila', 'Mon DD HH12:MI AM')
          || '), but the bank, account or time on the receipt doesn''t match exactly. Check it.' end];
      update public.orders set match_status = 'mismatch', match_note = why[1] where id = o.id and match_status <> 'matched';
      n_check := n_check + 1;
      if n_check <= 500 then
        check_list := check_list || jsonb_build_object('kind', 'order', 'orderId', o.id, 'code', upper(left(o.id::text, 8)), 'buyer', o.buyer_name,
          'ref', o.receipt_ref, 'amount', o.receipt_amount, 'reasons', to_jsonb(why));
      end if;
    end if;
    cand := null;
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
          when o.receipt_bank is not null
          then 'No bank transfer from ' || o.receipt_bank || ' for this amount is in this GCash history (' || coalesce(to_char(p_from, 'Mon DD'), '…') || '–' || coalesce(to_char(p_to, 'Mon DD, YYYY'), '…') || ').'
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
