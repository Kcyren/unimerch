"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { Package, Check, Loader2, Banknote } from "lucide-react"
import { halfOf } from "@/lib/gcash-match"
import { peso, balanceOf, type Order } from "@/components/store/order-steps"
import type { Fn } from "@/lib/types"

/**
 * Walk-in counter, like a cash register: the buyer comes to the counter with their order number,
 * pays in cash, and the cashier records it — handing the items over right away, or preparing them.
 */
export function CounterPayment({ order, busy, blocked, onPaid }: {
  order: Order
  busy: boolean
  blocked: boolean
  onPaid: Fn<[status: "completed" | "paid" | "partially_paid", amountPaid: number]>
}) {
  const [open, setOpen] = useState(false)
  const [cash, setCash] = useState("")
  const received = Number.parseFloat(cash)
  const due = order.total - (order.amount_paid ?? 0)
  const valid = Number.isFinite(received) && received > 0
  const change = valid ? received - due : 0
  const paidTotal = (order.amount_paid ?? 0) + Math.min(valid ? received : 0, due)

  if (!open) {
    return (
      <Button size="sm" disabled={busy || blocked} onClick={() => setOpen(true)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
        <Banknote className="size-3.5" />Receive Payment
      </Button>
    )
  }
  return (
    <div className="w-full rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-500/20 dark:bg-emerald-500/5">
      <div className="grid grid-cols-3 gap-3 text-sm">
        <div>
          <p className="text-[11px] text-muted-foreground">Amount due</p>
          <p className="font-serif text-lg font-bold text-foreground">{peso(due)}</p>
        </div>
        <label className="block">
          <span className="text-[11px] text-muted-foreground">Cash received</span>
          <Input type="number" inputMode="decimal" min="0" step="0.01" autoFocus value={cash} onChange={(e) => setCash(e.target.value)}
            placeholder={String(due)} className="mt-0.5 h-8 text-sm font-semibold" />
        </label>
        <div>
          <p className="text-[11px] text-muted-foreground">{valid && change < 0 ? "Short by" : "Change"}</p>
          <p className={cn("font-serif text-lg font-bold", valid && change < 0 ? "text-destructive" : "text-emerald-700 dark:text-emerald-400")}>
            {valid ? peso(Math.abs(change)) : "—"}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {valid && change >= 0 ? (
          <>
            <Button size="sm" disabled={busy} onClick={() => onPaid("completed", order.total)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
              {busy ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Paid &amp; Release Items
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onPaid("paid", order.total)} className="gap-1">
              <Package className="size-3" />Paid — Prepare Items
            </Button>
          </>
        ) : valid ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onPaid("partially_paid", paidTotal)} className="gap-1 border-blue-300 dark:border-blue-500/30 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15">
            Record Partial Payment ({peso(paidTotal)} of {peso(order.total)})
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">Enter the cash the buyer handed over.</p>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setOpen(false); setCash("") }} className="ml-auto text-xs">Close</Button>
      </div>
    </div>
  )
}

function RecordPaymentButtons({ valid, online, full, ready, busy, onRecord, order, paidTotal }: { valid: boolean; online: boolean; full: boolean; ready: boolean; busy: boolean; onRecord: Fn<[status: "completed" | "paid" | "partially_paid" | "ready_for_pickup", amountPaid: number]>; order: Order; paidTotal: number }) {
  return (
    !valid ? (
      <p className="text-xs text-muted-foreground">Enter the amount {online ? "on the receipt" : "the buyer handed over"}.</p>
    ) : full && ready ? (
      <>
        <Button size="sm" disabled={busy} onClick={() => onRecord("completed", order.total)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
          {busy ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Fully Paid &amp; Release Items
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onRecord("ready_for_pickup", order.total)} className="gap-1">
          Mark Fully Paid
        </Button>
      </>
    ) : full ? (
      <Button size="sm" disabled={busy} onClick={() => onRecord("paid", order.total)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
        {busy ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Payment Received
      </Button>
    ) : (
      <Button size="sm" variant="outline" disabled={busy} onClick={() => onRecord(ready ? "ready_for_pickup" : "partially_paid", paidTotal)} className="gap-1 border-blue-300 dark:border-blue-500/30 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15">
        Partially Paid ({peso(paidTotal)} of {peso(order.total)})
      </Button>
    )
  )
}

/**
 * Pre-order payments: cash handed over at the counter, or an online transfer checked against the
 * receipt. Full → Payment Received (or, once ready, fully paid / released); less → Partially Paid.
 */
export function RecordPayment({ order, busy, blocked, onRecord }: {
  order: Order
  busy: boolean
  blocked: boolean
  onRecord: Fn<[status: "completed" | "paid" | "partially_paid" | "ready_for_pickup", amountPaid: number]>
}) {
  const online = order.payment_method !== "cash"
  const ready = order.status === "ready_for_pickup"
  const due = balanceOf(order)
  // An online "half now" pre-order: the receipt should show half the total
  const suggested = online && order.status === "pending" && order.payment_plan === "half" ? halfOf(order.total) : due
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState("")
  const received = amount === "" ? suggested : Number.parseFloat(amount)
  const valid = Number.isFinite(received) && received > 0
  const full = valid && received >= due
  const paidTotal = Math.min(order.total, (order.amount_paid ?? 0) + (valid ? received : 0))

  if (!open) {
    return (
      <Button size="sm" disabled={busy || blocked} onClick={() => setOpen(true)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
        <Banknote className="size-3.5" />{online ? "Record Payment" : "Receive Payment"}
      </Button>
    )
  }
  return (
    <div className="w-full rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-500/20 dark:bg-emerald-500/5">
      <div className="grid grid-cols-3 gap-3 text-sm">
        <div>
          <p className="text-[11px] text-muted-foreground">Balance</p>
          <p className="font-serif text-lg font-bold text-foreground">{peso(due)}</p>
        </div>
        <label className="block">
          <span className="text-[11px] text-muted-foreground">{online ? "Amount on receipt" : "Cash received"}</span>
          <Input type="number" inputMode="decimal" min="0" step="0.01" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)}
            placeholder={String(suggested)} className="mt-0.5 h-8 text-sm font-semibold" />
        </label>
        <div>
          <p className="text-[11px] text-muted-foreground">{full ? (online ? "Fully paid" : "Change") : "Balance after"}</p>
          <p className={cn("font-serif text-lg font-bold", full ? "text-emerald-700 dark:text-emerald-400" : "text-blue-600 dark:text-blue-400")}>
            {!valid ? "—" : full ? (online ? "✓" : peso(received - due)) : peso(order.total - paidTotal)}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <RecordPaymentButtons valid={valid} online={online} full={full} ready={ready} busy={busy} onRecord={onRecord} order={order} paidTotal={paidTotal} />
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setOpen(false); setAmount("") }} className="ml-auto text-xs">Close</Button>
      </div>
    </div>
  )
}
