import { useSyncExternalStore } from "react"
import type { CartItem } from "@/lib/cart-context"
import { noop } from "@/lib/noop"
import type { Nullable, Nullish } from "@/lib/types"

/**
 * "Buy" / "Buy Now": checks out ONE product without touching the cart. The item is held for this
 * tab only (sessionStorage) and /marketplace/checkout?buy=1 shows just that item.
 */
const KEY = "unimerch_buy_now"
export const BUY_NOW_CHECKOUT = "/marketplace/checkout?buy=1"

export function setBuyNowItem(item: CartItem) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ ...item, selected: true })) } catch { /* storage is blocked (private window): carry on without it */ }
}

export function readBuyNowItem(): Nullable<CartItem> {
  try {
    const raw = sessionStorage.getItem(KEY)
    const item = raw ? JSON.parse(raw) : null
    return item && typeof item.id === "string" ? (item as CartItem) : null
  } catch {
    return null
  }
}

// The same item for every render until sessionStorage changes (useSyncExternalStore needs that)
let snapshot: { raw: string | null; item: Nullable<CartItem> } | null = null
function readSnapshot(): Nullable<CartItem> {
  let raw: string | null = null
  try { raw = sessionStorage.getItem(KEY) } catch { /* storage is blocked (private window): carry on without it */ }
  if (!snapshot || snapshot.raw !== raw) snapshot = { raw, item: readBuyNowItem() }
  return snapshot.item
}
const noSubscribe = () => noop

/** The held item: undefined until the browser has read it (and on the server), then the item or null */
export function useBuyNowItem(): Nullish<CartItem> {
  return useSyncExternalStore(noSubscribe, readSnapshot, () => undefined)
}

export function clearBuyNowItem() {
  try { sessionStorage.removeItem(KEY) } catch { /* storage is blocked (private window): carry on without it */ }
}

/** Items from different shops can't share one checkout: one shop, one payment. */
export function shopKey(item: Pick<CartItem, "sellerId" | "seller">) {
  return item.sellerId ?? item.seller
}
