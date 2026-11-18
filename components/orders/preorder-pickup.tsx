"use client"

import { useEffect, useState, useTransition, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle, CalendarCheck, CalendarDays, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createClient } from "@/lib/supabase/client"
import { fullyBusy, periodLabel, type BusyPeriod } from "@/lib/busy-periods"
import { peso } from "@/lib/order-status"

/** Today / a deadline's day as YYYY-MM-DD in Philippine time */
const manilaDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" })
const pretty = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })

/**
 * Walk-in pick-up (scripts/29, 74): once the shop marks the order Ready for Pick Up, the buyer
 * chooses to pick it up today or on a day up to the shop's deadline — pre-orders and in-stock
 * orders alike. Before that (pre-orders only), it explains what comes next.
 */
export function PreorderPickup({ order, storeId, children }: {
  order: { id: string; status: string; total: number; amountPaid: number | null; pickupDate: string | null; pickupDeadline: string | null; paymentMethod: string; isPreorder?: boolean }
  storeId?: string | null
  /** Shown under a chosen day (the pick-up QR) */
  children?: ReactNode
}) {
  const router = useRouter()
  const [date, setDate] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [busyDays, setBusyDays] = useState<BusyPeriod[]>([])

  // Days the shop is busy (scripts/33); older databases simply have none
  useEffect(() => {
    if (!storeId) return
    createClient().from("seller_busy_dates").select("*").eq("store_id", storeId)
      .gte("end_date", manilaDay(new Date())).then(({ data }) => setBusyDays((data ?? []) as BusyPeriod[]))
  }, [storeId])

  const paid = order.amountPaid ?? 0
  const balance = Math.max(0, order.total - paid)
  const today = manilaDay(new Date())
  const deadlineDay = order.pickupDeadline ? manilaDay(new Date(order.pickupDeadline)) : null
  // Only whole-day closures block a pick-up day; part-day ones are listed so the buyer can plan
  const isBusy = (day: string) => busyDays.some((b) => fullyBusy(b, day))
  const addDays = (ymd: string, n: number) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
  // Every day in the window is busy: the buyer may schedule up to a week later
  const windowFull = !order.pickupDate && !!deadlineDay && Array.from({ length: 15 }, (_, i) => addDays(today, i)).filter((d) => d <= deadlineDay).every(isBusy)
  const lastDay = deadlineDay && windowFull ? addDays(deadlineDay, 7) : deadlineDay
  const missed = !!order.pickupDeadline && new Date(order.pickupDeadline) < new Date()
  const busyLabel = busyDays.map((b) => periodLabel(b) + (b.note ? ` (${b.note})` : "")).join(", ")

  function choose(day: string) {
    setError(null)
    if (isBusy(day)) { setError("The shop is busy on that day. Choose another day."); return }
    startTransition(async () => {
      const supabase = createClient()
      let { error: err } = await supabase.rpc("set_pickup_day", { p_order: order.id, p_date: day })
      // Before scripts/74: only pre-orders have a pick-up day
      if (err && /set_pickup_day/.test(err.message)) ({ error: err } = await supabase.rpc("set_preorder_pickup", { p_order: order.id, p_date: day }))
      if (err) setError(err.message)
      else { setDate(""); router.refresh() }
    })
  }

  const balanceNote = balance > 0 && (
    <p className="mt-2 text-xs text-foreground">
      <span className="font-semibold">Balance to pay before claiming: {peso(balance)}</span>
      {paid > 0 && <span className="text-muted-foreground"> · {peso(paid)} paid</span>}
    </p>
  )

  const preorder = order.isPreorder !== false
  if (preorder && (order.status === "pending" || order.status === "paid" || order.status === "partially_paid")) {
    return (
      <div className="rounded-xl border border-gold/30 bg-gold/8 p-4 text-sm">
        <p className="flex items-center gap-2 font-semibold text-foreground"><CalendarDays className="size-4 text-gold" />Pre-order</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {order.status === "pending"
            ? order.paymentMethod === "cash"
              ? "The shop is checking your I.D. You can pay at the counter any time (full or half). Paid pre-orders are served first."
              : "The shop is checking your I.D. and payment receipt."
            : "Payment recorded. You're in the queue. When your items arrive, you'll be notified to choose your pick-up day."}
        </p>
        {balanceNote}
      </div>
    )
  }
  if (order.status !== "ready_for_pickup") return null

  if (missed) {
    return (
      <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
        <p className="flex items-center gap-2 font-semibold text-destructive"><AlertTriangle className="size-4" />Pick-up day missed</p>
        <p className="mt-1 text-xs text-muted-foreground">Can&apos;t come? Ask for a new day below, or message the shop about a refund.</p>
        {balanceNote}
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-4 text-sm dark:border-emerald-500/30 dark:bg-emerald-500/5">
      {order.pickupDate ? (
        <>
          <p className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300"><CalendarCheck className="size-4" />Pick-up day: {pretty(order.pickupDate)}</p>
          <p className="mt-1 text-xs text-muted-foreground">Bring your school I.D. and show your pick-up QR below. If you don&apos;t pick it up by the end of that day{paid > 0 || !preorder ? ", the shop will contact you" : ", the pre-order is cancelled and the shop's penalty is added"}.</p>
          {order.pickupDate > today && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <Button size="sm" variant="outline" disabled={pending} onClick={() => choose(today)}>Pick up today instead</Button>
              <Input type="date" min={today} max={order.pickupDate} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Earlier pick-up day" className="h-8 w-40 text-xs" />
              <Button size="sm" variant="outline" disabled={pending || !date} onClick={() => choose(date)}>Move earlier</Button>
            </div>
          )}
          <p className="mt-2 text-[11px] text-muted-foreground">Can&apos;t come that day? Ask for a new day below.</p>
          {children}
        </>
      ) : (
        <>
          <p className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300"><CalendarDays className="size-4" />Your {preorder ? "pre-order" : "order"} is ready. Choose your pick-up day</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {windowFull ? `The shop is busy for your whole pick-up window, so you can schedule up to ${lastDay ? pretty(lastDay) : "a week later"}.` : `Today or any day up to ${lastDay ? pretty(lastDay) : "the shop's deadline"}.`}
            {busyLabel && <span className="block">Shop busy: {busyLabel}. No penalty if you pick a free day.</span>}
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Button size="sm" disabled={pending} onClick={() => choose(today)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
              {pending ? <Loader2 className="size-3 animate-spin" /> : <CalendarCheck className="size-3" />}Pick up today
            </Button>
            <span className="text-xs text-muted-foreground">or</span>
            <Input type="date" min={today} max={lastDay ?? undefined} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Pick-up day" className="h-8 w-40 text-xs" />
            <Button size="sm" variant="outline" disabled={pending || !date} onClick={() => choose(date)}>Set day</Button>
          </div>
        </>
      )}
      {balanceNote}
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  )
}
