"use client"

import { useState } from "react"
import { AlertTriangle, BadgeCheck, CalendarCheck, Check, CheckCircle2, Eye, EyeOff, Loader2, ShieldAlert, Users, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DocumentViewer } from "@/components/admin/document-viewer"
import { getBuyerIdentity, type BuyerIdentity } from "@/app/store-order-actions"
import { claimByProxy, markPickedUp, type PickupRow } from "@/app/pickup-actions"
import { Input } from "@/components/ui/input"
import { confirmAction } from "@/components/ui/confirm"
import { toast } from "@/components/ui/toaster"
import { unwrap } from "@/lib/action-result"
import { peso } from "@/lib/order-status"
import { cn } from "@/lib/utils"
import type { ModuleKey } from "@/lib/modules"
import { must } from "@/lib/must"
import type { Nullable } from "@/lib/types"

export const dayLabel = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
const kindOf = (path: string | null) => (path?.toLowerCase().endsWith(".pdf") ? "pdf" : "image")

function PickupDetails({ row, claimed }: { row: PickupRow; claimed: boolean }) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-border pt-3 text-xs">
      <dt className="text-muted-foreground">Ordered</dt><dd>{when(row.createdAt)}{row.isPreorder && " · pre-order"}</dd>
      {row.readyAt && <><dt className="text-muted-foreground">Ready since</dt><dd>{when(row.readyAt)}</dd></>}
      <dt className="text-muted-foreground">Pick-up day</dt>
      <dd className={cn("font-semibold", row.pickupDate ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-300")}>
        {row.pickupDate ? <span className="inline-flex items-center gap-1"><CalendarCheck className="size-3" />{dayLabel(row.pickupDate)}</span> : "Not chosen yet"}
      </dd>
      <dt className="text-muted-foreground">Payment</dt>
      <dd className={row.balance > 0 ? "font-semibold text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-400"}>
        {row.balance > 0 ? `${peso(row.balance)} still to pay` : `Paid ${peso(row.total)}`}
      </dd>
      {row.contact && <><dt className="text-muted-foreground">Contact</dt><dd className="break-all">{row.contact}</dd></>}
      {claimed && row.pickedUpAt && <><dt className="text-muted-foreground">Picked up</dt><dd className="font-semibold">{when(row.pickedUpAt)}</dd></>}
    </dl>
  )
}

