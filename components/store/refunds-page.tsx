"use client"

import { startTransition, useCallback, useEffect, useMemo, useState } from "react"
import { Check, FileSpreadsheet, ImageIcon, Loader2, MessageCircle, Receipt, RotateCcw, X } from "lucide-react"
import { OrderChat } from "@/components/orders/order-chat"
import { ManagementShell } from "@/components/management/management-shell"
import { PageHeading } from "@/components/management/dashboard-ui"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { toast } from "@/components/ui/toaster"
import { RefundDialog, type RefundPrefill } from "@/components/store/refund-dialog"
import { REFUND_REASONS } from "@/components/store/refund-requests"
import { getOrderBuyers, type OrderBuyer } from "@/app/store-order-actions"
import { createClient } from "@/lib/supabase/client"
import { unwrap } from "@/lib/action-result"
import { cn } from "@/lib/utils"
import type { DashboardCtx } from "@/lib/modules"
import { noop } from "@/lib/noop"
import { must } from "@/lib/must"
import { lookUp } from "@/lib/look-up"

type Req = {
  id: string; order_id: string; reason: string; details: string | null; photo_path: string | null; created_at: string
  items: { order_item_id: string; qty: number }[] | null; status: "pending" | "approved" | "declined"; store_note: string | null
  refund_id: string | null; decided_at: string | null
}
type Given = {
  id: string; order_id: string; amount: number; reason: string; method: string; reference: string | null
  receipt_url: string | null; restocked: boolean; created_at: string; return_condition?: string | null
}
type ReqFilter = "all" | "pending" | "approved" | "declined"

