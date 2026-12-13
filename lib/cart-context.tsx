"use client"

import React, { createContext, useContext, useReducer, useEffect, useRef } from "react"
import { createClient, currentUserId } from "@/lib/supabase/client"
import { noop } from "@/lib/noop"
import type { Fn, Nullable } from "@/lib/types"

export type CartItem = {
  id: string
  sellerId?: string
  name: string
  seller: string
  price: number
  image: string
  badge: "Available" | "Pre-Order" | "Interest Check" | "Sold Out"
  quantity: number
  /** Size label shown to the buyer, e.g. "M / Maroon" */
  variant?: string
  /** The exact variant (scripts/28): its own price, stock and SKU */
  variantId?: string
  sku?: string
  // Unchecked items stay in the cart but are skipped at checkout; undefined counts as selected
  selected?: boolean
}

/** One cart line per product AND variant: a shirt in S and the same shirt in L are separate lines. */
export function lineKey(item: Pick<CartItem, "id" | "variant" | "variantId">) {
  return item.variantId ? `${item.id}::${item.variantId}` : item.variant ? `${item.id}::${item.variant}` : item.id
}

type CartState = { items: CartItem[]; loaded: boolean }

type CartAction =
  | { type: "LOAD"; items: CartItem[] }
  | { type: "ADD"; item: CartItem }
  | { type: "REMOVE"; id: string }
  | { type: "REMOVE_MANY"; ids: string[] }
  | { type: "SET_SELECTED"; ids: string[]; selected: boolean }
  | { type: "UPDATE_QTY"; id: string; delta: number }
  | { type: "CLEAR" }

function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case "LOAD":
      return { items: action.items, loaded: true }
    case "ADD": {
      // The line just added goes to the top of the cart; an existing one keeps its total quantity
      const key = lineKey(action.item)
      const exists = state.items.find((i) => lineKey(i) === key)
      const line = exists
        ? { ...exists, price: action.item.price, quantity: exists.quantity + action.item.quantity, selected: true }
        : action.item
      return { ...state, items: [line, ...state.items.filter((i) => lineKey(i) !== key)] }
    }
    case "REMOVE":
      return { ...state, items: state.items.filter((i) => lineKey(i) !== action.id) }
    case "REMOVE_MANY":
      return { ...state, items: state.items.filter((i) => !action.ids.includes(lineKey(i))) }
    case "SET_SELECTED":
      return { ...state, items: state.items.map((i) => (action.ids.includes(lineKey(i)) ? { ...i, selected: action.selected } : i)) }
    case "UPDATE_QTY":
      return {
        ...state,
        items: state.items.map((i) =>
          lineKey(i) === action.id ? { ...i, quantity: Math.max(1, i.quantity + action.delta) } : i
        ),
      }
    case "CLEAR":
      return { ...state, items: [] }
    default:
      return state
  }
}

type CartContextType = CartState & {
  addItem: Fn<[item: CartItem]>
  /** These take cart line keys — lineKey(item) — not product ids */
  removeItem: Fn<[key: string]>
  removeItems: Fn<[keys: string[]]>
  setSelected: Fn<[keys: string[], selected: boolean]>
  updateQty: Fn<[key: string, delta: number]>
  clearCart: () => void
  itemCount: number
  total: number
}

const CartContext = createContext<CartContextType | null>(null)
const STORAGE_KEY = "unimerch_cart"
const OWNER_KEY = "unimerch_cart_owner"   // whose cart is in localStorage (shared browsers)
const DEVICE_KEY = "unimerch_cart_device" // this browser, so it ignores its own sync echoes
const PUSH_DELAY_MS = 600

/** Same product in both carts: keep the larger quantity. */
function mergeCarts(a: CartItem[], b: CartItem[]) {
  const byId = new Map(a.map((i) => [lineKey(i), i]))
  for (const item of b) {
    const mine = byId.get(lineKey(item))
    byId.set(lineKey(item), mine ? { ...mine, quantity: Math.max(mine.quantity, item.quantity) } : item)
  }
  return [...byId.values()]
}

