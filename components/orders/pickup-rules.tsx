"use client"

import { useEffect, useState } from "react"
import { CalendarClock } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { noop } from "@/lib/noop"

type Rules = { days: number; penalty: number; shop: string }

/**
 * The shop's pick-up rules, said up front: choose a day within N days once the order is ready
 * (shops allow 3–7), and what happens if it isn't picked up — exactly as the system applies it
 * (an unpaid pre-order is cancelled with the shop's penalty; a paid order is kept and the shop follows up).
 */
export function PickupRulesBox({ rules, open = false }: { rules: Rules; open?: boolean }) {
  return (
    <details open={open} className="group rounded-xl border border-amber-300/60 bg-amber-50/60 p-3 text-xs text-foreground dark:border-amber-500/30 dark:bg-amber-500/10">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold [&::-webkit-details-marker]:hidden">
        <CalendarClock className="size-4 text-amber-700 dark:text-amber-300" aria-hidden />Pick-up &amp; penalty rules
        <span className="ml-auto font-normal text-muted-foreground group-open:hidden">Show</span>
      </summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
        <li>All orders are picked up on campus. When your order is ready, choose a pick-up day <span className="font-semibold text-foreground">within {rules.days} days</span> ({rules.shop} allows {rules.days}; shops allow 3–7).</li>
        <li>Bring your school I.D. and show your pick-up QR. Someone else can pick it up for you with Pasalo.</li>
        <li>Can&apos;t come? Use <span className="font-semibold text-foreground">Request reschedule</span> on your order.</li>
        <li><span className="font-semibold text-foreground">Not picked up in time:</span> an unpaid pre-order is cancelled and a <span className="font-semibold text-foreground">₱{rules.penalty.toLocaleString()} penalty</span> is added; you can&apos;t buy from this shop until it&apos;s paid. A paid order is kept and the shop contacts you.</li>
      </ul>
    </details>
  )
}

/** Loads one shop's rules (claim window and penalty), then shows the box. */
export function StorePickupRules({ storeId, open = false }: { storeId: string; open?: boolean }) {
  const [rules, setRules] = useState<Rules | null>(null)
  useEffect(() => {
    createClient().from("seller_profiles").select("org_name, claim_window_days, preorder_penalty").eq("id", storeId).maybeSingle()
      .then(({ data }) => {
        const r = data as { org_name: string | null; claim_window_days?: number | null; preorder_penalty?: number | null } | null
        setRules({ shop: r?.org_name ?? "This shop", days: Math.min(7, Math.max(3, r?.claim_window_days ?? 7)), penalty: Number(r?.preorder_penalty ?? 10) })
      }, noop)
  }, [storeId])
  return rules ? <PickupRulesBox rules={rules} open={open} /> : null
}
