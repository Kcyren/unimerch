import { createClient } from "@/lib/supabase/server"
import type { Product } from "@/components/marketplace/product-card"
import { withPriceRange } from "@/lib/variants"
import { effectiveCampus } from "@/lib/campus-catalog"

type Supabase = Awaited<ReturnType<typeof createClient>>

export const SORTS = {
  newest: "Newest",
  popular: "Best selling",
  rating: "Top rated",
  price_asc: "Price: low to high",
  price_desc: "Price: high to low",
} as const
export type SortKey = keyof typeof SORTS

export type ProductFilters = {
  q?: string
  category?: string
  minPrice?: number
  maxPrice?: number
  /** Only stores on this campus ("near me"); Baribag counts as Main */
  campus?: string
  /** Only stores of this college (seller_profiles.department, a catalog code) */
  college?: string
  minRating?: number
  inStock?: boolean
  /** Only this listing type, e.g. "Interest Check" */
  badge?: string
  sort?: SortKey
  limit?: number
  /** Skip this many products (infinite scroll) */
  offset?: number
}

type Row = { id: string; name: string; price: number; image_url: string | null; badge: string; stock: number; seller_id: string; rating_avg?: number; rating_count?: number; sold_count?: number; price_max?: number | null; sell_until?: string | null }

/** Strips characters that would break a PostgREST `or()` filter. */
export function cleanTerm(q: string) {
  return q.trim().replace(/[,()%*]/g, " ").replace(/\s+/g, " ").slice(0, 80)
}

/**
 * Approved products matching the filters, with store names. Rating / popularity columns come
 * from scripts/26 and price_max from scripts/28; without them the query retries without rating
 * filters or sorts (and looks the price range up separately).
 */
export async function findProducts(supabase: Supabase, f: ProductFilters): Promise<Product[]> {
  let sellerScope: string[] | null = null
  if (f.campus || f.college) {
    let q = supabase.from("seller_profiles").select("id")
    const campus = effectiveCampus(f.campus)
    // Baribag is part of the Main campus for stores
    if (campus) q = campus === "sorsogon_city_main" ? q.in("campus", ["sorsogon_city_main", "sorsogon_city_baribag"]) : q.eq("campus", campus)
    if (f.college) q = q.eq("department", f.college)
    const { data, error } = await q
    if (error && f.college && /department/.test(error.message)) return [] // college filter needs scripts/32
    sellerScope = (data ?? []).map((s) => s.id)
    if (sellerScope.length === 0) return []
  }

  const run = (extended: boolean) => {
    let q = supabase
      .from("products")
      .select(`id, name, price, image_url, badge, stock, seller_id${extended ? ", rating_avg, rating_count, sold_count, price_max" : ""}, sell_until`)
      .eq("status", "approved")
    // Products the seller stopped selling (sell_until passed) leave the marketplace; scripts/38
    q = q.or(`sell_until.is.null,sell_until.gt.${new Date().toISOString()}`)
    const term = f.q ? cleanTerm(f.q) : ""
    if (term) q = q.or(`name.ilike.%${term}%,description.ilike.%${term}%,category.ilike.%${term}%`)
    if (f.category) q = q.eq("category", f.category)
    if (f.minPrice != null) q = q.gte("price", f.minPrice)
    if (f.maxPrice != null) q = q.lte("price", f.maxPrice)
    if (f.inStock) q = q.gt("stock", 0)
    if (f.badge) q = q.eq("badge", f.badge)
    if (sellerScope) q = q.in("seller_id", sellerScope)
    if (extended && f.minRating) q = q.gte("rating_avg", f.minRating)
    const sort = f.sort ?? "newest"
    if (sort === "price_asc") q = q.order("price", { ascending: true })
    else if (sort === "price_desc") q = q.order("price", { ascending: false })
    else if (extended && sort === "rating") q = q.order("rating_avg", { ascending: false }).order("rating_count", { ascending: false })
    else if (extended && sort === "popular") q = q.order("sold_count", { ascending: false })
    const from = f.offset ?? 0
    return q.order("created_at", { ascending: false }).order("id").range(from, from + (f.limit ?? 60) - 1)
  }

  let { data, error } = await run(true)
  const extended = !error
  if (error && !/sell_until/.test(error.message)) ({ data, error } = await run(false))
  if (error) throw new Error(`Could not load products: ${error.message}`)
  const rows = (data ?? []) as unknown as Row[]

  const sellerIds = [...new Set(rows.map((p) => p.seller_id))]
  const { data: sellers } = sellerIds.length
    ? await supabase.from("seller_profiles").select("id, org_name, campus").in("id", sellerIds)
    : { data: [] as { id: string; org_name: string; campus: string | null }[] }
  const names = new Map((sellers ?? []).map((s) => [s.id, s.org_name]))
  const campuses = new Map((sellers ?? []).map((s) => [s.id, (s.campus as string | null) ?? null]))

  const products = rows.map((p) => ({
    id: p.id,
    name: p.name,
    price: Number(p.price),
    seller: names.get(p.seller_id) ?? "Campus Seller",
    sellerId: p.seller_id,
    campus: campuses.get(p.seller_id) ?? null,
    image: p.image_url ?? "/placeholder.jpg",
    badge: p.badge as Product["badge"],
    stock: p.stock,
    rating: Number(p.rating_avg ?? 0),
    ratingCount: p.rating_count ?? 0,
    sold: p.sold_count ?? 0,
    priceMax: p.price_max != null ? Number(p.price_max) : null,
    sellUntil: p.sell_until ?? null,
  }))
  return extended ? products : withPriceRange(supabase, products)
}
