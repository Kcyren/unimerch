import Link from "next/link"
import { AlertTriangle, CheckCircle2, Star } from "lucide-react"
import { requireDashboard } from "@/lib/dashboards"
import { createClient } from "@/lib/supabase/server"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { StoreScopeSelects, loadStoreScope } from "@/components/bao/store-scope"
import { cn } from "@/lib/utils"

type Card = {
  store_id: string; rating: number; rating_count: number; completed: number; cancelled: number; missed: number
  on_time: number; with_day: number; refunds: number; refund_amount: number; refund_requests: number; low_reviews: number
}
const PERIODS = [[30, "30 days"], [90, "90 days"], [365, "1 year"]] as const
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null)

/** Why a store may need help (each with a plain reason). Few orders = not enough to judge. */
function concerns(c: Card) {
  const out: string[] = []
  if (c.rating_count >= 3 && c.rating < 3.5) out.push(`low rating (${Number(c.rating).toFixed(1)}★)`)
  const refundRate = pct(c.refunds, c.completed + c.refunds)
  if (c.completed + c.refunds >= 5 && refundRate !== null && refundRate >= 10) out.push(`${refundRate}% refunded`)
  const onTime = pct(c.on_time, c.with_day)
  if (c.with_day >= 5 && onTime !== null && onTime < 80) out.push(`${onTime}% picked up on the day`)
  if (c.missed >= 3) out.push(`${c.missed} missed pick-ups`)
  if (c.low_reviews >= 3) out.push(`${c.low_reviews} reviews of 1–2★`)
  return out
}

/**
 * Store scorecard (scripts/84): rating, refunds, on-time pick-ups and complaints per store, so BAO
 * sees which stores need help. Stores needing help come first.
 */
export default async function ScorecardPage({ searchParams }: { searchParams: Promise<{ days?: string; campus?: string; store?: string }> }) {
  const ctx = await requireDashboard("bao", "sellers")
  const sp = await searchParams
  const days = PERIODS.some(([d]) => String(d) === sp.days) ? Number(sp.days) : 90
  const campus = sp.campus ?? ""
  const supabase = await createClient()
  const [{ data, error }, scope] = await Promise.all([
    supabase.rpc("bao_store_scorecard", { p_days: days }),
    loadStoreScope(supabase, campus, sp.store ?? ""),
  ])
  const name = new Map(scope.stores.map((s) => [s.id, s.org_name]))
  const keep = scope.scopeIds ? new Set(scope.scopeIds) : null
  const cards = ((data ?? []) as Card[])
    .filter((c) => !keep || keep.has(c.store_id))
    .filter((c) => c.completed + c.cancelled + c.refunds + c.rating_count > 0)
    .map((c) => ({ ...c, rating: Number(c.rating), refund_amount: Number(c.refund_amount), why: concerns(c) }))
    .sort((a, b) => b.why.length - a.why.length || b.completed - a.completed)
  const needHelp = cards.filter((c) => c.why.length > 0).length
  const href = (d: number) => {
    const q = new URLSearchParams({ days: String(d), ...(campus ? { campus } : {}), ...(scope.selectedStore ? { store: scope.selectedStore } : {}) })
    return `/bao/scorecard?${q.toString()}`
  }

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Store Scorecard" description="How each store is doing with buyers: rating, refunds, pick-ups on the chosen day, and complaints. Stores that may need help come first." />

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <div className="flex gap-1 rounded-xl border border-border bg-muted/40 p-1" role="group" aria-label="Period">
          {PERIODS.map(([d, l]) => (
            <Link key={d} href={href(d)} aria-current={days === d ? "page" : undefined}
              className={cn("rounded-lg px-3 py-1 text-sm font-medium", days === d ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground")}>{l}</Link>
          ))}
        </div>
        <form className="flex flex-wrap items-center gap-2" aria-label="Filter stores">
          <input type="hidden" name="days" value={days} />
          <StoreScopeSelects stores={scope.stores} storesInCampus={scope.storesInCampus} campus={campus} selectedStore={scope.selectedStore} />
          <button type="submit" className="h-9 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">Apply</button>
        </form>
      </div>

      {error ? (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
          The scorecard isn&apos;t set up yet. Run <code>scripts/84_buyer_store_tools.sql</code> in Supabase.
        </p>
      ) : cards.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No store activity in this period.</p>
      ) : (
        <>
          <p className="mt-4 text-sm text-muted-foreground">
            {needHelp === 0 ? "Every store is doing well in this period." : `${needHelp} of ${cards.length} store${cards.length === 1 ? "" : "s"} may need help.`}
          </p>
          <div className="mt-2 overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[46rem] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Store</th>
                  <th className="px-3 py-2.5 font-medium">Rating</th>
                  <th className="px-3 py-2.5 text-right font-medium">Completed</th>
                  <th className="px-3 py-2.5 text-right font-medium">On the day</th>
                  <th className="px-3 py-2.5 text-right font-medium">Missed</th>
                  <th className="px-3 py-2.5 text-right font-medium">Refunds</th>
                  <th className="px-3 py-2.5 text-right font-medium">1–2★</th>
                  <th className="px-4 py-2.5 font-medium">How it&apos;s doing</th>
                </tr>
              </thead>
              <tbody>
                {cards.map((c) => {
                  const onTime = pct(c.on_time, c.with_day)
                  return (
                    <tr key={c.store_id} className="border-b border-border/60 last:border-0">
                      <td className="px-4 py-2.5 font-medium"><Link href={`/bao/sellers/${c.store_id}`} className="hover:text-primary hover:underline">{name.get(c.store_id) ?? "Store"}</Link></td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {c.rating_count > 0 ? <span className="inline-flex items-center gap-1"><Star className="size-3.5 fill-amber-500 text-amber-500" aria-hidden />{c.rating.toFixed(1)} <span className="text-xs text-muted-foreground">({c.rating_count})</span></span> : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{c.completed}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{onTime === null ? "—" : `${onTime}%`}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{c.missed}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{c.refunds}{c.refunds > 0 && <span className="block text-[11px] text-muted-foreground">₱{Math.round(c.refund_amount).toLocaleString()}</span>}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{c.low_reviews}</td>
                      <td className="px-4 py-2.5 text-xs">
                        {c.why.length === 0
                          ? <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="size-3.5" aria-hidden />Doing well</span>
                          : <span className="inline-flex items-start gap-1 font-semibold text-amber-800 dark:text-amber-300"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />Needs help: {c.why.join(", ")}</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">On the day: completed orders picked up on (or before) the day the buyer chose. Missed: pick-up deadline passed and the order was cancelled.</p>
        </>
      )}
    </ManagementShell>
  )
}