function BuyerDocuments({ claimed, toggleDocs, showDocs, loadingDocs, docs, files, row }: { claimed: boolean; toggleDocs: () => Promise<void>; showDocs: boolean; loadingDocs: boolean; docs: Nullable<BuyerIdentity>; files: { label: string; url: string; path: string | null }[]; row: PickupRow }) {
  return (
    !claimed && (
      <div className="mt-3 border-t border-border pt-3">
        <Button type="button" variant="outline" size="sm" onClick={() => { void toggleDocs() }} aria-expanded={showDocs} className="gap-1.5">
          {loadingDocs ? <Loader2 className="size-3.5 animate-spin" /> : showDocs ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
          {showDocs ? "Hide I.D. & COR" : "Show I.D. & COR"}
        </Button>
        {showDocs && docs?.corOnly && (
          <p className="mt-3 rounded-lg border border-amber-300/60 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <strong>First-year student, no I.D. yet.</strong> Ask for their COR (printed or on their phone) and check it against the one below.
          </p>
        )}
        {showDocs && docs && (
          files.length ? (
            <div className="mt-3 space-y-3">
              {files.map((f) => (
                <div key={f.label}>
                  <p className="mb-1 text-xs font-semibold text-muted-foreground">{f.label}</p>
                  <DocumentViewer label={`${f.label} · ${row.buyerName ?? "Buyer"}`} url={f.url} kind={kindOf(f.path)} />
                </div>
              ))}
            </div>
          ) : <p className="mt-2 text-xs text-muted-foreground">No I.D. or COR on file. Check the person&apos;s school I.D. against the name and I.D. number above.</p>
        )}
      </div>
    )
  )
}

/**
 * One order at the counter: who the buyer is, what to hand over, and "Mark as claimed".
 * The buyer's I.D. and COR stay hidden until staff tap "Show I.D. & COR".
 */
export function PickupCard({ row, module, warning, onClose, onClaimed }: {
  row: PickupRow
  module: ModuleKey
  /** Why a scanned QR was turned down (already claimed, not ready…) */
  warning?: string | null
  onClose?: () => void
  onClaimed: () => void
}) {
  const [docs, setDocs] = useState<Nullable<BuyerIdentity>>(null)
  const [showDocs, setShowDocs] = useState(false)
  const [loadingDocs, setLoadingDocs] = useState(false)
  const [busy, setBusy] = useState(false)
  const ready = row.status === "ready_for_pickup"
  const claimed = row.status === "completed"

  async function toggleDocs() {
    if (showDocs) { setShowDocs(false); return }
    setShowDocs(true)
    if (docs) return
    setLoadingDocs(true)
    try { setDocs(unwrap(await getBuyerIdentity(row.orderId, module))) }
    catch (e) { toast({ title: "Couldn't open the I.D.", description: (e as Error).message, variant: "error" }); setShowDocs(false) }
    finally { setLoadingDocs(false) }
  }

  async function claim() {
    const collect = row.balance > 0
    const ok = await confirmAction({
      title: collect ? `Collect ${peso(row.balance)} and hand over?` : `Hand over order #${row.code}?`,
      message: `${row.buyerName ?? "The buyer"}${row.idNumber ? ` (I.D. ${row.idNumber})` : ""}. Check that the person's I.D. matches before you continue.`,
      confirmLabel: collect ? "Collected · Mark claimed" : "Mark as claimed",
      tone: "default",
    })
    if (!ok) return
    setBusy(true)
    try {
      unwrap(await markPickedUp(module, row.orderId, collect))
      toast({ title: `Order #${row.code} picked up`, variant: "success" })
      onClaimed()
    } catch (e) {
      toast({ title: "Not marked as claimed", description: (e as Error).message, variant: "error" })
    } finally { setBusy(false) }
  }

  const files = docs ? [
    { label: "Verified I.D.", url: docs.idUrl, path: docs.idPath },
    { label: "Verified COR", url: docs.corUrl, path: docs.corPath },
    { label: "I.D. sent with this order", url: docs.orderIdUrl, path: docs.orderIdPath },
    { label: "COR sent with this order", url: docs.orderCorUrl, path: docs.orderCorPath },
    { label: "Saved I.D.", url: docs.savedIdUrl, path: docs.savedIdPath },
  ].filter((f): f is { label: string; url: string; path: string | null } => !!f.url) : []

  return (
    <article className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5" aria-label={`Order ${row.code}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-1.5 text-lg font-semibold leading-tight">
            <span className="break-words">{row.buyerName ?? "Buyer"}</span>
            {row.verified && <BadgeCheck className="size-4 shrink-0 text-emerald-600" aria-label="Verified" />}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            I.D. no. <span className="font-mono font-semibold text-foreground">{row.idNumber ?? "—"}</span>
            {(!!row.course || !!row.department) && <span className="block text-xs">{[row.course, row.department].filter(Boolean).join(" · ")}</span>}
          </p>
        </div>
        {onClose && <button type="button" onClick={onClose} aria-label="Close" className="-m-1 rounded-full p-1.5 text-muted-foreground hover:bg-muted"><X className="size-5" /></button>}
      </div>

      {warning ? (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-sm font-medium text-destructive">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" />{warning}
        </p>
      ) : (
        <p className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-50 p-2.5 text-sm font-medium text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
          <CheckCircle2 className="size-4 shrink-0" />Bought from your store · Order #{row.code}
        </p>
      )}

      <ul className="mt-3 space-y-2">
        {row.items.map((it, i) => (
          <li key={i} className="flex items-center gap-3">
            {it.imageUrl
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={it.imageUrl} alt="" className="size-11 shrink-0 rounded-lg border border-border object-cover" />
              : <span className="size-11 shrink-0 rounded-lg bg-muted" />}
            <span className="min-w-0 flex-1 text-sm">
              <span className="block truncate font-medium">{it.name}</span>
              {it.variant && <span className="block text-xs text-muted-foreground">{it.variant}</span>}
            </span>
            <span className="text-sm font-semibold">×{it.quantity}</span>
          </li>
        ))}
      </ul>

      <PickupDetails row={row} claimed={claimed} />

      <BuyerDocuments claimed={claimed} toggleDocs={toggleDocs} showDocs={showDocs} loadingDocs={loadingDocs} docs={docs} files={files} row={row} />

      {row.proxy && !claimed && <ProxyPanel row={row} module={module} ready={ready && !warning} onClaimed={onClaimed} />}

      {ready && !warning && (
        <div className="mt-4">
          {row.proxy?.status === "active" && <p className="mb-1.5 text-center text-xs text-muted-foreground">Or, if the buyer came in person:</p>}
          {row.balance > 0 && (
            <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
              <AlertTriangle className="size-3.5" />Collect {peso(row.balance)} before handing over.
            </p>
          )}
          <Button type="button" onClick={() => { void claim() }} disabled={busy} className="h-11 w-full gap-1.5 bg-emerald-700 text-base text-white hover:bg-emerald-800">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            {row.balance > 0 ? `Collected ${peso(row.balance)} · Mark claimed` : "Mark as claimed"}
          </Button>
        </div>
      )}
    </article>
  )
}

/**
 * Pasalo (scripts/76): the buyer named someone else. Staff compare that person's I.D. with the
 * name and I.D. number here, type the 6-digit PIN the buyer gave them, and hand over.
 */
function ProxyPanel({ row, module, ready, onClaimed }: { row: PickupRow; module: ModuleKey; ready: boolean; onClaimed: () => void }) {
  const p = must(row.proxy)
  const [pin, setPin] = useState("")
  const [matches, setMatches] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handOver() {
    setBusy(true); setError(null)
    try {
      const res = unwrap(await claimByProxy(module, row.orderId, pin, row.balance > 0))
      if (!res.ok) { setError(res.message); return }
      toast({ title: `Handed to ${p.fullName}`, description: "The buyer was told who picked it up.", variant: "success" })
      onClaimed()
    } catch (e) {
      setError((e as Error).message)
    } finally { setBusy(false) }
  }

  return (
    <div className="mt-3 rounded-xl border border-orange-300 bg-orange-50 p-3 text-sm dark:border-orange-500/30 dark:bg-orange-500/10">
      <p className="flex items-center gap-1.5 font-semibold text-orange-900 dark:text-orange-200"><Users className="size-4" />Pasalo</p>
      <p className="mt-1">
        Picked up by <b>{p.fullName}</b> <span className="text-xs text-muted-foreground">({p.kind === "student" ? "verified student" : "guest"}{p.relation ? `, ${p.relation}` : ""})</span>
        <span className="block text-xs">I.D. no. <span className="font-mono font-semibold">{p.idNumber}</span> · for {row.buyerName ?? "the buyer"}</span>
      </p>
      {p.status === "pending" && <p className="mt-1 text-xs font-medium text-amber-800 dark:text-amber-300">Waiting for {p.fullName} to accept. They can&apos;t pick up yet.</p>}
      {p.status === "locked" && <p className="mt-1 text-xs font-medium text-destructive">Locked after 5 wrong PINs. Only the buyer can pick up until they name the person again.</p>}
      {p.status === "active" && ready && (
        <div className="mt-2 space-y-2">
          <Input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="off"
            placeholder="6-digit PIN" aria-label="Pasalo PIN" className="h-10 w-40 font-mono text-base tracking-widest" />
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" checked={matches} onChange={(e) => setMatches(e.target.checked)} className="mt-0.5 size-4" />
            The name and I.D. number above match this person&apos;s I.D.
          </label>
          {error && <p role="alert" className="text-xs font-medium text-destructive">{error}</p>}
          <Button type="button" onClick={() => { void handOver() }} disabled={busy || pin.length !== 6 || !matches} className="h-10 w-full gap-1.5 bg-orange-700 text-white hover:bg-orange-800">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            {row.balance > 0 ? `Collected ${peso(row.balance)} · Hand to ${p.fullName.split(" ")[0]}` : `Hand to ${p.fullName.split(" ")[0]}`}
          </Button>
        </div>
      )}
    </div>
  )
}
