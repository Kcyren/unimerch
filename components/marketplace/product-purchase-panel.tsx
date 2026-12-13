"use client"

import Image from "@/components/ui/smart-image"
import { useRef, useState } from "react"
import { Check, Package, ShoppingCart, Zap } from "lucide-react"
import { useRouter } from "next/navigation"
import { useCart } from "@/lib/cart-context"
import { BUY_NOW_CHECKOUT, setBuyNowItem } from "@/lib/buy-now"
import { VariantPicker, describeSelection, usesOptionRows, type PurchaseOptions, type Selection } from "@/components/marketplace/variant-picker"
import { QuantityStepper, cartLine, type SheetProduct } from "@/components/marketplace/product-options-sheet"
import { cn } from "@/lib/utils"
import { selectionForPhoto, variantsForPhoto } from "@/lib/variant-photo-selection"
import { PhotoViewer } from "@/components/ui/photo-viewer"
import { BadgePercent } from "lucide-react"
import { useProductSale } from "@/lib/sales-context"
import { salePrice } from "@/lib/sales"
import { saleAudience } from "@/lib/sales-data"
import { priceRangeLabel } from "@/lib/variants"
import type { ProductSaleView } from "@/lib/sales-context"
import type { ReactNode } from "react"
import type { Nullable } from "@/lib/types"

function SaleNotice({ sale, saleEnds }: { sale: ProductSaleView; saleEnds: string | null }) {
  return (
    <div className={cn("mt-2 rounded-lg border px-3 py-2 text-xs", sale.applies ? "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200" : "border-border bg-muted/40 text-muted-foreground")}>
      <p className="flex items-center gap-1.5 font-semibold"><BadgePercent className="size-4" />{sale.sale.name} · {sale.sale.percent_off}% off <span className="font-normal">until {saleEnds}</span></p>
      {sale.soldOut ? <p className="mt-0.5">The sale limit has been reached, so this is the normal price.</p>
        : !sale.applies ? <p className="mt-0.5">Sale for {saleAudience(sale.sale)} only. You pay the normal price.</p>
        : <p className="mt-0.5">
            {[saleAudience(sale.sale) && `For ${saleAudience(sale.sale)}`, sale.sale.max_per_buyer && `up to ${sale.sale.max_per_buyer} per buyer at this price`].filter(Boolean).join(" · ") || "Applied automatically at checkout."}
          </p>}
    </div>
  )
}

function ChosenSizeLabel({ options, sel }: { options: PurchaseOptions; sel: Selection }) {
  return (
    <p className={cn("mb-1.5 text-xs font-semibold text-muted-foreground", usesOptionRows(options) && "hidden")}>
      Size {sel.variant || sel.legacySize ? <span className="text-foreground">· {sel.variant?.name ?? sel.legacySize}</span> : <span className="text-amber-700 dark:text-amber-300">· choose one</span>}
    </p>
  )
}

function StockLine({ d }: { d: { hasVariants: boolean; needsChoice: boolean; preOrder: boolean; soldOut: boolean; maxQty: number; price: number; priceVaries: boolean; priceLabel: string; stockLabel: string; sku: string | null; image: string } }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" aria-live="polite">
      <span className={cn(d.soldOut ? "text-destructive" : d.needsChoice ? "text-muted-foreground" : "text-emerald-700 dark:text-emerald-400")}>{d.stockLabel}</span>
      {d.sku && <span className="text-xs text-muted-foreground">SKU: <span className="font-medium text-foreground">{d.sku}</span></span>}
    </div>
  )
}

function saleTexts({ sel, options, product, sale }: { sel: Selection; options: PurchaseOptions; product: SheetProduct; sale: Nullable<ProductSaleView> }) {
  const listPrices = sel.variant ? [sel.variant.price] : options.variants.length ? options.variants.map((v) => v.price) : [product.price, Number(product.priceMax ?? product.price)]
  const saleLabel = sale ? priceRangeLabel(Math.min(...listPrices.map((p) => salePrice(p, sale.sale.percent_off))), undefined, Math.max(...listPrices.map((p) => salePrice(p, sale.sale.percent_off)))) : null
  const saleEnds = sale ? new Date(sale.sale.ends_at).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null
  return { saleLabel, saleEnds }
}

function AddToCartLabel({ added, d }: { added: number | null; d: { hasVariants: boolean; needsChoice: boolean; preOrder: boolean; soldOut: boolean; maxQty: number; price: number; priceVaries: boolean; priceLabel: string; stockLabel: string; sku: string | null; image: string } }) {
  return added ? <><Check className="size-4" />Added {added} to cart</> : d.soldOut ? "Sold Out" : d.needsChoice ? "Choose options" : <><ShoppingCart className="size-4" />Add to Cart</>
}

