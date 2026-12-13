import type { SupabaseClient } from "@supabase/supabase-js"
import { CAMPUS_LABELS } from "@/lib/roles"
import { collegeLabel } from "@/lib/campus-catalog"
import { SALE_BUYER_TYPES, saleBlock, type SaleBuyer, type StoreSale } from "@/lib/sales"
import { firstFilled } from "@/lib/first-filled"
import { lookUp } from "@/lib/look-up"
import type { Nullable, OneOf, With } from "@/lib/types"

/**
 * Sales running right now for these products, keyed by product id (scripts/53).
 * Returns an empty map before that script runs, or on any error, so prices simply show as normal.
 */
export async function loadRunningSales(supabase: SupabaseClient, productIds: string[]): Promise<Map<string, StoreSale>> {
  const out = new Map<string, StoreSale>()
  const ids = [...new Set(productIds)].filter(Boolean)
  if (ids.length === 0) return out
  const now = new Date().toISOString()
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabase.from("store_sale_products")
      .select("product_id, store_sales!inner(id, store_id, name, percent_off, starts_at, ends_at, buyer_types, campuses, colleges, max_per_buyer, max_units, ended_early_at)")
      .in("product_id", ids.slice(i, i + 150))
      .is("store_sales.ended_early_at", null).lte("store_sales.starts_at", now).gt("store_sales.ends_at", now)
    if (error) return new Map()
    for (const row of data as unknown as { product_id: string; store_sales: Nullable<OneOf<[StoreSale, StoreSale[]]>> }[]) {
      const sale = Array.isArray(row.store_sales) ? row.store_sales[0] : row.store_sales
      if (sale) out.set(row.product_id, sale)
    }
  }
  return out
}

/** Pieces already sold at the sale price (all buyers, and the signed-in buyer) */
export async function saleUnitsUsed(supabase: SupabaseClient, saleId: string): Promise<{ total: number; mine: number }> {
  const { data, error } = await supabase.rpc("sale_units_used", { p_sale: saleId })
  const row = Array.isArray(data) ? data[0] : data
  if (error || !row) return { total: 0, mine: 0 }
  return { total: Number(row.total) || 0, mine: Number(row.mine) || 0 }
}

/** "Students and staff of Bulan Campus" — who the sale is for; null when it's for everyone */
export function saleAudience(sale: Pick<StoreSale, "buyer_types" | "campuses" | "colleges">) {
  const types = SALE_BUYER_TYPES.filter((t) => sale.buyer_types.includes(t.id)).map((t) => t.id === "guest" ? "guests" : `verified ${t.plural}`)
  const who = types.length ? types.join(", ").replace(/, ([^,]*)$/, " and $1") : null
  const where = [
    ...sale.colleges.map((c) => firstFilled(collegeLabel(c, { short: true }), c)),
    ...(sale.colleges.length ? [] : sale.campuses.map((c) => lookUp(CAMPUS_LABELS, c) ?? c)),
  ]
  if (!who && where.length === 0) return null
  const place = where.length ? where.join(", ").replace(/, ([^,]*)$/, " or $1") : null
  if (who && place) return `${who} of ${place}`
  return who ?? `buyers from ${place}`
}

/** Why this buyer doesn't get the sale price, in plain words (null = they do) */
export function saleBlockReason(sale: StoreSale, buyer: SaleBuyer) {
  const block = saleBlock(sale, buyer)
  if (!block) return null
  const audience = saleAudience(sale)
  return audience ? `Sale for ${audience} only` : "This sale isn't available to your account"
}

export type RunningSale = With<StoreSale, { product_ids: string[]; used_total?: number }>

/**
 * Every sale running now, with its products (for price tags across the marketplace). Empty before scripts/53.
 * `upcomingHours` also returns sales starting within that time, so the browser can switch them on
 * exactly when they start (check them with isRunning from lib/sales.ts).
 */
export async function loadAllRunningSales(supabase: SupabaseClient, { upcomingHours = 0 }: { upcomingHours?: number } = {}): Promise<RunningSale[]> {
  const now = new Date().toISOString()
  const startsBy = new Date(Date.now() + upcomingHours * 3_600_000).toISOString()
  const { data, error } = await supabase.from("store_sales")
    .select("id, store_id, name, percent_off, starts_at, ends_at, buyer_types, campuses, colleges, max_per_buyer, max_units, ended_early_at, store_sale_products(product_id)")
    .is("ended_early_at", null).lte("starts_at", startsBy).gt("ends_at", now).limit(200)
  if (error) return []
  const rows = data as unknown as With<StoreSale, { store_sale_products: { product_id: string }[] | null }>[]
  // Total-limited sales: is anything left? (a sold-out sale shows "Sale limit reached")
  return Promise.all(rows.map(async ({ store_sale_products, ...sale }) => ({
    ...sale,
    product_ids: (store_sale_products ?? []).map((p) => p.product_id),
    ...(sale.max_units != null ? { used_total: (await saleUnitsUsed(supabase, sale.id)).total } : {}),
  })))
}
