"use client"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2, Minus, Paperclip, Plus, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog } from "@/components/ui/dialog"
import { InfoTip } from "@/components/ui/info-tip"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"

type Req = { id: string; status: "pending" | "approved" | "declined"; store_note: string | null }
type Item = { id: string; product_name: string; variant: string | null; quantity: number }
const REASONS = [["not_liking", "Not to my liking"], ["wrong_size", "Wrong size"], ["defective", "Defective"], ["changed_mind", "Changed my mind"], ["other", "Other"]] as const

export const REFUND_HELP = "Not happy with your item? Ask the shop for a refund or return. If you already picked it up, ask within 7 days and before you rate it, and bring it back unused."

function refundStatusLabel(req: Req | null) {
  const chip = req?.status === "pending" ? "Waiting" : req?.status === "approved" ? "Refunded" : req?.status === "declined" ? "Declined" : null
  return chip
}

/**
 * "Request refund" (scripts/81): a button in the order's action row. The buyer picks a reason, the
 * items and an optional photo; the shop refunds (fully or partly) or declines with a note. The button
 * shows the answer. Hidden before scripts/81 is run.
 */
export function RequestRefund({ orderId, storeId, userId, className }: { orderId: string; storeId: string; userId: string; className?: string }) {
  const router = useRouter()
  const [req, setReq] = useState<Req | null | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Item[]>([])
  const [reason, setReason] = useState<string>("")
  const [details, setDetails] = useState("")
  const [qty, setQty] = useState<Record<string, number>>({})
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    const supabase = createClient()
    supabase.from("refund_requests").select("id, status, store_note").eq("order_id", orderId).order("created_at", { ascending: false }).limit(1).maybeSingle()
      .then(({ data, error: err }) => setReq(err ? undefined : ((data) ?? null)))
    supabase.from("order_items").select("id, product_name, variant, quantity").eq("order_id", orderId).then(({ data }) => setItems((data ?? []) as Item[]))
  }, [orderId])

  if (req === undefined) return null // scripts/81 not run yet
  const chip = refundStatusLabel(req)

  function send() {
    setError(null)
    if (!reason) { setError("Choose a reason."); return }
    startTransition(async () => {
      const supabase = createClient()
      let photo: string | null = null
      if (file) {
        if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { setError("The photo must be a JPG, PNG or WebP image."); return }
        if (file.size > 5 * 1024 * 1024) { setError("The photo must be 5 MB or smaller."); return }
        const path = `${storeId}/${userId}/refund-${orderId}-${crypto.randomUUID()}.${file.type.split("/")[1].replace("jpeg", "jpg")}`
        const { error: up } = await supabase.storage.from("preorder-ids").upload(path, file, { contentType: file.type })
        if (up) { setError(`Photo not uploaded: ${up.message}`); return }
        photo = path
      }
      const chosen = Object.entries(qty).filter(([, q]) => q > 0).map(([order_item_id, q]) => ({ order_item_id, qty: q }))
      const { error: err } = await supabase.rpc("request_refund", { p_order: orderId, p_reason: reason, p_details: details.trim() || null, p_items: chosen, p_photo: photo })
      if (err) { setError(err.message); return }
      setReq({ id: "new", status: "pending", store_note: null })
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <span className="relative flex">
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} className={className}>
        <RotateCcw className="size-3.5 shrink-0" /><span className="truncate">Request refund</span>
        {chip && <span className={cn("shrink-0 rounded-full px-1.5 text-[10px] font-bold",
          chip === "Waiting" ? "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300" : chip === "Refunded" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-destructive/10 text-destructive")}>{chip}</span>}
      </Button>
      <InfoTip text={REFUND_HELP} label="What is Request refund?" className="absolute right-1 top-1/2 -translate-y-1/2" />

      <Dialog open={open} onClose={() => setOpen(false)} title="Request a refund or return" description={REFUND_HELP} size="sm"
        footer={req?.status !== "pending" ? (
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Close</Button>
            <Button type="button" onClick={send} disabled={pending} className="gap-1">{pending && <Loader2 className="size-3.5 animate-spin" />}Send request</Button>
          </div>
        ) : undefined}>
        <div className="space-y-3 text-sm">
          {req?.status === "pending" && <p className="rounded-lg bg-sky-50 p-2.5 text-xs text-sky-800 dark:bg-sky-500/10 dark:text-sky-300">You asked for a refund. Waiting for the shop to answer.</p>}
          {req?.status === "approved" && <p className="rounded-lg bg-emerald-50 p-2.5 text-xs text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">The shop recorded your refund. See Refunds in the order summary.</p>}
          {req?.status === "declined" && <p className="rounded-lg bg-destructive/5 p-2.5 text-xs text-destructive">Your last request wasn&apos;t approved{req.store_note ? `: ${req.store_note}` : "."}</p>}
          {req?.status !== "pending" && (
            <>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Reason">
                {REASONS.map(([v, l]) => (
                  <button key={v} type="button" role="radio" aria-checked={reason === v} onClick={() => setReason(v)}
                    className={cn("rounded-full border px-2.5 py-1 text-xs", reason === v ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>{l}</button>
                ))}
              </div>
              <Input value={details} onChange={(e) => setDetails(e.target.value)} maxLength={500} placeholder="Tell the shop more (optional)" aria-label="Details" className="h-9" />
              {items.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-medium">Which items? (leave all at 0 for the whole order)</p>
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {items.map((i) => {
                      const q = qty[i.id] ?? 0
                      return (
                        <li key={i.id} className="flex items-center gap-2 p-2 text-xs">
                          <span className="min-w-0 flex-1 truncate">{i.product_name}{i.variant ? ` (${i.variant})` : ""}</span>
                          <Button type="button" size="icon-xs" variant="outline" aria-label={`One less ${i.product_name}`} disabled={q <= 0} onClick={() => setQty((p) => ({ ...p, [i.id]: q - 1 }))}><Minus /></Button>
                          <span className="w-5 text-center font-semibold">{q}</span>
                          <Button type="button" size="icon-xs" variant="outline" aria-label={`One more ${i.product_name}`} disabled={q >= i.quantity} onClick={() => setQty((p) => ({ ...p, [i.id]: q + 1 }))}><Plus /></Button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )}
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                <Paperclip className="size-3.5" />
                <span className="underline underline-offset-2">{file ? file.name : "Add a photo (optional, e.g. the defect)"}</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
            </>
          )}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
      </Dialog>
    </span>
  )
}
