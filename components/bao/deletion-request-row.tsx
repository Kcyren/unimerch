"use client"

import { useState, useTransition } from "react"
import { confirmProductDeletion, declineProductDeletion } from "@/app/bao/approvals/actions"
import { confirmAction } from "@/components/ui/confirm"

export function DeletionRequestRow({ id, name, category, storeName, stock, reason = null }: { id: string; name: string; category: string | null; storeName: string; stock: number; reason?: string | null }) {
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)

  async function run(confirm: boolean) {
    if (confirm && !(await confirmAction(`Permanently delete "${name}"? This cannot be undone.`))) return
    setError(null)
    start(async () => {
      const res = await (confirm ? confirmProductDeletion(id) : declineProductDeletion(id))
      if (!res.ok) setError(res.error)
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/20 bg-card p-4">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">{name}</p>
        <p className="text-xs text-muted-foreground">Requested by {storeName}</p>
        {category && <p className="text-xs text-muted-foreground">{category}</p>}
        {reason && <p className="mt-1 rounded-md bg-muted/60 p-1.5 text-xs text-foreground"><span className="font-semibold">Reason:</span> {reason}</p>}
        {stock > 0 && <p className="text-xs text-destructive">Cannot delete while {stock} items remain in stock.</p>}
        {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
      </div>
      <button type="button" disabled={pending} onClick={() => { void run(false) }}
        className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-60">
        Keep product
      </button>
      <button type="button" disabled={pending || stock > 0} onClick={() => { void run(true) }}
        className="rounded-lg bg-destructive px-3 py-1.5 text-xs font-semibold text-white hover:bg-destructive/90 disabled:opacity-60">
        Confirm delete
      </button>
    </div>
  )
}
