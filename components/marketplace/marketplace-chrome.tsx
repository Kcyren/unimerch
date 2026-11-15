import { redirect } from "next/navigation"
import { profileFromUser } from "@/lib/profile"
import { MarketplaceHeader } from "@/components/marketplace/marketplace-header"
import { MarketplaceDesktopSidebar } from "@/components/marketplace/marketplace-desktop-sidebar"
import { MarketplaceBottomTabs } from "@/components/marketplace/marketplace-bottom-tabs"
import { CartProvider } from "@/lib/cart-context"
import { LiveAlerts } from "@/components/notifications/live-alerts"
import { getMyMemberships } from "@/lib/dashboards"
import { getCurrentUser, getProfileRow } from "@/lib/auth"
import type { DashboardSummary } from "@/lib/modules"
import { VerificationPrompt } from "@/components/verify/verification-prompt"
import { verificationState, type VerificationState } from "@/lib/verification-state"
import { SalesProvider } from "@/lib/sales-context"
import { loadAllRunningSales } from "@/lib/sales-data"
import { createClient } from "@/lib/supabase/server"
import type { SaleBuyer } from "@/lib/sales"

/**
 * Buyer-facing chrome (header, user sidebar with "My dashboards", bottom tabs, cart).
 * Shared by /marketplace/* and the public seller storefront at /seller/[sellerId].
 */
export async function MarketplaceChrome({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser()

  let dashboards: DashboardSummary[] = []
  let fullName: string | null = null
  let isVerified = false
  let avatarUrl: string | null = null
  let affiliation: string | null = null
  let verification: VerificationState = "verified" // guests: nothing to show
  let saleBuyer: SaleBuyer = null
  // Running store sales (scripts/53), so every price tag can show its discount
  const salesPromise = createClient().then(async (supabase) => {
    // Sale alerts for followers that are due (scripts/54). No scheduler, so signed-in page loads send them; ignored until it runs
    if (user) await supabase.rpc("notify_sale_followers").then(() => {}, () => {})
    return loadAllRunningSales(supabase, { upcomingHours: 24 })
  })

  if (user) {
    const [profile, memberships] = await Promise.all([getProfileRow(user.id), getMyMemberships(user.id)])
    if (profile?.account_status === "banned") redirect("/auth/restricted")

    const resolved = profile ?? profileFromUser(user)
    dashboards = memberships.map(({ id, module, name, storeId, isMain }) => ({ id, module, name, storeId, isMain }))
    fullName = resolved.full_name ?? null
    avatarUrl = profile?.avatar_url ?? null
    isVerified = !!resolved.is_identity_verified
    affiliation = resolved.affiliation ?? null
    verification = verificationState(profile)
    saleBuyer = profile ? { affiliation: profile.affiliation, is_identity_verified: profile.is_identity_verified, campus: profile.campus, department: profile.department } : null
  }
  const sales = await salesPromise

  return (
    <SalesProvider sales={sales} buyer={saleBuyer} live>
    <CartProvider>
      <div className="flex min-h-screen flex-col bg-background">
        <MarketplaceHeader dashboards={dashboards} fullName={fullName} email={user?.email ?? null} avatarUrl={avatarUrl} isVerified={isVerified} affiliation={affiliation} verification={verification} />

      <div className="flex flex-1">
        {/* Desktop left sidebar — user navigation + "My dashboards" */}
        <MarketplaceDesktopSidebar dashboards={dashboards} verification={verification} />

        {/* Main content */}
        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 overflow-x-clip pb-24 focus:outline-none lg:pb-8">
          {children}
        </main>
      </div>

      {/* Mobile bottom tabs */}
      <MarketplaceBottomTabs dashboards={dashboards} />
      {user && <LiveAlerts />}
      {/* Buyers who haven't applied for verification are invited to (store members who shop are already verified) */}
      {user && dashboards.length === 0 && <VerificationPrompt userId={user.id} state={verification} />}
    </div>
    </CartProvider>
    </SalesProvider>
  )
}
