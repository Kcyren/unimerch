import { createClient } from "@/lib/supabase/server"
import type { Product } from "@/components/marketplace/product-card"
import { withPriceRange } from "@/lib/variants"
import { effectiveCampus } from "@/lib/campus-catalog"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { With } from "@/lib/types"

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
  /** Only these products (Hot Deals) */
  ids?: string[]
  /** Only products sold at least this many times (Best sellers) */
  minSold?: number
  /** Only restricted products (the ones a signed-in viewer is allowed to see; the database decides) */
  restricted?: boolean
  /**
   * The shop's lists (home grid, categories): no sold-out items, but pre-orders stay — they have no
   * stock until they're made. (inStock is stricter: search's "In stock only" leaves pre-orders out.)
   */
  listed?: boolean
  /** Only products listed on or after this time (ISO), e.g. New arrivals */
  listedSince?: string
}

/** A product listed within this many days gets the "New" tag */
export const NEW_FOR_DAYS = 7

/**
 * Where "new" starts: the start of today (UTC) minus NEW_FOR_DAYS. The New tag and the New arrivals
 * strip both use it, so every product in the strip is tagged; a day boundary keeps the shared cache warm.
 */
export function newSinceMs(now = Date.now()): number {
  const day = new Date(now)
  day.setUTCHours(0, 0, 0, 0)
  return day.getTime() - NEW_FOR_DAYS * 86_400_000
}

type Row = { id: string; name: string; price: number; image_url: string | null; badge: string; stock: number; seller_id: string; rating_avg?: number; rating_count?: number; sold_count?: number; price_max?: number | null; sell_until?: string | null; created_at?: string | null }

/** Strips characters that would break a PostgREST `or()` filter. */
export function cleanTerm(q: string) {
  return q.trim().replace(/[,()%*]/g, " ").replace(/\s+/g, " ").slice(0, 80)
}

function toProducts({ sellers, rows, extended, supabase }: { sellers: { id: string; org_name: string; campus: string | null }[] | { id: string; org_name: string; campus: string | null }[] | null; rows: Row[]; extended: boolean; supabase: SupabaseClient }) {
  const names = new Map((sellers ?? []).map((s) => [s.id, s.org_name]))
  const campuses = new Map((sellers ?? []).map((s) => [s.id, s.campus ?? null]))

  const newSince = newSinceMs()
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
    isNew: !!p.created_at && Date.parse(p.created_at) >= newSince,
  }))
  return extended ? products : withPriceRange(supabase, products)
}

const approvedProducts = (supabase: Supabase, extended: boolean) => supabase
  .from("products")
  .select(`id, name, price, image_url, badge, stock, seller_id${extended ? ", rating_avg, rating_count, sold_count, price_max" : ""}, sell_until, created_at`)
  .eq("status", "approved")
  // Products the seller stopped selling (sell_until passed) leave the marketplace; scripts/38
  .or(`sell_until.is.null,sell_until.gt.${new Date().toISOString()}`)
type ProductQuery = ReturnType<typeof approvedProducts>

/** The filters that work on every version of the database */
function filterProducts(query: ProductQuery, f: ProductFilters): ProductQuery {
  let q = query
  const term = f.q ? cleanTerm(f.q) : ""
  if (term) q = q.or(`name.ilike.%${term}%,description.ilike.%${term}%,category.ilike.%${term}%`)
  if (f.minPrice != null) q = q.gte("price", f.minPrice)
  if (f.maxPrice != null) q = q.lte("price", f.maxPrice)
  if (f.inStock) q = q.gt("stock", 0)
  if (f.listed) q = q.or("stock.gt.0,badge.eq.Pre-Order")
  if (f.listedSince) q = q.gte("created_at", f.listedSince)
  if (f.badge) q = q.eq("badge", f.badge)
  if (f.restricted) q = q.eq("is_restricted", true)
  if (f.ids) q = q.in("id", f.ids.length ? f.ids : ["00000000-0000-0000-0000-000000000000"])
  return q
}

