"use client"

import Image from "@/components/ui/smart-image"
import Link from "next/link"
import { useState } from "react"
import { ShoppingCart, Zap, CheckCircle2, MapPin } from "lucide-react"
import { cn } from "@/lib/utils"
import { ProductOptionsSheet } from "@/components/marketplace/product-options-sheet"
import { prefetchPurchaseOptions } from "@/components/marketplace/variant-picker"
import { RatingSummary } from "@/components/reviews/stars"
import { priceRangeLabel } from "@/lib/variants"
import { CAMPUS_LABELS, CAMPUS_SHORT_LABELS } from "@/lib/roles"
import { useProductSale } from "@/lib/sales-context"
import { salePrice } from "@/lib/sales"
import { lookUp } from "@/lib/look-up"
import type { ProductSaleView } from "@/lib/sales-context"
import type { Nullable } from "@/lib/types"

export type ProductBadge = "Available" | "Pre-Order" | "Interest Check" | "Sold Out"

export type Product = {
  id: string
  name: string
  /** Lowest price; priceMax is the highest when sizes are priced differently */
  price: number
  priceMax?: number | null
  seller: string
  sellerId?: string
  /** Campus of the selling store (seller_profiles.campus) */
  campus?: string | null
  image: string
  badge: ProductBadge
  rating?: number
  ratingCount?: number
  sold?: number
  stock?: number
  /** Last day the seller sells this item (scripts/38) */
  sellUntil?: string | null
  /** Listed in the last few days (lib/products.ts NEW_FOR_DAYS): a "New" tag */
  isNew?: boolean
}

/** "Ends today" / "Ends in 2 days" for items whose sale ends within a week. */
/** "Ends today" / "Ends in 3 days"; interest checks and pre-orders always show when they close */
/** "ends today" / "ends tomorrow" / "ends in 3 days" for a store sale */
function saleEndsIn(endsAt: string) {
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })
  const days = Math.round((Date.parse(day(new Date(endsAt))) - Date.parse(day(new Date()))) / 86_400_000)
  return days <= 0 ? "ends today" : days === 1 ? "ends tomorrow" : `ends in ${days} days`
}

function saleEndsLabel(until?: string | null, badge?: string) {
  if (!until) return null
  const ms = new Date(until).getTime() - Date.now()
  if (!(ms > 0)) return null
  const days = Math.ceil(ms / 86400e3)
  if (days > 7) {
    if (badge !== "Interest Check" && badge !== "Pre-Order") return null
    return `Closes ${new Date(until).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric" })}`
  }
  return days <= 1 ? "Ends today" : `Ends in ${days} days`
}

const BADGE_STYLES: Record<ProductBadge, string> = {
  "Available":      "bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Pre-Order":      "bg-gold/15 text-amber-800 border border-gold/30 dark:text-gold",
  "Interest Check": "bg-primary/10 text-primary border border-primary/20",
  "Sold Out":       "bg-muted text-muted-foreground border border-border",
}

/** Add to Cart / Buy open the size + quantity sheet (it loads the product's sizes and stock). */
function BuyerActions({ product }: { product: Product }) {
  const [sheet, setSheet] = useState<"cart" | "buy" | null>(null)
  const [added, setAdded] = useState(false)
  const open = (mode: "cart" | "buy") => (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setSheet(mode)
  }
  // Start loading the sizes when a buy button is pointed at, focused or touched
  const early = () => prefetchPurchaseOptions(product.id)
  return (
    <div className="mt-2 flex gap-1.5" onClick={(e) => e.preventDefault()} onPointerEnter={early} onFocus={early} onTouchStart={early}>
      <button
        onClick={open("cart")}
        className={cn(
          "flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-semibold transition-all active:scale-95",
          added
            ? "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30"
            : "border border-primary/20 bg-primary/8 text-primary hover:bg-primary/15",
        )}
      >
        {added ? <CheckCircle2 className="size-3" /> : <ShoppingCart className="size-3" />}
        {added ? "Added!" : "Add to Cart"}
      </button>
      <button
        onClick={open("buy")}
        className="flex items-center justify-center gap-1 rounded-lg border border-gold/30 bg-gold/10 px-2.5 py-1.5 text-xs font-semibold text-amber-700 transition-all hover:bg-gold/20 active:scale-95 dark:text-gold"
      >
        <Zap className="size-3" /> Buy
      </button>
      {sheet && (
        <ProductOptionsSheet
          product={{ id: product.id, sellerId: product.sellerId, name: product.name, seller: product.seller, price: product.price, priceMax: product.priceMax, image: product.image, badge: product.badge }}
          mode={sheet}
          onClose={() => setSheet(null)}
          onAdded={() => { setAdded(true); setTimeout(() => setAdded(false), 1500) }}
        />
      )}
    </div>
  )
}

