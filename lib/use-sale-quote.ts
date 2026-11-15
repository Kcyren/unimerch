"use client"

import { useEffect, useMemo, useState } from "react"
import { createClient } from "@/lib/supabase/client"
import { loadRunningSales, saleUnitsUsed } from "@/lib/sales-data"
import { quoteLines, type LineQuote, type QuoteLine, type SaleBuyer, type StoreSale } from "@/lib/sales"

/**
 * Sale prices for cart / checkout lines, matching what checkout will charge (scripts/53).
 * Until it loads (or before the script runs) every line is at its normal price.
 */
export function useSaleQuote(lines: QuoteLine[]) {
  const [sales, setSales] = useState<Map<string, StoreSale>>(new Map())
  const [buyer, setBuyer] = useState<SaleBuyer>(null)
  const [used, setUsed] = useState<Map<string, { total: number; mine: number }>>(new Map())
  const key = [...new Set(lines.map((l) => l.productId))].sort().join(",")
  // Coming back to the tab re-checks sales, so a sale that started or ended meanwhile shows
  const [visits, setVisits] = useState(0)
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible") setVisits((v) => v + 1) }
    window.addEventListener("focus", again)
    document.addEventListener("visibilitychange", again)
    return () => { window.removeEventListener("focus", again); document.removeEventListener("visibilitychange", again) }
  }, [])

  useEffect(() => {
    let cancelled = false
    const ids = key ? key.split(",") : []
    const supabase = createClient()
    ;(async () => {
      const [found, { data: { user } }] = await Promise.all([loadRunningSales(supabase, ids), supabase.auth.getUser()])
      const profile = user
        ? (await supabase.from("profiles").select("affiliation, is_identity_verified, campus, department").eq("id", user.id).maybeSingle()).data
        : null
      const limited = [...new Set(found.values())].filter((s) => s.max_per_buyer != null || s.max_units != null)
      const counts = new Map(await Promise.all(limited.map(async (s) => [s.id, await saleUnitsUsed(supabase, s.id)] as const)))
      if (cancelled) return
      setSales(found); setBuyer(profile); setUsed(counts)
    })()
    return () => { cancelled = true }
  }, [key, visits])

  return useMemo(() => {
    const quotes: LineQuote[] = quoteLines(lines, sales, buyer, used)
    const total = quotes.reduce((n, q) => n + q.total, 0)
    const original = quotes.reduce((n, q) => n + q.original, 0)
    return { quotes, total: Math.round(total * 100) / 100, saved: Math.round((original - total) * 100) / 100 }
  }, [lines, sales, buyer, used])
}