/** Rating and best-selling orders need the extended columns; without them it's newest first */
function sortProducts(q: ProductQuery, sort: SortKey, extended: boolean): ProductQuery {
  if (sort === "price_asc") return q.order("price", { ascending: true })
  if (sort === "price_desc") return q.order("price", { ascending: false })
  if (extended && sort === "rating") return q.order("rating_avg", { ascending: false }).order("rating_count", { ascending: false })
  if (extended && sort === "popular") return q.order("sold_count", { ascending: false })
  return q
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

  // The main category or one of the "Also show in" ones (scripts/95); just the main one before that
  const cat = f.category?.replace(/["\\{}]/g, "")
  let multiCategory = true
  const run = (extended: boolean) => {
    let q = filterProducts(approvedProducts(supabase, extended), f)
    if (cat) q = multiCategory ? q.or(`category.eq."${cat}",extra_categories.cs.{"${cat}"}`) : q.eq("category", cat)
    if (sellerScope) q = q.in("seller_id", sellerScope)
    if (extended && f.minSold) q = q.gte("sold_count", f.minSold)
    if (extended && f.minRating) q = q.gte("rating_avg", f.minRating)
    const from = f.offset ?? 0
    return sortProducts(q, f.sort ?? "newest", extended)
      .order("created_at", { ascending: false }).order("id").range(from, from + (f.limit ?? 60) - 1)
  }

  let { data, error } = await run(true)
  if (error && cat && /extra_categories/.test(error.message)) { multiCategory = false; ({ data, error } = await run(true)) }
  const extended = !error
  if (error && !/sell_until/.test(error.message)) ({ data, error } = await run(false))
  if (error) throw new Error(`Could not load products: ${error.message}`)
  const rows = (data ?? []) as unknown as Row[]

  const sellerIds = [...new Set(rows.map((p) => p.seller_id))]
  const { data: sellers } = sellerIds.length
    ? await supabase.from("seller_profiles").select("id, org_name, campus").in("id", sellerIds)
    : { data: [] as { id: string; org_name: string; campus: string | null }[] }
  return toProducts({ sellers, rows, extended, supabase })
}

/**
 * Hot Deals: products in a store sale running now, biggest discount first, then the sale ending
 * soonest. Each comes with its sale's percent off and end time. Empty before scripts/53.
 */
export async function findDeals(supabase: Supabase, limit = 60): Promise<With<Product, { percentOff: number; saleEndsAt: string }>[]> {
  const { loadAllRunningSales } = await import("@/lib/sales-data")
  const { isRunning } = await import("@/lib/sales")
  const sales = (await loadAllRunningSales(supabase)).filter((s) => isRunning(s) && !(s.max_units != null && (s.used_total ?? 0) >= s.max_units))
  const best = new Map<string, { percentOff: number; saleEndsAt: string; storeId: string }>()
  for (const s of sales) for (const id of s.product_ids) {
    const cur = best.get(id)
    if (!cur || s.percent_off > cur.percentOff) best.set(id, { percentOff: s.percent_off, saleEndsAt: s.ends_at, storeId: s.store_id })
  }
  if (best.size === 0) return []
  const products = await findProducts(supabase, { ids: [...best.keys()], limit: 200 })
  return products
    .flatMap((p) => { const deal = best.get(p.id); return deal && deal.storeId === p.sellerId ? [{ ...p, ...deal }] : [] })
    .sort((a, b) => b.percentOff - a.percentOff || a.saleEndsAt.localeCompare(b.saleEndsAt))
    .slice(0, limit)
}

/** Best sellers: products sold most (completed orders), at least once. */
export async function findBestSellers(supabase: Supabase, limit = 12): Promise<Product[]> {
  const products = await findProducts(supabase, { sort: "popular", minSold: 1, limit })
  return products.filter((p) => (p.sold ?? 0) > 0)
}
