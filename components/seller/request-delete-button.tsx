"use client"

import { useState, useTransition } from "react"
import { requestProductDeletion } from "@/app/seller/products/actions"
import type { ModuleKey } from "@/lib/modules"

/** Delete for live / rejected / pulled products: the store gives a reason and the BAO has to confirm. */
export function RequestDeleteButton({
  productId, name, module, requested, blockedByStock = false,
}: { productId: string; name: string; module: ModuleKey; requested: boolean; blockedByStock?: boolean }) {
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState("")

  function run(cancel: boolean) {
    if (!cancel && reason.trim().length < 3) { setError("Tell BAO why you want to delete it."); return }
    setError(null)
    start(async () => {
      const res = await requestProductDeletion(productId, module, cancel, reason)
      if (!res.ok) setError(res.error)
      else { setAsking(false); setReason("") }
    })
  }

  return (
    <div className="mt-1.5">
      {requested ? (
        <>
          <p className="rounded-md bg-amber-100/80 p-1.5 text-[10px] text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
            Delete requested — waiting for BAO to confirm
          </p>
          <button type="button" disabled={pending} onClick={() => run(true)}
            className="mt-1 w-full rounded-lg border border-border py-2 text-xs sm:py-1 sm:text-[10px] font-semibold text-muted-foreground transition-colors hover:bg-muted disabled:opacity-60">
            Cancel request
          </button>
        </>
      ) : asking ? (
        <div className="space-y-1 rounded-lg border border-destructive/20 p-1.5">
          <label className="block text-[10px] font-semibold text-foreground" htmlFor={`del-${productId}`}>Why delete &ldquo;{name}&rdquo;?</label>
          <textarea id={`del-${productId}`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus
            placeholder="Reason for BAO (required)" className="w-full resize-none rounded-md border border-input bg-background px-2 py-1 text-[11px]" />
          <p className="text-[10px] text-muted-foreground">It stays on the marketplace until BAO confirms.</p>
          <div className="flex gap-1">
            <button type="button" onClick={() => { setAsking(false); setError(null) }} className="flex-1 rounded-md border border-border py-1 text-[10px] font-semibold text-muted-foreground hover:bg-muted">Back</button>
            <button type="button" disabled={pending} onClick={() => run(false)} className="flex-1 rounded-md bg-destructive py-1 text-[10px] font-semibold text-white hover:bg-destructive/90 disabled:opacity-60">
              {pending ? "Sending…" : "Ask BAO"}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={pending || blockedByStock} onClick={() => setAsking(true)}
          className="w-full rounded-lg border border-destructive/20 py-2 text-xs sm:py-1 sm:text-[10px] font-semibold text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-60">
          Delete
        </button>
      )}
      {error && <p role="alert" className="mt-1 text-[10px] text-destructive">{error}</p>}
    </div>
  )
}
