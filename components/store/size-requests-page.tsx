"use client"

import { startTransition, useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Check, Loader2, Ruler, Truck, X } from "lucide-react"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog } from "@/components/ui/dialog"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import { getSizeRequestBuyers } from "@/app/size-request-actions"
import { unwrap } from "@/lib/action-result"
import { MODULES, type DashboardCtx } from "@/lib/modules"
import { cn } from "@/lib/utils"
import { lookUp } from "@/lib/look-up"
import { firstFilled } from "@/lib/first-filled"

type Req = {
  id: string; product_id: string; base_variant: string | null; size: string; color: string | null; measurements: string | null
  quantity: number; note: string | null; status: "pending" | "accepted" | "declined" | "cancelled"; price: number | null
  store_note: string | null; created_at: string; decided_at: string | null
  products: { name: string; image_url: string | null; price: number | null } | null
}
const TABS = [["pending", "Waiting"], ["accepted", "Accepted"], ["declined", "Declined"], ["all", "All"]] as const
const day = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })

function SizeRequestStatus({ r }: { r: Req }) {
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold",
      r.status === "pending" ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
        : r.status === "accepted" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
      {r.status === "pending" ? "Waiting" : r.status === "accepted" ? "Accepted" : r.status === "declined" ? "Declined" : "Cancelled by buyer"}
    </span>
  )
}

/**
 * Special size requests (scripts/92): buyers of a pre-order product ask for a size it doesn't list.
 * The store accepts at a price, which makes a private size only that buyer sees and pre-orders, or
 * declines with a reason. Organizations and branches can pass it on to the Main Supply Office as a
 * Special Size supply request.
 */
