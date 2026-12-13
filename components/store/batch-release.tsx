"use client"

import { startTransition, useCallback, useEffect, useMemo, useState } from "react"
import { Loader2, PackagePlus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createClient } from "@/lib/supabase/client"
import { confirmAction } from "@/components/ui/confirm"
import { toast } from "@/components/ui/toaster"
import { loadSessions, sessionText, type PickupSession } from "@/lib/pickup-sessions"
import { noop } from "@/lib/noop"
import { firstFilled } from "@/lib/first-filled"

type QueueRow = { product_id: string; product_name: string; variant_id: string | null; variant_name: string | null; in_stock: number; waiting_qty: number; waiting_orders: number; ready_qty: number; held_qty: number }
type Result = { ready: number; offers: number; waiting: number; arrived?: string; batch_id?: string }
type Batch = { id: string; product_name: string | null; arrived_label: string | null; released_count: number; offered_count: number; waiting_count: number; created_at: string }

function ReleasePreview({ rows, arrived, checking, preview, sessions, sessionId }: { rows: QueueRow[]; arrived: boolean; checking: boolean; preview: Result | null; sessions: PickupSession[] | null; sessionId: string }) {
  return (
    rows.length > 0 && (
      <div className="mt-4" role="status" aria-live="polite">
        <p className="text-sm font-semibold">2. Check what will happen</p>
        {Object.keys(arrived).length === 0 ? (
          <p className="mt-1 rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">Type a number under <b>Arrived now</b>. You&apos;ll see here who gets their order before anyone is notified.</p>
        ) : checking || !preview ? (
          <p className="mt-1 flex items-center gap-2 rounded-lg bg-muted p-3 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Working it out…</p>
        ) : (
          <ul className="mt-1 space-y-1 rounded-lg bg-muted p-3 text-sm">
            <li><b className="text-emerald-700 dark:text-emerald-400">{preview.ready} order{preview.ready === 1 ? "" : "s"}</b> {preview.ready === 1 ? "becomes" : "become"} ready for pick-up.{" "}
              {(() => {
                const s = sessions?.find((x) => x.id === sessionId)
                if (!s || preview.ready === 0) return "The buyers are told to choose a pick-up day."
                const seats = Math.min(preview.ready, s.seats_left)
                return seats >= preview.ready
                  ? `All of them are booked into ${sessionText(s)}.`
                  : `The first ${seats} in line are booked into ${sessionText(s)} (${s.seats_left} seat${s.seats_left === 1 ? "" : "s"} left); the other ${preview.ready - seats} choose a pick-up day.`
              })()}</li>
            {preview.offers > 0 && <li><b className="text-amber-700 dark:text-amber-400">{preview.offers} buyer{preview.offers === 1 ? "" : "s"}</b> {preview.offers === 1 ? "only gets" : "only get"} part of their order now. They choose: take what arrived, or wait for the rest (2 days to answer).</li>}
            <li><b>{preview.waiting} order{preview.waiting === 1 ? "" : "s"}</b> {preview.waiting === 1 ? "keeps" : "keep"} waiting in line. The buyers are told their place.</li>
            {preview.arrived && <li className="text-xs text-muted-foreground">Arrived: {preview.arrived}</li>}
          </ul>
        )}
      </div>
    )
  )
}

/**
 * "Stock arrived" (scripts/77): the store enters what arrived per size. Paid pre-orders are served
 * oldest first: whole orders become ready, orders that only partly fit get a 2-day "take now or wait"
 * offer, and everyone still in line is told their place — all in one go. Preview first.
 */
