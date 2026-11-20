"use client"

import { useState } from "react"
import { ImageOff, Images } from "lucide-react"
import { approvalAdditionalName, approvalVariantGroups, approvalVariantLabel } from "@/lib/approval-variants"
import { PhotoViewer, type ViewerPhoto } from "@/components/ui/photo-viewer"
import type { Variant } from "@/lib/variants"

const peso = (n: number) => `₱${n.toLocaleString()}`
const NO_OPTIONS = "No additional options"
type Group = ReturnType<typeof approvalVariantGroups>[number]
type Color = Group["colors"][number]

/** A color with just one variant and no size: one line is enough */
const isPlain = (c: Color) => c.variants.length === 1 && approvalVariantLabel(c.variants[0]) === NO_OPTIONS

/**
 * A product's designs, sizes and stock. `productName` (Product Monitor): one compact "Sizes & stock"
 * line inside that product's card, naming the product so it's clear whose sizes they are.
 */
export function ApprovalVariantGroups({ variants, productName }: { variants: Variant[]; productName?: string }) {
  const groups = approvalVariantGroups(variants)
  const totalStock = groups.reduce((sum, group) => sum + group.stock, 0)
  const [viewer, setViewer] = useState<ViewerPhoto[] | null>(null)

  /** Photos of one color, and a small thumbnail that opens them */
  function photosOf(group: Group, color: Color) {
    const urls = [...new Set(color.variants.map((v) => v.imageUrl).filter((url): url is string => !!url))]
    const missing = color.variants.some((v) => !v.imageUrl)
    const mixed = urls.length > 1 || (urls.length > 0 && missing)
    const photos = urls.map((src, i) => ({ src, alt: `Design ${group.design ?? "not specified"} · ${color.color ?? "no color"} · photo ${i + 1}` }))
    const thumb = (size: "sm" | "md") => {
      const box = size === "sm" ? "size-9" : "size-11"
      return photos.length
        ? <button type="button" onClick={() => setViewer(photos)} aria-label={`View photos for design ${group.design ?? "not specified"}, color ${color.color ?? "not specified"}`}
            className={`${box} shrink-0 overflow-hidden rounded-lg border border-border bg-muted hover:ring-2 hover:ring-primary/30`}>
            {mixed ? <Images className="m-auto size-4 text-muted-foreground" /> : <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photos[0].src} alt="" className="size-full object-cover" />
            </>}
          </button>
        : <span className={`${box} flex shrink-0 items-center justify-center rounded-lg border border-dashed border-border text-muted-foreground`} title="No photo added"><ImageOff className="size-4" aria-label="No photo added" /></span>
    }
    return { urls, mixed, thumb }
  }

  return <>
    {!productName && <p className="mt-2 text-sm font-semibold">Total stock for this product: {totalStock.toLocaleString()}</p>}
    <details className={productName ? "rounded-lg bg-muted/30 px-3 py-2" : "mt-2 rounded-lg border border-border p-3"}>
      <summary className="cursor-pointer text-sm font-medium">
        {productName
          ? <>Sizes &amp; stock <span className="text-muted-foreground">({variants.length} {variants.length === 1 ? "option" : "options"} · {totalStock.toLocaleString()} in stock)</span></>
          : <>{variants.length} {variants.length === 1 ? "variant" : "variants"} · View designs, sizes and stock</>}
      </summary>
      <div className="mt-3 space-y-2">
        {groups.map((group, index) => {
          const plain = group.colors.every(isPlain)
          return (
            <details key={index} open={index === 0} className="overflow-hidden rounded-lg border border-border">
              <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-2 bg-muted/30 px-3 py-2 text-sm">
                <span className="font-semibold">Design: {group.design ?? "Not specified"}</span>
                <span className="text-xs text-muted-foreground">{group.colors.length} {group.colors.length === 1 ? "color" : "colors"} · {group.stock.toLocaleString()} in stock</span>
              </summary>

              {plain ? (
                // Colors without sizes: one row each
                <table className="w-full text-left text-sm">
                  <thead className="border-y border-border text-xs text-muted-foreground">
                    <tr><th scope="col" className="px-3 py-1.5 font-medium">Color</th><th scope="col" className="px-3 py-1.5 text-right font-medium">Price</th><th scope="col" className="px-3 py-1.5 text-right font-medium">Stock</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {group.colors.map((color, ci) => {
                      const v = color.variants[0]
                      return (
                        <tr key={ci}>
                          <th scope="row" className="px-3 py-2 font-medium">
                            <span className="flex items-center gap-2.5">
                              {photosOf(group, color).thumb("sm")}
                              <span className="min-w-0">{color.color ?? "Not specified"}{v.sku && <span className="block text-xs font-normal text-muted-foreground">SKU {v.sku}</span>}</span>
                            </span>
                          </th>
                          <td className="px-3 py-2 text-right tabular-nums">{peso(v.price)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{v.stock.toLocaleString()}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              ) : (
                <div className="divide-y divide-border">
                  {group.colors.map((color, ci) => {
                    const p = photosOf(group, color)
                    return (
                      <section key={ci} className="px-3 py-2.5">
                        <div className="flex items-center gap-2.5">
                          {p.thumb("md")}
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold">{color.color ?? "No color"}</h3>
                            <p className="text-xs text-muted-foreground">{color.stock.toLocaleString()} in stock{p.mixed ? " · different photos per size" : ""}</p>
                          </div>
                          {isPlain(color) && <p className="ml-auto text-right text-sm tabular-nums">{peso(color.variants[0].price)}</p>}
                        </div>
                        {!isPlain(color) && (
                          <table className="mt-2 w-full text-left text-xs">
                            <thead className="text-muted-foreground"><tr><th scope="col" className="py-1 font-medium">Size / option</th><th scope="col" className="px-2 py-1 text-right font-medium">Price</th><th scope="col" className="py-1 text-right font-medium">Stock</th></tr></thead>
                            <tbody className="divide-y divide-border">{color.variants.map((variant) => (
                              <tr key={variant.id}>
                                <th scope="row" className="py-1.5 font-medium">
                                  {approvalVariantLabel(variant).replace(/^Size: /, "")}
                                  {approvalAdditionalName(variant) && <span className="block font-normal text-muted-foreground">Variant: {variant.name}</span>}
                                  {variant.sku && <span className="block font-normal text-muted-foreground">SKU {variant.sku}</span>}
                                  {p.mixed && <span className="block font-normal text-muted-foreground">{variant.imageUrl ? `Photo ${p.urls.indexOf(variant.imageUrl) + 1}` : "No photo"}</span>}
                                </th>
                                <td className="px-2 py-1.5 text-right tabular-nums">{peso(variant.price)}</td>
                                <td className="py-1.5 text-right tabular-nums">{variant.stock.toLocaleString()}</td>
                              </tr>
                            ))}</tbody>
                          </table>
                        )}
                      </section>
                    )
                  })}
                </div>
              )}
            </details>
          )
        })}
      </div>
    </details>
    {viewer && <PhotoViewer photos={viewer} initialIndex={0} onClose={() => setViewer(null)} />}
  </>
}
