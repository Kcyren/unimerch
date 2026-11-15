import { cache } from "react"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import type { UserRole } from "@/lib/roles"
import type { Profile } from "@/lib/profile"
import { profileFromUser } from "@/lib/profile"

export type { Profile } from "@/lib/profile"

export type SessionUser = {
  id: string
  email: string
  profile: Profile
}

/** What pages need to know about the signed-in person (read from their verified sign-in token). */
export type CurrentUser = {
  id: string
  email: string | null
  user_metadata: Record<string, unknown>
  app_metadata: Record<string, unknown>
}

/**
 * The signed-in user, or null. Read from the session token, whose signature is verified without a
 * round trip to the Auth server (the proxy has already refreshed an expired token). Cached for the
 * request, so the layout, page and server components share one lookup. Server actions that change
 * data still ask the Auth server (see assertDashboard in lib/dashboards.ts).
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createClient()
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (!claims?.sub) return null
  return {
    id: claims.sub,
    email: typeof claims.email === "string" ? claims.email : null,
    user_metadata: (claims.user_metadata ?? {}) as Record<string, unknown>,
    app_metadata: (claims.app_metadata ?? {}) as Record<string, unknown>,
  }
})

type ProfileRow = {
  full_name: string | null
  role: string | null
  affiliation: string | null
  verification_status: string | null
  is_identity_verified: boolean | null
  campus: string | null
  account_status: string | null
  department: string | null
  course: string | null
  avatar_url?: string | null
}

/** The user's profiles row (one query per request, shared by every caller). */
export const getProfileRow = cache(async (userId: string): Promise<ProfileRow | null> => {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("profiles")
    .select("full_name, role, affiliation, verification_status, is_identity_verified, campus, account_status, department, course, avatar_url")
    .eq("id", userId)
    .maybeSingle()
  return error ? null : (data as ProfileRow | null)
})

function toProfile(data: ProfileRow): Profile {
  return {
    full_name: data.full_name ?? null,
    role: (typeof data.role === "string" && ["buyer", "seller", "bao", "supply_office", "cashier", "admin"].includes(data.role) ? data.role : "buyer") as UserRole,
    affiliation: (typeof data.affiliation === "string" && ["student", "faculty", "staff", "alumni", "external"].includes(data.affiliation) ? data.affiliation : "external") as Profile["affiliation"],
    verification_status: (typeof data.verification_status === "string" && ["unverified", "pending", "approved", "rejected"].includes(data.verification_status) ? data.verification_status : "unverified") as Profile["verification_status"],
    is_identity_verified: Boolean(data.is_identity_verified),
    campus: (data.campus ?? null) as Profile["campus"],
  } satisfies Profile
}

/**
 * Fetch the signed-in user + profile, redirecting to login if unauthenticated.
 * Management pages use requireDashboard() (lib/dashboards.ts) instead — access comes from
 * dashboard membership, not from a role on the user.
 */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser()
  if (!user) redirect("/auth/login")

  const row = await getProfileRow(user.id)
  if (row?.account_status === "banned") redirect("/auth/restricted")
  const profile = row ? toProfile(row) : profileFromUser(user)

  // Self-heal accounts whose profiles row never got synced (e.g. seeded/demo users) so
  // downstream lookups — including the seller storefront — see consistent data.
  if (!row) {
    const supabase = await createClient()
    await supabase.from("profiles").upsert({
      id: user.id,
      full_name: profile.full_name,
      role: "buyer",
      affiliation: profile.affiliation,
      verification_status: profile.verification_status,
      is_identity_verified: profile.is_identity_verified,
      campus: profile.campus,
    }, { onConflict: "id" }).then(() => {}, () => {})
  }

  return { id: user.id, email: user.email ?? "", profile }
}
