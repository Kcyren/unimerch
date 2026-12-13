"use client"

import { useEffect, useState } from "react"
import { Check, Clock, IdCard, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { confirmAction } from "@/components/ui/confirm"

const REASONS = ["Blurry photo", "Not a valid I.D.", "Name doesn't match the buyer"]

/**
 * Pre-order I.D. check (scripts/29, 50): the shop opens the photo the buyer uploaded, then approves
 * it (the shop can then record the payment) or rejects it with an optional reason. A rejected I.D.
 * doesn't cancel the order: the buyer is told why and sends a new one on the same order (unfixed
 * after 3 days, it's cancelled). "Cancel order" stays for real problems.
 */
export function PreorderIdReview({ orderId, idPath, idStatus = "pending", onDone }: { orderId: string; idPath: string | null; idStatus?: string | null; onDone: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState<"view" | "approve" | "reject" | "cancel" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState("")
  const [savedReason, setSavedReason] = useState<string | null>(null)
  const waiting = idStatus === "rejected"

  // The reason given when rejecting (scripts/50); ignored before the script
  useEffect(() => {
    if (!waiting) return
    let active = true
    createClient().from("orders").select("id_reject_reason").eq("id", orderId).maybeSingle()
      .then(({ data }) => { if (active) setSavedReason((data?.id_reject_reason as string | null) ?? null) })
    return () => { active = false }
  }, [orderId, waiting])

  async function view() {
    if (!idPath) return
    setBusy("view")
    setError(null)
    const { data, error: err } = await createClient().storage.from("preorder-ids").createSignedUrl(idPath, 60 * 10)
    setBusy(null)
    if (err || !data) setError("The I.D. photo couldn't be opened.")
    else setUrl(data.signedUrl)
  }

  async function approve() {
    setBusy("approve")
    setError(null)
    const { error: err } = await createClient().from("orders").update({ id_status: "approved" }).eq("id", orderId)
    setBusy(null)
    if (err) setError(err.message)
    else onDone()
  }

  async function reject() {
    setBusy("reject")
    setError(null)
    const supabase = createClient()
    const { error: err } = await supabase.rpc("reject_preorder_id", { p_order: orderId, p_reason: reason.trim() || null })
    if (err?.code === "PGRST202") {
      // Before scripts/50: rejecting cancels the order, as it used to
      if (!(await confirmAction({ title: "Reject the I.D. and cancel this pre-order?", message: "The buyer is notified.", confirmLabel: "Reject and cancel" }))) { setBusy(null); return }
      const { error: e2 } = await supabase.from("orders").update({ id_status: "rejected", status: "cancelled" }).eq("id", orderId)
      setBusy(null)
      if (e2) setError(e2.message); else onDone()
      return
    }
    setBusy(null)
    if (err) setError(err.message)
    else { setRejecting(false); onDone() }
  }

  async function cancelOrder() {
    if (!(await confirmAction("Cancel this pre-order? The buyer is notified."))) return
    setBusy("cancel")
    setError(null)
    const { error: err } = await createClient().from("orders").update({ status: "cancelled" }).eq("id", orderId)
    setBusy(null)
    if (err) setError(err.message)
    else onDone()
  }

  if (waiting) {
    return (
      <div className="w-full rounded-xl border border-sky-200 bg-sky-50/70 p-3 dark:border-sky-500/20 dark:bg-sky-500/5">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-sky-900 dark:text-sky-200">
          <Clock className="size-4" />I.D. needs fixing: waiting for the buyer to send a new one
        </p>
        {savedReason && <p className="mt-1 text-xs text-sky-900/80 dark:text-sky-200/80">Reason: {savedReason}</p>}
        <p className="mt-1 text-[11px] text-muted-foreground">You&apos;ll be notified when they do. If they don&apos;t within 3 days, the order is cancelled.</p>
        {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => { void cancelOrder() }} className="mt-2 gap-1 border-destructive/30 text-destructive hover:bg-destructive/5">
          {busy === "cancel" ? <Loader2 className="size-3 animate-spin" /> : <X className="size-3" />}Cancel order
        </Button>
      </div>
    )
  }

  return (
    <div className="w-full rounded-xl border border-amber-200 bg-amber-50/60 p-3 dark:border-amber-500/20 dark:bg-amber-500/5">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
        <IdCard className="size-4" />Check the buyer&apos;s I.D. before confirming this pre-order
      </p>
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="mt-2 block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="Buyer's I.D." className="max-h-56 rounded-lg border border-border object-contain" />
        </a>
      ) : (
        <Button size="sm" variant="outline" className="mt-2 gap-1" disabled={!idPath || busy !== null} onClick={() => { void view() }}>
          {busy === "view" ? <Loader2 className="size-3 animate-spin" /> : <IdCard className="size-3" />}{idPath ? "View I.D." : "No I.D. uploaded"}
        </Button>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}

      {rejecting ? (
        <div className="mt-3 space-y-2 rounded-lg border border-destructive/20 bg-card p-2.5">
          <p className="text-xs font-semibold">Why? <span className="font-normal text-muted-foreground">(optional, the buyer sees this)</span></p>
          <div className="flex flex-wrap gap-1.5">
            {REASONS.map((r) => (
              <button key={r} type="button" onClick={() => setReason(r)} aria-pressed={reason === r}
                className={reason === r ? "rounded-full border border-primary bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary" : "rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-muted"}>{r}</button>
            ))}
          </div>
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Or write your own reason"
            className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs" />
          <p className="text-[11px] text-muted-foreground">The order isn&apos;t cancelled. The buyer is asked to send a new I.D.</p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setRejecting(false)}>Back</Button>
            <Button size="sm" disabled={busy !== null} onClick={() => { void reject() }} className="gap-1 bg-destructive text-white hover:bg-destructive/90">
              {busy === "reject" ? <Loader2 className="size-3 animate-spin" /> : <X className="size-3" />}Ask for a new I.D.
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" disabled={busy !== null || !url} onClick={() => { void approve() }} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
            {busy === "approve" ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Approve I.D.
          </Button>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setRejecting(true)} className="gap-1 border-destructive/30 text-destructive hover:bg-destructive/5">
            <X className="size-3" />Reject I.D.
          </Button>
          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => { void cancelOrder() }} className="text-xs text-muted-foreground">
            {busy === "cancel" && <Loader2 className="size-3 animate-spin" />}Cancel order
          </Button>
        </div>
      )}
      {!url && idPath && !rejecting && <p className="mt-1.5 text-[11px] text-muted-foreground">Open the I.D. first to approve it.</p>}
    </div>
  )
}
