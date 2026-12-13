"use client"

import { useState } from "react"
import { BadgeCheck, BellRing, Check, Clock, Download, IdCard, Loader2, Send, ShieldAlert, X } from "lucide-react"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import { getBuyerIdentity, type BuyerIdentity } from "@/app/store-order-actions"
import type { ModuleKey } from "@/lib/modules"
import { cn } from "@/lib/utils"
import { unwrap } from "@/lib/action-result"
import { lookUp } from "@/lib/look-up"
import type { Dispatch } from "react"
import type { SetStateAction } from "react"
import type { Nullable } from "@/lib/types"

function DocumentsReceived({ info, accept, asking }: { info: BuyerIdentity; accept: () => Promise<void>; asking: boolean }) {
  return (
    info.docRequest && info.idStatus === "pending" && (!!info.orderIdPath || !!info.orderCorPath) && (
      <div className="rounded-xl border border-emerald-300/60 bg-emerald-50 p-3 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
        <p className="font-semibold">The buyer sent {lookUp(WHAT, info.docRequest) ?? "the documents"} you asked for.</p>
        <button type="button" onClick={() => { void accept() }} disabled={asking}
          className="mt-2 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-700 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
          {asking ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}Accept — it matches
        </button>
      </div>
    )
  )
}

function VerifiedNote({ info }: { info: BuyerIdentity }) {
  return (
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
  )
}

function BuyerDetails({ info }: { info: BuyerIdentity }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Name</dt><dd className="font-medium">{info.buyerName ?? "—"}</dd>
      <dt className="text-muted-foreground">I.D. number</dt><dd className="font-medium">{info.idNumber ?? "—"}</dd>
      <dt className="text-muted-foreground">Department</dt><dd>{info.department ?? "—"}</dd>
      {info.restrictedItems.length > 0 && <><dt className="text-muted-foreground">Restricted items</dt><dd>{info.restrictedItems.join(", ")}</dd></>}
    </dl>
  )
}

function IdOnFile({ info }: { info: BuyerIdentity }) {
  return (
    info.corOnly ? (
      <p className="rounded-xl border border-amber-300/60 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
        <strong>First-year student, no I.D. yet.</strong> Verified with their COR only. Check the COR they show you (printed or on their phone) against the one below.
      </p>
    ) : (info.verified || !info.orderIdPath) && <DocPreview label="Verified I.D." url={info.idUrl} path={info.idPath} />
  )
}

function WaitingForDocuments({ info }: { info: BuyerIdentity }) {
  return (
    <p className="flex items-start gap-2">
      <Clock className="mt-0.5 size-4 shrink-0" />
      <span>
        <span className="font-semibold">Waiting for {WHAT[(info.docRequest as DocKind | null) ?? "id"]}</span>
        {info.idReason && <> · &ldquo;{info.idReason}&rdquo;</>}
        <span className="mt-0.5 block font-medium">{info.idRequestedAt ? timeLeft(info.idRequestedAt) : "No reply in time. The order is paid, so decide: refund it or keep waiting."}</span>
      </span>
    </p>
  )
}

function AskSummary({ info }: { info: BuyerIdentity }) {
  return (
    <summary className="cursor-pointer list-none text-xs font-semibold text-primary marker:hidden">
      {info.verified || info.orderIdPath || info.savedIdPath ? "Ask for a newer I.D. or COR (optional)" : "Ask the buyer for their documents"}
    </summary>
  )
}

function OpenCheckButton({ show, checked, label }: { show: () => Promise<void>; checked: boolean | undefined; label: string | undefined }) {
  return (
    <button type="button" onClick={() => { void show() }}
      className={cn("inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold",
        checked ? "border-emerald-300 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/15" : "border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/15")}>
      {checked ? <BadgeCheck className="size-3.5" /> : <IdCard className="size-3.5" />}
      {label ?? (checked ? "Buyer I.D. checked" : "Restricted item — view buyer's I.D.")}
    </button>
  )
}

