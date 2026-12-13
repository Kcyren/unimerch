"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { createClient } from "@/lib/supabase/client"
import { ManagementShell } from "@/components/management/management-shell"
import { MODULES, type DashboardCtx } from "@/lib/modules"
import Link from "next/link"
import { getOrderBuyers, restrictedOrderIds, type OrderBuyer } from "@/app/store-order-actions"
import { PageHeading } from "@/components/management/dashboard-ui"
import { BusyDays } from "@/components/store/busy-days"
import { BatchRelease } from "@/components/store/batch-release"
import { ProductOrders } from "@/components/store/product-orders"
import { GcashImport } from "@/components/store/gcash-import"
import { RefundDialog, type RefundPrefill } from "@/components/store/refund-dialog"
import { RefundRequestsNotice } from "@/components/store/refund-requests"
import { Button } from "@/components/ui/button"
import { PagedRows } from "@/components/ui/paged-rows"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { ShoppingCart, Loader2, AlertTriangle, Search, FileSpreadsheet, QrCode } from "lucide-react"
import { StorePenalties } from "@/components/store/store-penalties"
import { unwrap } from "@/lib/action-result"
import { confirmAction } from "@/components/ui/confirm"
import { toast } from "@/components/ui/toaster"
import { downloadOrdersExcel } from "@/components/store/orders-export"
import { type PendingBalancePayment } from "@/components/store/balance-payment-review"
import { noop } from "@/lib/noop"
import { lookUp } from "@/lib/look-up"
import { type Order } from "@/components/store/order-steps"
import { OrderCard } from "@/components/store/order-card"
import type { Nullable } from "@/lib/types"
export { OrderCard } from "@/components/store/order-card"

const DATE_FILTERS = [
  { label: "Today", days: 0 },
  { label: "This Week", days: 7 },
  { label: "This Month", days: 30 },
  { label: "All time", days: 3650 },
]
/** The steps of an active order, in the order it moves through them */
const STEPS = [["all", "All Active"], ["pending", "Check Payment"], ["partially_paid", "Partial Paid"], ["paid", "To Prepare"], ["ready_for_pickup", "For Pick-up"]] as const
const HISTORY_STATUSES = [["all", "All"], ["completed", "Completed"], ["refunded", "Refunded"], ["cancelled", "Cancelled"]] as const

function isFiltered({ query, kind, productFilter, tab, statusFilter, historyDays, historyStatus }: { query: string; kind: "all" | "available" | "preorder"; productFilter: string; tab: "active" | "history"; statusFilter: string; historyDays: number; historyStatus: "completed" | "cancelled" | "refunded" | "all" }) {
  return query || kind !== "all" || productFilter || (tab === "active" ? statusFilter !== "all" : historyDays !== 7 || historyStatus !== "all")
}

/** The order lines grouped back into orders */
function groupOrders(data: unknown) {
  type Row = Omit<Order, "items" | "total" | "amount_paid"> & { total: number | string; amount_paid: number | string | null; pickup_date?: string | null; buyer_id_path?: string | null; is_preorder?: boolean }
  const map = new Map<string, Order>()
  for (const item of (data ?? []) as unknown as { product_name: string; product_image_url: string | null; variant: string | null; quantity: number; unit_price: number; orders: Row | Row[] | null }[]) {
    const o = Array.isArray(item.orders) ? item.orders[0] : item.orders
    if (!o) continue
    const cur: Order = map.get(o.id) ?? {
      ...o, total: Number(o.total), amount_paid: o.amount_paid ? Number(o.amount_paid) : null, items: [],
      // Since scripts/74 every ready order gets a pick-up day: only older rows (no is_preorder) go by the day / I.D.
      is_preorder: o.is_preorder ?? (!!o.pickup_date || !!o.buyer_id_path),
    }
    cur.items.push({ name: item.product_name, variant: item.variant, quantity: item.quantity, unitPrice: Number(item.unit_price), image: item.product_image_url })
    map.set(o.id, cur)
  }
  return map
}

/** Whether the search words are in the order number, the buyer's name or an item's name */
function matchesSearch(o: Order, query: string, buyerName: string) {
  return !query || o.id.toLowerCase().startsWith(query) || buyerName.toLowerCase().includes(query)
    || o.items.some((l) => l.name.toLowerCase().includes(query))
}

