"use client"

import { startTransition, useCallback, useEffect, useMemo, useState } from "react"
import { CalendarPlus, Loader2, Megaphone, PackageCheck, Plus, Send, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog } from "@/components/ui/dialog"
import { InfoTip } from "@/components/ui/info-tip"
import { confirmAction } from "@/components/ui/confirm"
import { toast } from "@/components/ui/toaster"
import { createClient } from "@/lib/supabase/client"
import { loadSessions, partOfDay, sessionText, sessionWhen, type PickupSession } from "@/lib/pickup-sessions"
import { NewSessionForm } from "@/components/store/pickup-sessions"
import { AUDIENCE, DownloadProductList, SizeLine, audienceCounts, audienceOrders, templates, whoText, type Audience, type BuyerLine, type SizeRow } from "@/components/store/product-orders-tools"
import { cn } from "@/lib/utils"
import { noop } from "@/lib/noop"
import type { Dispatch } from "react"
import type { SetStateAction } from "react"
import type { Optional } from "@/lib/types"

type Row = { product_id: string; product_name: string; ready_to_mark: number; open_buyers: number }
type InLine = { order_id: string; buyer_name: string | null; id_number: string | null; ordered_at: string; quantity: number }
type Part = { session: string; count: string }

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

function EveryoneNote({ mode, sessions }: { mode: "sessions" | "all"; sessions: PickupSession[] | null }) {
  return mode === "all" && <p className="mt-2 text-xs text-muted-foreground">Everyone becomes ready now and chooses a pick-up {sessions?.length ? "session" : "day"} themselves.</p>
}

function NoSessionsNote({ sessions, making }: { sessions: PickupSession[] | null; making: boolean }) {
  return sessions?.length === 0 && !making && <p className="text-xs text-muted-foreground">No sessions yet: add one with <b>New session</b>.</p>
}

function canMarkReady({ row, mode, total, plan }: { row: Row | undefined; mode: "sessions" | "all"; total: number; plan: { s: Optional<PickupSession>; take: number; over: boolean; session: string; count: string }[] }) {
  const canMark = !!row && row.ready_to_mark > 0 && (mode === "all" || (total > 0 && !plan.some((p) => p.over)))
  return canMark
}

function MessageFooter({ message, tools, counts, audience, orderCounts, busy, send }: { message: string; tools: boolean; counts: Record<Audience, number>; audience: Audience; orderCounts: Record<Audience, number>; busy: "message" | "ready" | null; send: () => Promise<void> }) {
  return (
    <div className="mt-1 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-[11px] text-muted-foreground">
        {message.trim().length}/300 · {tools
          ? <>Goes to <b>{whoText(counts[audience], orderCounts[audience])}</b>: {AUDIENCE[audience].hint}. A buyer with several orders gets it once.</>
          : <>Goes to every buyer with an open order of this product.</>}
        {" "}They get a notification and see it on their order page. It doesn&apos;t change anyone&apos;s pick-up time.
      </span>
      <Button disabled={busy !== null || message.trim().length < 5 || (tools && counts[audience] === 0)} onClick={() => { void send() }} className="gap-1.5 self-end sm:self-auto">
        {busy === "message" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}Send
      </Button>
    </div>
  )
}

function MarkReadyButton({ busy, canMark, markReady, mode, row, total }: { busy: "ready" | "message" | null; canMark: boolean; markReady: () => Promise<void>; mode: "sessions" | "all"; row: Row; total: number }) {
  return (
    <Button className="mt-3 gap-1.5 bg-emerald-700 text-white hover:bg-emerald-800" disabled={busy !== null || !canMark} onClick={() => { void markReady() }}>
      {busy === "ready" ? <Loader2 className="size-4 animate-spin" /> : <PackageCheck className="size-4" />}
      {mode === "all" ? `Notify all ${row.ready_to_mark}` : `Notify ${total || ""} & book`.replace("  ", " ")}
    </Button>
  )
}

function ModeChoice({ sessions, mode, setMode, row }: { sessions: PickupSession[] | null; mode: "sessions" | "all"; setMode: Dispatch<SetStateAction<"sessions" | "all">>; row: Row }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Who to notify">
      {sessions !== null && (
        <button type="button" role="radio" aria-checked={mode === "sessions"} onClick={() => setMode("sessions")}
          className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold", mode === "sessions" ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>
          First in line, into sessions
        </button>
      )}
      <button type="button" role="radio" aria-checked={mode === "all"} onClick={() => setMode("all")}
        className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold", mode === "all" ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>
        All waiting ({row.ready_to_mark})
      </button>
    </div>
  )
}

