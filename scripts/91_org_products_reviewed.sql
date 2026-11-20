-- ============================================================
-- UniMerch — every campus organization product waits for BAO
-- Run in Supabase SQL Editor AFTER 90_disposal_monitoring.sql. Paste the WHOLE file. Safe to re-run.
--
-- Corrects scripts/88: there, only organization products with the official logo (royalty) waited
-- for BAO, so an organization's product without the logo, or a Supply Office collaboration, went
-- live without review. Now:
--   • a campus organization's product always waits for BAO (with or without the logo), and its
--     reviewed details change through an edit request;
--   • the Supply Office, its branches, and stores the Verification Admin marked "not an
--     organization" post directly;
--   • interest checks still go live without review (they sell nothing).
-- Organization products that went live without review since scripts/88 go back to BAO's queue.
-- ============================================================

-- Same name and arguments as scripts/88, so every check that uses it follows the new rule
create or replace function public.product_needs_bao_review(p_has_logo boolean, p_collab boolean, p_store uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.store_royalty_eligible(p_store);
$$;
grant execute on function public.product_needs_bao_review(boolean, boolean, uuid) to authenticated;

-- Organization products posted from today that went live without BAO: back to the queue.
-- (BAO approves them again; interest checks stay live.)
update public.products set status = 'pending', bao_comment = null
where status = 'approved'
  and badge is distinct from 'Interest Check'
  and created_at >= timestamptz '2026-11-20 00:00:00+08'
  and public.store_royalty_eligible(seller_id);
