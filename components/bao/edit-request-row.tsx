"use client"

import { useState, useTransition } from "react"
import Image from "@/components/ui/smart-image"
import { Check, Package, X } from "lucide-react"
import { approveProductEdit, declineProductEdit } from "@/app/bao/approvals/actions"
import { confirmAction } from "@/components/ui/confirm"

export type EditRequestView = {
  id: string
  productId: string
  productName: string
  image: string | null
  storeName: string
  reason: string
  createdAt: string
  /** What changes: field label, current value → requested value */
  diff: { label: string; before: string; after: string }[]
  /** Variant changes, grouped: new, renamed, price, SKU, removed */
  variantGroups: VariantGroup[]
}

export type VariantGroup = { kind: "add" | "rename" | "price" | "sku" | "remove" | "other"; label: string; note?: string; items: string[] }

const TONE: Record<VariantGroup["kind"], string> = {
  add: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200",
  rename: "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200",
  price: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200",
  sku: "border-border bg-muted/60 text-foreground",
  remove: "border-destructive/30 bg-destructive/5 text-destructive line-through decoration-destructive/40",
  other: "border-border bg-muted/60 text-foreground",
}

/** One live-product edit request on BAO's Product Approvals page: reason, field-by-field changes, approve / decline. */
export function EditRequestRow({ request }: { request: EditRequestView }) {
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [declining, setDeclining] = useState(false)
  const [comment, setComment] = useState("")

  async function approve() {
    if (!(await confirmAction(`Apply these changes to "${request.productName}" on the marketplace?`))) return
    setError(null)
    start(async () => {
      const res = await approveProductEdit(request.id)
      if (!res.ok) setError(res.error)
    })
  }
  function decline() {
    if (!comment.trim()) { setError("Tell the store why."); return }
    setError(null)
    start(async () => {
      const res = await declineProductEdit(request.id, comment)
      if (!res.ok) setError(res.error)
    })
  }

  return (
    <div className="rounded-xl border border-sky-300/50 bg-card p-4 dark:border-sky-500/30">
      <div className="flex gap-3">
        <div className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-muted">
          {request.image ? <Image src={request.image} alt="" fill sizes="56px" className="object-cover" /> : <Package className="m-4 size-6 text-muted-foreground" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{request.productName}</p>
          <p className="text-xs text-muted-foreground">{request.storeName} · {new Date(request.createdAt).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</p>
          <p className="mt-1 rounded-md bg-muted/60 p-1.5 text-xs"><span className="font-semibold">Reason:</span> {request.reason}</p>
        </div>
      </div>

      {(request.diff.length > 0 || request.variantGroups.length > 0) && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-muted-foreground">
              <tr><th className="py-1 pr-3 font-medium">Field</th><th className="py-1 pr-3 font-medium">Now</th><th className="py-1 font-medium">Requested</th></tr>
            </thead>
            <tbody>
              {request.diff.map((d) => (
                <tr key={d.label} className="border-t border-border align-top">
                  <td className="py-1.5 pr-3 font-medium">{d.label}</td>
                  <td className="py-1.5 pr-3 text-muted-foreground line-through decoration-destructive/50">{d.before || "—"}</td>
                  <td className="py-1.5 font-semibold text-foreground">{d.after || "—"}</td>
                </tr>
              ))}
              {request.variantGroups.length > 0 && (
                <tr className="border-t border-border align-top">
                  <td className="py-1.5 pr-3 font-medium">Variants</td>
                  <td colSpan={2} className="py-1.5">
                    <div className="space-y-2">
                      {request.variantGroups.map((g) => (
                        <div key={g.kind}>
                          <p className="font-semibold">{g.label}{g.note && <span className="font-normal text-muted-foreground"> · {g.note}</span>}</p>
                          <ul className="mt-1 flex flex-wrap gap-1.5">
                            {g.items.map((n) => <li key={n} className={`rounded-md border px-2 py-0.5 ${TONE[g.kind]}`}>{n}</li>)}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {declining && (
        <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Why is this declined? The store sees this." aria-label="Reason for declining"
          className="mt-3 w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm" />
      )}
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {declining ? (
          <>
            <button type="button" onClick={() => { setDeclining(false); setError(null) }} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted">Back</button>
            <button type="button" disabled={pending} onClick={decline} className="rounded-lg bg-destructive px-3 py-1.5 text-xs font-semibold text-white hover:bg-destructive/90 disabled:opacity-60">Decline edit</button>
          </>
        ) : (
          <>
            <button type="button" disabled={pending} onClick={() => setDeclining(true)} className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted disabled:opacity-60"><X className="size-3.5" />Decline</button>
            <button type="button" disabled={pending} onClick={() => { void approve() }} className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"><Check className="size-3.5" />Approve &amp; apply</button>
          </>
        )}
      </div>
    </div>
  )
}
