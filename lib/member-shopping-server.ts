import { cache } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { createClient } from "@/lib/supabase/server"
import { firstFilled } from "@/lib/first-filled"

/**
 * The person's "Buyer account" setting (scripts/72): true / false when it's set, null when it isn't
 * (or scripts/72 hasn't been run yet, so the older rule in lib/member-shopping.ts applies).
 */
export async function getBuyerAccess(supabase: SupabaseClient, userId: string): Promise<boolean | null> {
  const { data, error } = await supabase.from("buyer_access").select("allowed").eq("user_id", userId).maybeSingle()
  if (error) return null
  return typeof data?.allowed === "boolean" ? data.allowed : null
}

/** Settings of several people (for member lists). Missing = not set. */
export async function buyerAccessById(supabase: SupabaseClient, userIds: string[]): Promise<Map<string, boolean>> {
  if (userIds.length === 0) return new Map()
  const { data, error } = await supabase.from("buyer_access").select("user_id, allowed").in("user_id", userIds)
  if (error) return new Map()
  return new Map((data as { user_id: string; allowed: boolean }[]).map((r) => [r.user_id, r.allowed]))
}

/**
 * Records the "Buyer account" choice made while adding someone to a dashboard. Only the first choice
 * counts. Returns a note for the person adding them when an earlier setting was kept, else null.
 */
export async function recordFirstBuyerAccess(supabase: SupabaseClient, userId: string, wanted: boolean | null, name?: string | null): Promise<string | null> {
  if (wanted === null) return null
  const { data, error } = await supabase.rpc("set_first_buyer_access", { p_user: userId, p_allowed: wanted })
  if (error) {
    // Before scripts/72 the setting doesn't exist yet: the older rule applies, nothing to record
    if (error.code === "PGRST202" || /set_first_buyer_access/.test(error.message)) return null
    throw new Error(error.message)
  }
  if (typeof data === "boolean" && data !== wanted) {
    return `${firstFilled(name, "This person")} already has Buyer account: ${data ? "Yes" : "No"} from before, so that was kept. Only the Verification Admin can change it.`
  }
  return null
}

/** The checkbox from BuyerAccessChoice; null when the form didn't show it (nothing to record) */
export const buyerAccessWanted = (formData: FormData): boolean | null =>
  formData.get("buyer_access_shown") === "1" ? formData.get("buyer_access") === "yes" : null

/** The signed-in person's setting, loaded once per request */
export const getMyBuyerAccess = cache(async (userId: string) => getBuyerAccess(await createClient(), userId))
