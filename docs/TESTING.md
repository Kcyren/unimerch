# Click-through tests

`pnpm test` runs the fast unit tests (prices, sales rules, dates).
`pnpm test:e2e` opens a real browser and clicks through UniMerch like a person would: a buyer checks
out, a seller adds a product in the 4 steps, a sale shows to buyers, dashboards load.

The click-through tests place real orders, so they use a **separate test database**, never the real one.

## One-time setup (about 15 minutes)

1. **Make a test Supabase project.** At [supabase.com](https://supabase.com), click *New project*
   (free), and name it e.g. `unimerch-test`.
2. **Build its database.** In that project's *SQL Editor*, paste the whole `scripts/setup_all.sql`
   and click **Run**. Then run `scripts/check_setup.sql`: every row should say `ok`.
   This also proves `setup_all.sql` builds a complete database from scratch.
3. **Create the test logins.** In *Authentication → Users → Add user*, create three users with
   "Auto confirm" on. For example:
   - `test-buyer@example.com`
   - `test-seller@example.com`
   - `test-admin@example.com`
4. **Give them their roles.** In the SQL Editor:
   - Run `scripts/14_appoint_verification_admin.sql` with the admin's email.
   - Mark the buyer as a verified student:
     ```sql
     update public.profiles set full_name = 'Test Buyer Student', contact = '09170000000', affiliation = 'student',
       is_identity_verified = true, verification_status = 'approved', campus = 'bulan'
     where id = (select id from auth.users where email = 'test-buyer@example.com');
     ```
   - Run the app against the test project once (step 5), sign in as the admin, and create the
     seller in **Seller management → Create seller** with the seller's email as Main Admin.
   - As the seller, add a product: *Available*, ₱100, 500 in stock, no sizes.
   - As the admin, approve it in BAO (or appoint yourself to BAO), so the product is live.
   - Copy that product's id from its address (`/marketplace/product/<id>`).
5. **Create `.env.test`** in the project folder. It's git-ignored like `.env.local`.
   ```
   # The TEST Supabase project (Settings → API)
   NEXT_PUBLIC_SUPABASE_URL=https://<test-project>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<test anon key>
   SUPABASE_SERVICE_ROLE_KEY=<test service role key>

   TEST_BUYER_EMAIL=test-buyer@example.com
   TEST_BUYER_PASSWORD=...
   TEST_SELLER_EMAIL=test-seller@example.com
   TEST_SELLER_PASSWORD=...
   TEST_ADMIN_EMAIL=test-admin@example.com
   TEST_ADMIN_PASSWORD=...
   TEST_PRODUCT_ID=<the live test product id>
   ```
6. **Get the test browser** (once): `pnpm exec playwright install chromium`

## Running

```
pnpm test:e2e
```

This builds a copy of the app with the **test** settings, starts it on port 3100 (next to your own
`pnpm dev` on 3000), and runs every test on a desktop and a phone screen. When something fails,
`pnpm exec playwright show-report` shows a screenshot and a step-by-step trace.

- Without `.env.test`, every test that needs a login skips itself with a note. Nothing breaks.
- To test against an app that's already running: `TEST_BASE_URL=http://localhost:3000 pnpm test:e2e`
  (only do this with a dev server that points at the **test** database).
