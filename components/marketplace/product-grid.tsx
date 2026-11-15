import Link from "next/link"
import { InfiniteProductGrid } from "./infinite-product-grid"
import { createClient } from "@/lib/supabase/server"
import { findProducts } from "@/lib/products"
import { MARKETPLACE_PAGE_SIZE } from "@/lib/marketplace-pagination"

export async function ProductGrid({ title = "All Products" }: { title?: string }) {
  const supabase = await createClient()
  const products = await findProducts(supabase, { inStock: true, limit: MARKETPLACE_PAGE_SIZE })

  return (
    <section aria-labelledby="product-grid-title">
      <div className="flex items-center justify-between">
        <h2 id="product-grid-title" className="font-serif text-base font-semibold text-foreground sm:text-lg">{title}</h2>
        <Link href="/marketplace/search" className="text-xs font-medium text-gold hover:underline">
          See all
        </Link>
      </div>
      <div className="mb-4 mt-1.5 h-px bg-linear-to-r from-gold/60 via-gold/20 to-transparent" />
      <InfiniteProductGrid key={JSON.stringify(products)} initial={products} />
    </section>
  )
}