function purchaseLimits({ picked, d, maxQty, quantity, options }: { picked: string | null; d: { hasVariants: boolean; needsChoice: boolean; preOrder: boolean; soldOut: boolean; maxQty: number; price: number; priceVaries: boolean; priceLabel: string; stockLabel: string; sku: string | null; image: string }; maxQty: number | undefined; quantity: number; options: PurchaseOptions }) {
  const shownImage = picked ?? d.image
  const allowed = maxQty === undefined ? d.maxQty : Math.min(d.maxQty, maxQty)
  const qty = Math.min(Math.max(1, quantity), Math.max(1, allowed))
  const blocked = d.soldOut || d.needsChoice || maxQty === 0
  const hasChoices = d.hasVariants || options.legacySizes.length > 0
  return { shownImage, allowed, qty, blocked, hasChoices }
}

function SharedPhotoNote({ picked, options, sel }: { picked: string | null; options: PurchaseOptions; sel: Selection }) {
  return (
    picked && variantsForPhoto(options.variants, picked).length > 1 && !sel.variant && (
      <p className="text-xs text-muted-foreground">This photo is shared by multiple options. Choose your options below.</p>
    )
  )
}

function PriceBlock({ sale, interest, saleLabel, d, product, saleEnds }: { sale: Nullable<ProductSaleView>; interest: ReactNode; saleLabel: string | null; d: { hasVariants: boolean; needsChoice: boolean; preOrder: boolean; soldOut: boolean; maxQty: number; price: number; priceVaries: boolean; priceLabel: string; stockLabel: string; sku: string | null; image: string }; product: SheetProduct; saleEnds: string | null }) {
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        {sale?.applies && !interest ? (
          <>
            <p className="text-3xl font-bold text-rose-600 dark:text-rose-400" aria-live="polite">{saleLabel}</p>
            <p className="text-lg text-muted-foreground line-through">{d.priceLabel}</p>
          </>
        ) : (
          <p className="text-3xl font-bold text-gold" aria-live="polite">{interest && !(product.price > 0) ? "Interest check" : d.priceLabel}</p>
        )}
        {d.priceVaries && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">Price may vary</span>
        )}
      </div>
      {sale && !interest && (
        <SaleNotice sale={sale} saleEnds={saleEnds} />
      )}
      {!interest && d.needsChoice && <p className="mt-0.5 text-xs text-muted-foreground">Choose your options to see the exact price and stock.</p>}
    </div>
  )
}

/**
 * Product page body: image, price, stock, SKU, size picker, quantity and Add to Cart / Buy Now.
 * Before a size is picked it shows the price range and asks for a size; once picked, everything
 * switches to that exact variant (its price, stock, SKU and image) and the buttons turn on.
 */
