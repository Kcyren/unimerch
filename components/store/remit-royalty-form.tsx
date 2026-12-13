"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Banknote, Loader2, MapPin, Send, Smartphone, Upload } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { loadBaoPaymentOptions, type BaoPaymentOptions } from "@/components/bao/payment-options-card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { firstFilled } from "@/lib/first-filled"
import type { Nullish } from "@/lib/types"

function BaoGcashQr({ method, options }: { method: "gcash" | "manual" | null; options: Nullish<BaoPaymentOptions> }) {
  return (
    method === "gcash" && options?.gcash_qr_url && (
      <div className="flex items-center gap-3 rounded-xl border border-border p-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={options.gcash_qr_url} alt="BAO GCash QR" className="size-32 rounded-lg border border-border object-contain" />
        <p className="text-xs text-muted-foreground">
          Scan with GCash and pay the exact amount.
          {options.gcash_account_name && <><br /><span className="font-medium text-foreground">{options.gcash_account_name}</span></>}
          {options.gcash_number && <><br />{options.gcash_number}</>}
        </p>
      </div>
    )
  )
}

/**
 * Remit the royalty of all paid, not-yet-remitted sales: pay BAO, upload the receipt, send.
 * The amount is computed by the database (submit_royalty_remittance), never taken from here.
 */
export function RemitRoyaltyForm({ storeId, amount }: { storeId: string; amount: number }) {
  const router = useRouter()
  const [method, setMethod] = useState<"gcash" | "manual" | null>(null)
  const [options, setOptions] = useState<Nullish<BaoPaymentOptions>>(undefined)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [reference, setReference] = useState("")
  const [notes, setNotes] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void loadBaoPaymentOptions().then((o) => {
      setOptions(o)
      setMethod(o?.gcash_enabled ? "gcash" : o?.manual_enabled ? "manual" : null)
    })
  }, [])

  async function submit() {
    if (!method) { setError("BAO hasn't set up a payment option yet."); return }
    if (!file) { setError("Upload the payment receipt."); return }
    if (!reference.trim()) { setError("Enter the reference number of the payment."); return }
    setBusy(true)
    setError(null)
    const supabase = createClient()
    const ext = firstFilled(file.name.split(".").pop(), "jpg")
    const path = `royalty/${storeId}/${crypto.randomUUID()}.${ext}`
    const { error: upErr } = await supabase.storage.from("order-receipts").upload(path, file)
    if (upErr) { setError("The receipt couldn't be uploaded. Please try again."); setBusy(false); return }
    const url = supabase.storage.from("order-receipts").getPublicUrl(path).data.publicUrl
    const { error: rpcErr } = await supabase.rpc("submit_royalty_remittance", {
      p_store: storeId, p_method: method, p_receipt_url: url, p_reference: reference, p_notes: notes,
    })
    setBusy(false)
    if (rpcErr) { setError(rpcErr.message); return }
    setFile(null); setPreview(null); setReference(""); setNotes("")
    router.refresh()
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Pay BAO <strong className="text-foreground">₱{amount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>,
        the royalty of your paid sales, then send the receipt for BAO to approve.
      </p>
      <div className={cn("grid gap-2", options?.gcash_enabled && options.manual_enabled ? "grid-cols-2" : "grid-cols-1")}>
        {([["gcash", "GCash", Smartphone, options?.gcash_enabled], ["manual", "Manual payment", Banknote, options?.manual_enabled]] as const).filter(([, , , on]) => on).map(([value, label, Icon]) => (
          <button key={value} type="button" onClick={() => setMethod(value)} aria-pressed={method === value}
            className={cn("flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
              method === value ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted")}>
            <Icon className="size-4" />{label}
          </button>
        ))}
      </div>
      {options === undefined && <Loader2 className="mx-auto size-4 animate-spin text-primary" />}
      {options !== undefined && !method && (
        <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">BAO hasn&apos;t set up how sellers pay yet. Please check back later.</p>
      )}
      <BaoGcashQr method={method} options={options} />
      {method === "manual" && options && (
        <div className="flex items-start gap-2 rounded-xl border border-border p-3 text-xs text-muted-foreground">
          <MapPin className="mt-0.5 size-4 shrink-0 text-primary" />
          <p>
            Pay at <span className="font-medium text-foreground">{options.manual_location ?? "the BAO office"}</span>.
            {options.manual_instructions && <> {options.manual_instructions}</>} Then upload the official receipt you were given.
          </p>
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) { setFile(f); setPreview(URL.createObjectURL(f)) } }} />
      {preview ? (
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="Receipt" className="h-20 rounded-lg border border-border object-cover" />
          <button type="button" onClick={() => fileRef.current?.click()} className="text-xs font-medium text-primary hover:underline">Replace</button>
        </div>
      ) : (
        <button type="button" onClick={() => fileRef.current?.click()}
          className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-gold/40 py-4 text-sm font-medium hover:border-gold/70">
          <Upload className="size-4 text-gold/70" />Upload payment receipt
        </button>
      )}
      <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Reference number" className="h-9 text-sm" />
      <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Notes for BAO (optional)"
        className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm" />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <Button className="w-full gap-2" onClick={() => { void submit() }} disabled={busy || !file || !method}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}Send remittance to BAO
      </Button>
    </div>
  )
}
