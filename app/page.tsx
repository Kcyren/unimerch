import { redirect } from "next/navigation"
import { getCurrentUser } from "@/lib/auth"
import { getMyMemberships } from "@/lib/dashboards"
import { dashboardHref, primaryDashboard } from "@/lib/modules"
import { canShopAsMember, isPersonalAccount } from "@/lib/member-shopping"
import { getMyBuyerAccess } from "@/lib/member-shopping-server"

/**
 * Landing after sign-in. A person's own account comes first: Google sign-ins and Gmail accounts
 * with a buyer account open the marketplace, even when they also work on a dashboard ("My work" in
 * the menu). Store logins, which can never shop, work-only members and other dashboard logins open
 * their dashboard; everyone else lands on the marketplace.
 */
export default async function Page() {
  const user = await getCurrentUser()
  if (!user) redirect("/auth/login")

  const [memberships, buyerAccess] = await Promise.all([
    getMyMemberships(user.id).catch(() => []),
    getMyBuyerAccess(user.id),
  ])
  const first = primaryDashboard(memberships)
  if (!first) redirect("/marketplace")

  // Their own Google / Gmail account (never a store login) opens as a buyer first when it has a
  // buyer account (scripts/72 setting)
  const ownAccountFirst = isPersonalAccount(user) && canShopAsMember(null, memberships.map((m) => m.module), user, buyerAccess)
  redirect(ownAccountFirst ? "/marketplace" : dashboardHref(first))
}
