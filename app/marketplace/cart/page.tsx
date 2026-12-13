"use client"

import Link from "next/link"
import Image from "@/components/ui/smart-image"
import { use, useEffect, useMemo, useRef, useState } from "react"
import { Minus, Plus, Trash2, ShoppingBag, ChevronRight, AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { lineKey, useCart } from "@/lib/cart-context"
import { shopKey } from "@/lib/buy-now"
import { useSaleQuote } from "@/lib/use-sale-quote"
import { LinePrice, SavingsRow } from "@/components/marketplace/sale-price"
import { toast } from "@/components/ui/toaster"
import { useCartStock } from "@/lib/use-cart-stock"
import { BackInStockButton } from "@/components/marketplace/product-extras"
import { lookUp } from "@/lib/look-up"
import type { Nullish } from "@/lib/types"

const BADGE_STYLES: Record<string, string> = {
  "Available": "bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300",
  "Pre-Order": "bg-gold/15 text-amber-800 border border-gold/30 dark:text-gold",
  "Interest Check": "bg-primary/10 text-primary border border-primary/20",
  "Sold Out": "bg-muted text-muted-foreground border border-border",
}

const SWIPE_DELETE_PX = 90

/** The line's total: from the sale quote, or price × quantity while there's none */
function CartLinePrice({ quote, price, quantity }: { quote: Nullish<React.ComponentProps<typeof LinePrice>["quote"]>; price: number; quantity: number }) {
  if (quote) return <LinePrice quote={quote} quantity={quantity} className="text-base" />
  return <span className="text-base font-bold text-gold">₱{(price * quantity).toLocaleString()}</span>
}

/** Drag a row left to delete it; vertical scrolling is left to the browser. */
function SwipeToDelete({ onDelete, children }: { onDelete: () => void; children: React.ReactNode }) {
  const [dx, setDx] = useState(0)
  const [dragging, setDragging] = useState(false)
  const origin = useRef<{ x: number; y: number } | null>(null)
  const swiping = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return
    origin.current = { x: e.clientX, y: e.clientY }
    swiping.current = false
  }
  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!origin.current) return
    const mx = e.clientX - origin.current.x
    const my = e.clientY - origin.current.y
    if (!swiping.current) {
      if (Math.abs(mx) < 8 || Math.abs(mx) < Math.abs(my)) return
      swiping.current = true
      e.currentTarget.setPointerCapture(e.pointerId)
      setDragging(true)
    }
    setDx(Math.min(0, mx))
  }
  function onPointerEnd() {
    const wasSwiping = swiping.current
    origin.current = null
    swiping.current = false
    setDragging(false)
    if (!wasSwiping) return
    if (dx <= -SWIPE_DELETE_PX) {
      // Removed right away; the "Undo" message brings it back
      setDx(-window.innerWidth)
      timer.current = setTimeout(onDelete, 180)
    } else {
      setDx(0)
    }
  }

  return (
    <div className="relative overflow-hidden rounded-xl">
      <div aria-hidden className={cn("absolute inset-0 flex items-center justify-end bg-destructive px-6 text-white transition-opacity", dx < 0 ? "opacity-100" : "opacity-0")}>
        <Trash2 className="size-5" />
      </div>
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        style={{ transform: `translateX(${dx}px)`, touchAction: "pan-y" }}
        className={cn("relative", !dragging && "transition-transform duration-200")}
      >
        {children}
      </div>
    </div>
  )
}

function BlockedItemsNotice({ blocked }: { blocked: number }) {
  return (
    blocked > 0 && (
      <p role="alert" className="flex items-start gap-2 rounded-xl bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        <span>{blocked === 1 ? "1 selected item has" : `${blocked} selected items have`} sold out or {blocked === 1 ? "has" : "have"} fewer left. Fix {blocked === 1 ? "it" : "them"} below (or untick {blocked === 1 ? "it" : "them"}) to check out.</span>
      </p>
    )
  )
}

