"use client"

import { useCallback, useEffect, useState } from "react"
import { BadgePercent, Loader2, StopCircle } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { loadAllRunningSales, saleAudience, type RunningSale } from "@/lib/sales-data"
import { lookUp } from "@/lib/look-up"

const fmt = (iso: string) => new Date(iso).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

/** BAO: every store sale running now (scripts/53), with End sale + reason. Hidden when there are none. */
export function RunningSales() {
  const [sales, setSales] = useState<RunningSale[]>([])
  const [stores, setStores] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const supabase = createClient()
    const rows = await loadAllRunningSales(supabase)
    setSales(rows)
    const ids = [...new Set(rows.map((s) => s.store_id))]
    if (ids.length) {
      const { data } = await supabase.from("seller_profiles").select("id, org_name").in("id", ids)
      setStores(Object.fromEntries((data ?? []).map((s) => [s.id, s.org_name])))
    }
  }, [])
  useEffect(() => { void Promise.resolve().then(load) }, [load])

  async function end(s: RunningSale) {
    const reason = window.prompt(`End "${s.name}" for ${lookUp(stores, s.store_id) ?? "this shop"} now? Prices go back to normal and the shop is notified.\n\nReason (optional):`)
    if (reason === null) return
    setBusy(s.id); setError(null)
    const { error: err } = await createClient().rpc("end_store_sale", { p_sale: s.id, p_reason: reason.trim() || null })
    setBusy(null)
    if (err) { setError(err.message); return }
    void load()
  }

  if (sales.length === 0) return null
  return (
    <section className="mt-5 rounded-2xl border border-rose-200 bg-rose-50/50 p-4 dark:border-rose-500/30 dark:bg-rose-500/5" aria-labelledby="running-sales">
      <h2 id="running-sales" className="flex items-center gap-2 font-serif text-base font-semibold"><BadgePercent className="size-4 text-rose-600" />Running sales ({sales.length})</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">Stores start sales without approval. End one if it breaks marketplace rules.</p>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
      <ul className="mt-3 space-y-2">
        {sales.map((s) => {
          const audience = saleAudience(s)
          return (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-card px-3 py-2 text-sm">
              <span className="font-semibold">{lookUp(stores, s.store_id) ?? "Store"}</span>
              <span>{s.name}</span>
              <span className="rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold text-white">−{s.percent_off}%</span>
              <span className="text-xs text-muted-foreground">
                {s.product_ids.length} product{s.product_ids.length === 1 ? "" : "s"} · until {fmt(s.ends_at)}{audience ? ` · for ${audience}` : ""}
              </span>
              <button type="button" onClick={() => { void end(s) }} disabled={busy === s.id}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-destructive/30 px-2.5 py-1 text-xs font-semibold text-destructive hover:bg-destructive/5 disabled:opacity-60">
                {busy === s.id ? <Loader2 className="size-3.5 animate-spin" /> : <StopCircle className="size-3.5" />}End sale
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
