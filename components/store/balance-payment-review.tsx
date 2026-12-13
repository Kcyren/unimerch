"use client"

import { useState } from "react"
import { CheckCircle2, Loader2, Receipt, XCircle } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { confirmAction } from "@/components/ui/confirm"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export type PendingBalancePayment = { id: string; order_id: string; amount: number; receipt_url: string; reference_number: string | null; created_at: string }

const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Store side: a buyer sent the rest of a part-paid order by GCash; check the receipt and approve or reject */
export function BalancePaymentReview({ payment, onDone }: { payment: PendingBalancePayment; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function review(approve: boolean) {
    if (approve && !(await confirmAction({ title: `Approve the ${peso(payment.amount)} payment?`, message: "Check that the money arrived in your GCash first. It's added to what the buyer has paid.", confirmLabel: "Approve", tone: "default" }))) return
    if (!approve && !note.trim()) { setError("Write a reason so the buyer knows what to fix."); return }
    setBusy(true); setError(null)
    const { error: err } = await createClient().rpc("review_balance_payment", { p_payment: payment.id, p_approve: approve, p_note: approve ? null : note.trim() })
    setBusy(false)
    if (err) { setError(err.message); return }
    onDone()
  }

  return (
    <div className="mx-4 mb-3 rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-sm dark:border-blue-500/30 dark:bg-blue-500/10">
      <p className="font-semibold text-blue-900 dark:text-blue-200">Balance payment sent: {peso(payment.amount)} by GCash</p>
      <p className="text-xs text-muted-foreground">
        {new Date(payment.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
        {payment.reference_number && <> · Ref # {payment.reference_number}</>}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline">
          <Receipt className="size-3.5" />{open ? "Hide" : "View"} receipt
        </button>
        <span className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => { void review(true) }} className="h-8 gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}Approve
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setRejecting((r) => !r)} className="h-8 gap-1 border-destructive/30 text-destructive hover:bg-destructive/5">
            <XCircle className="size-3.5" />Reject
          </Button>
        </span>
      </div>
      {open && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={payment.receipt_url} alt="Balance payment receipt" className="mt-2 max-h-64 w-full rounded-lg border border-border bg-white object-contain" />
      )}
      {rejecting && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason, e.g. The amount didn't arrive" aria-label="Reason for rejecting" className="h-8 min-w-0 flex-1 text-xs" />
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => { void review(false) }} className="h-8">Reject payment</Button>
        </div>
      )}
      {error && <p role="alert" className="mt-1.5 text-xs text-destructive">{error}</p>}
    </div>
  )
}
