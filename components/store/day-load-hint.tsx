"use client"

import { useEffect, useState } from "react"
import { AlertTriangle } from "lucide-react"
import { createClient } from "@/lib/supabase/client"

type Load = { day: string; session_id: string | null; booked: number }
const manilaDay = (offset = 0) => new Date(Date.now() + 8 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10)
const dayWords = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })

/**
 * Under "Pick-ups per day (limit)": how many buyers already chose each of the next 14 days, and a
 * warning when the limit being typed is lower. Those buyers keep their day; only new buyers are
 * refused on a full day (scripts/97: pickup_day_load).
 */
export function DayLoadHint({ storeId, limit }: { storeId: string; limit: number | null }) {
  const [rows, setRows] = useState<Load[] | null>(null)
  useEffect(() => {
    createClient().rpc("pickup_day_load", { p_store: storeId, p_from: manilaDay(), p_to: manilaDay(14) })
      .then(({ data, error }) => setRows(error ? [] : ((data ?? []) as Load[]).filter((r) => r.session_id === null && r.booked > 0)), () => setRows([]))
  }, [storeId])

  if (!rows || rows.length === 0) return null
  const over = limit ? rows.filter((r) => r.booked > limit) : []
  return (
    <div className="mt-2 space-y-1 text-xs">
      <p className="text-muted-foreground">Already chosen by buyers: {rows.map((r) => `${dayWords(r.day)}: ${r.booked}`).join(" · ")}</p>
      {over.length > 0 && (
        <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-amber-50 p-2 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          <span>{over.map((r) => `${dayWords(r.day)}: ${r.booked} booked`).join(" · ")}, more than {limit}. Those buyers keep their day; new buyers can’t choose it.</span>
        </p>
      )}
    </div>
  )
}
