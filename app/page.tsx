import { redirect } from "next/navigation"
import { getCurrentUser } from "@/lib/auth"
import { getMyMemberships } from "@/lib/dashboards"
import { dashboardHref, primaryDashboard } from "@/lib/modules"
import { canShopAsMember, isPersonalAccount } from "@/lib/member-shopping"

/**
 * Landing after sign-in. A person's own account comes first: Google sign-ins and Gmail accounts
 * that can shop open their buyer account (the marketplace), even when they also work on a store
 * dashboard ("My work" in the menu). Store logins, which can never shop, and the Verification
 * Admin / BAO open their dashboard; everyone else lands on the marketplace.
 */
export default async function Page() {
  const user = await getCurrentUser()
  if (!user) redirect("/auth/login")

  const memberships = await getMyMemberships(user.id).catch(() => [])
  const first = primaryDashboard(memberships)
  if (!first) redirect("/marketplace")

  // Their own Google / Gmail account (never a store login) opens as a buyer first
  const ownAccountFirst = isPersonalAccount(user) && canShopAsMember(null, memberships.map((m) => m.module), user)
  redirect(ownAccountFirst ? "/marketplace" : dashboardHref(first))
}