export function BatchRelease({ storeId, onDone }: { storeId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [queue, setQueue] = useState<QueueRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [product, setProduct] = useState("")
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [preview, setPreview] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [batches, setBatches] = useState<Batch[]>([])
  // Optional (scripts/80): book the orders that become ready into a pick-up session, oldest first
  const [sessions, setSessions] = useState<PickupSession[] | null>(null)
  const [sessionId, setSessionId] = useState("")

  const load = useCallback(async () => {
    const supabase = createClient()
    loadSessions(storeId, 30).then(setSessions, noop)
    const { data, error: err } = await supabase.rpc("preorder_queue", { p_store: storeId })
    if (err) { setError(/preorder_queue/.test(err.message) ? "Run scripts/77_preorder_batches.sql in Supabase to turn this on." : err.message); setQueue([]); return }
    setQueue((data ?? []) as QueueRow[])
    const { data: b } = await supabase.from("preorder_batches").select("id, product_name, arrived_label, released_count, offered_count, waiting_count, created_at")
      .eq("store_id", storeId).order("created_at", { ascending: false }).limit(8)
    setBatches((b ?? []))
  }, [storeId])
  useEffect(() => { if (open) startTransition(() => { void load() }) }, [open, load])

  const products = useMemo(() => {
    const m = new Map<string, { name: string; rows: QueueRow[] }>()
    for (const r of queue ?? []) {
      const p = m.get(r.product_id) ?? { name: r.product_name, rows: [] }
      p.rows.push(r)
      m.set(r.product_id, p)
    }
    return [...m.entries()]
  }, [queue])
  const rows = products.find(([id]) => id === product)?.[1].rows ?? []
  const arrived = Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, Math.max(0, Math.round(Number(v) || 0))]).filter(([, v]) => (v as number) > 0))

  async function run(previewOnly: boolean) {
    setBusy(true); setError(null)
    const { data, error: err } = await createClient().rpc("release_preorder_batch", { p_product: product, p_arrived: arrived, p_preview: previewOnly, p_note: null })
    setBusy(false)
    if (err) { setError(err.message); return null }
    return data as Result
  }

  // What will happen is worked out by itself a moment after the numbers change: no separate Preview step
  const [checking, setChecking] = useState(false)
  const arrivedKey = JSON.stringify(arrived)
  useEffect(() => {
    if (!product || arrivedKey === "{}") return
    let off = false
    const t = setTimeout(() => { void (async () => {
      setChecking(true); setError(null)
      const { data, error: err } = await createClient().rpc("release_preorder_batch", { p_product: product, p_arrived: JSON.parse(arrivedKey), p_preview: true, p_note: null })
      if (off) return
      setChecking(false)
      if (err) { setError(err.message); return }
      setPreview(data as Result)
    })() }, 450)
    return () => { off = true; clearTimeout(t) }
  }, [product, arrivedKey])

  async function doRelease() {
    if (!preview) return
    if (!(await confirmAction({ title: "Release and notify buyers?", message: `${firstFilled(preview.arrived, "The stock")} goes into stock. ${preview.ready} order(s) become ready, ${preview.offers} buyer(s) get a "take now or wait" offer, and ${preview.waiting} keep waiting. Everyone is notified.`, confirmLabel: "Release & notify", tone: "default" }))) return
    const r = await run(false)
    if (!r) return
    let booked = ""
    let bookingProblem: string | null = null
    if (sessionId && r.batch_id && r.ready > 0) {
      const s = sessions?.find((x) => x.id === sessionId)
      const { data, error: err } = await createClient().rpc("book_batch_into_session", { p_batch: r.batch_id, p_session: sessionId })
      if (err) bookingProblem = `They weren't booked into the session (${err.message}). They choose their own pick-up day, or message them to book a time.`
      else if (!data) bookingProblem = "The session had no free seats, so nobody was booked into it. The buyers choose their own pick-up day."
      else booked = ` ${data} booked into ${s ? sessionText(s) : "the session"}${Number(data) < r.ready ? `; the other ${r.ready - Number(data)} choose a day` : ""}.`
    }
    toast({ title: `${r.ready} ready · ${r.offers} offered · ${r.waiting} still waiting`, description: `Buyers were notified.${booked}`, variant: "success" })
    if (bookingProblem) toast({ title: "Pick-up session", description: bookingProblem, variant: "error", duration: 10000 })
    setCounts({}); setPreview(null)
    await load()
    onDone()
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="flex w-full flex-col items-start gap-2 rounded-2xl border-2 border-gold bg-gold/15 p-4 text-left shadow-sm transition hover:bg-gold/25 focus-visible:outline-2 focus-visible:outline-primary sm:flex-row sm:items-center sm:gap-3 sm:p-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl sm:size-12 bg-gold text-on-gold"><PackagePlus className="size-5 sm:size-6" aria-hidden /></span>
        <span className="min-w-0">
          <span className="block text-sm font-bold leading-tight text-foreground sm:text-base">Pre-order stock arrived</span>
          <span className="hidden text-xs text-muted-foreground sm:block">Enter what came per size: buyers are notified first come, first served</span>
        </span>
      </button>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Pre-order stock arrived" onClick={(e) => e.stopPropagation()}
            className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl bg-card p-4 shadow-xl sm:rounded-2xl sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-serif text-lg font-semibold">Pre-order stock arrived</h2>
                <p className="text-xs text-muted-foreground">Enter what arrived. Paid pre-orders are served first come, first served.</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-full p-1.5 hover:bg-muted"><X className="size-5" /></button>
            </div>

            {queue === null ? <div className="flex justify-center py-8"><Loader2 className="size-5 animate-spin text-primary" /></div> : (
              <>
                {products.length === 0 && !error && <p className="mt-4 text-sm text-muted-foreground">No paid pre-orders are waiting.</p>}
                {products.length > 0 && (
                  <label className="mt-4 block text-sm font-medium">Product
                    <select value={product} onChange={(e) => { setProduct(e.target.value); setCounts({}); setPreview(null) }}
                      className="mt-1 block h-10 w-full rounded-md border border-input bg-background px-2 text-sm">
                      <option value="">Choose…</option>
                      {products.map(([id, p]) => <option key={id} value={id}>{p.name} ({p.rows.reduce((n, r) => n + r.waiting_qty, 0)} pcs waiting)</option>)}
                    </select>
                  </label>
                )}
                {rows.length > 0 && (
                  <>
                    <p className="mt-4 text-sm font-semibold">1. Type how many pieces arrived per size</p>
                    <div className="mt-1 overflow-x-auto">
                      <table className="w-full text-xs tabular-nums">
                        <thead className="text-left text-muted-foreground">
                          <tr>
                            <th scope="col" className="py-1 font-medium">Size</th>
                            <th scope="col" className="font-medium">Paid, waiting</th>
                            <th scope="col" className="hidden font-medium sm:table-cell">Ready</th>
                            <th scope="col" className="hidden font-medium sm:table-cell">Offered</th>
                            <th scope="col" className="font-medium">In stock</th>
                            <th scope="col" className="w-20 font-medium text-foreground">Arrived now</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((r) => {
                            const key = r.variant_id ?? r.product_id
                            return (
                              <tr key={key} className="border-t border-border">
                                <th scope="row" className="py-1.5 text-left font-semibold">{r.variant_name ?? "—"}</th>
                                <td>{r.waiting_qty} pc{r.waiting_qty === 1 ? "" : "s"} <span className="text-muted-foreground">· {r.waiting_orders} order{r.waiting_orders === 1 ? "" : "s"}</span></td>
                                <td className="hidden sm:table-cell">{r.ready_qty}</td>
                                <td className="hidden sm:table-cell">{r.held_qty}</td>
                                <td>{r.in_stock}</td>
                                <td><Input type="number" min={0} inputMode="numeric" value={counts[key] ?? ""} placeholder="0" aria-label={`Arrived ${r.variant_name ?? r.product_name}`}
                                  onChange={(e) => { setCounts((c) => ({ ...c, [key]: e.target.value })); setPreview(null) }} className="h-9 w-16 text-sm sm:w-20" /></td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      <b>Paid, waiting</b>: pieces buyers paid for that haven&apos;t arrived. <span className="hidden sm:inline"><b>Ready</b>: already given out, waiting for pick-up. <b>Offered</b>: held for buyers who were offered part of their order.</span>
                    </p>
                  </>
                )}
                {rows.length > 0 && sessions && sessions.length > 0 && (
                  <label className="mt-3 block text-xs font-medium">Pick-up session for the ready orders (optional)
                    <select value={sessionId} onChange={(e) => setSessionId(e.target.value)} className="mt-1 block h-9 w-full rounded-md border border-input bg-background px-2 text-xs">
                      <option value="">None: buyers choose their own</option>
                      {sessions.map((x) => <option key={x.id} value={x.id} disabled={x.seats_left === 0}>{sessionText(x)} · {x.seats_left ? `${x.seats_left} seats left` : "Full"}</option>)}
                    </select>
                  </label>
                )}
                <ReleasePreview rows={rows} arrived={arrived} checking={checking} preview={preview} sessions={sessions} sessionId={sessionId} />
                {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
                {rows.length > 0 && (
                  <div className="mt-4">
                    <p className="text-sm font-semibold">3. Release and notify the buyers</p>
                    <Button disabled={busy || checking || !preview} onClick={() => { void doRelease() }} className="mt-1 gap-1 w-full sm:w-auto">
                      {busy ? <Loader2 className="size-4 animate-spin" /> : null}Release &amp; notify
                    </Button>
                    <p className="mt-1 text-[11px] text-muted-foreground">Nothing changes and no one is notified until you press this.</p>
                  </div>
                )}
                {batches.length > 0 && (
                  <div className="mt-5 border-t border-border pt-3">
                    <p className="text-xs font-semibold text-muted-foreground">Recent batches</p>
                    <ul className="mt-1 space-y-1 text-xs">
                      {batches.map((b) => (
                        <li key={b.id}>
                          {new Date(b.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })} · <b>{b.product_name}</b> {b.arrived_label && `(${b.arrived_label})`} · {b.released_count} ready, {b.offered_count} offered, {b.waiting_count} waiting
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
