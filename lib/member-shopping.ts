/**
 * Who may shop on the marketplace. Every person has their own buyer account; a dashboard role is
 * their job, kept apart from it. So plain accounts shop, and so do members of STORE dashboards
 * (organization seller, Supply Office, branch): verified students / faculty / staff with their
 * verified access, everyone else with the same rules as any guest. They switch between "My account"
 * (shopping) and their dashboard. Verification Admin and BAO accounts oversee the stores and stay
 * dashboard-only.
 *
 * No imports: the proxy (lib/supabase/proxy.ts) uses this too.
 */
export const SHOPPING_MODULES = ["seller", "supply_office", "cashier"]

type Profile = { is_identity_verified?: boolean | null; affiliation?: string | null } | null | undefined

export function canShopAsMember(_profile: Profile, memberModules: string[]): boolean {
  if (memberModules.length === 0) return true
  return memberModules.every((m) => SHOPPING_MODULES.includes(m))
}

/** Kept for the dashboard hint; store members can always shop now, so there's nothing to unlock */
export function couldShopOnceVerified(_profile: Profile, _memberModules: string[]): boolean {
  return false
}
