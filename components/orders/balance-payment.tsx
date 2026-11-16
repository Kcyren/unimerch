"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Banknote, CheckCircle2, Clock, Loader2, QrCode, Upload, XCircle } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { uploadPaymentReceipt } from "@/lib/payment-receipt"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

const peso = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
type Payment = { id: string; amount: number; status: "pending_review" | "approved" | "rejected"; review_note: string | null; created_at: string }

/**
 * A part-paid order: what's left to pay and how. GCash (the shop's QR + receipt) is sent here and
 * checked by the shop; cash is paid at the counter. Shown until the order is fully paid.
 */
export function BalancePayment({ orderId, storeId, total, paid, status, pickupLocation }: {
  orderId: string
  storeId: string | null
  total: number
  paid: number
  status: string
  pickupLocation: string | null
}) {
  const router = useRouter()
  const balance = Math.max(0, total - paid)
  const [payments, setPayments] = useState<Payment[] | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [method, setMethod] = useState<"gcash" | "cash">("gcash")
  const [file, setFile] = useState<File | null>(null)
  const [reference, setReference] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState(false)

  const load = useCallback(async () => {
    const supabase = createClient()
    const [pays, store] = await Promise.all([
      supabase.from("order_payments").select("id, amount, status, review_note, created_at").eq("order_id", orderId).order("created_at", { ascending: false }),
      storeId ? supabase.from("seller_profiles").select("gcash_qr_url, qr_status").eq("id", storeId).maybeSingle() : Promise.resolve({ data: null }),
    ])
    if (pays.error) { setUnavailable(true); setPayments([]) } else setPayments((pays.data ?? []) as Payment[])
    const s = store.data as { gcash_qr_url: string | null; qr_status: string | null } | null
    const url = s?.qr_status === "active" ? s.gcash_qr_url : null
    setQr(url)
    if (!url) setMethod("cash")
  }, [orderId, storeId])
  useEffect(() => { void Promise.resolve().then(load) }, [load])

  if (balance <= 0 || !["partially_paid", "ready_for_pickup", "paid"].includes(status)) return null
  const pending = payments?.find((p) => p.status === "pending_review")
  const lastRejected = payments?.[0]?.status === "rejected" ? payments[0] : null

  async function send() {
    if (!file) { setError("Upload a screenshot of your GCash receipt."); return }
    setBusy(true); setError(null)
    try {
      const supabase = createClient()
      const url = await uploadPaymentReceipt(supabase, file)
      const { error: err } = await supabase.rpc("submit_balance_payment", { p_order: orderId, p_receipt_url: url, p_reference: reference })
      if (err) throw new Error(err.message)
      setFile(null); setReference("")
      await load()
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send the payment. Try again.")
    } finally { setBusy(false) }
  }

  return (
    <section aria-labelledby="balance-heading" className="rounded-2xl border border-blue-200 bg-blue-50/60 p-5 shadow-sm dark:border-blue-500/30 dark:bg-blue-500/5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="balance-heading" className="font-serif text-base font-semibold">Pay the balance</h2>
        <p className="text-sm"><span className="text-muted-foreground">Left to pay </span><span className="text-lg font-bold text-blue-700 dark:text-blue-300">{peso(balance)}</span></p>
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">You paid {peso(paid)} of {peso(total)}. Pay the rest any time before you pick up.</p>

      {payments === null ? (
        <Loader2 className="mt-4 size-5 animate-spin text-muted-foreground" />
      ) : pending ? (
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-card p-3 text-sm">
          <Clock className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <span><span className="font-semibold">{peso(pending.amount)} sent. The shop is checking your receipt.</span>
            <span className="block text-xs text-muted-foreground">You&apos;ll get a notification once it&apos;s approved.</span></span>
        </p>
      ) : (
        <>
          {lastRejected && (
            <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl bg-destructive/5 p-3 text-xs text-destructive">
              <XCircle className="mt-0.5 size-4 shrink-0" /><span><span className="font-semibold">Your last payment wasn&apos;t accepted:</span> {lastRejected.review_note}</span>
            </p>
          )}
          <div className="mt-4 grid grid-cols-2 gap-2" role="radiogroup" aria-label="How to pay the balance">
            {qr && !unavailable && (
              <button type="button" role="radio" aria-checked={method === "gcash"} onClick={() => setMethod("gcash")}
                className={cn("flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium", method === "gcash" ? "border-primary bg-primary/10 text-primary" : "border-border bg-card hover:bg-muted")}>
                <QrCode className="size-4" />GCash now
              </button>
            )}
            <button type="button" role="radio" aria-checked={method === "cash"} onClick={() => setMethod("cash")}
              className={cn("flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium", method === "cash" ? "border-primary bg-primary/10 text-primary" : "border-border bg-card hover:bg-muted", !(qr && !unavailable) && "col-span-2")}>
              <Banknote className="size-4" />Cash at the counter
            </button>
          </div>

          {method === "gcash" && qr && !unavailable ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-[10rem_1fr]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="The shop's GCash QR code" className="mx-auto w-40 rounded-xl border border-border bg-white p-2" />
              <div className="space-y-3 text-sm">
                <p className="text-xs text-muted-foreground">1. Scan the QR and send exactly <span className="font-semibold text-foreground">{peso(balance)}</span>.<br />2. Upload the receipt screenshot below.</p>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border bg-card px-3 py-2.5 text-xs hover:bg-muted">
                  <Upload className="size-4 text-primary" />
                  <span className="min-w-0 truncate">{file ? file.name : "Upload receipt screenshot"}</span>
                  <input type="file" accept="image/*" className="sr-only" aria-label="GCash receipt" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                </label>
                <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="GCash reference number (optional)" aria-label="GCash reference number" />
                {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
                <Button type="button" onClick={send} disabled={busy || !file} className="w-full gap-1.5">
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}Send {peso(balance)} payment
                </Button>
              </div>
            </div>
          ) : (
            <p className="mt-4 rounded-xl bg-card p-3 text-xs text-muted-foreground">
              Pay <span className="font-semibold text-foreground">{peso(balance)}</span> at the shop&apos;s counter
              {pickupLocation ? <> (<span className="font-medium text-foreground">{pickupLocation}</span>)</> : null} when you pick up, or any time before.
              Show your order number. The shop records it and your order shows as fully paid.
            </p>
          )}
        </>
      )}
    </section>
  )
}
