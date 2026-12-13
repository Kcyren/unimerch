"use client"

import { createContext, useContext, useEffect, useMemo, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { loadAllRunningSales, type RunningSale } from "@/lib/sales-data"
import { isRunning, saleBlock, type SaleBuyer } from "@/lib/sales"

type Ctx = { byProduct: Map<string, RunningSale>; buyer: SaleBuyer }
const SalesContext = createContext<Ctx | null>(null)

const REFRESH_MS = 5 * 60_000
const UPCOMING_HOURS = 24

/**
 * Store sales for every price tag (scripts/53). Starts from what the server loaded, then stays
 * current while the page is open:
 *  • a timer switches each sale on and off exactly at its start and end;
 *  • `live` providers (the marketplace) refetch when the tab regains focus and every 5 minutes, so
 *    new, changed or ended sales show without a reload.
 * Checkout always recalculates on the server, so a stale tag can never change what anyone pays.
 */
export function SalesProvider({ sales: initial, buyer, live = false, children }: {
  sales: RunningSale[]
  buyer: SaleBuyer
  live?: boolean
  children: React.ReactNode
}) {
  const [sales, setSales] = useState(initial)
  const [now, setNow] = useState(() => Date.now())
  // Fresh data from the server (e.g. after router.refresh) replaces what we had
  const [given, setGiven] = useState(initial)
  if (given !== initial) { setGiven(initial); setSales(initial) }

  // Wake up at the next start or end so badges change on time
  useEffect(() => {
    const t = Date.now()
    const next = Math.min(...sales.flatMap((s) => [Date.parse(s.starts_at), Date.parse(s.ends_at)]).filter((ms) => ms > t))
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => setNow(Date.now()), Math.min(next - t + 500, 2_147_000_000))
    return () => clearTimeout(timer)
  }, [sales, now])

  useEffect(() => {
    if (!live) return
    let cancelled = false
    const refresh = () => {
      if (document.visibilityState !== "visible") return
      void loadAllRunningSales(createClient(), { upcomingHours: UPCOMING_HOURS }).then((rows) => {
        if (!cancelled) { setSales(rows); setNow(Date.now()) }
      })
    }
    const interval = setInterval(refresh, REFRESH_MS)
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    return () => {
      cancelled = true
      clearInterval(interval)
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [live])

  const value = useMemo(() => {
    const byProduct = new Map<string, RunningSale>()
    for (const s of sales) if (isRunning(s, now)) for (const id of s.product_ids) byProduct.set(id, s)
    return { byProduct, buyer }
  }, [sales, buyer, now])
  return <SalesContext.Provider value={value}>{children}</SalesContext.Provider>
}

export type ProductSaleView = {
  sale: RunningSale
  /** This buyer gets the sale price */
  applies: boolean
  /** Rule that keeps them out, if any */
  block: ReturnType<typeof saleBlock>
  /** The total sale limit is used up */
  soldOut: boolean
}

/** The sale on a product, as this buyer sees it (null = no sale, or outside the marketplace) */
export function useProductSale(productId: string | null | undefined, sellerId?: string | null): ProductSaleView | null {
  const ctx = useContext(SalesContext)
  if (!ctx || !productId) return null
  const sale = ctx.byProduct.get(productId)
  if (!sale || (sellerId && sale.store_id !== sellerId)) return null
  const block = saleBlock(sale, ctx.buyer)
  const soldOut = sale.max_units != null && (sale.used_total ?? 0) >= sale.max_units
  return { sale, applies: !block && !soldOut, block, soldOut }
}