/** History: "Refunded" also lists completed orders that were partly refunded */
function matchesHistory(o: Order, { status, days, refundedAmount, now }: { status: string; days: number; refundedAmount: number; now: Date }) {
  if (!["completed", "cancelled", "refunded"].includes(o.status)) return false
  const statusFits = status === "all" || o.status === status || (status === "refunded" && refundedAmount > 0)
  if (!statusFits) return false
  const age = (now.getTime() - new Date(o.created_at).getTime()) / 86400000
  return days === 0 ? age < 1 : age <= days
}

export function StoreOrders({ ctx }: { ctx: DashboardCtx }) {
  const [profile, setProfile] = useState<{ role: string; full_name: string | null; email: string } | null>(null)
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<"active" | "history">("active")
  const [statusFilter, setStatusFilter] = useState("all")
  // Available stock and pre-orders are kept apart; one product can be picked
  const [kind, setKind] = useState<"all" | "available" | "preorder">("all")
  const [productFilter, setProductFilter] = useState("")
  const [historyDays, setHistoryDays] = useState(7)
  const [historyStatus, setHistoryStatus] = useState<(typeof HISTORY_STATUSES)[number][0]>("all")
  // Counter search: the buyer reads out their order number (or name)
  const [search, setSearch] = useState("")
  const [updating, setUpdating] = useState<string | null>(null)
  const [refNums, setRefNums] = useState<Record<string, string>>({})
  const [receiptOpen, setReceiptOpen] = useState<string | null>(null)
  // Order whose buyer chat is open; ?chat=<order id> comes from a message notification
  const [chatOpen, setChatOpen] = useState<string | null>(null)
  const chatParamHandled = useRef(false)
  const [, startTransition] = useTransition()
  // Orders with restricted items need the buyer's I.D. checked before they can be confirmed.
  const [restricted, setRestricted] = useState<Set<string>>(new Set())
  const [buyers, setBuyers] = useState<Record<string, OrderBuyer>>({})
  // false while the first lookup runs; "failed" if it couldn't load (instead of "Loading…" forever)
  const [buyersState, setBuyersState] = useState<"loading" | "ready" | "failed">("loading")
  const [exporting, setExporting] = useState(false)
  // Order cards start folded: summary, next step and buttons; "Details" shows the rest
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const toggleOpen = (id: string) => setExpanded((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  // Balance payments buyers sent for part-paid orders (scripts/66), waiting to be checked
  const [balancePays, setBalancePays] = useState<Record<string, PendingBalancePayment>>({})
  /** Ready pre-orders that can't be handed over yet: not enough stock (order id → what to restock) */
  const [shortages, setShortages] = useState<Record<string, string>>({})
  // "Only part arrived" offers waiting for the buyer (scripts/77): pieces held per order
  const [held, setHeld] = useState<Record<string, number>>({})
  // Money refunded per order (scripts/81) and the refund window
  const [refunded, setRefunded] = useState<Record<string, number>>({})
  const [refundFor, setRefundFor] = useState<{ orderId: string; prefill?: Nullable<RefundPrefill> } | null>(null)
  const [idChecked, setIdChecked] = useState<Set<string>>(new Set())

  async function load() {
    const supabase = createClient()
    setProfile({ role: "", full_name: ctx.fullName, email: ctx.email })
    // Overdue pre-orders are discarded (and charged) while the list loads; when any were, the list
    // is fetched again so it shows them cancelled (no-op before scripts/29)
    // Same for orders whose buyer didn't send the documents asked for within 3 days (scripts/70)
    const expiring = Promise.all([
      supabase.rpc("expire_overdue_preorders").then(({ data }) => Number(data) || 0, () => 0),
      supabase.rpc("expire_document_requests").then(({ data }) => Number(data) || 0, () => 0),
      supabase.rpc("expire_preorder_offers").then(({ data }) => Number(data) || 0, () => 0), // scripts/77
    ]).then(([a, b]) => a + b)

    // One request returns up to 1000 lines: newest orders first, so only the oldest history is left
    // out (sorting by the random order id dropped random orders). The pre-order details come in the
    // same request; older databases fall back to fewer columns and no sorting.
    const BASIC = "id, buyer_id, status, total, payment_method, created_at, receipt_url, reference_number, amount_paid"
    const PREORDER = ", pickup_date, pickup_deadline, id_status, buyer_id_path, is_preorder, payment_plan"
    const lines = (columns: string, newestFirst: boolean) => {
      const q = supabase
        .from("order_items")
        .select(`order_id, product_name, product_image_url, variant, quantity, unit_price, orders(${columns})`)
        .eq("seller_id", ctx.storeId ?? "")
      return (newestFirst ? q.order("orders(created_at)", { ascending: false }) : q.order("order_id", { ascending: false })).limit(1000)
    }
    const GCASH = ", match_status, match_note, receipt_ref, receipt_amount, receipt_paid_at" // scripts/96
    const fetchLines = async () => {
      let result = await lines(BASIC + PREORDER + GCASH, true)
      if (result.error) result = await lines(BASIC + PREORDER, true)
      if (result.error) result = await lines(BASIC + PREORDER, false)
      if (result.error) result = await lines(BASIC, false)
      return result
    }
    let { data, error: err } = await fetchLines()
    if (!err && (await expiring) > 0) ({ data, error: err } = await fetchLines())

    if (err) { setError(err.message); setLoading(false); return }

    const map = groupOrders(data)
    // Newest first (order ids are random, so they can't be used for ordering)
    setOrders([...map.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)))
    setLoading(false)
    const partIds = [...map.values()].filter((o) => o.amount_paid != null && o.amount_paid < o.total).map((o) => o.id)
    if (partIds.length) {
      supabase.from("order_payments").select("id, order_id, amount, receipt_url, reference_number, created_at")
        .eq("status", "pending_review").in("order_id", partIds)
        .then(({ data }) => setBalancePays(Object.fromEntries(((data ?? []) as PendingBalancePayment[]).map((p) => [p.order_id, { ...p, amount: Number(p.amount) }]))))
    } else setBalancePays({})
    // Ready pre-orders take their units from stock when handed over: say so before "Mark Completed"
    const readyPre = [...map.values()].filter((o) => o.is_preorder && o.status === "ready_for_pickup").map((o) => o.id)
    if (readyPre.length) {
      type StockLine = { order_id: string; product_name: string; quantity: number; variant_id: string | null; products: { stock: number } | null; product_variants: { stock: number } | null; orders: { stock_taken: boolean | null } | null }
      createClient().from("order_items")
        .select("order_id, product_name, quantity, variant_id, products(stock), product_variants(stock), orders!inner(stock_taken)")
        .eq("seller_id", ctx.storeId ?? "").in("order_id", readyPre)
        .then(({ data, error }) => {
          if (error) return // older database: the database still refuses, with the same message
          const short: Record<string, string> = {}
          for (const l of data as unknown as StockLine[]) {
            if (l.orders?.stock_taken) continue
            const inStock = l.variant_id ? l.product_variants?.stock : l.products?.stock
            if (inStock != null && inStock < l.quantity) short[l.order_id] = `Restock first: ${l.product_name} has ${inStock} in stock, this order needs ${l.quantity}.`
          }
          setShortages(short)
        })
    } else setShortages({})
    // Partly refunded orders (scripts/81): a chip on the card
    const paidIds = [...map.values()].filter((o) => (o.amount_paid ?? 0) > 0).map((o) => o.id).slice(0, 300)
    if (paidIds.length) {
      supabase.from("orders").select("id, refunded_amount").in("id", paidIds).gt("refunded_amount", 0)
        .then(({ data, error: err }) => { if (!err) setRefunded(Object.fromEntries((data as { id: string; refunded_amount: number }[]).map((r) => [r.id, Number(r.refunded_amount)]))) }, noop)
    } else setRefunded({})
    const waitingPre = [...map.values()].filter((o) => o.is_preorder && (o.status === "paid" || o.status === "partially_paid")).map((o) => o.id)
    if (waitingPre.length) {
      supabase.from("preorder_offers").select("order_id, lines").eq("status", "pending").in("order_id", waitingPre.slice(0, 300))
        .then(({ data }) => setHeld(Object.fromEntries(((data ?? []) as { order_id: string; lines: { take: number }[] }[]).map((r) => [r.order_id, r.lines.reduce((n, l) => n + l.take, 0)]))), noop)
    } else setHeld({})
    const chatParam = new URLSearchParams(window.location.search).get("chat")
    const chatOrder = chatParam && !chatParamHandled.current ? map.get(chatParam) : undefined
    if (chatOrder) {
      chatParamHandled.current = true
      setChatOpen(chatOrder.id)
      if (["completed", "cancelled", "refunded"].includes(chatOrder.status)) { setTab("history"); setHistoryDays(3650) }
      setTimeout(() => document.getElementById(`order-${chatOrder.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 100)
    }
    // Buyer names and restricted-item flags fill in once the orders are showing
    const ids = [...map.keys()]
    // Each shows as soon as it arrives: the names don't wait for the restricted-item check
    await Promise.all([
      restrictedOrderIds(ctx.module, ids).then(unwrap).catch(() => [] as string[])
        .then((restrictedIds) => setRestricted(new Set(restrictedIds))),
      getOrderBuyers(ctx.module, ids).then(unwrap).then((b) => { setBuyersState("ready"); return b }).catch(() => { setBuyersState("failed"); return {} })
        // Keep what's already showing if a refresh fails
        .then((buyerInfo) => setBuyers((prev) => ({ ...prev, ...buyerInfo }))),
    ])
  }

  useEffect(() => {
    startTransition(() => {
      void load()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once
  }, [])

  async function updateOrder(orderId: string, update: Record<string, unknown>) {
    setUpdating(orderId)
    // .select: an update the database refuses quietly changes 0 rows instead of returning an error
    const { data: changed, error: err } = await createClient().from("orders").update(update).eq("id", orderId).select("id")
    if (err || !changed.length) {
      toast({ title: "The order wasn't updated", description: err?.message ?? "It may have changed in the meantime. The list was refreshed; please try again.", variant: "error" })
    }
    await load()
    setUpdating(null)
  }

  async function setStatus(orderId: string, status: string, refNum?: string, amountPaid?: number) {
    // Money safety: a GCash payment the GCash check flagged is only marked paid after the store confirms
    const o = orders.find((x) => x.id === orderId)
    if ((status === "paid" || status === "partially_paid") && o?.payment_method === "gcash"
        && (o.match_status === "mismatch" || o.match_status === "not_found")
        && !(await confirmAction(`The GCash check didn't match this payment: ${o.match_note ?? "see the receipt"} Did you check your GCash and receive the right amount?`))) return
    const update: Record<string, unknown> = { status }
    if (refNum !== undefined) update.reference_number = refNum || null
    if (amountPaid !== undefined) update.amount_paid = amountPaid
    return updateOrder(orderId, update)
  }

  // Refund window (scripts/81): full or partial, any paid order; before scripts/81 the old status-only refund
  function refund(o: Order) { setRefundFor({ orderId: o.id }) }
  // Refunds only after pick-up, when store and buyer both check the items (scripts/89)
  const canRefund = (o: Order) => (o.amount_paid ?? 0) - (lookUp(refunded, o.id) ?? 0) > 0 && o.status === "completed"

  if (!profile) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="size-6 animate-spin text-primary" /></div>

  const activeStatuses = ["pending", "paid", "partially_paid", "ready_for_pickup"]
  const now = new Date()

  // Pre-order queue: only paid pre-orders (half or full) are in it, in the order they were placed
  const queue = new Map(
    orders.filter((o) => o.is_preorder && ["paid", "partially_paid", "ready_for_pickup"].includes(o.status))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((o, i) => [o.id, i + 1]),
  )

  const query = search.trim().toLowerCase().replace(/^#/, "")
  const ofKind = (o: Order) => kind === "all" || (kind === "preorder" ? !!o.is_preorder : !o.is_preorder)
  const ofProduct = (o: Order) => !productFilter || o.items.some((l) => l.name === productFilter)
  const filteredOrders = orders.filter((o) => {
    if (!ofKind(o) || !ofProduct(o) || !matchesSearch(o, query, lookUp(buyers, o.id)?.name ?? "")) return false
    if (tab === "history") return matchesHistory(o, { status: historyStatus, days: historyDays, refundedAmount: lookUp(refunded, o.id) ?? 0, now })
    return statusFilter === "all" ? activeStatuses.includes(o.status) : activeStatuses.includes(o.status) && o.status === statusFilter
  })

  // Pre-orders: first come, first served
  if (tab === "active" && kind === "preorder") filteredOrders.sort((a, b) => (queue.get(a.id) ?? 0) - (queue.get(b.id) ?? 0))

  // Counts on the tabs (within the chosen type and product)
  const scoped = orders.filter((o) => ofKind(o) && ofProduct(o))
  const stepCount = (step: string) => scoped.filter((o) => step === "all" ? activeStatuses.includes(o.status) : o.status === step).length
  const kindCount = (k: typeof kind) => orders.filter((o) => activeStatuses.includes(o.status) && (k === "all" || (k === "preorder" ? !!o.is_preorder : !o.is_preorder))).length
  const productNames = [...new Set(orders.filter(ofKind).flatMap((o) => o.items.map((l) => l.name)))].sort((a, b) => a.localeCompare(b))

  return (
    <ManagementShell ctx={ctx}>
      <PageHeading title="Orders" description="Manage incoming orders from your shop." />
      {/* The two daily counter tasks, first on the page */}
      {ctx.storeId && (
        // Phones: a 2×2 grid of small tiles (icon + name); tablets and up: cards with a description
        <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-3 2xl:grid-cols-4">
          <Link href={`${MODULES[ctx.module].basePath}/pickups`}
            className="flex flex-col items-start gap-2 rounded-2xl bg-primary p-3 text-primary-foreground shadow-sm transition hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:flex-row sm:items-center sm:gap-3 sm:p-4">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/15 sm:size-12"><QrCode className="size-5 sm:size-6" aria-hidden /></span>
            <span className="min-w-0">
              <span className="block text-sm font-bold leading-tight sm:text-base">Scan QR &amp; Pick-ups</span>
              <span className="hidden text-xs text-primary-foreground/80 sm:block">Scan the buyer&apos;s QR or search today&apos;s pick-up list</span>
            </span>
          </Link>
          <BatchRelease storeId={ctx.storeId} onDone={() => { void load() }} />
          <ProductOrders storeId={ctx.storeId} onDone={() => { void load() }} />
          <GcashImport storeId={ctx.storeId} onDone={() => { void load() }} />
        </div>
      )}
      {ctx.storeId && <div className="mt-4"><BusyDays storeId={ctx.storeId} card /></div>}

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/15 p-3 text-sm text-amber-700 dark:text-amber-300">
          <AlertTriangle className="size-4 shrink-0" />{error} — Run scripts/1_tables.sql &amp; scripts/3_columns.sql in Supabase.
        </div>
      )}

      {ctx.storeId && <StorePenalties storeId={ctx.storeId} module={ctx.module} />}
      {ctx.storeId && <RefundRequestsNotice storeId={ctx.storeId} href={`${MODULES[ctx.module].basePath}/refunds`} refreshKey={orders} />}
      {refundFor && <RefundDialog orderId={refundFor.orderId} prefill={refundFor.prefill} open onClose={() => setRefundFor(null)} onDone={() => { void load() }} />}

      {/* Type: available stock and pre-orders are kept apart */}
      <div role="group" aria-label="Order type" className="mt-6 flex gap-1 rounded-xl border border-border bg-muted/40 p-1">
        {([["all", "All Orders"], ["available", "Available"], ["preorder", "Pre-Orders"]] as const).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setProductFilter("") }}
            className={cn("flex-1 rounded-lg py-1.5 text-sm font-medium transition-colors", kind === k ? "bg-card shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground")}>
            {l} <span className="text-xs text-muted-foreground">({kindCount(k)})</span>
          </button>
        ))}
      </div>

      {/* Steps: an order moves to the next tab as soon as it's updated */}
      <div role="group" aria-label="Order step" className="-mx-1 mt-2 flex gap-1.5 overflow-x-auto px-1 pb-1 md:flex-wrap md:overflow-visible">
        {STEPS.map(([st, l]) => {
          const on = tab === "active" && statusFilter === st
          const n = stepCount(st)
          return (
            <button key={st} type="button" aria-pressed={on} onClick={() => { setTab("active"); setStatusFilter(st) }}
              className={cn("flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors", on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
              {l}<span className={cn("rounded-full px-1.5 text-[10px]", on ? "bg-white/20" : n ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" : "bg-muted")}>{n}</span>
            </button>
          )
        })}
        <button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}
          className={cn("flex shrink-0 items-center rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors", tab === "history" ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
          Transaction History
        </button>
      </div>

      {/* Counter search, and one product */}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find an order — order #, buyer or item"
          aria-label="Find an order by number, buyer name or item" className="h-9 pl-9" />
      </div>
      <select value={productFilter} onChange={(e) => setProductFilter(e.target.value)} aria-label="Product"
        className="h-9 rounded-md border border-input bg-background px-2 text-sm sm:w-56">
        <option value="">All Products</option>
        {productNames.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
      </div>
      <div className="mt-2 flex justify-end">
        <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={filteredOrders.length === 0 || exporting}
          onClick={() => { void (async () => {
            setExporting(true)
            try {
              const label = STEPS.find(([st]) => st === statusFilter)?.[1] ?? "All Active"
              const view = (kind === "all" ? "" : kind === "preorder" ? "Pre-Orders, " : "Available, ") + (productFilter ? `${productFilter}, ` : "") + (tab === "active"
                ? label
                : `Transaction History (${historyStatus === "all" ? "" : `${historyStatus}, `}${historyDays === 0 ? "today" : historyDays >= 3650 ? "all time" : `last ${historyDays} days`})`)
              await downloadOrdersExcel(filteredOrders, buyers, { store: ctx.dashboardName, view: query ? `${view} matching "${search.trim()}"` : view })
            } finally { setExporting(false) }
          })() }}>
          {exporting ? <Loader2 className="size-3.5 animate-spin" /> : <FileSpreadsheet className="size-3.5" />}Download this list ({filteredOrders.length})
        </Button>
      </div>

      {/* History: what happened, and when */}
      {tab === "history" && (
        <div role="group" aria-label="Order result" className="mt-3 flex flex-wrap gap-2">
          {HISTORY_STATUSES.map(([s, l]) => (
            <button key={s} onClick={() => setHistoryStatus(s)} aria-pressed={historyStatus === s}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium transition-colors", historyStatus === s ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
              {l}
            </button>
          ))}
        </div>
      )}
      {tab === "history" && (
        <div role="group" aria-label="Date range" className="mt-2 flex flex-wrap gap-2">
          {DATE_FILTERS.map(({ label, days }) => (
            <button key={days} onClick={() => setHistoryDays(days)}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium transition-colors", historyDays === days ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Order list */}
      <div className="mt-4 max-w-3xl space-y-3">
        {loading ? (
          <div className="space-y-3">{[1, 2, 3].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-muted" />)}</div>
        ) : filteredOrders.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center">
            <ShoppingCart className="mx-auto size-8 text-muted-foreground/40" />
            <p className="mt-3 text-sm text-muted-foreground">No orders to show.</p>
            {(isFiltered({ query, kind, productFilter, tab, statusFilter, historyDays, historyStatus })) && (
              <Button size="sm" variant="outline" className="mt-3" onClick={() => { setSearch(""); setKind("all"); setProductFilter(""); setStatusFilter("all"); setHistoryDays(7); setHistoryStatus("all") }}>Clear filters</Button>
            )}
          </div>
        ) : (
          <PagedRows variant="plain" sizes pageSize={10} items={filteredOrders.map((o) => (
            <OrderCard key={o.id} o={o} module={ctx.module}
              state={{
                buyer: lookUp(buyers, o.id), buyersState, queuePlace: queue.get(o.id), heldPieces: lookUp(held, o.id) ?? 0, refundedAmount: lookUp(refunded, o.id) ?? 0,
                restricted: restricted.has(o.id), idChecked: idChecked.has(o.id), shortage: lookUp(shortages, o.id), balancePayment: lookUp(balancePays, o.id), typedReference: lookUp(refNums, o.id),
                history: tab === "history", busy: updating === o.id, open: expanded.has(o.id) || chatOpen === o.id, chatOpen: chatOpen === o.id, receiptOpen: receiptOpen === o.id, refundable: canRefund(o),
              }}
              actions={{
                toggle: () => toggleOpen(o.id),
                toggleChat: () => setChatOpen(chatOpen === o.id ? null : o.id),
                toggleReceipt: () => setReceiptOpen(receiptOpen === o.id ? null : o.id),
                reload: () => { void load() },
                markIdChecked: () => setIdChecked((prev) => new Set(prev).add(o.id)),
                typeReference: (value) => setRefNums((r) => ({ ...r, [o.id]: value })),
                setStatus: (status, reference, amountPaid) => { void setStatus(o.id, status, reference, amountPaid) },
                refund: () => refund(o),
                newPickupDay: () => { void updateOrder(o.id, { pickup_date: null, pickup_deadline: null }) },
              }} />
          ))} />
        )}
      </div>
    </ManagementShell>
  )
}
