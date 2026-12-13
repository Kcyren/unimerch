"use server"

import { createClient as createServiceClient } from "@supabase/supabase-js"
import { attempt } from "@/lib/action-result"
import { assertDashboard } from "@/lib/dashboards"
import type { ModuleKey } from "@/lib/modules"

const STORE_MODULES: ModuleKey[] = ["seller", "cashier", "supply_office"]

/** "Juan D." — the same short name buyers see on the product page. */
function shortName(full: string | null) {
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "Buyer"
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0]}.`
}

/**
 * Reviewers' short names for this store's reviews (Reviews page). Only reviews of this store's
 * products are looked up; names come back shortened, as on the product page.
 */
async function getReviewerNamesImpl(module: ModuleKey, reviewIds: string[]): Promise<Record<string, string>> {
  if (!STORE_MODULES.includes(module) || reviewIds.length === 0) return {}
  const { supabase, storeId } = await assertDashboard(module, "products")
  const { data: rows } = await supabase.from("product_reviews").select("id, buyer_id").eq("seller_id", storeId ?? "").in("id", reviewIds.slice(0, 500))
  const list = (rows ?? []) as { id: string; buyer_id: string }[]
  if (list.length === 0) return {}
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Missing service role configuration.")
  const service = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data: people } = await service.from("profiles").select("id, full_name").in("id", [...new Set(list.map((r) => r.buyer_id))])
  const nameOf = new Map(((people ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, shortName(p.full_name)]))
  return Object.fromEntries(list.map((r) => [r.id, nameOf.get(r.buyer_id) ?? "Buyer"]))
}

export async function getReviewerNames(...args: Parameters<typeof getReviewerNamesImpl>) {
  return await attempt(() => getReviewerNamesImpl(...args))
}
