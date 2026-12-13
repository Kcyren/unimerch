"use client"

import { useEffect, useMemo, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { lineKey, type CartItem } from "@/lib/cart-context"
import { noop } from "@/lib/noop"

/** What's wrong with a cart line right now, if anything */
export type LineStock =
  | { kind: "gone" }               // no longer sold (removed, sale ended, not approved)
  | { kind: "sold_out" }           // nothing left
  | { kind: "short"; left: number } // fewer left than in the cart

/**
 * Live stock for the cart, so a buyer finds out an item sold out before checkout instead of at
 * "Place order". Pre-orders and Interest Checks have no stock to check. Re-checked when the cart
 * changes and when the buyer comes back to the tab. Also says whether someone is signed in (for
 * "Notify me when back in stock").
 */
export function useCartStock(items: CartItem[]) {
  const [problems, setProblems] = useState<Map<string, LineStock>>(new Map())
  const [signedIn, setSignedIn] = useState(false)
  const key = useMemo(() => items.map((i) => `${lineKey(i)}:${i.quantity}`).join(","), [items])

  useEffect(() => {
    let cancelled = false
    const check = async () => {
      const lines = items.filter((i) => i.badge !== "Pre-Order" && i.badge !== "Interest Check")
      const supabase = createClient()
      supabase.auth.getSession().then(({ data }) => { if (!cancelled) setSignedIn(!!data.session) }, noop)
      if (lines.length === 0) { if (!cancelled) setProblems(new Map()); return }
      const ids = [...new Set(lines.map((i) => i.id))]
      const variantIds = [...new Set(lines.map((i) => i.variantId).filter((v): v is string => !!v))]
      const [prod, vars] = await Promise.all([
        supabase.from("products").select("id, stock, status, badge, sell_until").in("id", ids),
        variantIds.length ? supabase.from("product_variants").select("id, stock").in("id", variantIds) : Promise.resolve({ data: [], error: null }),
      ])
      if (cancelled || prod.error) return // can't tell: say nothing (checkout still checks)
      const products = new Map((prod.data ?? []).map((p) => [p.id as string, p as { stock: number; status: string; badge: string; sell_until: string | null }]))
      const variants = new Map(((vars.data ?? []) as { id: string; stock: number }[]).map((v) => [v.id, v.stock]))
      const next = new Map<string, LineStock>()
      for (const i of lines) {
        const p = products.get(i.id)
        if (!p || p.status !== "approved" || (p.sell_until && new Date(p.sell_until) <= new Date())) { next.set(lineKey(i), { kind: "gone" }); continue }
        if (p.badge === "Pre-Order" || p.badge === "Interest Check") continue
        const left = i.variantId && variants.has(i.variantId) ? variants.get(i.variantId)! : p.stock
        if (left <= 0 || p.badge === "Sold Out") next.set(lineKey(i), { kind: "sold_out" })
        else if (left < i.quantity) next.set(lineKey(i), { kind: "short", left })
      }
      setProblems(next)
    }
    void check()
    const again = () => { if (document.visibilityState === "visible") void check() }
    document.addEventListener("visibilitychange", again)
    return () => { cancelled = true; document.removeEventListener("visibilitychange", again) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` captures the cart lines and quantities
  }, [key])

  return { problems, signedIn }
}
