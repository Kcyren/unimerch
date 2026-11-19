"use client"

import { startTransition, useCallback, useEffect, useState } from "react"
import { ImageIcon, RotateCcw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import type { RefundPrefill } from "@/components/store/refund-dialog"

type Req = {
  id: string; order_id: string; reason: string; details: string | null; photo_path: string | null; created_at: string
  items: { order_item_id: string; qty: number }[]
}
export const REFUND_REASONS: Record<string, string> = {
  not_liking: "Not to my liking", wrong_size: "Wrong size", defective: "Defective", changed_mind: "Changed my mind", other: "Other",
}

/**
 * Buyers' refund requests waiting for this store (scripts/81). "Refund" opens the Refund window with
 * the buyer's reason and items filled in; "Decline" needs a short note for the buyer.
 */
export function RefundRequests({ storeId, onRefund, onChanged }: {
  storeId: string; onRefund: (orderId: string, prefill: RefundPrefill) => void; onChanged: () => void
}) {
  const [items, setItems] = useState<(Req & { photoUrl: string | null })[]>([])
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const supabase = createClient()
    const { data, error } = await supabase.from("refund_requests")
      .select("id, order_id, reason, details, photo_path, created_at, items, orders!inner(seller_id)")
      .eq("status", "pending").eq("orders.seller_id", storeId).order("created_at")
    if (error) { setItems([]); return } // before scripts/81
    const rows = (data ?? []) as unknown as Req[]
    setItems(await Promise.all(rows.map(async (r) => ({
      ...r,
      photoUrl: r.photo_path ? (await supabase.storage.from("preorder-ids").createSignedUrl(r.photo_path, 600)).data?.signedUrl ?? null : null,
    }))))
  }, [storeId])
  useEffect(() => { startTransition(() => { load() }) }, [load])

  async function decline(r: Req) {
    setBusy(r.id)
    const { error } = await createClient().rpc("decline_refund_request", { p_id: r.id, p_note: (notes[r.id] ?? "").trim() })
    setBusy(null)
    if (error) { toast({ title: "Not saved", description: error.message, variant: "error" }); return }
    toast({ title: "Request declined. The buyer was told why.", variant: "success" })
    await load(); onChanged()
  }

  if (items.length === 0) return null
  return (
    <section aria-label="Refund requests" className="mt-4 rounded-2xl border border-orange-300 bg-orange-50/60 p-3 dark:border-orange-500/30 dark:bg-orange-500/5 sm:p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-orange-900 dark:text-orange-200"><RotateCcw className="size-4" />Refund requests ({items.length})</h2>
      <ul className="mt-2 space-y-2">
        {items.map((r) => (
          <li key={r.id} className="rounded-xl border border-border bg-card p-3 text-sm">
            <p className="font-semibold">Order #{r.order_id.slice(0, 8).toUpperCase()} · {REFUND_REASONS[r.reason] ?? r.reason}</p>
            {r.details && <p className="mt-0.5 text-xs text-muted-foreground">&ldquo;{r.details}&rdquo;</p>}
            {r.items?.length > 0 && <p className="mt-0.5 text-xs text-muted-foreground">{r.items.reduce((n, i) => n + Number(i.qty), 0)} item(s) to give back</p>}
            {r.photoUrl && (
              <a href={r.photoUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary underline underline-offset-2">
                <ImageIcon className="size-3.5" />View photo
              </a>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => onRefund(r.order_id, { requestId: r.id, reason: REFUND_REASONS[r.reason] ?? r.reason, items: r.items ?? [] })}
                className="gap-1 bg-orange-700 text-white hover:bg-orange-800"><RotateCcw className="size-3" />Refund</Button>
              <Input value={notes[r.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))} maxLength={300}
                placeholder="Note to buyer (needed to decline)" aria-label="Note to buyer" className="h-9 min-w-0 flex-1 text-xs" />
              <Button size="sm" variant="outline" disabled={busy === r.id || (notes[r.id] ?? "").trim().length < 3} onClick={() => decline(r)}
                className="gap-1 border-destructive/30 text-destructive hover:bg-destructive/5"><X className="size-3" />Decline</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
