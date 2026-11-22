-- 99: GCash receipts — only the Reference No. and the amount are needed.
-- Buyers send different screenshots: the "Send Money" receipt (masked name, +63 number, date),
-- GCash "Transaction Details" (Transfer from … to …, no name), a bank app's receipt when paying
-- into GCash from another bank, or no screenshot at all (they type the Reference No. and amount).
-- Before this, a date and time, number or name that wasn't on the screenshot kept the order unpaid.
-- Now they're compared ONLY when the screenshot shows them; a missing one is no longer a problem.
--
-- Unchanged (what actually protects the store): the Reference No. must be in the store's own GCash
-- history, as money TO the store's number; the amount there must be exactly what's due; one GCash
-- payment pays one order; a reference already used is refused; and a date, number or name that IS on
-- the screenshot but differs still keeps the order unpaid. The amount and Reference No. stay required.
-- Run after 96. Safe to run more than once.

create or replace function public.gcash_receipt_vs_row(
  p_amount numeric, p_paid_at timestamptz, p_to_number text, p_to_name text,
  p_row_amount numeric, p_row_at timestamptz, p_acc_number text, p_acc_name text)
returns text[] language plpgsql immutable as $$
declare
  why text[] := '{}';
  f text := 'FM999,999,990.00';
  t text := 'Mon DD, YYYY HH12:MI AM';
begin
  if p_amount is null then
    why := why || 'The amount on the receipt couldn''t be read.'::text;
  elsif round(p_amount, 2) <> round(p_row_amount, 2) then
    why := why || ('The receipt shows ₱' || to_char(p_amount, f) || ', but GCash shows ₱' || to_char(p_row_amount, f) || '.');
  end if;
  -- Optional: only checked when the screenshot shows them
  if p_paid_at is not null and date_trunc('minute', p_paid_at) <> date_trunc('minute', p_row_at) then
    why := why || ('The receipt time (' || to_char(p_paid_at at time zone 'Asia/Manila', t) || ') isn''t the GCash time (' || to_char(p_row_at at time zone 'Asia/Manila', t) || ').');
  end if;
  if p_to_number is not null and p_to_number <> p_acc_number then
    why := why || ('The receipt was sent to ' || p_to_number || ', not ' || p_acc_number || '.');
  end if;
  if p_to_name is not null and p_acc_name is not null and not public.gcash_name_fits(p_to_name, p_acc_name) then
    why := why || ('The receiver on the receipt (' || p_to_name || ') isn''t ' || p_acc_name || '.');
  end if;
  return why;
end;
$$;

create or replace function public.gcash_receipt_problems(p_amount numeric, p_due numeric, p_to_number text, p_to_name text, p_account uuid, p_store uuid)
returns text language plpgsql security definer set search_path = public stable as $$
declare
  acc record;
  out text[] := '{}';
  f text := 'FM999,999,990.00';
begin
  select number, account_name into acc from public.store_gcash_accounts where id = p_account and store_id = p_store;
  if p_amount is null then out := out || 'Couldn''t read the amount on the receipt.'::text;
  elsif round(p_amount, 2) <> round(p_due, 2) then
    out := out || ('The receipt shows ₱' || to_char(p_amount, f) || ', but ₱' || to_char(p_due, f) || ' is due.');
  end if;
  if acc.number is null then out := out || 'The GCash account the buyer paid into isn''t this store''s.'::text;
  elsif p_to_number is not null and p_to_number <> acc.number then
    out := out || ('The money was sent to ' || p_to_number || ', not to the store''s GCash ' || acc.number || '.');
  end if;
  if acc.account_name is not null and p_to_name is not null and not public.gcash_name_fits(p_to_name, acc.account_name) then
    out := out || ('The receiver “' || p_to_name || '” doesn''t match the store''s GCash name.');
  end if;
  return nullif(array_to_string(out, ' '), '');
end;
$$;
revoke all on function public.gcash_receipt_problems(numeric, numeric, text, text, uuid, uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';
