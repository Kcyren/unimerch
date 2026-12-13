import { cache } from "react"
import { createClient } from "@/lib/supabase/server"
import type { Product } from "@/components/marketplace/product-card"
import { withPriceRange } from "@/lib/variants"
import { ACCENTS, DEFAULT_THEME, type StorefrontTheme } from "@/lib/storefront-theme"
import { validPosition } from "@/lib/image-position"
import { firstFilled } from "@/lib/first-filled"
import type { With } from "@/lib/types"

export { ACCENTS, storefrontHref } from "@/lib/storefront-theme"
export type { StorefrontAccent, StorefrontLayout, StorefrontTheme } from "@/lib/storefront-theme"

type Supabase = Awaited<ReturnType<typeof createClient>>

/**
 * Seller Storefront module — ONE storefront structure for every seller.
 * A storefront is derived from the seller's store record (`seller_profiles`, id = sellerId),
 * which is created together with the seller (organization / office store), so every seller
 * automatically has a public page at /seller/{sellerId} with no manual setup.
 */

export const STOREFRONT_PAGE_SIZE = 24

export type Storefront = {
  id: string
  name: string
  description: string | null
  logoUrl: string | null
  bannerUrl: string | null
  rating: number
  ratingCount: number
  joinedAt: string
  campus: string | null
  orgCategory: string | null
  gcashNumber: string | null
  pickupLocation: string | null
  pickupNotes: string | null
  theme: StorefrontTheme
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function isSellerId(value: string) {
  return UUID.test(value)
}

function parseTheme(raw: unknown): StorefrontTheme {
  const t = (raw && typeof raw === "object" ? raw : {}) as Partial<StorefrontTheme>
  return {
    accent: t.accent && t.accent in ACCENTS ? t.accent : DEFAULT_THEME.accent,
    layout: t.layout === "list" ? "list" : "grid",
    showBanner: t.showBanner !== false,
    tagline: typeof t.tagline === "string" && t.tagline.trim() ? t.tagline.trim() : null,
    bannerPosition: validPosition(t.bannerPosition),
  }
}

type StoreRow = {
  id: string
  org_name: string | null
  description: string | null
  campus: string | null
  category: string | null
  gcash_number: string | null
  rating: number | null
  rating_count: number | null
  created_at: string
  status: string | null
  logo_url?: string | null
  banner_url?: string | null
  theme?: unknown
  pickup_location?: string | null
  pickup_notes?: string | null
}

/** Loads a seller's public storefront, or null if the seller doesn't exist or is suspended. */
export async function getStorefront(supabase: Supabase, sellerId: string): Promise<Storefront | null> {
  if (!isSellerId(sellerId)) return null

  const base = "id, org_name, description, campus, category, gcash_number, rating, rating_count, created_at, status"
  // Branding columns come from scripts/11_storefront.sql, pickup columns from scripts/13 — separate
  // queries (run together) so a database that hasn't run them yet still loads the storefront.
  const [main, { data: pickup }] = await Promise.all([
    supabase.from("seller_profiles").select(`${base}, logo_url, banner_url, theme`).eq("id", sellerId).maybeSingle(),
    supabase.from("seller_profiles").select("pickup_location, pickup_notes").eq("id", sellerId).maybeSingle(),
  ])
  let { data, error } = main
  if (error) ({ data, error } = await supabase.from("seller_profiles").select(base).eq("id", sellerId).maybeSingle())
  const row = data as StoreRow | null
  if (!row || (row.status && row.status !== "active")) return null

  return {
    id: row.id,
    name: firstFilled(row.org_name?.trim(), "Campus Seller"),
    description: row.description,
    logoUrl: row.logo_url ?? null,
    bannerUrl: row.banner_url ?? null,
    rating: Number(row.rating ?? 0),
    ratingCount: row.rating_count ?? 0,
    joinedAt: row.created_at,
    campus: row.campus,
    orgCategory: row.category,
    gcashNumber: row.gcash_number,
    pickupLocation: (pickup as { pickup_location?: string | null } | null)?.pickup_location ?? null,
    pickupNotes: (pickup as { pickup_notes?: string | null } | null)?.pickup_notes ?? null,
    theme: parseTheme(row.theme),
  }
}

/** getStorefront shared for the whole request (a page and its metadata both need it). */
export const getStorefrontOnce = cache(async (sellerId: string) => getStorefront(await createClient(), sellerId))

export type StorefrontProduct = With<Product, { category: string }>

/** Only this seller's approved products; paginated + optional category filter so it scales. */
export async function getStorefrontProducts(
  supabase: Supabase,
  storefront: Pick<Storefront, "id" | "name" | "campus">,
  { category, page = 1, productIds }: { category?: string | null; page?: number; productIds?: string[] | null },
) {
  if (productIds && productIds.length === 0) return { products: [] as StorefrontProduct[], total: 0 }
  const from = (page - 1) * STOREFRONT_PAGE_SIZE
  let query = supabase
    .from("products")
    .select("id, name, price, final_price, is_royalty_product, image_url, badge, stock, category", { count: "exact" })
    .eq("seller_id", storefront.id)
    .eq("status", "approved")
    .or(`sell_until.is.null,sell_until.gt.${new Date().toISOString()}`)
    .order("created_at", { ascending: false })
    .range(from, from + STOREFRONT_PAGE_SIZE - 1)
  if (category) query = query.eq("category", category)
  if (productIds) query = query.in("id", productIds)

  const { data, count, error } = await query
  if (error) throw new Error(`Could not load store products: ${error.message}`)
  const products: StorefrontProduct[] = data.map((p) => ({
    id: p.id,
    name: p.name,
    price: Number(p.price),
    seller: storefront.name,
    sellerId: storefront.id,
    campus: storefront.campus,
    image: p.image_url ?? "/placeholder.jpg",
    badge: p.badge as Product["badge"],
    stock: p.stock,
    category: p.category,
  }))
  return { products: await withPriceRange(supabase, products), total: count ?? products.length }
}

/** The seller's own categories (from their approved products) with product counts. */
export async function getStorefrontCategories(supabase: Supabase, sellerId: string) {
  const { data, error } = await supabase.from("products").select("category").eq("seller_id", sellerId).eq("status", "approved")
    .or(`sell_until.is.null,sell_until.gt.${new Date().toISOString()}`)
  if (error) throw new Error(`Could not load store categories: ${error.message}`)
  const counts = new Map<string, number>()
  for (const { category } of data) if (category) counts.set(category, (counts.get(category) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }))
}

