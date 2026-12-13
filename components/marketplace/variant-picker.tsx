"use client"

import { useEffect, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import type { CartItem } from "@/lib/cart-context"
import { loadVariants, type Variant } from "@/lib/variants"
import { sharedVariantPhoto } from "@/lib/variant-photo-selection"
import { availableOption, changeOption } from "@/lib/variant-choice"
import { cn } from "@/lib/utils"
import { firstFilled } from "@/lib/first-filled"
import type { Fn, Nullable } from "@/lib/types"

/**
 * What the buyer can choose for one product. With variants (scripts/28) each size has its own
 * price, stock, SKU and image; without, it's the product's single price and stock (legacy sizes
 * are names only).
 */
export type PurchaseOptions = {
  variants: Variant[]
  /** Size names from before variants existed (single price/stock) */
  legacySizes: string[]
  stock: number
}

/** Loads a product's variants, falling back to its legacy sizes and stock. */
async function fetchPurchaseOptions(productId: string): Promise<PurchaseOptions | null> {
  const supabase = createClient()
  // The product and its sizes at the same time (one wait instead of two)
  const [{ data, error }, map] = await Promise.all([
    supabase.from("products").select("stock, variations, badge, sell_until").eq("id", productId).eq("status", "approved").maybeSingle(),
    loadVariants(supabase, [productId]),
  ])
  if (error || !data || data.badge === "Interest Check" || (data.sell_until && new Date(data.sell_until) <= new Date())) return null
  if (!map) return null
  const legacy = Array.isArray(data.variations) ? data.variations.filter((v: unknown): v is string => typeof v === "string") : []
  return { variants: map.get(productId) ?? [], legacySizes: map.get(productId)?.length ? [] : legacy, stock: Number(data.stock ?? 0) }
}

// Kept for a minute: opening the same product again shows its sizes at once, and pointing at
// "Add to Cart" / "Buy" starts loading before the tap. Stock is checked again at checkout.
const KEEP_MS = 60_000
const cache = new Map<string, { at: number; promise: Promise<PurchaseOptions | null> }>()

export function loadPurchaseOptions(productId: string): Promise<PurchaseOptions | null> {
  const hit = cache.get(productId)
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.promise
  const promise = fetchPurchaseOptions(productId).catch(() => null)
  cache.set(productId, { at: Date.now(), promise })
  // A failed load isn't kept, so the next try asks again
  void promise.then((o) => { if (!o && cache.get(productId)?.promise === promise) cache.delete(productId) })
  return promise
}

/** Start loading a product's sizes early (on hover, focus or touch of a buy button) */
export function prefetchPurchaseOptions(productId: string) {
  void loadPurchaseOptions(productId)
}

export function usePurchaseOptions(productId: string, given?: PurchaseOptions) {
  const [options, setOptions] = useState<PurchaseOptions | null>(given ?? null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (given) return
    let cancelled = false
    void loadPurchaseOptions(productId).then((o) => {
      if (cancelled) return
      if (o) setOptions(o)
      else setFailed(true)
    })
    return () => { cancelled = true }
  }, [given, productId])
  return { options, failed }
}

/** The buyer's current choice: a variant (by id) or a legacy size name. */
export type Selection = { variant: Nullable<Variant>; legacySize: string | null }

function selectionStock({ sel, min, options, preOrder, base, hasVariants }: { sel: Selection; min: number; options: PurchaseOptions | null; preOrder: boolean; base: { price: number; priceMax?: number | null; image: string; badge: CartItem["badge"] }; hasVariants: boolean }) {
  const price = sel.variant ? sel.variant.price : min
  const stock = sel.variant ? sel.variant.stock : options?.stock ?? 0
  const maxQty = preOrder ? 99 : Math.max(0, stock)
  const soldOut = base.badge === "Sold Out" || (!preOrder && !!options && (sel.variant ? sel.variant.stock < 1 : hasVariants ? options.variants.every((v) => v.stock < 1) : stock < 1))
  return { price, stock, maxQty, soldOut }
}

/** Everything the page shows for the current choice — price, stock, SKU, image, availability. */
export function describeSelection(
  base: { price: number; priceMax?: number | null; image: string; badge: CartItem["badge"] },
  options: PurchaseOptions | null,
  sel: Selection,
) {
  const preOrder = base.badge === "Pre-Order"
  const hasVariants = !!options?.variants.length
  const needsChoice = !!options && (hasVariants ? !sel.variant : options.legacySizes.length > 0 && !sel.legacySize)
  const prices = hasVariants ? options.variants.map((v) => v.price) : [base.price, Number(base.priceMax ?? base.price)]
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const { price, stock, maxQty, soldOut } = selectionStock({ sel, min, options, preOrder, base, hasVariants })
  return {
    hasVariants, needsChoice, preOrder, soldOut, maxQty, price,
    /** A price range is showing because the sizes are priced differently and none is picked yet */
    priceVaries: !sel.variant && min !== max,
    /** Before a size is chosen: the range; after: the exact price */
    priceLabel: sel.variant || min === max ? `₱${price.toLocaleString()}` : `₱${min.toLocaleString()} – ₱${max.toLocaleString()}`,
    stockLabel: !options ? "Loading…" : preOrder ? "Pre-order" : needsChoice ? `${hasVariants ? options.variants.reduce((n, v) => n + v.stock, 0) : stock} in stock across sizes` : soldOut ? "Out of stock" : `${stock} in stock`,
    sku: sel.variant?.sku ?? null,
    image: firstFilled(sel.variant?.imageUrl, base.image),
  }
}

