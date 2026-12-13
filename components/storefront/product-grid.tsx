import Image from "@/components/ui/smart-image"
import Link from "next/link"
import { ChevronLeft, ChevronRight, Package } from "lucide-react"
import { ProductCard } from "@/components/marketplace/product-card"
import { STOREFRONT_PAGE_SIZE, type StorefrontLayout, type StorefrontProduct } from "@/lib/storefront"
import type { Fn } from "@/lib/types"

/** A seller's product listings (grid or list layout) with simple pagination links. */
export function ProductGrid({
  products,
  total,
  page,
  layout = "grid",
  pageHref,
  emptyText = "This seller has no live products yet.",
  readOnly = false,
}: {
  products: StorefrontProduct[]
  total: number
  page: number
  layout?: StorefrontLayout
  pageHref: Fn<[page: number], string>
  emptyText?: string
  /** Seller preview: products are shown but can't be opened or bought */
  readOnly?: boolean
}) {
  const pages = Math.max(1, Math.ceil(total / STOREFRONT_PAGE_SIZE))

  if (products.length === 0) {
    return <p className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">{emptyText}</p>
  }

  return (
    <div>
      {layout === "list" ? (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {products.map((p) => {
            const row = (
              <>
                <div className="relative size-16 shrink-0 overflow-hidden rounded-xl bg-muted">
                  {p.image ? <Image src={p.image} alt={p.name} fill className="object-cover" sizes="64px" /> : <Package className="m-auto size-6 text-muted-foreground/40" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{p.name}</p>
                  <p className="text-xs text-muted-foreground">{p.category} · {(p.stock ?? 0) > 0 ? `${p.stock} in stock` : p.badge}</p>
                </div>
                <p className="shrink-0 font-bold text-gold">{p.badge === "Interest Check" && !(p.price > 0) ? "Interest check" : `₱${p.price.toLocaleString()}`}</p>
              </>
            )
            return (
              <li key={p.id}>
                {readOnly
                  ? <div className="flex items-center gap-4 p-3">{row}</div>
                  : <Link href={`/marketplace/product/${p.id}`} className="flex items-center gap-4 p-3 hover:bg-muted/40">{row}</Link>}
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {products.map((p) => <ProductCard key={p.id} product={p} readOnly={readOnly} />)}
        </div>
      )}

      {pages > 1 && (
        <nav aria-label="Pages" className="mt-6 flex items-center justify-center gap-3 text-sm">
          {page > 1 ? (
            <Link href={pageHref(page - 1)} className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 hover:bg-muted"><ChevronLeft className="size-4" />Previous</Link>
          ) : <span />}
          <span className="text-muted-foreground">Page {page} of {pages}</span>
          {page < pages ? (
            <Link href={pageHref(page + 1)} className="inline-flex items-center gap-1 rounded-lg border border-primary bg-primary px-3 py-1.5 font-medium text-primary-foreground shadow-sm hover:bg-primary/85">Next<ChevronRight className="size-4" /></Link>
          ) : <span />}
        </nav>
      )}
    </div>
  )
}
