/**
 * Who may shop on the marketplace.
 *
 *  • Store logins can never buy: the accounts the admin creates to run the Supply Office, a branch or
 *    an organization / seller (tagged `store_login` when created, scripts/71 for older ones).
 *  • Everyone else on a dashboard has one "Buyer account: Yes / No" setting (public.buyer_access,
 *    scripts/72). It's chosen the first time they're added to any dashboard and only the
 *    Verification Admin changes it, so stores never disagree. Yes = they also shop and switch between
 *    "My buyer account" and "My work"; No = work only.
 *  • Before scripts/72 (no setting yet): store members shop when they're a verified student /
 *    faculty / staff member or it's their own Google / Gmail account; BAO members only with their own
 *    Google / Gmail account; the Verification Admin doesn't.
 *  • Everyone else (no dashboard) shops.
 *
 * No imports: the proxy (lib/supabase/proxy.ts) uses this too.
 */
export const SHOPPING_MODULES = ["seller", "supply_office", "cashier"]
/** Dashboards whose members may still shop with their own Google / Gmail account */
const PERSONAL_SHOPPING_MODULES = [...SHOPPING_MODULES, "bao"]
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

/**
 * `buyerAccess` is the person's "Buyer account" setting (public.buyer_access.allowed): true / false
 * when it's set, null / undefined when it isn't (before scripts/72, or someone never added anywhere).
 */
export function canShopAsMember(profile: Profile, memberModules: string[], account?: ShopAccount, buyerAccess?: boolean | null): boolean {
  if (isStoreLogin(account)) return false
  if (memberModules.length === 0) return true
  if (typeof buyerAccess === "boolean") return buyerAccess
  if (memberModules.every((m) => SHOPPING_MODULES.includes(m))) return verifiedMember(profile) || isPersonalAccount(account)
  // BAO: only the person's own account
  return memberModules.every((m) => PERSONAL_SHOPPING_MODULES.includes(m)) && isPersonalAccount(account)
}

/** A store member who could shop once verified as a student / faculty / staff member (not a store login) */
export function couldShopOnceVerified(profile: Profile, memberModules: string[], account?: ShopAccount, buyerAccess?: boolean | null): boolean {
  if (typeof buyerAccess === "boolean") return false // the setting decides; nothing to verify for
  return memberModules.length > 0 && memberModules.every((m) => SHOPPING_MODULES.includes(m))
    && !isStoreLogin(account) && !verifiedMember(profile) && !isPersonalAccount(account)
    && UNIVERSITY_MEMBERS.includes(profile?.affiliation ?? "")
}
