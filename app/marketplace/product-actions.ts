"use server"

import { createClient } from "@/lib/supabase/server"
import { findProducts } from "@/lib/products"
import { MARKETPLACE_PAGE_SIZE } from "@/lib/marketplace-pagination"
import type { Product } from "@/components/marketplace/product-card"

/** Next page of marketplace products for infinite scroll (newest first). */
export async function loadMoreProducts(offset: number, limit = MARKETPLACE_PAGE_SIZE): Promise<Product[]> {
  const from = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0
  const size = Math.min(40, Math.max(1, Math.floor(limit) || MARKETPLACE_PAGE_SIZE))
  return findProducts(await createClient(), { inStock: true, offset: from, limit: size })
}
