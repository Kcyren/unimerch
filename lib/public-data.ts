import { unstable_cache } from "next/cache"
import { createClient } from "@supabase/supabase-js"
import { NEW_FOR_DAYS, findBestSellers, findDeals, findProducts, type ProductFilters } from "@/lib/products"
import type { Product } from "@/components/marketplace/product-card"
import { createClient as createServerClient } from "@/lib/supabase/server"
import { getCurrentUser } from "@/lib/auth"

/**
 * The shop's public lists (home grid, categories, search results, Hot Deals, Best sellers) are the
 * same for everyone: only approved products, which anyone may read. So they're kept for a short
 * while and shared, instead of asking the database again for every shopper. The load test showed
 * browsing is most of the traffic; this takes most of it off the database.
 *
 * Product pages, carts, orders and checkout always read live data, and checkout re-checks the stock
 * in the database (scripts/85), so a list that's a few seconds old can never oversell.
 *
 * SHOP_CACHE_SECONDS sets how long (default 30); 0 turns it off (the click-through tests, which
 * change products and look at the shop right away).
 */
const SECONDS = (() => {
  const n = Number(process.env.SHOP_CACHE_SECONDS ?? 30)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 30
})()

type Supabase = Parameters<typeof findProducts>[0]

/** No cookies, no user: exactly what a visitor may see */
function visitor(): Supabase {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const key = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)!
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) as unknown as Supabase
}

function shared<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  if (SECONDS === 0) return fn
  return unstable_cache(fn, [`shop-${name}`], { revalidate: SECONDS, tags: ["shop"] })
}

export const findShopProducts = shared("products", (f: ProductFilters) => findProducts(visitor(), f))

/**
 * New arrivals: products listed in the last NEW_FOR_DAYS days, newest first (pre-orders included).
 * The start is rounded to the day so the shared cache is reused all day; signed-in people also get
 * the new restricted products they may see.
 */
export async function findShopNewArrivals(limit = 12): Promise<Product[]> {
  const day = new Date()
  day.setUTCHours(0, 0, 0, 0)
  const since = new Date(day.getTime() - NEW_FOR_DAYS * 86_400_000).toISOString()
  return findShopProductsFor({ listed: true, listedSince: since, limit })
}

/**
 * The shared list plus the restricted products this signed-in person may see (Verified Students,
 * Faculty…, or Guests). The shared list is what a visitor sees, so restricted products were missing
 * from search, categories and the home grid even for the people they're for. They're read with the
 * person's own login, so the database's rule (viewer_role_allowed) decides; never cached or shared.
 * First page only: later pages (infinite scroll) continue the shared list.
 */
export async function findShopProductsFor(f: ProductFilters): Promise<Product[]> {
  const [list, user] = await Promise.all([findShopProducts(f), f.offset ? null : getCurrentUser()])
  if (!user) return list
  const mine = await findProducts(await createServerClient(), { ...f, restricted: true }).catch(() => [] as Product[])
  if (!mine.length) return list
  const ids = new Set(mine.map((p) => p.id))
  return [...mine, ...list.filter((p) => !ids.has(p.id))]
}
export const findShopDeals = shared("deals", (limit: number) => findDeals(visitor(), limit))
export const findShopBestSellers = shared("best-sellers", (limit: number) => findBestSellers(visitor(), limit))

/** The categories that have approved products (for the search filters) */
export const findShopCategories = shared("categories", async (): Promise<string[]> => {
  const { data } = await visitor().from("products").select("category").eq("status", "approved").limit(1000)
  return [...new Set(((data ?? []) as { category: string | null }[]).map((c) => c.category).filter((c): c is string => !!c))].sort()
})
