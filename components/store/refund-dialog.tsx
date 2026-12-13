"use client"

import { useEffect, useMemo, useState } from "react"
import { Loader2, Minus, Paperclip, Plus, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog } from "@/components/ui/dialog"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import { noop } from "@/lib/noop"
import { firstFilled } from "@/lib/first-filled"

type Item = { id: string; product_name: string; variant: string | null; quantity: number; unit_price: number }
type Refund = { id: string; amount: number; method: string; reason: string; created_at: string; items: { order_item_id: string; qty: number }[] | null }
export type RefundPrefill = { requestId: string; reason: string; items: { order_item_id: string; qty: number }[] }

const REASONS = ["Not to the buyer's liking", "Wrong size", "Defective", "Out of stock", "Buyer cancelled"]
const METHODS = [["cash", "Cash"], ["gcash", "GCash"], ["bank", "Bank transfer"]] as const
/** What the buyer brought back (scripts/83): damaged items don't go back to stock */
type Back = "none" | "unused" | "opened" | "damaged"
const BACK: [Back, string, string][] = [
  ["none", "Not picked up yet", "Items stay in stock"],
  ["unused", "Unused", "Back to stock"],
  ["opened", "Opened", "Back to stock"],
  ["damaged", "Damaged", "Not put back"],
]
const peso = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`

/**
 * Refund (scripts/81): full or partial, for any paid order — in-stock items or pre-orders, cash or
 * GCash, before or after pick-up. The money given back comes out of the store's sales and royalty;
 * units given back can go back to stock. Opened from an order card, or from a buyer's refund request
 * (prefilled with their reason and items).
 */
export function RefundDialog({ orderId, open, onClose, onDone, prefill }: {
  orderId: string; open: boolean; onClose: () => void; onDone: () => void; prefill?: RefundPrefill | null
}) {
  const [order, setOrder] = useState<{ total: number; amount_paid: number; refunded_amount: number; status: string; payment_method: string } | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [past, setPast] = useState<Refund[]>([])
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<"full" | "partial">("full")
  const [qty, setQty] = useState<Record<string, number>>({})
  const [amount, setAmount] = useState("")
  const [method, setMethod] = useState<"cash" | "gcash" | "bank">("cash")
  const [reason, setReason] = useState("")
  const [reference, setReference] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [back, setBack] = useState<Back | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    const supabase = createClient()
    void Promise.all([
      supabase.from("orders").select("total, amount_paid, refunded_amount, status, payment_method").eq("id", orderId).maybeSingle(),
      supabase.from("order_items").select("id, product_name, variant, quantity, unit_price").eq("order_id", orderId),
      supabase.from("order_refunds").select("id, amount, method, reason, created_at, items").eq("order_id", orderId).order("created_at"),
    ]).then(([o, it, r]) => {
      if (o.error) { setError(/refunded_amount/.test(o.error.message) ? "Run scripts/81_refunds_deals.sql in Supabase to turn on refunds." : o.error.message); return }
      const row = o.data as { total: number; amount_paid: number | null; refunded_amount: number | null; status: string; payment_method: string }
      setOrder({ ...row, total: Number(row.total), amount_paid: Number(row.amount_paid ?? 0), refunded_amount: Number(row.refunded_amount ?? 0) })
      setItems(((it.data ?? []) as Item[]).map((x) => ({ ...x, unit_price: Number(x.unit_price) })))
      setPast(((r.data ?? []) as Refund[]).map((x) => ({ ...x, amount: Number(x.amount) })))
      setMethod(row.payment_method === "gcash" ? "gcash" : row.payment_method === "bank" ? "bank" : "cash")
      setBack(row.status === "completed" ? "unused" : "none")
      if (prefill) {
        setReason(prefill.reason)
        if (prefill.items.length) { setMode("partial"); setQty(Object.fromEntries(prefill.items.map((p) => [p.order_item_id, p.qty]))) }
      }
    })
  }, [open, orderId, prefill])

  const returned = useMemo(() => {
    const m: Record<string, number> = {}
    for (const r of past) for (const i of r.items ?? []) m[i.order_item_id] = (m[i.order_item_id] ?? 0) + Number(i.qty)
    return m
  }, [past])
  const left = order ? Math.max(0, order.amount_paid - order.refunded_amount) : 0
  const fromItems = items.reduce((n, i) => n + (qty[i.id] ?? 0) * i.unit_price, 0)
  const value = mode === "full" ? left : amount === "" ? Math.min(fromItems, left) : Number.parseFloat(amount)

  async function save() {
    if (!order) return
    setError(null)
    if (!(value > 0)) { setError("Enter the amount to give back."); return }
    if (value > left + 0.005) { setError(`You can refund up to ${peso(left)}.`); return }
    if (reason.trim().length < 3) { setError("Choose or type a reason."); return }
    setBusy(true)
    const supabase = createClient()
    let receipt: string | null = null
    if (file) {
      const ext = firstFilled(file.name.split(".").pop(), "jpg").toLowerCase().replace(/[^a-z0-9]/g, "")
      const path = `refunds/${orderId}/${crypto.randomUUID()}.${ext}`
      const { error: up } = await supabase.storage.from("order-receipts").upload(path, file, { contentType: file.type })
      if (up) { setBusy(false); setError(`Receipt not uploaded: ${up.message}`); return }
      receipt = supabase.storage.from("order-receipts").getPublicUrl(path).data.publicUrl
    }
    const given = mode === "full" ? [] : Object.entries(qty).filter(([, q]) => q > 0).map(([order_item_id, q]) => ({ order_item_id, qty: q }))
    const came = back ?? "none"
    const { data: refundId, error: err } = await supabase.rpc("record_refund", {
      p_order: orderId, p_amount: Math.round(value * 100) / 100, p_reason: reason.trim(), p_method: method,
      p_reference: reference.trim() || null, p_receipt: receipt, p_items: given, p_restock: came !== "damaged", p_request: prefill?.requestId ?? null,
    })
    if (!err && came !== "none" && refundId) {
      await supabase.rpc("set_refund_condition", { p_refund: refundId, p_condition: came }).then(noop, noop) // before scripts/83: skipped
    }
    setBusy(false)
    if (err) { setError(err.message); return }
    toast({ title: `${peso(value)} refunded`, description: "The buyer was notified. It no longer counts in your sales.", variant: "success" })
    onDone(); onClose()
  }

  return (
    <Dialog open={open} onClose={onClose} title="Refund" description="Money given back comes out of your sales and royalty. The buyer is notified." size="md"
      footer={order && left > 0 ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">Give back {Number.isFinite(value) ? peso(value) : "—"}</span>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
            <Button type="button" onClick={() => { void save() }} disabled={busy} className="gap-1.5 bg-orange-700 text-white hover:bg-orange-800">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}Record refund
            </Button>
          </div>
        </div>
      ) : undefined}>
      {!order ? (error ? <p role="alert" className="text-sm text-destructive">{error}</p> : <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-primary" /></div>) : (
        <div className="space-y-4 text-sm">
          <dl className="grid grid-cols-3 gap-2 rounded-lg bg-muted/50 p-3 text-xs">
            <div><dt className="text-muted-foreground">Paid</dt><dd className="font-semibold">{peso(order.amount_paid)}</dd></div>
            <div><dt className="text-muted-foreground">Already refunded</dt><dd className="font-semibold">{peso(order.refunded_amount)}</dd></div>
            <div><dt className="text-muted-foreground">Can still refund</dt><dd className="font-semibold text-orange-700 dark:text-orange-300">{peso(left)}</dd></div>
          </dl>
          {left <= 0 && <p className="text-muted-foreground">Everything paid on this order was already refunded.</p>}
          {left > 0 && (
            <>
              <div className="flex gap-1.5" role="radiogroup" aria-label="Refund type">
                {(["full", "partial"] as const).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
                    className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold", mode === m ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>
                    {m === "full" ? `Full (${peso(left)})` : "Partial"}
                  </button>
                ))}
              </div>

              {mode === "partial" && (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">Items given back (sets the amount; you can still change it):</p>
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {items.map((i) => {
                      const max = i.quantity - (returned[i.id] ?? 0)
                      const q = qty[i.id] ?? 0
                      return (
                        <li key={i.id} className="flex items-center gap-2 p-2">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{i.product_name}</span>
                            <span className="block text-xs text-muted-foreground">{i.variant ? `${i.variant} · ` : ""}{peso(i.unit_price)} each · {max} of {i.quantity} can be given back</span>
                          </span>
                          <Button type="button" size="icon" variant="outline" className="size-8" aria-label={`One less ${i.product_name}`} disabled={q <= 0}
                            onClick={() => { setQty((p) => ({ ...p, [i.id]: q - 1 })); setAmount("") }}><Minus className="size-3.5" /></Button>
                          <span className="w-6 text-center font-semibold" aria-live="polite">{q}</span>
                          <Button type="button" size="icon" variant="outline" className="size-8" aria-label={`One more ${i.product_name}`} disabled={q >= max}
                            onClick={() => { setQty((p) => ({ ...p, [i.id]: q + 1 })); setAmount("") }}><Plus className="size-3.5" /></Button>
                        </li>
                      )
                    })}
                  </ul>
                  <label className="block text-xs font-medium">Amount to give back (₱)
                    <Input type="number" inputMode="decimal" min="0" step="0.01" value={amount} placeholder={String(Math.min(fromItems, left) || "")}
                      onChange={(e) => setAmount(e.target.value)} className="mt-1 h-9 w-40" />
                  </label>
                </div>
              )}

              <div>
                <p className="mb-1.5 text-xs font-medium">Reason</p>
                <div className="flex flex-wrap gap-1.5">
                  {REASONS.map((r) => (
                    <button key={r} type="button" onClick={() => setReason(r)} aria-pressed={reason === r}
                      className={cn("rounded-full border px-2.5 py-1 text-xs", reason === r ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>{r}</button>
                  ))}
                </div>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Or type the reason" aria-label="Reason" maxLength={300} className="mt-2 h-9" />
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <p className="mb-1.5 text-xs font-medium">Given back by</p>
                  <div className="flex gap-1.5" role="radiogroup" aria-label="Given back by">
                    {METHODS.map(([v, l]) => (
                      <button key={v} type="button" role="radio" aria-checked={method === v} onClick={() => setMethod(v)}
                        className={cn("rounded-full border px-2.5 py-1 text-xs font-semibold", method === v ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>{l}</button>
                    ))}
                  </div>
                </div>
                {method !== "cash" && (
                  <label className="text-xs font-medium">Reference no.
                    <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} className="mt-1 h-9 w-44" />
                  </label>
                )}
              </div>

              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                <Paperclip className="size-3.5" />
                <span className="underline underline-offset-2">{file ? file.name : "Attach the refund receipt (optional)"}</span>
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
              <fieldset>
                <legend className="mb-1.5 text-xs font-semibold">What came back?</legend>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {BACK.map(([v, label, hint]) => (
                    <label key={v} className={cn("flex cursor-pointer flex-col rounded-lg border px-2.5 py-1.5 text-xs transition-colors",
                      back === v ? (v === "damaged" ? "border-destructive bg-destructive/5" : "border-primary bg-primary/5") : "border-border hover:bg-muted/50")}>
                      <span className="flex items-center gap-1.5 font-semibold">
                        <input type="radio" name="came-back" checked={back === v} onChange={() => setBack(v)} className="size-3.5" />{label}
                      </span>
                      <span className="pl-5 text-[11px] text-muted-foreground">{hint}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </>
          )}

          {past.length > 0 && (
            <div className="border-t border-border pt-3">
              <p className="text-xs font-semibold text-muted-foreground">Earlier refunds</p>
              <ul className="mt-1 space-y-1 text-xs">
                {past.map((r) => <li key={r.id}>{new Date(r.created_at).toLocaleDateString()} · <b>{peso(r.amount)}</b> · {r.method} · {r.reason}</li>)}
              </ul>
            </div>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
      )}
    </Dialog>
  )
}
