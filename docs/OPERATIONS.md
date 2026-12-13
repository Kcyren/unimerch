# Running UniMerch: backups, database scripts, phone notifications, email, error alerts

## Database scripts

- **A brand-new database:** paste `scripts/setup_all.sql` into the Supabase SQL Editor and run it,
  then `scripts/14_appoint_verification_admin.sql` with the admin's email.
- **The existing database:** run only the numbered scripts it's missing, in number order.
  `scripts/check_setup.sql` lists them. It's read-only and safe to run any time.
- **Before running new scripts on the real database, make a backup (below).**

## Backups

**Supabase dashboard.** *Database → Backups*.

- Paid plans keep daily backups you can restore from.
- On the free plan, make your own copy with the next option before big changes.

**Your own copy (any plan).** Install the Supabase CLI once (`npm i -g supabase`), then:

```text
supabase login
supabase link --project-ref <your-project-ref>
supabase db dump -f backups/unimerch-YYYY-MM-DD.sql
supabase db dump --data-only -f backups/unimerch-data-YYYY-MM-DD.sql
```

The project ref is in the dashboard address: `supabase.com/dashboard/project/<ref>`. Keep the files
somewhere safe outside the project folder: they contain personal data.

**Photos and files** (Storage) aren't in the database dump. Download important buckets from
*Storage* in the dashboard if needed.

## Phone notifications (push)

New orders, messages and order updates arrive on phones even when UniMerch is closed. Each person
turns it on per device: **Settings → Notifications → Phone notifications** (buyers) or **My Account →
Notifications** (dashboards).

1. The keys are already in `.env.local`: `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
   `VAPID_SUBJECT`, `PUSH_WEBHOOK_SECRET`. Copy them to the hosting settings when you deploy.
   Change `VAPID_SUBJECT` to a real contact address.
2. Run `scripts/58_results_unread_cleanup_push.sql`.
3. Tell the database where the app is, once the app is online with a public address (the database
   can't reach `localhost`):

   ```sql
   insert into public.app_settings (key, value) values
     ('push_url', 'https://<your-site>/api/push'),
     ('push_secret', '<the PUSH_WEBHOOK_SECRET value from .env.local>')
   on conflict (key) do update set value = excluded.value;
   ```

4. On a phone, open the live site, add it to the home screen, open it from there, and turn on
   *Phone notifications*.

Push works only on the live site or the installed app. The background helper isn't started by
`pnpm dev`.

## Email (Resend)

UniMerch emails a copy of important account changes ("You're now the Main Admin of …", "You were
added to …"). Supabase's built-in email only reaches your own team, so use Resend (free tier):

1. Sign up at [resend.com](https://resend.com) and verify a domain you own. Without a domain, you can
   only send to your own address.
2. Create an API key and add these to `.env.local` (and the hosting settings):

   ```text
   RESEND_API_KEY=re_...
   EMAIL_FROM=UniMerch <noreply@your-domain>
   NEXT_PUBLIC_SITE_URL=https://<your-site>
   ```

3. So **password reset and sign-up emails** also reach any Gmail, open Supabase **Authentication →
   Emails → SMTP settings → Enable custom SMTP** and enter Resend's SMTP details:
   - Host `smtp.resend.com`, port `465`
   - User `resend`, password: your API key
   - Sender: the same address as `EMAIL_FROM`

Until the key is set, nothing changes: in-app notifications work as before.

## Error alerts (Sentry)

When something breaks for a user, the error and where it happened go to Sentry, so you get an
email or alert instead of a screenshot.

1. Sign up at [sentry.io](https://sentry.io) (free tier) and create a project: platform **Next.js**.
2. Copy its **DSN** and add it to `.env.local` (and the hosting settings):
   `SENTRY_DSN=https://...@....ingest.sentry.io/...`
3. Restart the app.

Server errors are reported automatically (`instrumentation.ts`). Errors in the browser show a friendly
"Something went wrong · Try again" page and are reported too. Until the DSN is set, nothing is sent.

## Unused photos

The Verification Admin's **Main Admin** sees **Unused photos** on the Admin dashboard.

- **Check** lists product and banner photos nothing uses any more that are older than 7 days. These
  are removed, replaced or cropped photos, and uploads from forms that were never saved.
- **Delete** removes them after you confirm. The list is checked again just before deleting.
- I.D.s, receipts, verification documents, chat photos and supply-request files are never touched.
- Needs `scripts/58`. Each cleanup is recorded in Activity Logs.
