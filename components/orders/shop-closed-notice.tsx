"use client"

import { useEffect, useState } from "react"
import { CalendarOff } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { manilaToday, periodLabel, type BusyPeriod } from "@/lib/busy-periods"
import { cn } from "@/lib/utils"

/** Upcoming times a shop is busy or closed, so buyers don't visit for pick-up then. Hidden when there are none. */
export function ShopClosedNotice({ storeId, storeName, className }: { storeId: string; storeName?: string | null; className?: string }) {
  const [rows, setRows] = useState<BusyPeriod[]>([])

  useEffect(() => {
    // Older databases (before scripts/33) have no busy days: show nothing
    createClient().from("seller_busy_dates").select("*").eq("store_id", storeId).gte("end_date", manilaToday())
      .order("start_date").limit(6).then(({ data }) => setRows((data ?? []) as BusyPeriod[]))
  }, [storeId])

  if (rows.length === 0) return null
  return (
    <div role="note" className={cn("rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200", className)}>
      <p className="flex items-center gap-2 font-semibold"><CalendarOff className="size-4 shrink-0" />{storeName ? `${storeName} is closed for pick-up` : "Closed for pick-up"}</p>
      <ul className="mt-1.5 space-y-0.5 text-xs">
        {rows.map((r) => (
          <li key={r.id}><span className="font-medium">{periodLabel(r)}</span>{r.note && <span className="opacity-80"> · {r.note}</span>}</li>
        ))}
      </ul>
      <p className="mt-1.5 text-[11px] opacity-80">Please don&apos;t visit during these times.</p>
    </div>
  )
}