export function SizeRequestsPage({ ctx }: { ctx: DashboardCtx }) {
  const storeId = ctx.storeId ?? ""
  const base = MODULES[ctx.module].basePath
  const asksSupplyOffice = ctx.module === "seller" || ctx.module === "cashier"
  const [rows, setRows] = useState<Req[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [buyers, setBuyers] = useState<Record<string, { name: string; contact: string | null }>>({})
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("pending")
  const [answer, setAnswer] = useState<{ req: Req; accept: boolean } | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await createClient().from("special_size_requests")
      .select("id, product_id, base_variant, size, color, measurements, quantity, note, status, price, store_note, created_at, decided_at, products(name, image_url, price)")
      .eq("store_id", storeId).order("created_at", { ascending: false }).limit(300)
    if (error) { setMissing(/special_size_requests/.test(error.message)); setRows([]); return }
    const list = data as unknown as Req[]
    setRows(list)
    if (list.length) void getSizeRequestBuyers(ctx.module, list.map((r) => r.id)).then((res) => { try { setBuyers(unwrap(res)) } catch { /* names are optional */ } })
  }, [storeId, ctx.module])
  useEffect(() => { startTransition(() => { void load() }) }, [load])

  const count = (t: (typeof TABS)[number][0]) => (rows ?? []).filter((r) => t === "all" || r.status === t).length
  const shown = useMemo(() => (rows ?? []).filter((r) => tab === "all" || r.status === tab), [rows, tab])

  const supplyHref = (r: Req) => {
    const what = `${r.size}${r.color ? ` / ${r.color}` : ""}`
    const desc = [
      `Special size for a buyer's pre-order: ${r.products?.name ?? "product"}${r.base_variant ? ` (based on ${r.base_variant})` : ""}.`,
      `Size: ${what}. Quantity: ${r.quantity}.`,
      r.measurements ? `Measurements: ${r.measurements}.` : "",
      r.note ? `Buyer's note: ${r.note}` : "",
    ].filter(Boolean).join("\n")
    const q = new URLSearchParams({ kind: "special", title: `${r.products?.name ?? "Special size"} – ${what}`.slice(0, 150), description: desc })
    return `${base}/supply-requests/new?${q.toString()}`
  }

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Size Requests" description="Buyers of your pre-order products asking for a size you don't list. Accept at a price (only that buyer sees and pre-orders it) or decline with a reason." />
      {missing && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          Size requests need scripts/92_special_sizes.sql. Ask the admin to run it in Supabase.
        </p>
      )}

      <div role="group" aria-label="Request status" className="mt-5 flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map(([t, l]) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}
            className={cn("flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold", tab === t ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
            {l}<span className={cn("rounded-full px-1.5 text-[10px]", tab === t ? "bg-white/20" : t === "pending" && count(t) ? "bg-amber-100 text-amber-800" : "bg-muted")}>{count(t)}</span>
          </button>
        ))}
      </div>

      <div className="mt-4 max-w-3xl space-y-3">
        {rows === null ? <Loader2 className="mx-auto my-10 size-6 animate-spin text-primary" /> : shown.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
            <Ruler className="mx-auto size-8 text-muted-foreground/40" />
            <p className="mt-3 text-sm text-muted-foreground">{tab === "pending" ? "No size requests waiting." : "Nothing here."}</p>
          </div>
        ) : shown.map((r) => (
          <div key={r.id} className="rounded-2xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <Link href={`/marketplace/product/${r.product_id}`} target="_blank" className="font-semibold hover:underline">{r.products?.name ?? "Product"}</Link>
                <p className="text-xs text-muted-foreground">{lookUp(buyers, r.id)?.name ?? "Buyer"}{lookUp(buyers, r.id)?.contact ? ` · ${buyers[r.id].contact}` : ""} · {day(r.created_at)}</p>
              </div>
              <SizeRequestStatus r={r} />
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
              <div><dt className="text-[11px] text-muted-foreground">Size</dt><dd className="font-semibold">{r.size}</dd></div>
              <div><dt className="text-[11px] text-muted-foreground">Color</dt><dd>{firstFilled(r.color, "—")}</dd></div>
              <div><dt className="text-[11px] text-muted-foreground">How many</dt><dd>{r.quantity}</dd></div>
              <div><dt className="text-[11px] text-muted-foreground">Based on</dt><dd>{firstFilled(r.base_variant, "—")}</dd></div>
            </dl>
            {r.measurements && <p className="mt-2 text-sm"><span className="text-muted-foreground">Measurements:</span> {r.measurements}</p>}
            {r.note && <p className="mt-1 text-sm"><span className="text-muted-foreground">Note:</span> {r.note}</p>}
            {r.status === "accepted" && <p className="mt-2 text-sm text-emerald-800 dark:text-emerald-300">₱{Number(r.price).toLocaleString()} each · the buyer can pre-order it now{r.store_note ? ` · ${r.store_note}` : ""}</p>}
            {r.status === "declined" && r.store_note && <p className="mt-2 text-sm text-muted-foreground">Reason: {r.store_note}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {asksSupplyOffice && r.status !== "declined" && r.status !== "cancelled" && (
                <Button asChild size="sm" variant="outline" className="gap-1.5"><Link href={supplyHref(r)}><Truck className="size-3.5" />Ask the Supply Office</Link></Button>
              )}
              {r.status === "pending" && (
                <div className="ml-auto flex gap-2">
                  <Button size="sm" variant="ghost" className="gap-1.5 text-destructive" onClick={() => setAnswer({ req: r, accept: false })}><X className="size-3.5" />Decline</Button>
                  <Button size="sm" className="gap-1.5" onClick={() => setAnswer({ req: r, accept: true })}><Check className="size-3.5" />Accept</Button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {answer && <AnswerDialog req={answer.req} accept={answer.accept} onClose={() => setAnswer(null)} onDone={() => { setAnswer(null); void load() }} />}
    </ManagementShell>
  )
}

function AnswerDialog({ req, accept, onClose, onDone }: { req: Req; accept: boolean; onClose: () => void; onDone: () => void }) {
  const [price, setPrice] = useState(req.products?.price ? String(req.products.price) : "")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    if (accept && !(Number(price) > 0)) { setError("Enter the price for this size."); return }
    if (!accept && note.trim().length < 3) { setError("Tell the buyer why (a few words)."); return }
    setBusy(true); setError(null)
    const { error: err } = await createClient().rpc("decide_special_size", { p_request: req.id, p_accept: accept, p_price: accept ? Number(price) : null, p_note: note.trim() || null })
    setBusy(false)
    if (err) { setError(err.message); return }
    toast({ title: accept ? "Accepted: the buyer can pre-order it now" : "Declined: the buyer was told why", variant: "success" })
    onDone()
  }
  const what = `${req.size}${req.color ? ` / ${req.color}` : ""} × ${req.quantity}`
  return (
    <Dialog open onClose={onClose} title={accept ? "Accept Size Request" : "Decline Size Request"} size="sm" description={`${req.products?.name ?? "Product"}: ${what}`}
      footer={<div className="flex w-full justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => { void save() }} className="gap-1.5">{busy && <Loader2 className="size-4 animate-spin" />}{accept ? "Accept" : "Decline"}</Button></div>}>
      <div className="space-y-3 text-sm">
        {accept && (
          <>
            <label className="block text-xs font-medium">Price per piece (₱)
              <Input type="number" min={1} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} className="mt-1 w-40" />
            </label>
            <p className="rounded-lg bg-muted/50 p-2 text-xs text-muted-foreground">Only this buyer sees the new size, marked &quot;special&quot;, and pre-orders it at this price like any size. Add its stock on Inventory when it arrives.</p>
          </>
        )}
        <label className="block text-xs font-medium">{accept ? "Note to the buyer (optional)" : "Why it can't be made"}
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder={accept ? "e.g. Ready in 3 weeks" : "e.g. The supplier doesn't make 8XL"} className="mt-1" />
        </label>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </Dialog>
  )
}