const FILTERS: [ReqFilter, string][] = [["all", "All"], ["pending", "Waiting"], ["approved", "Refunded"], ["declined", "Declined"]]
const CONDITION: Record<string, string> = { unused: "came back unused", opened: "came back opened", damaged: "came back damaged" }
const METHOD: Record<string, string> = { cash: "Cash", gcash: "GCash", bank: "Bank transfer" }
const STATUS: Record<Req["status"], { label: string; cls: string }> = {
  pending: { label: "Waiting for you", cls: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200" },
  approved: { label: "Refunded", cls: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200" },
  declined: { label: "Declined", cls: "bg-muted text-muted-foreground" },
}
const peso = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
const day = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila" })
const code = (id: string) => `#${id.slice(0, 8).toUpperCase()}`

function DeclineNote({ r }: { r: Req }) {
  return (
    r.status === "declined" && (
      <p className="mt-1.5 text-xs text-muted-foreground">Your note to the buyer: &ldquo;{r.store_note ?? "—"}&rdquo;{r.decided_at ? ` · ${day(r.decided_at)}` : ""}</p>
    )
  )
}

function RefundReason({ r, qty }: { r: Req; qty: number }) {
  return (
    <p className="mt-1">
      <span className="font-medium">{REFUND_REASONS[r.reason] ?? r.reason}</span>
      <span className="text-muted-foreground"> · asked {day(r.created_at)}{qty > 0 ? ` · ${qty} item${qty === 1 ? "" : "s"} to give back` : ""}</span>
    </p>
  )
}

/**
 * Refunds (scripts/81): every refund request from buyers (waiting, refunded, declined) and every
 * refund the store has given, with totals and an Excel download. Requests are answered here too.
 */
export function RefundsPage({ ctx }: { ctx: DashboardCtx }) {
  const storeId = ctx.storeId ?? ""
  const [view, setView] = useState<"requests" | "given">("requests")
  const [filter, setFilter] = useState<ReqFilter>("pending")
  const [reqs, setReqs] = useState<Req[] | null>(null)
  const [given, setGiven] = useState<Given[]>([])
  const [buyers, setBuyers] = useState<Record<string, OrderBuyer>>({})
  const [photos, setPhotos] = useState<Record<string, string>>({})
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [declining, setDeclining] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [refundFor, setRefundFor] = useState<{ orderId: string; prefill: RefundPrefill } | null>(null)
  const [missing, setMissing] = useState(false)
  const [chatFor, setChatFor] = useState<string | null>(null)

  const load = useCallback(async () => {
    const supabase = createClient()
    const [r, g] = await Promise.all([
      supabase.from("refund_requests")
        .select("id, order_id, reason, details, photo_path, created_at, items, status, store_note, refund_id, decided_at, orders!inner(seller_id)")
        .eq("orders.seller_id", storeId).order("created_at", { ascending: false }).limit(500),
      supabase.from("order_refunds")
        .select("id, order_id, amount, reason, method, reference, receipt_url, restocked, created_at, return_condition")
        .eq("store_id", storeId).order("created_at", { ascending: false }).limit(1000)
        .then(async (res) => res.error && /return_condition/.test(res.error.message)
          ? await supabase.from("order_refunds").select("id, order_id, amount, reason, method, reference, receipt_url, restocked, created_at")
            .eq("store_id", storeId).order("created_at", { ascending: false }).limit(1000)
          : res),
    ])
    if (r.error || g.error) { setMissing(true); setReqs([]); return } // before scripts/81
    const rows = r.data as unknown as Req[]
    const gave = (g.data as Given[]).map((x) => ({ ...x, amount: Number(x.amount) }))
    setReqs(rows); setGiven(gave)
    const ids = [...new Set([...rows.map((x) => x.order_id), ...gave.map((x) => x.order_id)])]
    getOrderBuyers(ctx.module, ids).then(unwrap).then(setBuyers).catch(noop)
    const withPhoto = rows.filter((x) => x.photo_path && x.status === "pending")
    const urls = await Promise.all(withPhoto.map(async (x) =>
      [x.id, (await supabase.storage.from("preorder-ids").createSignedUrl(x.photo_path ?? "", 600)).data?.signedUrl ?? ""] as const))
    setPhotos(Object.fromEntries(urls.filter(([, u]) => u)))
  }, [storeId, ctx.module])
  useEffect(() => { startTransition(() => { void load() }) }, [load])

  const counts = useMemo(() => {
    const c: Record<ReqFilter, number> = { all: 0, pending: 0, approved: 0, declined: 0 }
    for (const r of reqs ?? []) { c.all++; c[r.status]++ }
    return c
  }, [reqs])
  const shown = (reqs ?? []).filter((r) => filter === "all" || r.status === filter)
  const amountOf = useMemo(() => new Map(given.map((g) => [g.id, g.amount])), [given])
  const totals = useMemo(() => {
    const month = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }).slice(0, 7)
    let all = 0, thisMonth = 0
    for (const g of given) {
      all += g.amount
      if (new Date(g.created_at).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }).startsWith(month)) thisMonth += g.amount
    }
    return { all, thisMonth }
  }, [given])

  async function decline(r: Req) {
    setBusy(r.id)
    const { error } = await createClient().rpc("decline_refund_request", { p_id: r.id, p_note: (notes[r.id] ?? "").trim() })
    setBusy(null)
    if (error) { toast({ title: "Not saved", description: error.message, variant: "error" }); return }
    toast({ title: "Request declined. The buyer was told why.", variant: "success" })
    setDeclining(null); void load()
  }

  async function downloadExcel() {
    const ExcelJS = (await import("exceljs")).default
    const wb = new ExcelJS.Workbook()
    wb.creator = "UniMerch"
    const ws = wb.addWorksheet("Refunds", { views: [{ state: "frozen", ySplit: 4 }] })
    ws.addRow([`${ctx.dashboardName} · Refunds given`]).font = { bold: true, size: 14 }
    ws.addRow([`${given.length} refund${given.length === 1 ? "" : "s"} · total ${peso(totals.all)} · downloaded ${day(new Date().toISOString())}`])
    ws.addRow([])
    const head = ws.addRow(["Date", "Order #", "Buyer", "Amount", "Method", "Reference", "Reason", "Came back", "Back to stock", "Receipt"])
    head.font = { bold: true, color: { argb: "FFFFFFFF" } }
    head.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF7A1F2B" } } })
    ;[14, 12, 28, 12, 14, 18, 32, 13, 13, 40].forEach((w, i) => { ws.getColumn(i + 1).width = w })
    ws.getColumn(4).numFmt = '"₱"#,##0.00'
    for (const g of given) {
      ws.addRow([day(g.created_at), code(g.order_id), lookUp(buyers, g.order_id)?.name ?? "", g.amount, METHOD[g.method] ?? g.method,
        g.reference ?? "", g.reason, g.return_condition ?? "", g.restocked ? "Yes" : "No", g.receipt_url ?? ""])
    }
    const buf = await wb.xlsx.writeBuffer()
    const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `${ctx.dashboardName} - Refunds - ${new Date().toISOString().slice(0, 10)}.xlsx`.replace(/[/:*?"<>|]/g, "-")
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Refunds" description="Buyers' refund requests and every refund your shop has given. Refunds come out of your sales." />

      {missing ? (
        <p className="mt-6 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Run scripts/81_refunds_deals.sql in Supabase to turn on refunds.</p>
      ) : (
        <>
          <dl className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
            {[
              ["Waiting for you", String(counts.pending), counts.pending > 0],
              ["Refunded this month", peso(totals.thisMonth), false],
              ["Refunded all time", peso(totals.all), false],
            ].map(([label, value, hot]) => (
              <div key={label as string} className={cn("rounded-xl border bg-card p-3", hot ? "border-amber-300 dark:border-amber-500/40" : "border-border")}>
                <dt className="text-[11px] font-medium text-muted-foreground sm:text-xs">{label}</dt>
                <dd className={cn("mt-0.5 text-lg font-semibold sm:text-xl", hot && "text-amber-700 dark:text-amber-300")}>{value}</dd>
              </div>
            ))}
          </dl>

          <div role="tablist" aria-label="Refund view" className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted/40 p-1">
            {([["requests", `Buyer requests (${counts.all})`], ["given", `Refunds given (${given.length})`]] as const).map(([v, label]) => (
              <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}
                className={cn("rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
                  view === v ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{label}</button>
            ))}
          </div>

          {reqs === null ? (
            <div className="flex justify-center py-10"><Loader2 className="size-5 animate-spin text-primary" /></div>
          ) : view === "requests" ? (
            <>
              <div role="tablist" aria-label="Request status" className="mt-3 flex flex-wrap gap-1.5">
                {FILTERS.map(([f, label]) => (
                  <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
                    className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold transition",
                      filter === f ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-muted")}>
                    {label} <span className="opacity-80">({counts[f]})</span>
                  </button>
                ))}
              </div>
              {shown.length === 0 ? (
                <p className="mt-4 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  {filter === "pending" ? "No requests waiting. You're all caught up." : "Nothing here yet."}
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {shown.map((r) => {
                    const st = STATUS[r.status]
                    const qty = (r.items ?? []).reduce((n, i) => n + Number(i.qty), 0)
                    return (
                      <li key={r.id} className="rounded-xl border border-border bg-card p-3 text-sm">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-semibold">Order {code(r.order_id)}</span>
                          <span className="text-muted-foreground">· {lookUp(buyers, r.order_id)?.name ?? "Buyer"}</span>
                          <span className={cn("ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold", st.cls)}>{st.label}</span>
                        </div>
                        <RefundReason r={r} qty={qty} />
                        {r.details && <p className="mt-0.5 text-xs text-muted-foreground">&ldquo;{r.details}&rdquo;</p>}
                        {photos[r.id] && (
                          <a href={photos[r.id]} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary underline underline-offset-2">
                            <ImageIcon className="size-3.5" />View buyer&apos;s photo
                          </a>
                        )}
                        {r.status === "approved" && (
                          <p className="mt-1.5 flex items-center gap-1 text-xs text-emerald-800 dark:text-emerald-300">
                            <Check className="size-3.5" />Refunded{r.refund_id && amountOf.has(r.refund_id) ? ` ${peso(must(amountOf.get(r.refund_id)))}` : ""}{r.decided_at ? ` on ${day(r.decided_at)}` : ""}
                          </p>
                        )}
                        <DeclineNote r={r} />
                        {r.status === "pending" && (
                          declining === r.id ? (
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <Input autoFocus value={notes[r.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))} maxLength={300}
                                placeholder="Tell the buyer why (e.g. item was already used)" aria-label="Note to buyer" className="h-9 min-w-0 flex-1 text-xs" />
                              <Button size="sm" variant="outline" disabled={busy === r.id || (notes[r.id] ?? "").trim().length < 3} onClick={() => { void decline(r) }}
                                className="border-destructive/30 text-destructive hover:bg-destructive/5">Send &amp; decline</Button>
                              <Button size="sm" variant="ghost" onClick={() => setDeclining(null)}>Back</Button>
                            </div>
                          ) : (
                            <div className="mt-2 flex flex-wrap gap-2">
                              <Button size="sm" onClick={() => setRefundFor({ orderId: r.order_id, prefill: { requestId: r.id, reason: REFUND_REASONS[r.reason] ?? r.reason, items: r.items ?? [] } })}
                                className="gap-1 bg-orange-700 text-white hover:bg-orange-800"><RotateCcw className="size-3.5" />Refund</Button>
                              <Button size="sm" variant="outline" onClick={() => setDeclining(r.id)}
                                className="gap-1 border-destructive/30 text-destructive hover:bg-destructive/5"><X className="size-3.5" />Decline</Button>
                              <Button size="sm" variant="ghost" aria-expanded={chatFor === r.id} onClick={() => setChatFor(chatFor === r.id ? null : r.id)}
                                className="ml-auto gap-1 text-primary" title="Offer an exchange or ask a question before you decide">
                                <MessageCircle className="size-3.5" />{chatFor === r.id ? "Hide chat" : "Message buyer"}
                              </Button>
                            </div>
                          )
                        )}
                        {chatFor === r.id && (
                          <div className="mt-3 rounded-lg border border-border p-2">
                            <OrderChat orderId={r.order_id} asStore otherParty={lookUp(buyers, r.order_id)?.name ?? "Buyer"} />
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </>
          ) : (
            <>
              <div className="mt-3 flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">Newest first. Includes refunds you gave without a request.</p>
                <Button size="sm" variant="outline" disabled={given.length === 0} onClick={() => { void downloadExcel() }} className="gap-1.5"><FileSpreadsheet className="size-4" />Excel</Button>
              </div>
              {given.length === 0 ? (
                <p className="mt-3 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No refunds given yet.</p>
              ) : (
                <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-card">
                  {given.map((g) => (
                    <li key={g.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 p-3 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">Order {code(g.order_id)} <span className="font-normal text-muted-foreground">· {lookUp(buyers, g.order_id)?.name ?? "Buyer"}</span></p>
                        <p className="text-xs text-muted-foreground">
                          {day(g.created_at)} · {METHOD[g.method] ?? g.method}{g.reference ? ` · Ref ${g.reference}` : ""} · {g.reason}{g.return_condition ? ` · ${CONDITION[g.return_condition]}` : ""}{g.restocked ? " · back to stock" : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {g.receipt_url && (
                          <a href={g.receipt_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-primary underline underline-offset-2">
                            <Receipt className="size-3.5" />Receipt
                          </a>
                        )}
                        <span className="font-semibold text-orange-700 dark:text-orange-300">−{peso(g.amount)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}

      {refundFor && (
        <RefundDialog orderId={refundFor.orderId} prefill={refundFor.prefill} open onClose={() => setRefundFor(null)} onDone={() => { void load() }} />
      )}
    </ManagementShell>
  )
}
