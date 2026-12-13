# UniMerch — SorSU Campus Marketplace

**UniMerch: A Centralized Merchandise Management System for Sorsogon State University** is the
university's online marketplace. Students, faculty, staff, alumni and guests buy campus goods
(organization shirts, uniforms, ID laces, supplies) from student organizations and the University
Supply Office in one place, under the oversight of the Business Affairs Office (BAO) and the
Verification Admin. It covers the four SorSU campuses: Sorsogon City (Main), Bulan, Castilla and
Magallanes.

Capstone project · BS Information Technology · College of Information and Communications
Technology · Sorsogon State University – Bulan Campus.

---

## What it does

### Buyers

- Browse, search and filter by category, price, campus, college and stock; follow stores
- Cart, checkout with GCash / bank receipt upload or walk-in cash payment
- Pre-orders: pay half or full, pick a claim date when it's ready; ₱10 penalty if unclaimed
  (waived when the shop was closed on that day)
- Interest Checks page: every open interest check in one place, "I'm interested" with a live count, ask the seller
- Sale prices, order tracking, chat with sellers, Chat Support (one ongoing chat, "Which order?", marked solved when done)
- Notified when an Interest Check they liked goes on sale; printable PDF receipt for any order
- Removing a cart item is instant with "Undo"; important actions ask in a centred confirmation
- Identity verification (COR / School ID) that unlocks restricted, role-based items

### Sellers (student organizations)

- Storefront with logo, cover, banners and a pickup location; busy / closed days
- Guided 4-step Add Product with sizes, colors, designs, photos (crop / adjust) and limits per buyer
- Orders, counter payments, inventory with history, Sales & Discounts (targeted sales with limits)
- Sales reports and official-logo royalty remittance to the BAO
- Download sales for any period (quick picks: today, week, month, semester) as Excel or PDF, with design / color / size
- Download the Orders list as a packing / claim sheet; low-stock and sold-out alerts
- Store categories shown to buyers with counts

### Supply Office and its campus branches

- Counter payments with change, inventory, restricted-item registry with ID checks
- Branch supply requests and returns, collaboration stock, special orders, sales reports
- The Supply Office pays no logo royalty; only organizations do

### Business Affairs Office (BAO)

- Product approval queue, product monitor (pull out / restore), seller monitoring
- Download sales of all stores or one store / campus, with royalty, as Excel or PDF
- BI analytics, royalty earnings, remittance review, sales report review, royalty rate setting

### Verification Admin

- Verification queue, duplicate I.D. detection, user management, reported accounts
- Seller organizations, Supply Office branches, dashboard admins, activity logs, photo cleanup
- Edit a dashboard's name, its store name and a branch's campus (fix mistakes)

### Everywhere

- Light and dark mode, installable app (PWA), notification badges, phone push notifications
- Optional email copies of notifications (Resend) and error alerts (Sentry)
- Database-side checks: prices and sale discounts are recomputed by the database on every order

---

## Tech stack

| Part | Used |
| --- | --- |
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, shadcn/ui, Base UI |
| Backend | Next.js Server Actions and Route Handlers, `proxy.ts` |
| Database | Supabase PostgreSQL with Row Level Security, triggers and SQL functions |
| Auth / files | Supabase Auth (email + Google), Supabase Storage, Supabase Realtime |
| Tests | Node test runner (unit), Playwright (click-through), axe-core (accessibility) |
| Hosting | Vercel; GitHub Actions runs the checks on every push |

---

## How to run it

### Requirements

- Node.js 20 or newer, [pnpm](https://pnpm.io/), Git
- A free [Supabase](https://supabase.com/) project

### 1. Get the code

```bash
git clone https://github.com/Kcyren/unimerch.git
cd unimerch
pnpm install
```

### 2. Set up the database

In your Supabase project's **SQL Editor**, run these files **in order** (open, copy all, paste, Run):

1. `scripts/setup/part-01.sql` up to `part-06.sql`: the whole database
2. `scripts/14_appoint_verification_admin.sql`: put your email at the bottom first; it makes you
   the Verification Admin
3. `scripts/check_setup.sql`: every row should say `ok`

Updating an existing database? Run only the numbered scripts that `check_setup.sql` lists as
`MISSING`, oldest first. Back up first (see `docs/OPERATIONS.md`).

### 3. Settings

Copy `.env.example` to `.env.local` and fill it in. Only the first three are required:

| Variable | What it is |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | Same page; keep it secret |
| `NEXT_PUBLIC_SITE_URL` | The site's address, e.g. `http://localhost:3000` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_WEBHOOK_SECRET` | Phone push notifications (optional) |
| `RESEND_API_KEY`, `EMAIL_FROM` | Email copies of notifications (optional) |
| `SENTRY_DSN` | Error alerts (optional) |

Never commit `.env.local`; it's git-ignored.

### 4. Run

```bash
pnpm dev        # http://localhost:3000
pnpm build      # production build
pnpm start      # run the production build
```

---

## Testing

```bash
pnpm lint                  # code style
npx tsc --noEmit -p .      # type check
pnpm test                  # unit tests (prices, sales, dates)
pnpm test:e2e              # click-through + accessibility tests, desktop and phone
```

The click-through tests place real orders, so they use a **separate test Supabase project**. Setting
it up takes about 10 minutes: see [docs/TESTING.md](docs/TESTING.md).

---

## Deploying

1. Import the repository into [Vercel](https://vercel.com/) and add the variables above.
2. In Supabase → Authentication → URL Configuration, add the site URL and `/auth/callback`.
3. Phone push, email and backups: [docs/OPERATIONS.md](docs/OPERATIONS.md).

---

## Folder guide

```text
app/            Pages and server actions
  marketplace/    Buyer pages        seller/         Organization dashboard + storefronts
  supply-office/  Supply Office      supply-branch/  Supply Office branches
  bao/            BAO                admin/          Verification Admin
components/     Interface pieces
lib/            Shared logic (sales, prices, dates, Supabase clients)
scripts/        Database scripts (numbered); setup/ holds the full setup in 6 parts
tests/          Unit tests; tests/e2e/ holds the click-through tests
docs/           TESTING.md, OPERATIONS.md
```

---

## The team

| Member | Role |
| --- | --- |
| Loren G. Monzales | Project Leader |
| Ralph James G. Gasid | System Analyst |
| Kris Angela E. Bon | Software Engineer |
| Cyrene Jane C. Teodocio | Technical Writer and Quality Assurance |

College of Information and Communications Technology, Sorsogon State University – Bulan Campus.