function ProductCardPhoto({ product, sale, readOnly }: { product: Product; sale: Nullable<ProductSaleView>; readOnly: boolean }) {
  return (
    <div className="relative aspect-square w-full overflow-hidden bg-muted">
      <Image src={product.image} alt={product.name} fill
        className="object-cover transition-transform duration-300 group-hover:scale-105" sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 240px" />
      {/* Which campus the seller is from */}
      {product.campus && (
        <span title={lookUp(CAMPUS_LABELS, product.campus) ?? product.campus}
          className="absolute left-1.5 top-1.5 z-10 flex max-w-[calc(100%-0.75rem)] items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
          <MapPin className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{lookUp(CAMPUS_SHORT_LABELS, product.campus) ?? product.campus}</span>
          <span className="sr-only"> — {lookUp(CAMPUS_LABELS, product.campus) ?? product.campus}</span>
        </span>
      )}
      {sale && (
        <span className={cn("absolute right-1.5 top-1.5 z-10 rounded-full px-2 py-0.5 text-[10px] font-bold text-white shadow", sale.applies ? "bg-rose-600" : "bg-rose-600/60")}
          title={sale.sale.name}>
          −{sale.sale.percent_off}%
        </span>
      )}
      {product.isNew && (
        <span className="absolute bottom-1.5 right-1.5 z-10 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white shadow">New</span>
      )}
      {saleEndsLabel(product.sellUntil, product.badge) && (
        <span suppressHydrationWarning className="absolute bottom-1.5 left-1.5 z-10 rounded-full bg-amber-700 px-2 py-0.5 text-[10px] font-bold text-white shadow">
          {saleEndsLabel(product.sellUntil, product.badge)}
        </span>
      )}
      {!readOnly && (
        <div className="absolute inset-0 hidden items-center justify-center bg-primary/30 opacity-0 transition-opacity group-hover:opacity-100 lg:flex">
          <span className="rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground shadow">
            Quick View
          </span>
        </div>
      )}
    </div>
  )
}

/** `readOnly`: seller preview — no link to the buyer product page, no cart/buy buttons. */
export function ProductCard({ product, readOnly = false }: { product: Product; readOnly?: boolean }) {
  // A running store sale (scripts/53); its price only shows to buyers it applies to
  const sale = useProductSale(product.id, product.sellerId)
  const onSale = !!sale?.applies && product.badge !== "Interest Check"
  const content = (
    <>
      <ProductCardPhoto product={product} sale={sale} readOnly={readOnly} />

      <div className="flex flex-1 flex-col gap-1 p-3">
        <p className="line-clamp-2 text-xs font-medium leading-tight text-foreground sm:text-sm">{product.name}</p>
        <p className="text-[11px] text-muted-foreground">{product.seller}</p>
        <RatingSummary avg={product.rating ?? 0} count={product.ratingCount ?? 0} />

        <div className="mt-auto pt-1">
          {onSale ? (
            <span className="flex flex-wrap items-baseline gap-x-1.5">
              <span className="text-sm font-bold text-rose-600 sm:text-base dark:text-rose-400">
                {priceRangeLabel(salePrice(product.price, sale.sale.percent_off), undefined, product.priceMax != null ? salePrice(product.priceMax, sale.sale.percent_off) : null)}
              </span>
              <span className="text-[11px] text-muted-foreground line-through">{priceRangeLabel(product.price, undefined, product.priceMax)}</span>
            </span>
          ) : (
            <span className="text-sm font-bold text-gold sm:text-base">{product.badge === "Interest Check" && !(product.price > 0) ? "Interest check" : priceRangeLabel(product.price, undefined, product.priceMax)}</span>
          )}
          {sale && <p className="truncate text-[10px] font-medium text-rose-600 dark:text-rose-400">{sale.sale.name}{!sale.applies ? (sale.soldOut ? " · limit reached" : " · not for your account") : ` · ${saleEndsIn(sale.sale.ends_at)}`}</p>}
        </div>

        <div className="flex items-center justify-between">
          <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold", BADGE_STYLES[product.badge])}>
            {product.badge}
          </span>
          {!!product.sold && (
            <span className="text-[10px] text-muted-foreground">{product.sold} sold</span>
          )}
        </div>

        {/* Buttons/divs only, never nested <a> */}
        {!readOnly && product.badge !== "Interest Check" && <BuyerActions product={product} />}
        {!readOnly && product.badge === "Interest Check" && <p className="mt-2 rounded-lg bg-primary/5 px-2 py-1.5 text-center text-xs font-medium text-primary">Not for sale yet · Tap to say you&apos;re interested</p>}
      </div>
    </>
  )

  const cardClass = "group relative flex flex-col overflow-hidden rounded-xl border border-primary/10 bg-card shadow-sm"
  if (readOnly) return <div className={cardClass}>{content}</div>
  return (
    <Link
      href={`/marketplace/product/${product.id}`}
      className={cn(cardClass, "transition-all duration-200 hover:-translate-y-1 hover:border-primary/25 hover:shadow-lg hover:shadow-primary/10 active:scale-[0.98]")}
    >
      {content}
    </Link>
  )
}
