"use server"

import { createClient as createServiceClient } from "@supabase/supabase-js"
import { attempt } from "@/lib/action-result"
import { assertDashboard } from "@/lib/dashboards"
import { AFFILIATION_LABELS, CAMPUS_LABELS } from "@/lib/roles"
import { collegeLabel, programLabel } from "@/lib/campus-catalog"
import { firstFilled } from "@/lib/first-filled"
import { lookUp } from "@/lib/look-up"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Nullable } from "@/lib/types"

/** The text without spaces around it, or null when there is none */
const textOf = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)

export type SupportUser = {
  id: string
  name: string
  email: string | null
  avatarUrl: string | null
  affiliation: string | null
  campus: string | null
  course: string | null
  contact: string | null
  verification: string
  verified: boolean
  accountStatus: string | null
  joinedAt: string | null
  /** The login exists but has no profile row (e.g. created before profiles were set up) */
  profileMissing: boolean
  /** Why some details couldn't be read, shown to the admin instead of failing silently */
  lookupError: string | null
}

const PROFILE_FIELDS = "id, full_name, avatar_url, affiliation, campus, course, department, contact, verification_status, is_identity_verified, account_status, created_at"

/**
 * Who opened a support request: the Verification Admin sees the account's name, login email,
 * affiliation, verification and account status, so they know who they're helping.
 */
/** Server-key client: other people's profiles are private under RLS. Only used after the admin check. */
function serviceClient() {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  return url && key ? createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }) : null
}

async function loadSupportProfile({ admin, problems, userId, supabase }: { admin: Nullable<SupabaseClient>; problems: string[]; userId: string; supabase: SupabaseClient }) {
  if (!admin) problems.push("The server key (SUPABASE_SERVICE_ROLE_KEY) isn't set, so the email can't be shown.")

  // Profile: server key first, then the admin's own access
  let p: Record<string, unknown> | null = null
  if (admin) {
    const { data, error } = await admin.from("profiles").select(PROFILE_FIELDS).eq("id", userId).maybeSingle()
    if (error) problems.push(`Profile lookup with the server key failed: ${error.message}`)
    p = data
  }
  if (!p) {
    const { data } = await supabase.from("profiles").select(PROFILE_FIELDS).eq("id", userId).maybeSingle()
    p = data
  }

  // Login email and sign-up name
  let email: string | null = null
  let metaName: string | null = null
  if (admin) {
    const { data, error } = await admin.auth.admin.getUserById(userId)
    if (error) problems.push(`Email lookup failed: ${error.message}. Check that SUPABASE_SERVICE_ROLE_KEY belongs to this Supabase project.`)
    email = data.user?.email ?? null
    const meta = (data.user?.user_metadata ?? {}) as Record<string, unknown>
    metaName = textOf(meta.full_name) ?? textOf(meta.name)
  }
  return { p, email, metaName }
}

function affiliationLabel(p: Record<string, unknown> | null) {
  return p?.affiliation ? lookUp(AFFILIATION_LABELS, String(p.affiliation)) ?? String(p.affiliation) : null
}

async function supportUserImpl(userId: string): Promise<SupportUser> {
  const { supabase } = await assertDashboard("verification")
  const admin = serviceClient()
  const problems: string[] = []
  let { p, email, metaName } = await loadSupportProfile({ admin, problems, userId, supabase })
  return {
    profileMissing: !p,
    lookupError: problems.length ? problems.join(" ") : null,
    id: userId,
    name: firstFilled((p?.full_name as string | null)?.trim(), metaName, email, "Unnamed user"),
    email,
    avatarUrl: (p?.avatar_url as string | null) ?? null,
    affiliation: affiliationLabel(p),
    campus: p?.campus ? lookUp(CAMPUS_LABELS, String(p.campus)) ?? String(p.campus) : null,
    course: firstFilled(programLabel(p?.course as string | null, { short: true }), collegeLabel(p?.department as string | null, { short: true }), null),
    contact: (p?.contact as string | null) ?? null,
    verification: (p?.verification_status as string | null) ?? "unverified",
    verified: !!p?.is_identity_verified,
    accountStatus: (p?.account_status as string | null) ?? null,
    joinedAt: (p?.created_at as string | null) ?? null,
  }
}

/** Names for the admin's list of support requests */
async function supportNamesImpl(userIds: string[]): Promise<Record<string, string>> {
  const { supabase } = await assertDashboard("verification")
  const ids = [...new Set(userIds)].slice(0, 200)
  if (ids.length === 0) return {}
  const { data } = await (serviceClient() ?? supabase).from("profiles").select("id, full_name").in("id", ids)
  return Object.fromEntries((data ?? []).map((p) => [p.id as string, ((p.full_name as string | null) ?? "").trim() || "Unnamed user"]))
}

export async function getSupportNames(...args: Parameters<typeof supportNamesImpl>) {
  return await attempt(() => supportNamesImpl(...args))
}

export async function getSupportUser(...args: Parameters<typeof supportUserImpl>) {
  return await attempt(() => supportUserImpl(...args))
}

export type SupportOrder = { id: string; status: string; total: number; createdAt: string; store: string | null; items: string[] }

/** The order a support chat is about, for the admin's side panel */
async function supportOrderImpl(orderId: string): Promise<SupportOrder | null> {
  const { supabase } = await assertDashboard("verification")
  const db = serviceClient() ?? supabase
  const { data: o, error } = await db.from("orders").select("id, status, total, created_at, seller_id, order_items(product_name, variant, quantity, seller_id)").eq("id", orderId).maybeSingle()
  if (error) throw new Error(`Could not load the order: ${error.message}`)
  if (!o) return null
  const items = o.order_items as { product_name: string; variant: string | null; quantity: number; seller_id: string }[]
  const storeId = (o.seller_id as string | null) ?? items.at(0)?.seller_id ?? null
  const { data: store } = storeId ? await db.from("seller_profiles").select("org_name").eq("id", storeId).maybeSingle() : { data: null }
  return {
    id: o.id as string, status: o.status as string, total: Number(o.total), createdAt: o.created_at as string,
    store: (store?.org_name as string | undefined) ?? null,
    items: items.map((i) => `${i.quantity}× ${i.product_name}${i.variant ? ` (${i.variant})` : ""}`),
  }
}

export async function getSupportOrder(...args: Parameters<typeof supportOrderImpl>) {
  return await attempt(() => supportOrderImpl(...args))
}
