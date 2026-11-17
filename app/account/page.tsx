import { redirect } from "next/navigation"
import { getCurrentUser } from "@/lib/auth"
import { getMyMemberships, requireDashboard } from "@/lib/dashboards"
import { INSTANT_EMAIL_MODULES, primaryDashboard } from "@/lib/modules"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { PasswordChange } from "@/components/account/password-change"
import { EmailChange } from "@/components/account/email-change"
import { NameChange } from "@/components/account/name-change"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import Link from "next/link"
import { ThemeSwitch } from "@/components/theme-select"
import { PushToggle } from "@/components/notifications/push-toggle"
import { ActionForm } from "@/components/ui/action-form"
import { BuyerAccessBadge } from "@/components/management/buyer-access"
import { requestBuyerAccessChange } from "@/app/buyer-access-actions"
import { createClient } from "@/lib/supabase/server"
import { getMyBuyerAccess } from "@/lib/member-shopping-server"
import { isStoreLogin } from "@/lib/member-shopping"

/**
 * My Account for dashboard accounts (Verification Admin, BAO, Supply Office, Supply Office Branch, Seller).
 * Most can't open the buyer pages (lib/supabase/proxy.ts), so their password is changed here.
 * Plain buyers — and store members who also shop — have this under Settings in the marketplace too.
 */
export default async function AccountPage() {
  const user = await getCurrentUser()
  if (!user) redirect("/auth/login")

  const memberships = await getMyMemberships(user.id)
  const primary = primaryDashboard(memberships)
  if (!primary) redirect("/marketplace/settings")
  const ctx = await requireDashboard(primary.module)
  const supabase = await createClient()
  const [buyerAccess, { data: pending, error: requestsError }] = await Promise.all([
    getMyBuyerAccess(user.id),
    supabase.from("buyer_access_requests").select("want, created_at").eq("user_id", user.id).eq("status", "pending").maybeSingle(),
  ])
  const storeLogin = isStoreLogin(user)

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="My Account" description="Your sign-in details for the UniMerch dashboards." />
      <div className="mt-6 max-w-2xl space-y-4">
        <Card className="border-primary/10">
          <CardHeader className="pb-2"><CardTitle className="font-serif text-sm">Account</CardTitle></CardHeader>
          <CardContent className="space-y-4 text-sm">
            <NameChange currentName={ctx.fullName ?? ""} />
            {/* Store accounts change their login email instantly; others confirm it from the new address */}
            <EmailChange currentEmail={ctx.email} instant={memberships.some((m) => INSTANT_EMAIL_MODULES.includes(m.module))} />
          </CardContent>
        </Card>
        {!requestsError && (
          <Card className="border-primary/10" id="buyer-account">
            <CardHeader className="pb-2"><CardTitle className="font-serif text-sm">Buyer account</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {storeLogin ? (
                <p className="text-muted-foreground">
                  This login was made to run a store or office, so it can&apos;t shop. Sign in with your own account to buy.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <BuyerAccessBadge allowed={ctx.canShop} />
                    <span className="text-xs text-muted-foreground">
                      {ctx.canShop
                        ? "You can also shop with this account: use \"My buyer account\" in the menu."
                        : "This account is for work only."}
                    </span>
                  </div>
                  {pending ? (
                    <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                      You asked to {pending.want ? "turn on your buyer account" : "make this account work only"}. The Verification Admin will let you know.
                    </p>
                  ) : (
                    <ActionForm action={requestBuyerAccessChange} resetOnSuccess
                      successMessage="Request sent. The Verification Admin will let you know." className="space-y-2">
                      <input type="hidden" name="want" value={ctx.canShop ? "no" : "yes"} />
                      <label className="block text-xs text-muted-foreground" htmlFor="buyer-reason">
                        {ctx.canShop
                          ? "Ask the Verification Admin to make this account work only (optional reason):"
                          : "Ask the Verification Admin to turn on your buyer account (optional reason):"}
                      </label>
                      <input id="buyer-reason" name="reason" maxLength={500}
                        className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm" />
                      <button type="submit" className="h-9 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-muted">
                        {ctx.canShop ? "Ask to make it work only" : "Ask for a buyer account"}
                      </button>
                    </ActionForm>
                  )}
                  {buyerAccess === null && (
                    <p className="text-[11px] text-muted-foreground">Your setting hasn&apos;t been chosen yet; the usual rule applies until it is.</p>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        )}
        <Card className="border-primary/10">
          <CardHeader className="pb-2"><CardTitle className="font-serif text-sm">Appearance</CardTitle></CardHeader>
          <CardContent className="flex items-center justify-between gap-3 text-sm">
            <div><p className="font-medium">Dark mode</p><p className="text-xs text-muted-foreground">Easier on the eyes at night. Saved on this device.</p></div>
            <ThemeSwitch />
          </CardContent>
        </Card>
        <Card className="border-primary/10">
          <CardHeader className="pb-2"><CardTitle className="font-serif text-sm">Notifications</CardTitle></CardHeader>
          <CardContent className="py-0"><PushToggle /></CardContent>
        </Card>
        <Card className="border-primary/10">
          <CardHeader className="pb-2"><CardTitle className="font-serif text-sm">Change Password</CardTitle></CardHeader>
          <CardContent><PasswordChange /></CardContent>
        </Card>
        <p className="text-xs text-muted-foreground">
          <Link href="/terms" className="hover:text-foreground hover:underline">Terms and Conditions</Link>{" · "}
          <Link href="/privacy" className="hover:text-foreground hover:underline">Privacy Policy</Link>
        </p>
      </div>
    </ManagementShell>
  )
}
