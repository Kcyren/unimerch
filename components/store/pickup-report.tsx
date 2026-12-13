"use client"

import { startTransition, useCallback, useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { getPickupReport, type PickupReport } from "@/app/pickup-actions"
import { cn } from "@/lib/utils"
import type { ModuleKey } from "@/lib/modules"
import type { Nullable } from "@/lib/types"

const manilaDay = (offset = 0) => new Date(Date.now() + 8 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10)
const RANGES = [
  { label: "Today", days: 0 },
  { label: "Last 7 days", days: 6 },
  { label: "Last 30 days", days: 29 },
] as const

/**
 * Pick-up report (scripts/79), by pick-up day: how many came on time, late, or missed their day, how
 * many still wait, and how many were rescheduled or picked up by a pasalo.
 */
export function PickupReportPanel({ module }: { module: ModuleKey }) {
  const [days, setDays] = useState<number>(6)
  const [data, setData] = useState<Nullable<PickupReport>>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setData(null); setError(null)
    const res = await getPickupReport(module, manilaDay(-days), manilaDay())
    if (res.ok) setData(res.data); else setError(res.error)
  }, [module, days])
  useEffect(() => { startTransition(() => { void load() }) }, [load])

  const done = data ? data.on_time + data.late : 0
  const tiles: { label: string; value: number | undefined; note?: string; tone?: string }[] = data ? [
    { label: "Picked up on time", value: data.on_time, note: done ? `${Math.round((data.on_time / done) * 100)}% of picked up` : undefined, tone: "text-emerald-700 dark:text-emerald-400" },
    { label: "Picked up late", value: data.late, tone: "text-amber-700 dark:text-amber-300" },
    { label: "Missed their day", value: data.missed, tone: "text-destructive" },
    { label: "Still waiting", value: data.waiting },
    { label: "Rescheduled", value: data.rescheduled, note: `${data.requests} request${data.requests === 1 ? "" : "s"} sent` },
    { label: "Picked up by pasalo", value: data.pasalo },
    { label: "Cancelled / refunded", value: data.cancelled },
    { label: "Orders with a pick-up day", value: data.scheduled },
  ] : []

  return (
    <section aria-label="Pick-up report" className="mt-4 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-serif text-base font-semibold">Pick-up report</h2>
        <div className="flex gap-1.5" role="group" aria-label="Period">
          {RANGES.map((r) => (
            <button key={r.days} type="button" onClick={() => setDays(r.days)} aria-pressed={days === r.days}
              className={cn("rounded-full border px-3 py-1 text-xs font-semibold", days === r.days ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>{r.label}</button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Orders counted by the pick-up day the buyer chose.</p>
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      {!data && !error && <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-primary" /></div>}
      {data && (
        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-xl border border-border p-3">
              <dt className="text-xs text-muted-foreground">{t.label}</dt>
              <dd className={cn("mt-0.5 font-serif text-2xl font-bold", t.tone)}>{t.value ?? 0}</dd>
              {t.note && <dd className="text-[11px] text-muted-foreground">{t.note}</dd>}
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}
