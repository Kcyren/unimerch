"use server"

import { findShopProducts } from "@/lib/public-data"
import { MARKETPLACE_PAGE_SIZE } from "@/lib/marketplace-pagination"
import type { Product } from "@/components/marketplace/product-card"

/** Next page of marketplace products for infinite scroll (newest first). */
export async function loadMoreProducts(offset: number, limit = MARKETPLACE_PAGE_SIZE): Promise<Product[]> {
  const from = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0
  const size = Math.min(40, Math.max(1, Math.floor(limit) || MARKETPLACE_PAGE_SIZE))
  return await findShopProducts({ listed: true, offset: from, limit: size })
}
