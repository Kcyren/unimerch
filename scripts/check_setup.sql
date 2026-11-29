-- ============================================================
-- UniMerch — Which setup scripts has this database run?  (READ-ONLY: changes nothing)
-- Paste in the Supabase SQL Editor and click Run. Every row marked "MISSING" names the
-- script to run next (in number order). Scripts 6, 14, 16 and 20 are one-off data fixes and
-- aren't listed.
-- ============================================================

with checks(script, what, applied) as (values
  ('1_tables.sql',                   'orders / order_items / products tables',
     to_regclass('public.orders') is not null and to_regclass('public.products') is not null),
  ('2_storage.sql',                  'product-images + order-receipts buckets',
     (select count(*) = 2 from storage.buckets where id in ('product-images', 'order-receipts'))),
  ('3_columns.sql',                  'orders.amount_paid',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'amount_paid')),
  ('4_verification_admin.sql',       'verification_requests table',
     to_regclass('public.verification_requests') is not null),
  ('5_seller_ecosystem.sql',         'products.has_logo',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'products' and column_name = 'has_logo')),
  ('8_verification_storage.sql',     'verification-docs bucket',
     exists (select 1 from storage.buckets where id = 'verification-docs')),
  ('9_admin_modules.sql',            'guard_profile_insert()',
     to_regprocedure('public.guard_profile_insert()') is not null),
  ('10_dashboards.sql',              'dashboards / dashboard_members tables',
     to_regclass('public.dashboards') is not null and to_regclass('public.dashboard_members') is not null),
  ('11_storefront.sql',              'seller_profiles.theme',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'seller_profiles' and column_name = 'theme')),
  ('12_profile_rules.sql',           'profiles.course',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'course')),
  ('13_orders_pickup.sql',           'orders.pickup_location',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'pickup_location')),
  ('15_bao_bi.sql',                  'order_items.royalty_amount + sales_reports',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'order_items' and column_name = 'royalty_amount')
     and to_regclass('public.sales_reports') is not null),
  ('17_notifications.sql',           'notifications table',
     to_regclass('public.notifications') is not null),
  ('18_store_violations.sql',        'store_violations table',
     to_regclass('public.store_violations') is not null),
  ('19_cashier_branches.sql',        'dashboards.scope',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'dashboards' and column_name = 'scope')),
  ('21_delete_user.sql',             'no person-reference blocks deleting a user',
     not exists (select 1 from pg_constraint where contype = 'f' and confdeltype = 'a'
                 and confrelid in ('auth.users'::regclass, 'public.profiles'::regclass)
                 and conrelid::regclass::text <> 'public.profiles')),
  ('22_preorder_pickup.sql',         'seller_profiles.claim_window_days',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'seller_profiles' and column_name = 'claim_window_days')),
  ('23_order_chat.sql',              'order_messages table',
     to_regclass('public.order_messages') is not null),
  ('24_product_chat.sql',            'conversations table + chat-images bucket',
     to_regclass('public.conversations') is not null and exists (select 1 from storage.buckets where id = 'chat-images')),
  ('25_phone_verification.sql',      'profiles.contact_verified',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'contact_verified')),
  ('26_reviews_banners_cart.sql',    'product_reviews / store_banners / user_carts',
     to_regclass('public.product_reviews') is not null and to_regclass('public.store_banners') is not null and to_regclass('public.user_carts') is not null),
  ('27_variant_prices_payment_modes.sql', 'products.variant_prices + payment_modes',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'products' and column_name = 'variant_prices')
     and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'products' and column_name = 'payment_modes')),
  ('28_product_variants.sql',       'product_variants table + order_items.variant_id',
     to_regclass('public.product_variants') is not null
     and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'order_items' and column_name = 'variant_id')),
  ('29_preorder_id_penalties.sql',  'buyer_penalties table + orders.pickup_date + preorder-ids bucket',
     to_regclass('public.buyer_penalties') is not null
     and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'pickup_date')
     and exists (select 1 from storage.buckets where id = 'preorder-ids')),
  ('30_guest_restriction.sql',      'restricted products can allow guests',
     coalesce(pg_get_functiondef(to_regprocedure('public.viewer_role_allowed(text[])')) like '%guest%', false)),
  ('44_organization_royalty.sql',   'seller_royalty_classifications table (organization royalty)',
     to_regclass('public.seller_royalty_classifications') is not null),
  ('45_product_availability_interest.sql', 'product_interests table (Interest Check)',
     to_regclass('public.product_interests') is not null),
  ('46_store_collections.sql',      'store_collections table (storefront categories)',
     to_regclass('public.store_collections') is not null),
  ('47_product_change_requests.sql', 'product_change_requests table (live product edits/deletes)',
     to_regclass('public.product_change_requests') is not null),
  ('48_preorder_reminders_limits.sql', 'products.preorder_limit',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'products' and column_name = 'preorder_limit')),
  ('49_verification_fix_items.sql', 'verification_requests.fix_items',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'verification_requests' and column_name = 'fix_items')),
  ('50_saved_id_and_id_fixes.sql',  'profiles.saved_id_path + reject_preorder_id()',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'saved_id_path')
     and to_regprocedure('public.reject_preorder_id(uuid, text)') is not null),
  ('51_banner_image_position.sql',  'store_banners.image_position',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'store_banners' and column_name = 'image_position')),
  ('52_busy_times_notify.sql',      'seller_busy_dates.start_time + busy notifications',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'seller_busy_dates' and column_name = 'start_time')
     and to_regprocedure('public.notify_busy_period()') is not null),
  ('53_store_sales.sql',            'store_sales tables + order_items.sale_id',
     to_regclass('public.store_sales') is not null and to_regclass('public.store_sale_products') is not null
     and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'order_items' and column_name = 'sale_id')),
  ('54_sale_follower_alerts.sql',   'notify_sale_followers() + Sale alerts setting',
     to_regprocedure('public.notify_sale_followers()') is not null
     and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'notification_preferences' and column_name = 'promotions')),
  ('55_max_per_buyer.sql',          'products.max_per_buyer + per-buyer check',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'products' and column_name = 'max_per_buyer')
     and to_regprocedure('public.check_max_per_buyer()') is not null),
  ('56_more_nav_badges.sql',        'menu numbers for Support Chat, products to fix, out of stock',
     coalesce(pg_get_functiondef(to_regprocedure('public.nav_badges(uuid)')) like '%''support''%', false)),
  ('57_order_price_guard.sql',      'the database checks every order price',
     to_regprocedure('public.check_order_item_price()') is not null and to_regprocedure('public.guard_new_order()') is not null),
  ('58_results_unread_cleanup_push.sql', 'sale results, BAO Messages unread, photo cleanup, phone push',
     to_regprocedure('public.sale_results(uuid)') is not null and to_regclass('public.push_subscriptions') is not null
     and to_regprocedure('public.unused_storage_files(interval)') is not null),
  ('59_remove_cashier_leftovers.sql', 'no dashboards, stores or accounts still named "Cashier"',
     not exists (select 1 from public.dashboards where module = 'cashier' and name ~* '^(university )?cashier')
     and not exists (select 1 from public.seller_profiles sp join public.dashboards d on d.store_id = sp.id and d.module = 'cashier'
                     where sp.org_name ~* '^(university )?cashier' or sp.category = 'University Cashier')
     and not exists (select 1 from public.profiles where role = 'cashier')),
  ('60_fix_product_delete_notice.sql', 'deleting products works (BAO notice fixed)',
     coalesce(pg_get_functiondef(to_regprocedure('public.notify_product_deletion()')) like '%v_store%', false)),
  ('61_interest_counts.sql',        'buyers see how many are interested in an Interest Check',
     to_regprocedure('public.interest_counts(uuid[])') is not null),
  ('62_support_order_interest_alerts.sql', 'support chats can name an order – interested buyers hear when it goes on sale',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'support_threads' and column_name = 'order_id')
     and to_regprocedure('public.notify_interest_now_open()') is not null),
  ('63_low_stock_alerts.sql',       'stores are told when stock runs low – Inventory number counts low stock',
     to_regprocedure('public.notify_low_stock()') is not null),
  ('64_office_names.sql',           'Business Affairs Office / Sorsogon State University – campus names',
     not exists (select 1 from public.dashboards where (module = 'bao' and lower(btrim(name)) = 'bao') or (module = 'supply_office' and lower(btrim(name)) = 'supply office'))),
  ('65_admin_reads_profiles.sql',   'the Verification Admin sees every account (new sign-ups too)',
     exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'profiles' and policyname = 'verification admin reads profiles')),
  ('66_balance_payments.sql',       'buyers can pay the rest of a part-paid order online',
     to_regclass('public.order_payments') is not null and to_regprocedure('public.review_balance_payment(uuid,boolean,text)') is not null),
  ('67_order_id_requests.sql',      'shops can ask for an I.D. on any order (not only pre-orders)',
     coalesce(pg_get_functiondef(to_regprocedure('public.reject_preorder_id(uuid,text)')) not like '%not o.is_preorder%', false)),
  ('68_interest_checks_skip_review.sql', 'interest checks go live without BAO review',
     to_regprocedure('public.guard_product_self_approval()') is not null),
  ('69_transfer_main_admin.sql',    '"Make Main Admin" hands over in one step',
     to_regprocedure('public.transfer_main_admin(uuid,uuid,text[])') is not null),
  ('70_document_requests.sql',     'shops can ask any buyer for an I.D., COR or both',
     to_regprocedure('public.request_buyer_documents(uuid,text,text)') is not null),
  ('71_store_logins.sql',         'store logins (Supply Office, branches, organizations) are tagged and never buy',
     exists (select 1 from auth.users where raw_app_meta_data ->> 'store_login' = 'true')),
  ('72_buyer_access.sql',         'one "Buyer account: Yes / No" setting per person on a dashboard',
     to_regclass('public.buyer_access') is not null and to_regprocedure('public.decide_buyer_access_request(uuid,boolean)') is not null),
  ('73_admin_document_requests.sql', 'the Verification Admin can ask a verified person for a newer I.D. / COR',
     to_regclass('public.verification_doc_requests') is not null and to_regprocedure('public.answer_doc_request()') is not null),
  ('74_pickup_qr.sql',            'buyers choose the pick-up day for every order and get a pick-up QR',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'pickup_token')
     and to_regprocedure('public.set_pickup_day(uuid,date)') is not null),
  ('75_pickup_reschedule.sql',    'buyers who can''t come ask for a new pick-up day – the shop approves',
     to_regclass('public.pickup_reschedules') is not null and to_regprocedure('public.decide_reschedule(uuid,boolean,text)') is not null),
  ('76_pickup_proxy.sql',         'pasalo: a verified student or a guest picks up for the buyer with a PIN',
     to_regclass('public.pickup_proxy_pins') is not null and to_regprocedure('public.claim_by_proxy(uuid,text,boolean)') is not null),
  ('77_preorder_batches.sql',     'pre-order stock arrives in batches: first come, first served, "take now or wait" for partial orders',
     to_regclass('public.preorder_offers') is not null and to_regprocedure('public.release_preorder_batch(uuid,jsonb,boolean,text)') is not null),
  ('78_pasalo_pin_view.sql',      'the buyer can see their pasalo PIN again',
     to_regprocedure('public.my_pickup_proxy_pin(uuid)') is not null),
  ('79_pickup_tools.sql',         'day-before pick-up reminders, orders by product, messages to buyers, pick-up report, I.D. photo clean-up',
     to_regprocedure('public.pickup_report(uuid,date,date)') is not null and to_regclass('public.product_announcements') is not null),
  ('80_pickup_sessions.sql',      'pick-up sessions with a time, place and seats (the first N in line are marked ready)',
     to_regclass('public.pickup_sessions') is not null and to_regprocedure('public.mark_orders_ready(uuid,jsonb)') is not null),
  ('81_refunds_deals.sql',        'full or partial refunds out of sales, buyer refund requests, royalty credits, Interest Check estimates',
     to_regclass('public.order_refunds') is not null and to_regclass('public.royalty_credits') is not null
     and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'products' and column_name = 'est_price_min')),
  ('82_reviews_refund_rules.sql', 'review photos and store replies – rating an order closes refund requests',
     to_regprocedure('public.reply_to_review(uuid,text)') is not null and exists (select 1 from storage.buckets where id = 'review-images')),
  ('83_moderation_reminders_report.sql', 'review reports (admin hides), rating reminders, BAO refund report, return condition',
     to_regclass('public.review_reports') is not null and to_regprocedure('public.notify_rating_reminders()') is not null
     and to_regprocedure('public.bao_refund_summary(date,date)') is not null),
  ('84_buyer_store_tools.sql', 'size guides, back-in-stock alerts, saved items, low-stock level, activity log, scorecard, demo reset',
     to_regclass('public.saved_products') is not null and to_regclass('public.activity_log') is not null
     and to_regprocedure('public.bao_store_scorecard(integer)') is not null),
  ('85_checkout_rush.sql', 'many buyers checking out the same item at once: no jams, never sells more than is in stock',
     to_regprocedure('public.lock_product_for_checkout()') is not null),
  ('86_one_step_checkout.sql', 'checkout saves every order and item together, or nothing',
     to_regprocedure('public.place_orders(jsonb)') is not null),
  ('87_upload_policies.sql', 'signed-in users may upload product photos and payment receipts',
     exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'authenticated can upload product images')
     and exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'authenticated can upload receipts')),
  ('88_review_only_royalty.sql', 'BAO reviews only campus organization products with the logo (royalty) – the rest go live directly',
     to_regprocedure('public.product_needs_bao_review(boolean,boolean,uuid)') is not null),
  ('89_refund_after_pickup.sql', 'refunds only after pick-up: buyer requests and store refunds need a completed order',
     to_regprocedure('public.refund_only_after_pickup()') is not null),
  ('90_disposal_monitoring.sql', 'Supply Office Disposal Monitoring: damaged items kept track of until disposed',
     to_regclass('public.disposal_records') is not null),
  ('91_org_products_reviewed.sql', 'every campus organization product waits for BAO (Supply Office posts directly)',
     coalesce(pg_get_functiondef(to_regprocedure('public.product_needs_bao_review(boolean,boolean,uuid)')) not like '%p_has_logo, false)%', false)),
  ('92_special_sizes.sql', 'buyers ask for a special size on pre-orders (private sizes) and supply requests are Stock or Special Size',
     to_regclass('public.special_size_requests') is not null and to_regprocedure('public.decide_special_size(uuid,boolean,numeric,text)') is not null),
  ('93_fast_stock_updates.sql', 'checkout stays fast in a rush (stock changes skip the BAO review look-ups)',
     coalesce(pg_get_functiondef(to_regprocedure('public.guard_live_product_edit()')) like '%Nothing BAO reviews changed%', false)),
  ('94_faster_checkout.sql', 'one-step checkout reads its column lists once (faster under load)',
     coalesce(pg_get_functiondef(to_regprocedure('public.place_orders(jsonb)')) like '%pg_attribute%', false)),
  ('95_extra_categories.sql', 'a product can also show in up to 3 other categories (Also show in)',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'products' and column_name = 'extra_categories')),
  ('96_gcash_auto_match.sql', 'GCash payments checked against the store''s GCash history (up to 3 accounts, one payment pays one order)',
     to_regclass('public.store_gcash_accounts') is not null and to_regclass('public.gcash_account_holds') is not null
     and to_regprocedure('public.gcash_receipt_vs_row(numeric,timestamp with time zone,text,text,numeric,timestamp with time zone,text,text)') is not null
     -- The import function: scripts/96's 4-input version, or the 5-input one from 100 / 101 (which removes the old one)
     and coalesce(pg_get_functiondef(coalesce(to_regprocedure('public.import_gcash_statement(uuid,date,date,jsonb,boolean)'), to_regprocedure('public.import_gcash_statement(uuid,date,date,jsonb)'))) like '%One GCash payment can only pay one order%public.orders xo%', false)),
  ('97_pickup_schedule.sql', 'pick-up schedule: a weekly pattern, each date with its own hours and limit, buyers already booked kept',
     to_regclass('public.pickup_weekly_pattern') is not null and to_regprocedure('public.pickup_day_load(uuid,date,date)') is not null
     and to_regprocedure('public.update_pickup_session(uuid,time without time zone,time without time zone,text,integer)') is not null),
  ('98_missing_profiles.sql', 'every account has a profile row (else verifying fails with verification_requests_user_id_fkey)',
     exists (select 1 from pg_trigger where tgname = 'on_auth_user_created' and tgrelid = 'auth.users'::regclass)
     and not exists (select 1 from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id))),
  ('99_gcash_optional_fields.sql', 'GCash: only the Reference No. and amount are needed; date and time, number and name checked only when shown',
     coalesce(pg_get_functiondef(to_regprocedure('public.gcash_receipt_vs_row(numeric,timestamp with time zone,text,text,numeric,timestamp with time zone,text,text)')) like '%p_paid_at is not null and%', false)),
  ('100_gcash_fixes.sql', 'GCash: typed references checked for reuse; big files imported in parts safely; no "not found" without the file''s dates',
     to_regprocedure('public.import_gcash_statement(uuid,date,date,jsonb,boolean)') is not null),
  ('101_gcash_bank_payments.sql', 'GCash: payments from banks / e-wallets (InstaPay) matched by amount, time, bank and account ending; remittances shown to confirm',
     exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'receipt_bank')
     and coalesce(pg_get_functiondef(to_regprocedure('public.import_gcash_statement(uuid,date,date,jsonb,boolean)')) like '%1b. Orders paid from a bank%', false)),
  ('102_gcash_import_notice.sql', 'GCash: after every import the store is told how many were paid in full, down payments, to check and with no order',
     coalesce(pg_get_functiondef(to_regprocedure('public.import_gcash_statement(uuid,date,date,jsonb,boolean)')) like '%the person who imported%', false)),
  ('103_supply_no_bao.sql', 'Supply Office (main and branches): deletes its own products, BAO can''t pull them out and isn''t notified',
     to_regprocedure('public.guard_supply_product_status()') is not null
     and coalesce(pg_get_functiondef(to_regprocedure('public.delete_store_product(uuid,uuid)')) like '%store_royalty_eligible%', false)),
  ('104_product_orders_tools.sql', 'Orders by product: message one group of buyers, the line per size, the buyer list',
     to_regprocedure('public.message_product_buyers(uuid,text,text)') is not null
     and to_regprocedure('public.product_order_sizes(uuid)') is not null and to_regprocedure('public.product_buyer_list(uuid)') is not null),
  ('105_pasalo_friend.sql', 'Pasalo: confirm the student before the request, the PIN for the friend, and pick-up notices for the friend',
     to_regprocedure('public.pasalo_student_preview(text)') is not null and to_regprocedure('public.tell_pasalo_pickup_change()') is not null)
)
select script,
       case when applied then 'ok' else 'MISSING' end as status,
       what as checks_for
from checks
order by applied, nullif(regexp_replace(script, '\D.*$', ''), '')::int;
