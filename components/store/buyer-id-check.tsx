"use client"

import { useState } from "react"
import { BadgeCheck, Clock, Download, IdCard, Loader2, Send, ShieldAlert, X } from "lucide-react"
import { createClient } from "@/lib/supabase/client"
import { getBuyerIdentity, type BuyerIdentity } from "@/app/store-order-actions"
import type { ModuleKey } from "@/lib/modules"
import { cn } from "@/lib/utils"
import { unwrap } from "@/lib/action-result"

/**
 * Orders with restricted items: staff open the buyer's verified I.D. and confirm the identity
 * before the order can be confirmed. `checked` / `onChecked` let the parent gate its buttons.
 */
export function BuyerIdCheck({
  orderId,
  module,
  checked,
  onChecked,
  label,
}: {
  orderId: string
  module: ModuleKey
  checked?: boolean
  onChecked?: () => void
  /** Button text, e.g. for a verified buyer's pre-order */
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<BuyerIdentity | null>(null)
  // Ask the buyer for an I.D. instead of cancelling (scripts/67)
  const [askReason, setAskReason] = useState("Please send a clear photo of your school I.D. so we can release this item.")
  const [asking, setAsking] = useState(false)
  async function askForId() {
    setAsking(true); setError(null)
    const { error: err } = await createClient().rpc("reject_preorder_id", { p_order: orderId, p_reason: askReason.trim() })
    setAsking(false)
    if (err) { setError(/pending/.test(err.message) ? "Only a pending order can ask for an I.D." : err.message); return }
    setInfo((i) => i && { ...i, idStatus: "rejected", idReason: askReason.trim() })
  }

  async function show() {
    setOpen(true)
    if (info) return
    setLoading(true)
    setError(null)
    try {
      setInfo(unwrap(await getBuyerIdentity(orderId, module)))
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the buyer's I.D.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <button type="button" onClick={show}
        className={cn("inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold",
          checked ? "border-emerald-300 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/15" : "border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/15")}>
        {checked ? <BadgeCheck className="size-3.5" /> : <IdCard className="size-3.5" />}
        {label ?? (checked ? "Buyer I.D. checked" : "Restricted item — view buyer's I.D.")}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby={`buyer-id-${orderId}`}
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 id={`buyer-id-${orderId}`} className="font-serif text-lg font-semibold">Buyer identity check</h2>
                <p className="text-xs text-muted-foreground">{info && info.restrictedItems.length === 0 ? <>Order #{orderId.slice(0, 8)}: the buyer&apos;s I.D. on file, for reference.</> : <>Order #{orderId.slice(0, 8)} contains restricted items. Confirm the buyer is who they claim before confirming the order.</>}</p>
              </div>
              <button onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
            </div>

            {loading && <div className="flex justify-center py-10"><Loader2 className="size-6 animate-spin text-primary" /></div>}
            {error && <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}

            {info && (
              <div className="space-y-4">
                <div className={cn("flex items-start gap-2 rounded-xl p-3 text-sm",
                  info.verified ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" : "bg-destructive/10 text-destructive")}>
                  {info.verified ? <BadgeCheck className="mt-0.5 size-4 shrink-0" /> : <ShieldAlert className="mt-0.5 size-4 shrink-0" />}
                  <span>
                    {info.verified
                      ? <>Verified by the Verification Admin as <strong>{info.affiliation}</strong>.</>
                      : info.restrictedItems.length > 0
                        ? <>This buyer is <strong>not verified</strong>. Do not release restricted items.</>
                        : <>This buyer is <strong>not verified</strong> yet (a guest).</>}
                  </span>
                </div>

                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">Name</dt><dd className="font-medium">{info.buyerName ?? "—"}</dd>
                  <dt className="text-muted-foreground">I.D. number</dt><dd className="font-medium">{info.idNumber ?? "—"}</dd>
                  <dt className="text-muted-foreground">Department</dt><dd>{info.department ?? "—"}</dd>
                  {info.restrictedItems.length > 0 && <><dt className="text-muted-foreground">Restricted items</dt><dd>{info.restrictedItems.join(", ")}</dd></>}
                </dl>

                {(info.verified || !info.orderIdPath) && <DocPreview label="Verified I.D." url={info.idUrl} path={info.idPath} />}
                {info.corPath && <DocPreview label="Certificate of Registration (COR)" url={info.corUrl} path={info.corPath} />}
                {info.orderIdPath && info.idStatus !== "rejected" && <DocPreview label="I.D. sent with this order" url={info.orderIdUrl} path={info.orderIdPath} />}
                {info.savedIdPath && info.savedIdPath !== info.orderIdPath && <DocPreview label="I.D. saved in their account" url={info.savedIdUrl} path={info.savedIdPath} />}

                {/* Not verified: ask for an I.D. instead of cancelling the order */}
                {!info.verified && (info.idStatus === "rejected" ? (
                  <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                    <Clock className="mt-0.5 size-4 shrink-0" />
                    <span><span className="font-semibold">Waiting for the buyer&apos;s I.D.</span> They were notified{info.idReason ? <>: &ldquo;{info.idReason}&rdquo;</> : "."} They have 3 days to send it from their order page.</span>
                  </p>
                ) : (
                  <div className="rounded-xl border border-border p-3">
                    <p className="text-xs font-semibold">{info.orderIdPath ? "Not the right I.D.? Ask for a new one" : "Ask the buyer to upload an I.D."}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">The order stays open. The buyer is notified and can upload it from their order page.</p>
                    <textarea value={askReason} onChange={(e) => setAskReason(e.target.value)} rows={2} maxLength={300} aria-label="Message to the buyer"
                      className="mt-2 w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs" />
                    <button type="button" onClick={askForId} disabled={asking || !askReason.trim()}
                      className="mt-2 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-primary/40 text-sm font-semibold text-primary hover:bg-primary/5 disabled:opacity-50">
                      {asking ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}{info.orderIdPath ? "Ask for a new I.D." : "Ask for an I.D."}
                    </button>
                  </div>
                ))}

                {onChecked && (info.verified || (info.orderIdPath && info.idStatus !== "rejected")) && (
                  <button type="button" disabled={checked}
                    onClick={() => { onChecked(); setOpen(false) }}
                    className="h-10 w-full rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                    {checked ? "Already confirmed" : info.verified ? "I've checked the I.D. — identity matches" : "I've checked the I.D. they sent — identity matches"}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}

function DocPreview({ label, url, path }: { label: string; url: string | null; path: string | null }) {
  const ext = (path ?? "").split(".").pop()?.toLowerCase() ?? ""
  return (
    <div className="rounded-xl border border-border p-3">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-semibold">{label}</span>
        {url && <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline"><Download className="size-3" />Open</a>}
      </div>
      {!path ? (
        <p className="text-xs text-muted-foreground">No I.D. on file. The buyer isn&apos;t verified yet.</p>
      ) : !url ? (
        <p className="text-xs text-destructive">Could not load the document.</p>
      ) : ["jpg", "jpeg", "png", "webp", "gif"].includes(ext) ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={label} className="max-h-80 w-full rounded-lg object-contain" />
      ) : ext === "pdf" ? (
        <iframe src={url} title={label} className="h-80 w-full rounded-lg" />
      ) : (
        <p className="text-xs text-muted-foreground">Word document — use “Open” to view it.</p>
      )}
    </div>
  )
}
