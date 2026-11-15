"use client"

import { useState } from "react"
import { ImageOff, Images } from "lucide-react"
import { approvalAdditionalName, approvalVariantGroups, approvalVariantLabel } from "@/lib/approval-variants"
import { PhotoViewer, type ViewerPhoto } from "@/components/ui/photo-viewer"
import type { Variant } from "@/lib/variants"

export function ApprovalVariantGroups({ variants }: { variants: Variant[] }) {
  const groups = approvalVariantGroups(variants)
  const totalStock = groups.reduce((sum, group) => sum + group.stock, 0)
  const [viewer, setViewer] = useState<ViewerPhoto[] | null>(null)

  return <>
    <p className="mt-2 text-sm font-semibold">Total stock for this product: {totalStock.toLocaleString()}</p>
    <details className="mt-2 rounded-lg border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium">{variants.length} {variants.length === 1 ? "variant" : "variants"} · View designs, sizes and stock</summary>
      <p className="mt-2 text-xs text-muted-foreground">Expand a design to review each color. Stock totals include all sizes in each group.</p>
      <div className="mt-3 space-y-2">
        {groups.map((group, index) => (
          <details key={index} open={index === 0} className="rounded-lg border border-border">
            <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">
              Design: {group.design ?? "Not specified"}
              <span className="ml-2 text-xs font-normal text-muted-foreground">· {group.count} {group.count === 1 ? "variant" : "variants"} · Total design stock: {group.stock.toLocaleString()}</span>
            </summary>
            <div className="space-y-3 border-t border-border p-3">
              {group.colors.map((color, colorIndex) => {
                const urls = [...new Set(color.variants.map((variant) => variant.imageUrl).filter((url): url is string => !!url))]
                const missingPhoto = color.variants.some((variant) => !variant.imageUrl)
                const mixed = urls.length > 1 || (urls.length > 0 && missingPhoto)
                const photos = urls.map((src, photoIndex) => ({ src, alt: `Design: ${group.design ?? "Not specified"} · Color: ${color.color ?? "Not specified"} · Photo ${photoIndex + 1}` }))
                return <section key={colorIndex} className="rounded-lg bg-muted/30 p-3">
                  <div className="flex items-center gap-3">
                    {photos.length ? <button type="button" onClick={() => setViewer(photos)} aria-label={`View photos for design ${group.design ?? "not specified"}, color ${color.color ?? "not specified"}`} className="size-12 shrink-0 overflow-hidden rounded-lg border border-border bg-muted">
                      {mixed ? <Images className="m-auto size-5 text-muted-foreground" /> : <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={photos[0].src} alt="" className="size-full object-cover" />
                      </>}
                    </button> : <span className="flex size-12 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground"><ImageOff className="size-4" /></span>}
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold">Color: {color.color ?? "Not specified"}</h3>
                      <p className="text-xs text-muted-foreground">Total color stock: {color.stock.toLocaleString()} · {mixed ? "Multiple or missing photos · View added photos" : photos.length ? "Photo added · Click to view" : "No photo added"}</p>
                    </div>
                  </div>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-muted-foreground"><tr><th scope="col" className="py-2 font-medium">Size / option</th><th scope="col" className="px-2 py-2 text-right font-medium">Price</th><th scope="col" className="py-2 text-right font-medium">Stock</th></tr></thead>
                      <tbody className="divide-y divide-border">{color.variants.map((variant) => (
                        <tr key={variant.id}>
                          <th scope="row" className="py-2 font-medium">{approvalVariantLabel(variant)}{approvalAdditionalName(variant) && <span className="block font-normal text-muted-foreground">Variant: {variant.name}</span>}{variant.sku && <span className="block font-normal text-muted-foreground">SKU: {variant.sku}</span>}{mixed && <span className="block font-normal text-muted-foreground">{variant.imageUrl ? `Photo ${urls.indexOf(variant.imageUrl) + 1}` : "No photo added"}</span>}</th>
                          <td className="px-2 py-2 text-right tabular-nums">₱{variant.price.toLocaleString()}</td>
                          <td className="py-2 text-right tabular-nums">{variant.stock.toLocaleString()}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                </section>
              })}
            </div>
          </details>
        ))}
      </div>
    </details>
    {viewer && <PhotoViewer photos={viewer} initialIndex={0} onClose={() => setViewer(null)} />}
  </>
}
