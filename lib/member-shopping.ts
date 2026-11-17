/**
 * Who may shop on the marketplace.
 *
 *  • Store logins can never buy: the accounts the admin creates to run the Supply Office, a branch or
 *    an organization / seller (tagged `store_login` when created, scripts/71 for older ones).
 *  • The Verification Admin and BAO oversee the stores and don't buy either.
 *  • People added as members of a store dashboard keep their own buyer account when they are a
 *    verified student / faculty / staff member, or it's their own Google / Gmail account. They
 *    switch between "My buyer account" and "My work".
 *  • Everyone else (no dashboard) shops.
 *
 * No imports: the proxy (lib/supabase/proxy.ts) uses this too.
 */
export const SHOPPING_MODULES = ["seller", "supply_office", "cashier"]
const UNIVERSITY_MEMBERS = ["student", "faculty", "staff"]

type Profile = { is_identity_verified?: boolean | null; affiliation?: string | null } | null | undefined
/** The signed-in account: its email and the app metadata only the server can set */
export type ShopAccount = { email?: string | null; app_metadata?: Record<string, unknown> | null } | null | undefined

/** A login the admin made to run a store (it can never shop) */
export function isStoreLogin(account: ShopAccount): boolean {
  return account?.app_metadata?.store_login === true
}

/** The person's own account: signed in with Google, or a Gmail address */
export function isPersonalAccount(account: ShopAccount): boolean {
  const providers = Array.isArray(account?.app_metadata?.providers) ? (account!.app_metadata!.providers as unknown[]) : []
  return account?.app_metadata?.provider === "google" || providers.includes("google") || /@gmail\.com$/i.test(account?.email ?? "")
}

const verifiedMember = (profile: Profile) => !!profile?.is_identity_verified && UNIVERSITY_MEMBERS.includes(profile?.affiliation ?? "")

export function canShopAsMember(profile: Profile, memberModules: string[], account?: ShopAccount): boolean {
  if (isStoreLogin(account)) return false
  if (memberModules.length === 0) return true
  if (!memberModules.every((m) => SHOPPING_MODULES.includes(m))) return false
  return verifiedMember(profile) || isPersonalAccount(account)
}

/** A store member who could shop once verified as a student / faculty / staff member (not a store login) */
export function couldShopOnceVerified(profile: Profile, memberModules: string[], account?: ShopAccount): boolean {
  return memberModules.length > 0 && memberModules.every((m) => SHOPPING_MODULES.includes(m))
    && !isStoreLogin(account) && !verifiedMember(profile) && !isPersonalAccount(account)
    && UNIVERSITY_MEMBERS.includes(profile?.affiliation ?? "")
}
