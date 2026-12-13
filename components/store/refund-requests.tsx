"use client"

import { startTransition, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowRight, RotateCcw } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { noop } from "@/lib/noop"

export const REFUND_REASONS: Record<string, string> = {
  not_liking: "Not to my liking", wrong_size: "Wrong size", defective: "Defective", changed_mind: "Changed my mind", other: "Other",
}

/**
 * A one-line notice on the Orders page when buyers asked for a refund (scripts/81). The requests are
 * answered on the Refunds page, which also keeps the history.
 */
export function RefundRequestsNotice({ storeId, href, refreshKey }: { storeId: string; href: string; refreshKey?: unknown }) {
  const [count, setCount] = useState(0)
  useEffect(() => {
    startTransition(() => {
      createClient().from("refund_requests").select("id, orders!inner(seller_id)", { count: "exact", head: true })
        .eq("status", "pending").eq("orders.seller_id", storeId)
        .then(({ count: n, error }) => setCount(error ? 0 : n ?? 0), noop)
    })
  }, [storeId, refreshKey])
  if (count === 0) return null
  return (
    <Link href={href} aria-label="Refund requests"
      className="mt-4 flex items-center gap-3 rounded-2xl border border-orange-300 bg-orange-50/70 px-4 py-3 text-sm transition hover:bg-orange-100/70 dark:border-orange-500/30 dark:bg-orange-500/10">
      <RotateCcw className="size-5 shrink-0 text-orange-700 dark:text-orange-300" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="font-semibold text-orange-900 dark:text-orange-200">{count} buyer{count === 1 ? "" : "s"} asked for a refund</span>
        <span className="block text-xs text-muted-foreground">Refund or decline on the Refunds page.</span>
      </span>
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-orange-800 dark:text-orange-200">Open<ArrowRight className="size-3.5" /></span>
    </Link>
  )
}
