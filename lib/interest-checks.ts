import type { createClient } from "@/lib/supabase/server"
import { findProducts } from "@/lib/products"
import type { Product } from "@/components/marketplace/product-card"
import type { With } from "@/lib/types"

type Supabase = Awaited<ReturnType<typeof createClient>>

/** The seller's estimated price range (scripts/81): not a price, only an estimate */
export type PriceEstimate = { min: number; max: number; note: string | null }
export type InterestCheck = With<Product, { interested: number | null; mine: boolean; estimate: PriceEstimate | null }>

/** "Est. ₱120 – ₱180" (or one value) */
export const estimateLabel = (e: PriceEstimate) =>
  `Est. ₱${e.min.toLocaleString()}${e.max > e.min ? ` – ₱${e.max.toLocaleString()}` : ""}`

/** Estimated price ranges of these products (empty before scripts/81) */
export async function getEstimates(supabase: Supabase, ids: string[]): Promise<Map<string, PriceEstimate>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await supabase.from("products").select("id, est_price_min, est_price_max, est_price_note").in("id", ids).not("est_price_min", "is", null)
  if (error) return new Map()
  return new Map((data as { id: string; est_price_min: number; est_price_max: number | null; est_price_note: string | null }[])
    .map((r) => [r.id, { min: Number(r.est_price_min), max: Number(r.est_price_max ?? r.est_price_min), note: r.est_price_note }]))
}

/**
 * Open Interest Checks (sellers asking "would you buy this?"), with how many people are interested
 * (scripts/61; null before it's run) and whether the signed-in buyer is one of them.
 */
export async function getInterestChecks(supabase: Supabase, userId: string | null, limit = 120): Promise<InterestCheck[]> {
  const products = await findProducts(supabase, { badge: "Interest Check", limit })
  if (products.length === 0) return []
  const ids = products.map((p) => p.id)
  const [counts, mine, estimates] = await Promise.all([
    supabase.rpc("interest_counts", { p_products: ids }),
    userId
      ? supabase.from("product_interests").select("product_id").eq("user_id", userId).in("product_id", ids)
      : Promise.resolve({ data: [] as { product_id: string }[] }),
    getEstimates(supabase, ids),
  ])
  const countOf = new Map(((counts.error ? [] : counts.data) as { product_id: string; interested: number }[] | null ?? []).map((r) => [r.product_id, Number(r.interested)]))
  const mineSet = new Set((mine.data ?? []).map((r) => r.product_id as string))
  return products.map((p) => ({ ...p, interested: counts.error ? null : countOf.get(p.id) ?? 0, mine: mineSet.has(p.id), estimate: estimates.get(p.id) ?? null }))
}

/** How many people are interested in one product (null before scripts/61) */
export async function getInterestCount(supabase: Supabase, productId: string): Promise<number | null> {
  const { data, error } = await supabase.rpc("interest_counts", { p_products: [productId] })
  if (error) return null
  return Number((data as { interested: number }[] | null)?.[0]?.interested ?? 0)
}