export default function CartPage({ searchParams }: { searchParams: Promise<{ reorder_skipped?: string }> }) {
  const { items, loaded, addItem, removeItems, updateQty, clearCart, setSelected } = useCart()
  // Small removals happen at once with an "Undo" message instead of an "Are you sure?" pop-up
  function removeWithUndo(item: (typeof items)[number]) {
    removeItems([lineKey(item)])
    toast({ title: "Removed from cart", description: item.name, action: { label: "Undo", onClick: () => addItem(item) } })
  }

  const selectedItems = useMemo(() => items.filter((i) => i.selected !== false), [items])
  const selectedCount = selectedItems.length
  const allSelected = items.length > 0 && selectedCount === items.length
  // Store sales (scripts/53): same prices checkout will charge
  const saleLines = useMemo(() => selectedItems.map((i) => ({ productId: i.id, sellerId: i.sellerId, unitPrice: i.price, quantity: i.quantity })), [selectedItems])
  const { quotes, total: subtotal, saved } = useSaleQuote(saleLines)
  const quoteFor = (item: (typeof items)[number]) => { const i = selectedItems.indexOf(item); return i >= 0 ? quotes[i] : null }
  const selectedQty = selectedItems.reduce((s, i) => s + i.quantity, 0)
  // Live stock: sold-out or short lines are shown before checkout, not at "Place order"
  const { problems, signedIn } = useCartStock(items)
  const blocked = selectedItems.filter((i) => problems.has(lineKey(i))).length

  // Set by the Reorder button when some past items are no longer sold
  const reorderSkipped = Number(use(searchParams).reorder_skipped) || 0

  const selectAllRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = selectedCount > 0 && !allSelected
  }, [selectedCount, allSelected])

  function toggleAll() {
    setSelected(items.map(lineKey), !allSelected)
  }
  function deleteAll() {
    const before = [...items]
    clearCart()
    toast({ title: `Cart cleared (${before.length} item${before.length === 1 ? "" : "s"})`, action: { label: "Undo", onClick: () => [...before].reverse().forEach((i) => addItem(i)) } })
  }

  // One shop per checkout, so the buyer pays one seller one amount
  const selectedShops = new Set(selectedItems.map(shopKey)).size
  const checkoutDisabled = selectedCount === 0 || selectedShops > 1 || blocked > 0

  return (
    <div className="mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6 lg:pb-6">
      <div className="mb-6">
        <h1 className="flex items-center gap-2 font-serif text-2xl font-semibold tracking-tight text-foreground">
          <ShoppingBag className="size-6 text-primary" />
          My Cart
        </h1>
        <div className="mt-2 h-px bg-linear-to-r from-gold/60 via-gold/20 to-transparent" />
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex-1 space-y-3">
          <div className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
            <label className="flex cursor-pointer items-center gap-3">
              <input ref={selectAllRef} type="checkbox" checked={allSelected} disabled={items.length === 0} onChange={toggleAll} className="size-4 rounded accent-primary" />
              <span className="text-sm font-medium">Select All ({items.length})</span>
            </label>
            {items.length > 0 && (
              <button onClick={deleteAll} className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-destructive">
                <Trash2 className="size-3.5" />
                Delete All
              </button>
            )}
          </div>
          {reorderSkipped > 0 && (
            <p className="rounded-xl bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
              {reorderSkipped} item{reorderSkipped === 1 ? " from your past order is" : "s from your past order are"} no longer available and {reorderSkipped === 1 ? "was" : "were"} left out.
            </p>
          )}
          {selectedShops > 1 && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-amber-50 px-4 py-2.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>You selected items from {selectedShops} shops. Each shop is paid separately — select items from <span className="font-semibold">one shop</span> to check out.</span>
            </p>
          )}
          <BlockedItemsNotice blocked={blocked} />
          {items.length > 0 && <p className="px-1 text-[11px] text-muted-foreground sm:hidden">Swipe an item left to remove it.</p>}

          {!loaded ? (
            [1, 2, 3].map((i) => <div key={i} className="h-28 animate-pulse rounded-xl bg-muted" />)
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card p-12 text-center">
              <ShoppingBag className="mx-auto size-10 text-muted-foreground/40" />
              <p className="mt-3 text-sm text-muted-foreground">Your cart is empty.</p>
              <Button asChild variant="outline" className="mt-4">
                <Link href="/marketplace">Browse Marketplace</Link>
              </Button>
            </div>
          ) : (
            items.map((item) => (
              <SwipeToDelete key={lineKey(item)} onDelete={() => removeWithUndo(item)}>
                <div className="flex gap-3 rounded-xl border border-primary/10 bg-card p-3 shadow-sm transition-all hover:border-primary/20 hover:shadow-md hover:shadow-primary/5 sm:gap-4 sm:p-4">
                  <div className="flex items-center pt-1">
                    <input type="checkbox" checked={item.selected !== false} onChange={(e) => setSelected([lineKey(item)], e.target.checked)} className="size-4 rounded accent-primary" aria-label={`Select ${item.name}`} />
                  </div>
                  <div className="relative size-20 shrink-0 overflow-hidden rounded-lg bg-muted sm:size-24">
                    <Image src={item.image || "/placeholder.jpg"} alt={item.name} fill className="object-cover" draggable={false} sizes="96px" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="line-clamp-2 text-sm font-medium leading-tight text-foreground">{item.name}</p>
                      <button onClick={() => removeWithUndo(item)} className="shrink-0 rounded-lg p-1 text-muted-foreground transition-colors hover:text-destructive" aria-label={`Remove ${item.name}`}>
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                    <p className="text-xs text-muted-foreground">{item.seller}</p>
                    {item.variant && <p className="text-xs text-muted-foreground">Size: <span className="font-medium text-foreground">{item.variant}</span>{item.sku && <> · SKU {item.sku}</>}</p>}
                    <span className={cn("mt-0.5 w-fit rounded-full px-2 py-0.5 text-[10px] font-semibold", lookUp(BADGE_STYLES, item.badge) ?? BADGE_STYLES.Available)}>
                      {item.badge}
                    </span>
                    {(() => {
                      const p = problems.get(lineKey(item))
                      if (!p) return null
                      if (p.kind === "short") return (
                        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-300">
                          Only {p.left} left.
                          <button type="button" onClick={() => updateQty(lineKey(item), p.left - item.quantity)} className="rounded-full border border-amber-300 px-2 py-0.5 font-semibold hover:bg-amber-50 dark:hover:bg-amber-500/10">Change to {p.left}</button>
                        </p>
                      )
                      return (
                        <div className="mt-1 space-y-1.5">
                          <p className="text-xs font-semibold text-destructive">{p.kind === "gone" ? "No longer sold. Remove it from your cart." : "Sold out"}</p>
                          {p.kind === "sold_out" && <div className="max-w-xs"><BackInStockButton productId={item.id} signedIn={signedIn} /></div>}
                        </div>
                      )
                    })()}
                    <div className="mt-auto flex items-center justify-between pt-2">
                      <CartLinePrice quote={quoteFor(item)} price={item.price} quantity={item.quantity} />
                      <div className="flex items-center gap-1 rounded-full border border-border bg-background px-1">
                        <button type="button" aria-label={`Decrease quantity of ${item.name}`} onClick={() => updateQty(lineKey(item), -1)} className="flex size-7 items-center justify-center rounded-full text-primary transition-colors hover:bg-gold/15">
                          <Minus className="size-3.5" />
                        </button>
                        <span className="w-6 text-center text-sm font-semibold">{item.quantity}</span>
                        <button type="button" aria-label={`Increase quantity of ${item.name}`} onClick={() => updateQty(lineKey(item), 1)} className="flex size-7 items-center justify-center rounded-full bg-gold text-primary transition-colors hover:bg-gold/80">
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </SwipeToDelete>
            ))
          )}
        </div>

        <div className="hidden lg:block lg:w-72 xl:w-80">
          <div className="sticky top-24 rounded-2xl border border-border bg-card p-5 shadow-sm">
            <h2 className="font-serif text-base font-semibold text-foreground">Order Summary</h2>
            <div className="mt-3 h-px bg-linear-to-r from-gold/60 via-gold/20 to-transparent" />
            <div className="mt-4 space-y-2.5 text-sm">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal ({selectedQty} items)</span>
                <span>₱{subtotal.toLocaleString()}</span>
              </div>
              <SavingsRow saved={saved} />
              <div className="flex justify-between text-muted-foreground">
                <span>Shipping</span>
                <span className="text-emerald-700 dark:text-emerald-400">Free / Walk-in</span>
              </div>
              <div className="mt-3 border-t border-dashed border-border pt-3">
                <div className="flex justify-between font-bold">
                  <span>Total</span>
                  <span className="text-lg text-gold">₱{subtotal.toLocaleString()}</span>
                </div>
              </div>
            </div>
            {checkoutDisabled ? (
              <Button size="lg" className="mt-5 w-full gap-2" disabled>Proceed to Checkout<ChevronRight className="size-4" /></Button>
            ) : (
              <Button asChild size="lg" className="mt-5 w-full gap-2 bg-primary text-primary-foreground hover:bg-primary/90">
                <Link href="/marketplace/checkout">
                  Proceed to Checkout
                  <ChevronRight className="size-4" />
                </Link>
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Mobile sticky bottom bar */}
      <div className="fixed bottom-16 inset-x-0 z-30 border-t border-border bg-primary px-4 py-3 shadow-lg lg:hidden">
        <div className="mx-auto flex max-w-lg items-center justify-between">
          <div>
            <p className="text-xs text-primary-foreground/70">Total ({selectedQty} items)</p>
            {/* White on the maroon bar: bright gold here was below readable contrast */}
            <p className="text-lg font-bold text-primary-foreground">₱{subtotal.toLocaleString()}</p>
          </div>
          {checkoutDisabled ? (
            <Button className="rounded-full px-6 font-semibold" disabled>{blocked > 0 ? "Fix cart first" : selectedShops > 1 ? "One shop only" : "Checkout (0)"}</Button>
          ) : (
            <Button asChild className="rounded-full bg-gold px-6 font-semibold text-primary hover:bg-gold/80">
              <Link href="/marketplace/checkout">Checkout ({selectedCount})</Link>
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}