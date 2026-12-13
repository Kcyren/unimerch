import type { ReactNode } from "react"
import { approvalAdditionalName, approvalVariantGroups, approvalVariantLabel } from "@/lib/approval-variants"
import type { Variant } from "@/lib/variants"
import { PagedRows } from "@/components/ui/paged-rows"
import { PhotoPreviewGallery } from "@/components/ui/photo-viewer"
import { AlertThumb, LOW_STOCK, stockAlert } from "@/components/store/stock-list"
import { cn } from "@/lib/utils"
import type { Fn, Nullable } from "@/lib/types"

export type SellerStockItem = {
  id: string
  name: string
  image: string | null
  stock: number
  subtitle?: ReactNode
  variants: Variant[]
  /** Pre-orders and interest checks: no stock by design, so no warning */
  noStockLabel?: string | null
  /** false: not for sale right now, so no warning */
  watch?: boolean
}

export function SellerStockList({ items, action, empty, lowAt = LOW_STOCK }: {
  lowAt?: number
  items: SellerStockItem[]
  action: Fn<[product: SellerStockItem, variant: Nullable<Variant>], ReactNode>
  empty: string
}) {
  if (!items.length) return <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{empty}</p>
  return <PagedRows variant="plain" sizes pageSize={10} items={items.map((product) => {
    const groups = approvalVariantGroups(product.variants)
    const total = product.variants.length ? groups.reduce((sum, group) => sum + group.stock, 0) : product.stock
    const alert = stockAlert({ stock: total, sizes: product.variants, noStockLabel: product.noStockLabel, watch: product.watch }, lowAt)
    return <article key={product.id} className={cn("overflow-hidden rounded-xl border border-border bg-card", alert && (alert.level === "out" ? "border-l-4 border-l-destructive" : "border-l-4 border-l-amber-500"))}>
      <div className="flex items-start gap-3 p-3">
        <AlertThumb src={product.image} alt={product.name} alert={alert} />
        <div className="min-w-0 flex-1">
          <h2 className="font-medium">{product.name}</h2>
          <div className="text-xs text-muted-foreground">{product.subtitle}</div>
          <p className="mt-1 text-sm font-semibold">{product.noStockLabel ?? <>Total stock for this product: {total.toLocaleString()}</>}</p>
          {alert && <p className={cn("text-xs font-semibold", alert.level === "out" ? "text-destructive" : "text-amber-700 dark:text-amber-400")}>{alert.detail}</p>}
        </div>
        {!product.variants.length && action(product, null)}
      </div>
      {product.variants.length > 0 && <details className="border-t border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">View designs, sizes and stock</summary>
        <p className="mt-2 text-xs text-muted-foreground">Update stock for the specific size or option you received, removed, or counted.</p>
        <div className="mt-3 space-y-2">
          {groups.map((group, index) => <details key={index} open={index === 0} className="rounded-lg border border-border">
            <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Design: {group.design ?? "Not specified"} <span className="text-xs font-normal text-muted-foreground">· {group.colors.length} {group.colors.length === 1 ? "color" : "colors"} · {group.stock.toLocaleString()} in stock</span></summary>
            <div className="space-y-3 border-t border-border p-3">
              {group.colors.map((color, colorIndex) => {
                const urls = [...new Set(color.variants.map((v) => v.imageUrl).filter((url): url is string => !!url))]
                const mixed = urls.length > 1 || (urls.length > 0 && color.variants.some((v) => !v.imageUrl))
                // A color without sizes: one line with its price, stock and button
                const plain = color.variants.length === 1 && approvalVariantLabel(color.variants[0]) === "No additional options"
                const only = color.variants[0]
                return <section key={colorIndex} className="rounded-lg bg-muted/30 p-3">
                  <div className="flex flex-wrap items-center gap-3">
                    {urls.length > 0 && <PhotoPreviewGallery photos={urls.map((src, i) => ({ src, alt: `${product.name}, ${group.design ?? "no design"}, ${color.color ?? "no color"}, photo ${i + 1}` }))} />}
                    <div className="min-w-0 flex-1"><h3 className="text-sm font-semibold">{color.color ?? "No color"}</h3>
                      <p className="text-xs text-muted-foreground">
                        {plain ? <>₱{only.price.toLocaleString()} · <span className="font-medium text-foreground">{only.stock.toLocaleString()} in stock</span>{only.sku ? ` · SKU ${only.sku}` : ""}</> : <>{color.stock.toLocaleString()} in stock</>}
                        {!urls.length && " · No photo"}{mixed && " · Different photos per size"}
                      </p></div>
                    {plain && action(product, only)}
                  </div>
                  {!plain && <ul className="mt-2 divide-y divide-border">{color.variants.map((variant) => <li key={variant.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-0 text-xs"><p className="font-medium">{approvalVariantLabel(variant)}</p>
                      {approvalAdditionalName(variant) && <p className="text-muted-foreground">Variant: {variant.name}</p>}
                      {variant.sku && <p className="text-muted-foreground">SKU: {variant.sku}</p>}
                      {mixed && <p className="text-muted-foreground">{variant.imageUrl ? `Photo ${urls.indexOf(variant.imageUrl) + 1}` : "No photo added"}</p>}
                      <p className="mt-1">Price: ₱{variant.price.toLocaleString()} · Stock: {variant.stock.toLocaleString()}</p>
                    </div>
                    {action(product, variant)}
                  </li>)}</ul>}
                </section>
              })}
            </div>
          </details>)}
        </div>
      </details>}
    </article>
  })} />
}