export type StoreCollection = { id: string; name: string; productIds: string[] }

/**
 * The store's own named categories (scripts/46) with the products in each, in the seller's order.
 * Empty until the script is run.
 */
export async function getStoreCollections(supabase: Supabase, storeId: string): Promise<StoreCollection[]> {
  const { data, error } = await supabase
    .from("store_collections")
    .select("id, name, position, store_collection_items(product_id, position)")
    .eq("store_id", storeId)
    .order("position")
    .order("created_at")
  if (error) return []
  return data.map((c) => ({
    id: c.id as string,
    name: c.name as string,
    productIds: (c.store_collection_items as { product_id: string; position: number }[])
      .sort((a, b) => a.position - b.position).map((i) => i.product_id),
  }))
}

/** Buyers' view: every category with its count of live products (empty ones show "0" instead of disappearing) */
export async function getStorefrontCollections(supabase: Supabase, storeId: string) {
  const collections = await getStoreCollections(supabase, storeId)
  if (collections.length === 0) return []
  const { data } = await supabase.from("products").select("id").eq("seller_id", storeId).eq("status", "approved")
    .or(`sell_until.is.null,sell_until.gt.${new Date().toISOString()}`)
  const live = new Set((data ?? []).map((p) => p.id as string))
  return collections
    .map((c) => ({ ...c, productIds: c.productIds.filter((id) => live.has(id)) }))
}

/**
 * If the signed-in user manages this storefront (member of its dashboard), the link to edit it
 * in their dashboard; otherwise null. Sellers can never edit other sellers' storefronts.
 */
export async function manageStorefrontHref(supabase: Supabase, sellerId: string, userId: string | null) {
  if (!userId) return null
  const { data } = await supabase
    .from("dashboards")
    .select("id, module, dashboard_members!inner(user_id)")
    .eq("store_id", sellerId)
    .eq("dashboard_members.user_id", userId)
    .limit(1)
  const dash = (data ?? [])[0] as { id: string; module: string } | undefined
  if (!dash) return null
  // Straight into the storefront editor
  if (dash.module === "cashier") return `/dashboards/switch?id=${dash.id}&next=${encodeURIComponent("/supply-branch/shop?edit=1")}`
  if (dash.module === "supply_office") return "/supply-office/shop?edit=1"
  return `/dashboards/switch?id=${dash.id}&next=${encodeURIComponent("/seller/shop?edit=1")}`
}