/** Option names in display order: Design first, then others (Color...), Size last. */
export function optionNames(variants: Variant[]): string[] {
  const names: string[] = []
  for (const v of variants) for (const k of Object.keys(v.options)) if (!names.includes(k)) names.push(k)
  const rank = (n: string) => { const l = n.trim().toLowerCase(); return l === "design" ? 0 : l === "color" ? 1 : l === "size" ? 2 : 3 }
  return names.map((n, i) => ({ n, i })).sort((a, b) => rank(a.n) - rank(b.n) || a.i - b.i).map((x) => x.n)
}
export const usesOptionRows = (options: PurchaseOptions) => {
  const names = Object.keys(options.variants[0]?.options ?? {})
  return names.length > 0 && options.variants.every((v) =>
    Object.keys(v.options).length === names.length && names.every((name) => !!v.options[name]))
}

/** Size buttons; sold-out sizes are shown but can't be picked (pre-orders aren't limited by stock). */
export function VariantPicker({
  options,
  selection,
  onSelect,
  preOrder,
  onPreview,
}: {
  options: PurchaseOptions
  selection: Selection
  onSelect: Fn<[sel: Selection]>
  preOrder: boolean
  /** Called with the photo of a tapped option value (or null) so the page can show it before every option is chosen */
  onPreview?: Fn<[url: string | null]>
}) {
  const [partial, setPartial] = useState<Record<string, string>>({})
  const chip = (key: string, label: string, active: boolean, disabled: boolean, onClick: () => void) => (
    <button key={key} type="button" role="radio" aria-checked={active} disabled={disabled} onClick={onClick}
      className={cn("inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
        active ? "border-primary bg-primary/10 text-primary" : "border-border bg-background text-foreground hover:border-primary/40",
        disabled && "cursor-not-allowed border-dashed text-muted-foreground line-through opacity-60 hover:border-border")}>
      {label}
    </button>
  )
  if (usesOptionRows(options)) {
    const names = optionNames(options.variants)
    const chosen = selection.variant ? selection.variant.options : partial
    const buyable = (v: Variant) => preOrder || v.stock > 0
    const choose = (name: string, value: string) => {
      const next = changeOption(names, chosen, name, value)
      const matches = (v: Variant, want: Record<string, string>) => Object.entries(want).every(([k, x]) => v.options[k] === x)
      const candidates = options.variants.filter((v) => matches(v, next))
      const best = names.every((n) => next[n]) ? candidates.find(buyable) : undefined
      const preview = best ? best.imageUrl : sharedVariantPhoto(candidates)
      if (best) { setPartial({}); onSelect({ variant: best, legacySize: null }) }
      else { setPartial(next); if (selection.variant) onSelect({ variant: null, legacySize: null }) }
      onPreview?.(preview)
    }
    return (
      <div className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">Choose options in order. Gray options are unavailable for the choices above{preOrder ? "." : " or out of stock."}</p>
        {names.map((name) => {
          const values = [...new Set(options.variants.map((v) => v.options[name]).filter(Boolean))]
          return (
            <div key={name}>
              <p className="mb-1.5 text-xs font-semibold text-muted-foreground">
                {name}: {chosen[name] ? <span className="text-foreground">{chosen[name]}</span> : <span className="text-amber-700 dark:text-amber-300">choose one</span>}
              </p>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={name}>
                {values.map((value) => {
                  const priorNames = names.slice(0, names.indexOf(name))
                  const prior = Object.fromEntries(priorNames.filter((n) => chosen[n]).map((n) => [n, chosen[n]]))
                  const disabled = priorNames.some((n) => !chosen[n]) || !availableOption(options.variants, name, value, prior, preOrder)
                  return chip(value, value, chosen[name] === value, disabled, () => choose(name, value))
                })}
              </div>
            </div>
          )
        })}
      </div>
    )
  }
  if (options.variants.length) {
    return (
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Size">
        {options.variants.map((v) => chip(v.id, v.name, selection.variant?.id === v.id, !preOrder && v.stock < 1,
          () => onSelect({ variant: v, legacySize: null })))}
      </div>
    )
  }
  if (options.legacySizes.length) {
    return (
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Size">
        {options.legacySizes.map((s) => chip(s, s, selection.legacySize === s, false, () => onSelect({ variant: null, legacySize: s })))}
      </div>
    )
  }
  return null
}
