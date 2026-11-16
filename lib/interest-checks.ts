import type { createClient } from "@/lib/supabase/server"
import { findProducts } from "@/lib/products"
import type { Product } from "@/components/marketplace/product-card"

type Supabase = Awaited<ReturnType<typeof createClient>>

export type InterestCheck = Product & { interested: number | null; mine: boolean }

/**
 * Open Interest Checks (sellers asking "would you buy this?"), with how many people are interested
 * (scripts/61; null before it's run) and whether the signed-in buyer is one of them.
 */
export async function getInterestChecks(supabase: Supabase, userId: string | null, limit = 120): Promise<InterestCheck[]> {
  const products = await findProducts(supabase, { badge: "Interest Check", limit })
  if (products.length === 0) return []
  const ids = products.map((p) => p.id)
  const [counts, mine] = await Promise.all([
    supabase.rpc("interest_counts", { p_products: ids }),
    userId
      ? supabase.from("product_interests").select("product_id").eq("user_id", userId).in("product_id", ids)
      : Promise.resolve({ data: [] as { product_id: string }[] }),
  ])
  const countOf = new Map(((counts.error ? [] : counts.data) as { product_id: string; interested: number }[] | null ?? []).map((r) => [r.product_id, Number(r.interested)]))
  const mineSet = new Set((mine.data ?? []).map((r) => r.product_id as string))
  return products.map((p) => ({ ...p, interested: counts.error ? null : countOf.get(p.id) ?? 0, mine: mineSet.has(p.id) }))
}

/** How many people are interested in one product (null before scripts/61) */
export async function getInterestCount(supabase: Supabase, productId: string): Promise<number | null> {
  const { data, error } = await supabase.rpc("interest_counts", { p_products: [productId] })
  if (error) return null
  return Number((data as { interested: number }[] | null)?.[0]?.interested ?? 0)
}