function readLocal(): CartItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY)
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(DEVICE_KEY, id) }
    return id
  } catch {
    return "unknown"
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(cartReducer, { items: [], loaded: false })
  // Signed-in user whose cart syncs to user_carts (scripts/26); null = this browser only
  const syncUser = useRef<string | null>(null)
  const skipPush = useRef(false)
  // The cart as it is right now, so the account sync merges with changes made while it was loading
  const latest = useRef<CartItem[]>([])
  useEffect(() => { latest.current = state.items }, [state.items])
  // Lines the buyer removed before the account sync finished: the saved copy must not bring them back
  const removedBeforeSync = useRef<Set<string> | "all">(new Set())
  const act = (a: Parameters<typeof dispatch>[0]) => {
    if (!syncUser.current && removedBeforeSync.current !== "all") {
      if (a.type === "CLEAR") removedBeforeSync.current = "all"
      else if (a.type === "REMOVE") removedBeforeSync.current.add(a.id)
      else if (a.type === "REMOVE_MANY") a.ids.forEach((id) => (removedBeforeSync.current as Set<string>).add(id))
    }
    dispatch(a)
  }

  useEffect(() => {
    const local = readLocal()
    latest.current = local
    dispatch({ type: "LOAD", items: local })

    // Multi-device sync: merge with the account's saved cart, then follow changes from other devices
    const supabase = createClient()
    const device = deviceId()
    let channel: Nullable<ReturnType<typeof supabase.channel>> = null
    let cancelled = false
    const isCancelled = () => cancelled

    void currentUserId().then(async (userId) => {
      if (!userId || isCancelled()) return
      const { data: row, error } = await supabase.from("user_carts").select("items").eq("user_id", userId).maybeSingle()
      if (error || isCancelled()) return // table not created yet: stay local-only
      let owner: string | null = null
      try { owner = localStorage.getItem(OWNER_KEY) } catch { /* storage is blocked (private window): carry on without it */ }
      // Never carry another account's leftover cart into this one. Use the cart as it is now, not as it
      // was when the page opened: an item removed in the meantime must not come back.
      const mine = owner && owner !== userId ? [] : latest.current
      const server = Array.isArray(row?.items) ? (row.items as CartItem[]) : []
      try { localStorage.setItem(OWNER_KEY, userId) } catch { /* storage is blocked (private window): carry on without it */ }
      syncUser.current = userId
      const removed = removedBeforeSync.current
      const saved = removed === "all" ? [] : server.filter((i) => !removed.has(lineKey(i)))
      const merged = mergeCarts(saved, mine)
      // Already saved as it is: don't write it back on every page load
      if (JSON.stringify(merged) === JSON.stringify(server)) skipPush.current = true
      dispatch({ type: "LOAD", items: merged })

      channel = supabase
        .channel(`cart-${userId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "user_carts", filter: `user_id=eq.${userId}` }, (payload) => {
          const next = payload.new as { items?: CartItem[]; device?: string } | undefined
          if (!next?.items || next.device === device) return
          skipPush.current = true // applying a remote change: don't send it straight back
          dispatch({ type: "LOAD", items: next.items })
        })
        .subscribe()
    })

    return () => {
      cancelled = true
      if (channel) void supabase.removeChannel(channel)
    }
  }, [])

  useEffect(() => {
    // Skip until the initial load finishes, otherwise this overwrites storage with the empty starting state
    if (!state.loaded) return
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.items))

    const userId = syncUser.current
    if (!userId) return
    if (skipPush.current) { skipPush.current = false; return }
    const t = setTimeout(() => {
      createClient().from("user_carts")
        .upsert({ user_id: userId, items: state.items, device: deviceId(), updated_at: new Date().toISOString() })
        .then(noop)
    }, PUSH_DELAY_MS)
    return () => clearTimeout(t)
  }, [state.items, state.loaded])

  const itemCount = state.items.reduce((s, i) => s + i.quantity, 0)
  const total = state.items.reduce((s, i) => s + i.price * i.quantity, 0)

  return (
    <CartContext.Provider
      value={{
        items: state.items,
        // False until localStorage is read; show a loading state instead of "cart is empty"
        loaded: state.loaded,
        addItem: (item) => act({ type: "ADD", item }),
        removeItem: (id) => act({ type: "REMOVE", id }),
        removeItems: (ids) => act({ type: "REMOVE_MANY", ids }),
        setSelected: (ids, selected) => act({ type: "SET_SELECTED", ids, selected }),
        updateQty: (id, delta) => act({ type: "UPDATE_QTY", id, delta }),
        clearCart: () => act({ type: "CLEAR" }),
        itemCount,
        total,
      }}
    >
      {children}
    </CartContext.Provider>
  )
}

export function useCart(): CartContextType {
  const ctx = useContext(CartContext)
  if (!ctx) throw new Error("useCart must be used inside CartProvider")
  return ctx
}
