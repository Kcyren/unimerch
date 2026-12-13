"use server"

import { createClient as createServiceClient } from "@supabase/supabase-js"
import { attempt } from "@/lib/action-result"
import { assertDashboard } from "@/lib/dashboards"
import type { ModuleKey } from "@/lib/modules"
import { firstFilled } from "@/lib/first-filled"

const STORE_MODULES: ModuleKey[] = ["seller", "cashier", "supply_office"]

/**
 * Buyers' names and contact numbers for this store's special size requests (scripts/92), so the
 * store knows who asked. Only requests for this store's products are looked up.
 */
async function getSizeRequestBuyersImpl(module: ModuleKey, requestIds: string[]): Promise<Record<string, { name: string; contact: string | null }>> {
  if (!STORE_MODULES.includes(module) || requestIds.length === 0) return {}
  const { supabase, storeId } = await assertDashboard(module, "orders")
  const { data: rows } = await supabase.from("special_size_requests").select("id, buyer_id").eq("store_id", storeId ?? "").in("id", requestIds.slice(0, 500))
  const list = (rows ?? []) as { id: string; buyer_id: string }[]
  if (list.length === 0) return {}
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error("Missing service role configuration.")
  const service = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data: people } = await service.from("profiles").select("id, full_name, contact").in("id", [...new Set(list.map((r) => r.buyer_id))])
  const byId = new Map(((people ?? []) as { id: string; full_name: string | null; contact: string | null }[]).map((p) => [p.id, p]))
  return Object.fromEntries(list.map((r) => {
    const p = byId.get(r.buyer_id)
    return [r.id, { name: firstFilled(p?.full_name?.trim(), "Buyer"), contact: p?.contact ?? null }]
  }))
}

export async function getSizeRequestBuyers(...args: Parameters<typeof getSizeRequestBuyersImpl>) {
  return await attempt(() => getSizeRequestBuyersImpl(...args))
}