export function ProductPurchasePanel({
  product,
  images = [],
  options,
  header,
  details,
  footer,
  interest,
  maxQty,
}: {
  /** Max per buyer still allowed (scripts/55); caps the quantity. 0 = the buyer has reached it */
  maxQty?: number
  product: SheetProduct
  /** The product's photo gallery; a photo tied to one variant selects it when tapped */
  images?: string[]
  options: PurchaseOptions
  header: React.ReactNode
  details: React.ReactNode
  footer?: React.ReactNode
  interest?: React.ReactNode
}) {
  const router = useRouter()
  const { addItem } = useCart()
  const [sel, setSel] = useState<Selection>({ variant: null, legacySize: null })
  const [quantity, setQuantity] = useState(1)
  const [added, setAdded] = useState<number | null>(null)
  // A photo the buyer tapped; cleared when they pick a variant so the page follows that variant's photo
  const [picked, setPicked] = useState<string | null>(null)
  const [pickerVersion, setPickerVersion] = useState(0)
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)

  const d = describeSelection(product, options, sel)
  // A running store sale (scripts/53): its price shows to the buyers it applies to; checkout charges it
  const sale = useProductSale(product.id, product.sellerId)
  const { saleLabel, saleEnds } = saleTexts({ sel, options, product, sale })
  const gallery = Array.from(new Set([...images, ...options.variants.map((v) => v.imageUrl).filter((u): u is string => !!u)]))
  const { shownImage, allowed, qty, blocked, hasChoices } = purchaseLimits({ picked, d, maxQty, quantity, options })

  function pickPhoto(url: string) {
    setPicked(url)
    const action = selectionForPhoto(options.variants, url, sel.variant)
    if (action.type === "select") {
      setSel({ variant: action.variant, legacySize: null })
      setQuantity(1)
    } else if (action.type === "clear") {
      setSel({ variant: null, legacySize: null })
      setPickerVersion((version) => version + 1)
      setQuantity(1)
    }
  }
  const step = (dir: 1 | -1) => {
    if (gallery.length < 2) return
    const i = Math.max(0, gallery.indexOf(shownImage))
    pickPhoto(gallery[(i + dir + gallery.length) % gallery.length])
  }
  const touchX = useRef<number | null>(null)
  const swiped = useRef(false)
  const viewerPhotos = Array.from(new Set([...gallery, shownImage].filter(Boolean))).map((src, index) => ({ src, alt: `${product.name} photo ${index + 1}` }))
  function add() {
    if (blocked) return
    addItem(cartLine(product, sel, d.price, qty))
    setAdded(qty)
    setTimeout(() => setAdded(null), 1800)
  }
  function buy() {
    if (blocked) return
    // Check out just this variant; the cart (and what's ticked in it) is left alone
    setBuyNowItem(cartLine(product, sel, d.price, qty))
    router.push(BUY_NOW_CHECKOUT)
  }

  return (
    <div className="grid gap-8 sm:grid-cols-2">
      {/* Swipe or tap a thumbnail to change the photo. */}
      <div className="flex flex-col gap-2">
        <button type="button" disabled={!shownImage} aria-label={`View larger photo of ${product.name}`} className="relative aspect-square overflow-hidden rounded-2xl bg-muted disabled:cursor-default"
          onClick={() => { if (swiped.current) { swiped.current = false; return } setViewerIndex(viewerPhotos.findIndex((photo) => photo.src === shownImage)) }}
          onTouchStart={(e) => { swiped.current = false; touchX.current = e.touches[0].clientX }}
          onTouchEnd={(e) => { if (touchX.current == null) return; const dx = e.changedTouches[0].clientX - touchX.current; touchX.current = null; if (Math.abs(dx) > 40) { swiped.current = true; step(dx < 0 ? 1 : -1) } }}>
          {shownImage ? (
            <Image key={shownImage} src={shownImage} alt={sel.variant ? `${product.name} — ${sel.variant.name}` : product.name} fill className="object-cover" sizes="(max-width: 640px) 100vw, 50vw" />
          ) : (
            <div className="flex h-full items-center justify-center"><Package className="size-16 text-muted-foreground/30" /></div>
          )}
        </button>
        {viewerIndex !== null && <PhotoViewer photos={viewerPhotos} initialIndex={viewerIndex} onClose={() => setViewerIndex(null)} />}
        {gallery.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {gallery.map((url) => (
              <button key={url} type="button" onClick={() => pickPhoto(url)} aria-label="Show photo" aria-current={url === shownImage}
                className={cn("relative size-16 shrink-0 overflow-hidden rounded-lg border-2 bg-muted", url === shownImage ? "border-primary" : "border-transparent hover:border-primary/40")}>
                <Image src={url} alt="" fill className="object-cover" sizes="64px" />
              </button>
            ))}
          </div>
        )}
        <SharedPhotoNote picked={picked} options={options} sel={sel} />
      </div>

      <div className="flex flex-col gap-4">
        {header}

        <PriceBlock sale={sale} interest={interest} saleLabel={saleLabel} d={d} product={product} saleEnds={saleEnds} />

        {details}

        {!interest && hasChoices && (
          <div>
            <ChosenSizeLabel options={options} sel={sel} />
            <VariantPicker key={pickerVersion} options={options} selection={sel} preOrder={d.preOrder} onPreview={setPicked} onSelect={(s) => { setSel(s); setPicked(null); setQuantity(1) }} />
          </div>
        )}

        {!interest && <StockLine d={d} />}

        {!interest && !d.soldOut && (
          <div className="flex items-center gap-3">
            <p className="text-sm font-medium text-foreground">Quantity</p>
            <QuantityStepper value={qty} max={Math.max(1, allowed)} onChange={setQuantity} />
          </div>
        )}

        {interest ? <div className="space-y-2"><p className="text-sm text-muted-foreground">Let the seller know you are interested. This is not an order and no payment is required.</p>{interest}</div> : <div className="flex gap-2">
          <button type="button" onClick={add} disabled={blocked}
            className={cn("flex flex-1 items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground",
              added ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "border border-primary/20 bg-primary/8 text-primary hover:bg-primary/15")}>
            <AddToCartLabel added={added} d={d} />
          </button>
          <button type="button" onClick={buy} disabled={blocked}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-semibold text-primary-foreground transition-all hover:bg-primary/90 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground">
            <Zap className="size-4" />Buy Now
          </button>
        </div>}

        {footer}
      </div>
    </div>
  )
}