function ConfirmLabel({ checked, info }: { checked: boolean | undefined; info: BuyerIdentity }) {
  return checked ? "Already confirmed" : info.corOnly ? "I've checked the COR — identity matches" : info.verified ? "I've checked the I.D. — identity matches" : "I've checked the I.D. they sent — identity matches"
}

function CheckDetails({ info, remind, asking, accept, askDocs, setAskDocs, askReason, setAskReason, askForDocs, onChecked, checked, setOpen }: { info: Nullable<BuyerIdentity>; remind: () => Promise<void>; asking: boolean; accept: () => Promise<void>; askDocs: DocKind; setAskDocs: Dispatch<SetStateAction<DocKind>>; askReason: string; setAskReason: Dispatch<SetStateAction<string>>; askForDocs: () => Promise<void>; onChecked: (() => void) | undefined; checked: boolean | undefined; setOpen: Dispatch<SetStateAction<boolean>> }) {
  return (
    info && (
      <div className="space-y-4">
        <VerifiedNote info={info} />

        <BuyerDetails info={info} />

        <IdOnFile info={info} />
        {info.corPath && <DocPreview label="Certificate of Registration (COR)" url={info.corUrl} path={info.corPath} />}
        {info.orderIdPath && info.idStatus !== "rejected" && <DocPreview label="I.D. sent with this order" url={info.orderIdUrl} path={info.orderIdPath} />}
        {info.orderCorPath && info.idStatus !== "rejected" && <DocPreview label="COR sent with this order" url={info.orderCorUrl} path={info.orderCorPath} />}
        {info.savedIdPath && info.savedIdPath !== info.orderIdPath && <DocPreview label="I.D. saved in their account" url={info.savedIdUrl} path={info.savedIdPath} />}

        {/* Waiting for what the shop asked for */}
        {info.idStatus === "rejected" ? (
          <div className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            <WaitingForDocuments info={info} />
            <button type="button" onClick={() => { void remind() }} disabled={asking}
              className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-400/60 px-3 font-semibold hover:bg-amber-100 disabled:opacity-50 dark:hover:bg-amber-500/15">
              {asking ? <Loader2 className="size-3.5 animate-spin" /> : <BellRing className="size-3.5" />}Send a reminder
            </button>
          </div>
        ) : (
          <>
            {/* The buyer sent what was asked for: accept it, or ask again below */}
            <DocumentsReceived info={info} accept={accept} asking={asking} />
            {/* Optional: only when the shop wants a newer photo, or the buyer has none on file */}
            <details className="group rounded-xl border border-border p-3" open={!info.verified && !info.orderIdPath && !info.savedIdPath}>
              <AskSummary info={info} />
              <p className="mt-0.5 text-[11px] text-muted-foreground">The order stays open. The buyer is notified and has 3 days to send it from their order page.</p>
              <div role="radiogroup" aria-label="What should the buyer send?" className="mt-2 grid grid-cols-3 gap-1 rounded-lg bg-muted/60 p-1">
                {(["id", "cor", "both"] as const).map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={askDocs === k} onClick={() => setAskDocs(k)}
                    className={cn("rounded-md py-1.5 text-xs font-semibold", askDocs === k ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                    {k === "id" ? "I.D." : k === "cor" ? "COR" : "I.D. + COR"}
                  </button>
                ))}
              </div>
              <textarea value={askReason} onChange={(e) => setAskReason(e.target.value)} rows={2} maxLength={300} aria-label="Message to the buyer"
                placeholder={DEFAULT_REASON[askDocs]}
                className="mt-2 w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs" />
              <button type="button" onClick={() => { void askForDocs() }} disabled={asking}
                className="mt-2 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-primary/40 text-sm font-semibold text-primary hover:bg-primary/5 disabled:opacity-50">
                {asking ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}Ask for {WHAT[askDocs]}
              </button>
            </details>
          </>
        )}

        {onChecked && (info.verified || (info.orderIdPath && info.idStatus !== "rejected")) && (
          <button type="button" disabled={checked}
            onClick={() => { onChecked(); setOpen(false) }}
            className="h-10 w-full rounded-lg bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
            <ConfirmLabel checked={checked} info={info} />
          </button>
        )}
      </div>
    )
  )
}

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
  const [info, setInfo] = useState<Nullable<BuyerIdentity>>(null)
  // Ask any buyer (verified too) for their I.D., COR or both instead of cancelling (scripts/67, 70)
  const [askDocs, setAskDocs] = useState<DocKind>("id")
  const [askReason, setAskReason] = useState("")
  const [asking, setAsking] = useState(false)
  async function askForDocs() {
    setAsking(true); setError(null)
    const supabase = createClient()
    const reason = askReason.trim() || DEFAULT_REASON[askDocs]
    const { error: first } = await supabase.rpc("request_buyer_documents", { p_order: orderId, p_docs: askDocs, p_reason: reason })
    let message = first?.message ?? null
    // Before scripts/70: only an I.D. can be asked for
    if (first && (first.code === "PGRST202" || /request_buyer_documents/.test(first.message))) {
      if (askDocs !== "id") message = "Asking for a COR needs scripts/70_document_requests.sql. Ask the admin to run it in Supabase."
      else message = (await supabase.rpc("reject_preorder_id", { p_order: orderId, p_reason: reason })).error?.message ?? null
    }
    setAsking(false)
    if (message) { setError(/pending|open order/.test(message) ? "Only an open order can ask for documents." : message); return }
    setInfo((i) => i && { ...i, idStatus: "rejected", idReason: reason, docRequest: askDocs, idRequestedAt: new Date().toISOString() })
    setAskReason("")
    toast({ title: `Asked the buyer for ${WHAT[askDocs]}`, description: "They were notified and have 3 days to send it." })
  }
  async function remind() {
    setAsking(true); setError(null)
    const { error: err } = await createClient().rpc("remind_document_request", { p_order: orderId })
    setAsking(false)
    if (err) { setError(err.code === "PGRST202" ? "Reminders need scripts/70_document_requests.sql." : err.message); return }
    toast({ title: "Reminder sent to the buyer" })
  }
  async function accept() {
    setAsking(true); setError(null)
    const { data, error: err } = await createClient().from("orders").update({ id_status: "approved" }).eq("id", orderId).select("id")
    setAsking(false)
    if (err || !data.length) { setError(err?.message ?? "The order changed in the meantime. Close and open this again."); return }
    setInfo((i) => i && { ...i, idStatus: "approved" })
    toast({ title: "Documents accepted" })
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
      <OpenCheckButton show={show} checked={checked} label={label} />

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

            <CheckDetails info={info} remind={remind} asking={asking} accept={accept} askDocs={askDocs} setAskDocs={setAskDocs} askReason={askReason} setAskReason={setAskReason} askForDocs={askForDocs} onChecked={onChecked} checked={checked} setOpen={setOpen} />
          </div>
        </div>
      )}
    </>
  )
}

type DocKind = "id" | "cor" | "both"
const WHAT: Record<DocKind, string> = { id: "their I.D.", cor: "their COR", both: "their I.D. and COR" }
const DEFAULT_REASON: Record<DocKind, string> = {
  id: "Please send a clear photo of your school I.D. so we can release this item.",
  cor: "Please send a clear photo of your current COR (Certificate of Registration).",
  both: "Please send clear photos of your school I.D. and your current COR.",
}
/** "2 days 5 hrs left (until Nov 20, 3:00 PM)": the buyer has 3 days from when the shop asked */
function timeLeft(askedAt: string) {
  const until = new Date(new Date(askedAt).getTime() + 3 * 86_400_000)
  const ms = until.getTime() - Date.now()
  if (ms <= 0) return "Time is up. An unpaid order is cancelled automatically."
  const days = Math.floor(ms / 86_400_000), hours = Math.floor((ms % 86_400_000) / 3_600_000)
  const when = until.toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
  return `${days ? `${days} day${days === 1 ? "" : "s"} ` : ""}${hours} hr${hours === 1 ? "" : "s"} left (until ${when})`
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
