import type { SupabaseClient } from "@supabase/supabase-js"

export type ProductDemand = { product_id: string; interested: number; preorder_units: number; preorder_buyers: number }

export async function loadProductDemand(supabase: SupabaseClient, storeId: string, ids: string[]) {
  if (!ids.length) return { demand: new Map<string, ProductDemand>(), error: null }
  const { data, error } = await supabase.rpc("store_product_demand", { p_store: storeId, p_products: ids })
  if (error) return { demand: new Map<string, ProductDemand>(), error: error.message }
  return { demand: new Map((data as ProductDemand[]).map((row) => [row.product_id, row])), error: null }
}
