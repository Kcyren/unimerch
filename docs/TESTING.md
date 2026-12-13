# Click-through tests

`pnpm test` runs the fast unit tests (prices, sales rules, dates).
`pnpm test:e2e` opens a real browser and clicks through UniMerch like a person would: a buyer checks
out, a seller adds a product in the 4 steps, a sale shows to buyers, dashboards load.

The click-through tests place real orders, so they use a **separate test database**, never the real one.

## One-time setup (about 10 minutes)

1. **Make a test Supabase project.** At [supabase.com](https://supabase.com), click *New project*
   (free), and name it `unimerch-test`. It can be under a separate Supabase account.
2. **Build its database.** In that project's *SQL Editor*, run the files in `scripts/setup/` **in
   order**: `part-01.sql`, then `part-02.sql`, up to `part-06.sql`.
   - For each one: open it in VS Code, Ctrl+A, Ctrl+C, paste into a new SQL Editor tab, then **Run**.
   - Each should end with "Success". If one shows an error, stop and send the message.
   - They're `setup_all.sql` split into small pieces: one ~450 KB paste is too big for the editor.
3. **Add the test accounts and data.** Still in the test project's SQL Editor, paste the whole
   `scripts/test_seed.sql` and click **Run**.
   - It creates the 7 test logins below with their dashboards, plus one live product.
   - It prints the lines for step 4.
   - It refuses to run on a database that has real orders, so it can't touch the real one.

   | Login | Name | Role |
   | --- | --- | --- |
   | <test-admin@example.com> | Ana Liza Bautista | Verification Admin |
   | <test-bao@example.com> | Ramon Jose Villanueva | BAO |
   | <test-supply@example.com> | Carmen Rosa Aquino | Main Supply Office |
   | <test-branch@example.com> | Pedro Luis Garcia | Supply Office Branch — Bulan |
   | <test-seller@example.com> | Juan Miguel Reyes | Org seller: CICT Student Council (Test) |
   | <test-buyer@example.com> | Maria Clara Santos | Verified student buyer |
   | <test-guest@example.com> | Rosa Mae Fernandez | Guest buyer (not verified) |

   Every password is `UniTest#2026`. You can also sign in with these yourself to try each dashboard
   on the test project.
4. **Create `.env.test`** in the project folder. It's git-ignored like `.env.local`.

   ```text
   # The TEST Supabase project (Settings → API)
   NEXT_PUBLIC_SUPABASE_URL=https://<test-project>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<test anon key>
   SUPABASE_SERVICE_ROLE_KEY=<test service role key>

   # Paste the lines test_seed.sql printed:
   TEST_BUYER_EMAIL=test-buyer@example.com
   ...
   TEST_PRODUCT_ID=...
   ```

5. **Get the test browser** (once): `pnpm exec playwright install chromium`

Then run `scripts/check_setup.sql` in the test project: every row should say `ok`.

## Running

```text
pnpm test:e2e
```

This builds a copy of the app with the **test** settings, starts it on port 3100 (next to your own
`pnpm dev` on 3000), and runs every test on a desktop and a phone screen. When something fails,
`pnpm exec playwright show-report` shows a screenshot and a step-by-step trace.

- Without `.env.test`, every test that needs a login skips itself with a note. Nothing breaks.
- Running `test_seed.sql` again tops up the test product's stock. Accounts are kept.
- To test against an app that's already running: `TEST_BASE_URL=http://localhost:3000 pnpm test:e2e`
  (only with a dev server that points at the **test** database).

## Automatic checks on GitHub

Every push to GitHub runs `.github/workflows/ci.yml`. A red ✗ on a commit means something broke; GitHub
emails you, and the **Actions** tab shows what.

- **Always:** typecheck, lint, unit tests and a build.
- **Click-through tests too**, once you add the test database's details to the repository:
  1. **Settings → Secrets and variables → Actions → New repository secret**, one each:
     - `TEST_SUPABASE_URL`, `TEST_SUPABASE_ANON_KEY`, `TEST_SUPABASE_SERVICE_ROLE_KEY`: the TEST
       project's values
     - `TEST_PASSWORD`: `UniTest#2026`
     - `TEST_PRODUCT_ID`: the same id as in `.env.test`
  2. On the **Variables** tab of the same page, add `RUN_E2E` = `true`.

These are the test project's keys, never the real project's.