function SessionPlan({ mode, plan, setParts, sessions, parts, making, setMaking, storeId, place, row, loadSess, total, groups }: { mode: "sessions" | "all"; plan: { s: Optional<PickupSession>; take: number; over: boolean; session: string; count: string }[]; setParts: Dispatch<SetStateAction<Part[]>>; sessions: PickupSession[] | null; parts: Part[]; making: boolean; setMaking: Dispatch<SetStateAction<boolean>>; storeId: string; place: string | null; row: Row; loadSess: () => Promise<void>; total: number; groups: { out: { label: string; people: InLine[] }[]; rest: number } }) {
  return (
    mode === "sessions" && (
      <div className="mt-3 space-y-2">
        {plan.map((p, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <select value={p.session} aria-label={`Session ${i + 1}`} onChange={(e) => setParts((ps) => ps.map((x, j) => j === i ? { ...x, session: e.target.value } : x))}
              className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs">
              <option value="">Choose a session…</option>
              {(sessions ?? []).map((s) => <option key={s.id} value={s.id} disabled={s.seats_left === 0}>{sessionText(s)} · {s.seats_left ? `${s.seats_left} seats left` : "Full"}</option>)}
            </select>
            <Input type="number" min={1} inputMode="numeric" value={p.count} aria-label={`How many for session ${i + 1}`} placeholder="How many"
              onChange={(e) => setParts((ps) => ps.map((x, j) => j === i ? { ...x, count: e.target.value } : x))} className="h-9 w-28 text-xs" />
            {parts.length > 1 && <button type="button" aria-label={`Remove session ${i + 1}`} onClick={() => setParts((ps) => ps.filter((_, j) => j !== i))} className="rounded-full p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>}
            {p.over && <p className="basis-full text-xs font-medium text-destructive">Only {p.s?.seats_left ?? 0} seats left in this session.</p>}
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setParts((ps) => [...ps, { session: "", count: "" }])} className="gap-1"><Plus className="size-3.5" />Add another session</Button>
          {!making && <Button type="button" size="sm" variant="ghost" onClick={() => setMaking(true)} className="gap-1"><CalendarPlus className="size-3.5" />New session</Button>}
        </div>
        {making && <NewSessionForm storeId={storeId} defaultPlace={place} defaultCapacity={Math.max(row.ready_to_mark, 1)} onSaved={() => { setMaking(false); void loadSess() }} onCancel={() => setMaking(false)} />}
        <NoSessionsNote sessions={sessions} making={making} />

        {total > 0 && (
          <div className="rounded-lg bg-muted/40 p-2.5">
            <p className="text-xs font-semibold">Who will be notified (first come, first served)</p>
            <ol className="mt-1 max-h-56 space-y-2 overflow-y-auto text-xs">
              {groups.out.map((g, gi) => (
                <li key={gi}>
                  <p className="font-semibold text-primary">{g.label} · {g.people.length}</p>
                  <ul className="mt-0.5 space-y-0.5">
                    {g.people.map((q) => (
                      <li key={q.order_id} className="flex justify-between gap-2">
                        <span className="truncate">{q.buyer_name ?? "Buyer"} <span className="text-muted-foreground">{q.id_number ?? ""} · #{q.order_id.slice(0, 8).toUpperCase()}</span></span>
                        <span className="shrink-0 text-muted-foreground">{when(q.ordered_at)}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
            {groups.rest > 0 && <p className="mt-1.5 border-t border-dashed border-border pt-1.5 text-xs text-muted-foreground">— {groups.rest} more stay waiting for the next round —</p>}
          </div>
        )}
      </div>
    )
  )
}

/**
 * "Orders by product" (scripts/79, 80): for one product,
 *   • Notify: mark paid in-stock orders ready — everyone, or the first N in line split across pick-up
 *     sessions (e.g. 50 this morning, 50 this afternoon), each buyer told their session's time and place;
 *   • Message: one message to every buyer with an open order of it (at most once per 10 minutes).
 */
export function ProductOrders({ storeId, onDone }: { storeId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [product, setProduct] = useState("")
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState<"ready" | "message" | null>(null)
  // Notify: who and when
  const [mode, setMode] = useState<"sessions" | "all">("sessions")
  const [sessions, setSessions] = useState<PickupSession[] | null>([])
  const [parts, setParts] = useState<Part[]>([{ session: "", count: "" }])
  const [making, setMaking] = useState(false)
  const [queue, setQueue] = useState<InLine[]>([])
  const [place, setPlace] = useState<string | null>(null)
  const [store, setStore] = useState("")
  // scripts/104: the line per size, the buyer list, and who gets a message ("missing" before it's run)
  const [sizes, setSizes] = useState<SizeRow[] | null | "missing">(null)
  const [lines, setLines] = useState<BuyerLine[]>([])
  const [preorder, setPreorder] = useState(false)
  const [audience, setAudience] = useState<Audience>("all")

  const load = useCallback(async () => {
    const { data, error: err } = await createClient().rpc("product_order_summary", { p_store: storeId })
    if (err) { setError(/product_order_summary/.test(err.message) ? "Run scripts/79_pickup_tools.sql in Supabase to turn this on." : err.message); setRows([]); return }
    setRows((data ?? []) as Row[])
  }, [storeId])
  const loadSess = useCallback(async () => {
    const s = await loadSessions(storeId, 30)
    setSessions(s)
    if (s === null) setMode("all") // before scripts/80: everyone at once, buyers choose a day
  }, [storeId])
  useEffect(() => {
    if (!open) return
    startTransition(() => { void load(); void loadSess() })
    createClient().from("seller_profiles").select("pickup_location, org_name").eq("id", storeId).maybeSingle()
      .then(({ data }) => { setPlace((data?.pickup_location as string | null) ?? null); setStore((data?.org_name as string | null) ?? "") }, noop)
  }, [open, load, loadSess, storeId])

  // The chosen product's sizes and buyers
  const loadDetails = useCallback(async (id: string) => {
    const supabase = createClient()
    const [s, l, p] = await Promise.all([
      supabase.rpc("product_order_sizes", { p_product: id }),
      supabase.rpc("product_buyer_list", { p_product: id }),
      supabase.from("products").select("badge").eq("id", id).maybeSingle(),
    ])
    if (s.error || l.error) { setSizes("missing"); setLines([]); return }
    setSizes((s.data ?? []) as SizeRow[])
    setLines((l.data ?? []) as BuyerLine[])
    setPreorder(p.data?.badge === "Pre-Order")
  }, [])
  useEffect(() => {
    if (!open || !product) return
    startTransition(() => {
      setSizes(null); setAudience("all")
      loadDetails(product).catch(() => setSizes("missing"))
    })
  }, [open, product, loadDetails])
  const counts = useMemo(() => audienceCounts(lines), [lines])
  const orderCounts = useMemo(() => audienceOrders(lines), [lines])
  const tools = Array.isArray(sizes)

  const row = rows?.find((r) => r.product_id === product)
  const sessionById = useMemo(() => new Map((sessions ?? []).map((s) => [s.id, s])), [sessions])
  // Each row's real count: what was typed, capped by the session's seats left
  const plan = parts.map((p) => {
    const s = sessionById.get(p.session)
    const want = Math.max(0, Math.floor(Number(p.count) || 0))
    return { ...p, s, take: s ? Math.min(want, s.seats_left) : 0, over: !!s && want > s.seats_left }
  })
  const total = Math.min(plan.reduce((n, p) => n + p.take, 0), row?.ready_to_mark ?? 0)

  // Preview: who is next in line, and the session each one gets
  useEffect(() => {
    if (!open || !product || mode !== "sessions" || !total) { startTransition(() => setQueue([])); return }
    let off = false
    createClient().rpc("ready_queue", { p_product: product, p_limit: Math.min(total + 5, 2000) })
      .then(({ data }) => { if (!off) setQueue((data ?? []) as InLine[]) }, noop)
    return () => { off = true }
  }, [open, product, mode, total])

  const groups = useMemo(() => {
    const out: { label: string; people: InLine[] }[] = []
    let i = 0
    for (const p of plan) {
      if (!p.s || !p.take) continue
      out.push({ label: `${partOfDay(p.s.starts)} · ${sessionWhen(p.s)}`, people: queue.slice(i, i + p.take) })
      i += p.take
    }
    return { out, rest: Math.max((row?.ready_to_mark ?? 0) - i, 0) }
  }, [plan, queue, row])

  async function markReady() {
    if (!row) return
    const all = mode === "all"
    const summary = all
      ? `All ${row.ready_to_mark} paid in-stock order${row.ready_to_mark === 1 ? "" : "s"} with ${row.product_name} become ready. Each buyer chooses a pick-up ${sessions?.length ? "session" : "day"}.`
      : plan.flatMap((p) => (p.s && p.take ? [`${p.take} → ${sessionWhen(p.s)}`] : [])).join("; ") + `. ${groups.rest} stay waiting.`
    if (!(await confirmAction({ title: all ? `Notify all ${row.ready_to_mark}?` : `Notify the first ${total}?`, message: summary, confirmLabel: "Mark ready & notify", tone: "default" }))) return
    setBusy("ready"); setError(null)
    const supabase = createClient()
    const res = sessions === null
      ? await supabase.rpc("mark_product_orders_ready", { p_product: row.product_id })
      : await supabase.rpc("mark_orders_ready", { p_product: row.product_id, p_plan: all ? { all: true } : { parts: plan.filter((p) => p.s && p.take).map((p) => ({ session: p.session, count: p.take })) } })
    setBusy(null)
    if (res.error) { setError(res.error.message); return }
    const r = res.data as number | { marked: number; per_session: { label: string; booked: number }[]; left_waiting: number }
    const text = typeof r === "number" ? `${r} marked ready`
      : r.per_session.length ? r.per_session.map((p) => `${p.booked} booked ${p.label}`).join(" · ") + ` · ${r.left_waiting} still waiting`
      : `${r.marked} marked ready · ${r.left_waiting} still waiting`
    toast({ title: "Buyers notified", description: text, variant: "success" })
    setParts([{ session: "", count: "" }])
    await Promise.all([load(), loadSess(), loadDetails(row.product_id)]); onDone()
  }

  async function send() {
    if (!row) return
    setBusy("message"); setError(null)
    // One group (scripts/104); before it is run, everyone, as before
    const { data, error: err } = tools
      ? await createClient().rpc("message_product_buyers", { p_product: row.product_id, p_message: message.trim(), p_audience: audience })
      : await createClient().rpc("message_product_buyers", { p_product: row.product_id, p_message: message.trim() })
    setBusy(null)
    if (err) { setError(err.message); return }
    toast({ title: `Message sent to ${data} buyer${data === 1 ? "" : "s"}`, variant: "success" })
    setMessage("")
  }

  /** A quick reminder: picks the group and fills in the message, ready to check and send */
  function remind(to: Audience, label: string) {
    const t = templates(row?.product_name ?? "your order", place).find((x) => x.label === label)
    setAudience(to)
    if (t) setMessage(t.text)
    requestAnimationFrame(() => document.getElementById("product-message")?.focus())
  }

  const canMark = canMarkReady({ row, mode, total, plan })

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="flex w-full flex-col items-start gap-2 rounded-2xl border-2 border-sky-300 bg-sky-50 p-4 text-left shadow-sm transition hover:bg-sky-100 focus-visible:outline-2 focus-visible:outline-primary dark:border-sky-500/40 dark:bg-sky-500/10 dark:hover:bg-sky-500/20 sm:flex-row sm:items-center sm:gap-3 sm:p-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl sm:size-12 bg-sky-600 text-white"><Megaphone className="size-5 sm:size-6" aria-hidden /></span>
        <span className="min-w-0">
          <span className="block text-sm font-bold leading-tight text-foreground sm:text-base">Orders by product</span>
          <span className="hidden text-xs text-muted-foreground sm:block">Notify all or the first in line, with a time and place, or message every buyer</span>
        </span>
      </button>

      <Dialog open={open} onClose={() => setOpen(false)} title="Orders by product" description="Pick a product, then notify its buyers that it is ready, or send them a message." size="lg">
        <div className="space-y-4 text-sm">
          {rows === null ? <div className="flex justify-center py-6"><Loader2 className="size-5 animate-spin text-primary" /></div> : (
            <>
              {rows.length === 0 && !error && <p className="text-muted-foreground">No open orders right now.</p>}
              {rows.length > 0 && (
                <label className="block font-medium">Product
                  <select value={product} onChange={(e) => { setProduct(e.target.value); setError(null) }}
                    className="mt-1 block h-10 w-full rounded-md border border-input bg-background px-2 text-sm">
                    <option value="">Choose…</option>
                    {rows.map((r) => <option key={r.product_id} value={r.product_id}>{r.product_name} ({r.ready_to_mark} paid waiting · {r.open_buyers} buyer{r.open_buyers === 1 ? "" : "s"})</option>)}
                  </select>
                </label>
              )}
              {row && (
                <>
                  {sizes === null && <div className="flex justify-center py-3"><Loader2 className="size-4 animate-spin text-primary" /></div>}
                  {tools && sizes.length > 0 && (
                    <SizeLine sizes={sizes} preorder={preorder}
                      onRemindReady={() => remind("ready", "Please pick up")} onRemindUnpaid={() => remind("unpaid", "Pay to keep your slot")} />
                  )}
                  {tools && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground">A list of every buyer, size, status and pick-up day, with a column to tick at the counter.</p>
                      <DownloadProductList product={row.product_name} store={store} lines={lines} sizes={sizes} />
                    </div>
                  )}

                  <section aria-label="Notify buyers that it is ready" className="rounded-xl border border-border p-3">
                    <p className="flex items-center gap-1.5 font-semibold"><PackageCheck className="size-4 text-emerald-700 dark:text-emerald-400" />Notify: ready for pick-up
                      <InfoTip text="First come, first served: the buyers who ordered first are notified first. Give each group a pick-up session (time, place and seats), e.g. 50 this morning and 50 this afternoon. Buyers not notified stay waiting for the next round." label="How does Notify work?" />
                    </p>
                    {row.ready_to_mark === 0 ? (
                      <p className="mt-1 text-xs text-muted-foreground">No paid in-stock orders are waiting. Pre-orders use &quot;Pre-order stock arrived&quot;.</p>
                    ) : (
                      <>
                        <ModeChoice sessions={sessions} mode={mode} setMode={setMode} row={row} />

                        <EveryoneNote mode={mode} sessions={sessions} />

                        <SessionPlan mode={mode} plan={plan} setParts={setParts} sessions={sessions} parts={parts} making={making} setMaking={setMaking} storeId={storeId} place={place} row={row} loadSess={loadSess} total={total} groups={groups} />

                        <MarkReadyButton busy={busy} canMark={canMark} markReady={markReady} mode={mode} row={row} total={total} />
                      </>
                    )}
                  </section>

                  <section aria-label="Message buyers" className="rounded-xl border border-border p-3">
                    <p className="flex items-center gap-2 font-semibold"><Megaphone className="size-4 text-sky-700 dark:text-sky-300" />Message buyers</p>

                    {tools && (
                      <div className="mt-2">
                        <p className="text-xs font-medium">Who gets it</p>
                        <div className="mt-1 grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap" role="radiogroup" aria-label="Who gets the message">
                          {(Object.keys(AUDIENCE) as (keyof typeof AUDIENCE)[]).map((a) => (
                            <button key={a} type="button" role="radio" aria-checked={audience === a} disabled={counts[a] === 0}
                              onClick={() => setAudience(a)}
                              className={cn("min-h-9 rounded-full border px-3 py-1.5 text-xs font-semibold disabled:opacity-40",
                                audience === a ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>
                              {AUDIENCE[a].label} ({whoText(counts[a], orderCounts[a])})
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="mt-3">
                      <p className="text-xs font-medium">Ready-made messages</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {templates(row.product_name, place).map((t) => (
                          <button key={t.label} type="button" onClick={() => { setMessage(t.text); if (t.audience && tools && counts[t.audience] > 0) setAudience(t.audience) }}
                            className="min-h-8 rounded-full border border-dashed border-border px-2.5 py-1 text-xs hover:bg-muted">
                            {t.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <textarea id="product-message" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} rows={3} aria-label="Message to buyers"
                      placeholder="e.g. The shirts arrive on Friday. Pick-up moves to Room 101."
                      className="mt-2 block w-full rounded-md border border-input bg-background p-2 text-sm" />
                    <MessageFooter message={message} tools={tools} counts={counts} audience={audience} orderCounts={orderCounts} busy={busy} send={send} />
                    {sizes === "missing" && <p className="mt-2 text-[11px] text-muted-foreground">Choosing who gets it, the orders per size and the buyer list turn on after <code>scripts/104_product_orders_tools.sql</code> is run.</p>}
                  </section>
                </>
              )}
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </>
          )}
        </div>
      </Dialog>
    </>
  )
}
