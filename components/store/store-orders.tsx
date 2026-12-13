"use client"

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react"
import { createClient } from "@/lib/supabase/client"
import { ManagementShell } from "@/components/management/management-shell"
import { MODULES, type DashboardCtx } from "@/lib/modules"
import Link from "next/link"
import { BuyerIdCheck } from "@/components/store/buyer-id-check"
import { getOrderBuyers, restrictedOrderIds, type OrderBuyer } from "@/app/store-order-actions"
import { ReportBuyerButton } from "@/components/store/report-buyer-button"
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
import { ShoppingCart, Package, Receipt, Check, Loader2, AlertTriangle, BadgeCheck, MessageCircle, Banknote, Search, CalendarClock, RotateCcw, FileSpreadsheet, QrCode, ArrowRight, ChevronDown, X } from "lucide-react"
import { OrderChat } from "@/components/orders/order-chat"
import { PreorderIdReview } from "@/components/store/preorder-id-review"
import { StorePenalties } from "@/components/store/store-penalties"
import { unwrap } from "@/lib/action-result"
import { confirmAction } from "@/components/ui/confirm"
import { toast } from "@/components/ui/toaster"
import { downloadOrdersExcel } from "@/components/store/orders-export"
import { BalancePaymentReview, type PendingBalancePayment } from "@/components/store/balance-payment-review"
import { halfOf } from "@/lib/gcash-match"
import { noop } from "@/lib/noop"
import { lookUp } from "@/lib/look-up"
import { firstFilled } from "@/lib/first-filled"

/** One product line of an order, with the photo and price saved at checkout */
type OrderLine = { name: string; variant: string | null; quantity: number; unitPrice: number; image: string | null }

/** "Seal / Maroon / L" → Design, Color, Size shown separately */
function variantFields(variant: string | null): [string, string][] {
  const parts = (variant ?? "").split("/").map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0) return []
  if (parts.length === 1) return [[/^(\d*X*[SML]|XXS|\d+X?L|free ?size|\d+)$/i.test(parts[0]) ? "Size" : "Option", parts[0]]]
  if (parts.length === 2) return [["Color", parts[0]], ["Size", parts[1]]]
  return [["Design", parts[0]], ["Color", parts[1]], ["Size", parts.slice(2).join(" / ")]]
}

type Order = {
  id: string; status: string; total: number; payment_method: string
  created_at: string; receipt_url: string | null; reference_number: string | null
  amount_paid: number | null; buyer_id: string
  items: OrderLine[]
  /** GCash check against the store's GCash history (scripts/96) */
  match_status?: "unchecked" | "matched" | "mismatch" | "not_found"; match_note?: string | null; receipt_ref?: string | null; receipt_amount?: number | null; receipt_paid_at?: string | null
  /** Pre-orders (scripts/29): pick-up day the buyer chose and its deadline, I.D. photo and the
   *  shop's I.D. check, and full / half online payment */
  is_preorder?: boolean; pickup_date?: string | null; pickup_deadline?: string | null
  id_status?: string | null; buyer_id_path?: string | null; payment_plan?: string | null
}

const STATUS_COLORS: Record<string, string> = {
  pending:          "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  paid:             "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  partially_paid:   "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
  ready_for_pickup: "bg-primary/10 text-primary",
  completed:        "bg-muted text-muted-foreground",
  cancelled:        "bg-destructive/10 text-destructive",
  refunded:         "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
}
const STATUS_LABELS: Record<string, string> = {
  pending: "Pending", paid: "Payment Received", partially_paid: "Partially Paid",
  ready_for_pickup: "For Pick Up", completed: "Completed", cancelled: "Cancelled", refunded: "Returned / Refunded",
}

const PAYMENT_LABELS: Record<string, string> = { cash: "Walk-in (cash)", gcash: "GCash", bank: "Bank transfer" }

const peso = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`

const balanceOf = (o: Order) => Math.max(0, o.total - (o.amount_paid ?? 0))
/** A pre-order counts as paid (served first) once any payment is recorded */
const preorderPaid = (o: Order) => (o.amount_paid ?? 0) > 0 || o.status === "paid" || o.status === "partially_paid"
const pickupMissed = (o: Order) => o.status === "ready_for_pickup" && !!o.pickup_deadline && new Date(o.pickup_deadline) < new Date()
const shortDay = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
const deadlineDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric" })

const orderDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })

/** Small product photo; a box icon when the item has none */
function ItemThumb({ item, className }: { item: OrderLine; className?: string }) {
  return (
    <div className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted", className)}>
      {item.image
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={item.image} alt={item.name} loading="lazy" className="size-full object-cover" />
        : <Package className="size-1/2 text-muted-foreground/50" />}
    </div>
  )
}

/** Overlapping photos of the first few items, for compact lists */
function ThumbStack({ items }: { items: OrderLine[] }) {
  return (
    <div className="flex shrink-0 -space-x-3">
      {items.slice(0, 3).map((item, i) => <ItemThumb key={i} item={item} className="size-10 ring-2 ring-card" />)}
      {items.length > 3 && (
        <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-xs font-semibold text-muted-foreground ring-2 ring-card">+{items.length - 3}</span>
      )}
    </div>
  )
}

/** What the store should do next with an order, shown above its buttons */
function nextStep(o: Order, needsId: boolean): string | null {
  if (needsId) return "Restricted item: open the buyer's I.D. below and confirm it before anything else."
  if (o.is_preorder) return preorderStep(o)
  const balance = o.total - (o.amount_paid ?? 0)
  switch (o.status) {
    case "pending": return o.payment_method === "cash" ? "Waiting for the buyer to pay at the counter." : "Check the payment receipt, then mark the order paid."
    case "partially_paid": return `Balance of ${peso(balance)} still due.`
    case "paid": return "Paid. Prepare the items, then tap Mark Ready for Pick Up. The buyer is notified."
    case "ready_for_pickup": return o.pickup_date && o.payment_method === "cash" && balance > 0
      ? `Collect ${peso(balance)} when the buyer comes, then tap Picked Up · Complete.` : "Hand the items over when the buyer comes (scan their QR on Pick-ups), then tap Picked Up · Complete."
  }
  return null
}

/** Pre-orders: I.D. → payment → ready → buyer's pick-up day → completed */
function preorderStep(o: Order): string | null {
  const balance = balanceOf(o)
  switch (o.status) {
    case "pending":
      if (o.id_status === "rejected") return "I.D. needs fixing: waiting for the buyer to send a new one."
      if (o.id_status !== "approved") return "Check the buyer's I.D. first."
      return o.payment_method === "cash"
        ? "Walk-in: record the payment when the buyer pays at the counter (half or full) to put them on the waitlist."
        : `Check the receipt (${o.payment_plan === "half" ? `half: ${peso(halfOf(o.total))}` : `full: ${peso(o.total)}`}), then record the payment.`
    case "partially_paid": return `Half paid (${peso(balance)} still due), waiting for stock. When the size arrives, tap Mark Ready for Pick Up, or use Pre-order stock arrived for many orders at once.`
    case "paid": return "Paid in full, waiting for stock. When the size arrives, tap Mark Ready for Pick Up, or use Pre-order stock arrived for many orders at once."
    case "ready_for_pickup":
      if (pickupMissed(o)) return "The buyer missed their pick-up day. Tap More to give a new pick-up day or to refund."
      if (!o.pickup_date) return `Ready. Waiting for the buyer to choose a pick-up day${o.pickup_deadline ? ` (by ${deadlineDay(o.pickup_deadline)})` : ""}. Nothing to do yet.`
      return balance > 0
        ? `Picks up on ${shortDay(o.pickup_date)}. Collect the ${peso(balance)} balance with Receive Payment, then hand the items over.`
        : `Picks up on ${shortDay(o.pickup_date)}. Scan their QR on Pick-ups or hand the items over here, then tap Picked Up · Complete.`
  }
  return null
}

/**
 * Small tools on an order card (receipt, refund, new pick-up day, cancel): quiet text buttons on the
 * left of the action row, so the main step on the right stands out. Hover/long-press shows what each does.
 */
const TOOL_TONES = {
  plain: "text-muted-foreground hover:bg-muted hover:text-foreground",
  refund: "text-orange-700 hover:bg-orange-50 hover:text-orange-800 dark:text-orange-300 dark:hover:bg-orange-500/10",
  day: "text-blue-700 hover:bg-blue-50 hover:text-blue-800 dark:text-blue-300 dark:hover:bg-blue-500/10",
  cancel: "text-destructive hover:bg-destructive/5",
}
function ToolButton({ children, onClick, disabled, tone = "plain", hint }: {
  children: ReactNode; onClick: () => void; disabled?: boolean; tone?: keyof typeof TOOL_TONES; hint: string
}) {
  return (
    <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={onClick} title={hint}
      className={cn("h-8 gap-1 px-2.5 text-xs font-semibold", TOOL_TONES[tone])}>{children}</Button>
  )
}

const SectionLabel = ({ children }: { children: ReactNode }) =>
  <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{children}</p>

/**
 * Walk-in counter, like a cash register: the buyer comes to the counter with their order number,
 * pays in cash, and the cashier records it — handing the items over right away, or preparing them.
 */
function CounterPayment({ order, busy, blocked, onPaid }: {
  order: Order
  busy: boolean
  blocked: boolean
  onPaid: (status: "completed" | "paid" | "partially_paid", amountPaid: number) => void
}) {
  const [open, setOpen] = useState(false)
  const [cash, setCash] = useState("")
  const received = Number.parseFloat(cash)
  const due = order.total - (order.amount_paid ?? 0)
  const valid = Number.isFinite(received) && received > 0
  const change = valid ? received - due : 0
  const paidTotal = (order.amount_paid ?? 0) + Math.min(valid ? received : 0, due)

  if (!open) {
    return (
      <Button size="sm" disabled={busy || blocked} onClick={() => setOpen(true)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
        <Banknote className="size-3.5" />Receive Payment
      </Button>
    )
  }
  return (
    <div className="w-full rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-500/20 dark:bg-emerald-500/5">
      <div className="grid grid-cols-3 gap-3 text-sm">
        <div>
          <p className="text-[11px] text-muted-foreground">Amount due</p>
          <p className="font-serif text-lg font-bold text-foreground">{peso(due)}</p>
        </div>
        <label className="block">
          <span className="text-[11px] text-muted-foreground">Cash received</span>
          <Input type="number" inputMode="decimal" min="0" step="0.01" autoFocus value={cash} onChange={(e) => setCash(e.target.value)}
            placeholder={String(due)} className="mt-0.5 h-8 text-sm font-semibold" />
        </label>
        <div>
          <p className="text-[11px] text-muted-foreground">{valid && change < 0 ? "Short by" : "Change"}</p>
          <p className={cn("font-serif text-lg font-bold", valid && change < 0 ? "text-destructive" : "text-emerald-700 dark:text-emerald-400")}>
            {valid ? peso(Math.abs(change)) : "—"}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {valid && change >= 0 ? (
          <>
            <Button size="sm" disabled={busy} onClick={() => onPaid("completed", order.total)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
              {busy ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Paid &amp; Release Items
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onPaid("paid", order.total)} className="gap-1">
              <Package className="size-3" />Paid — Prepare Items
            </Button>
          </>
        ) : valid ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onPaid("partially_paid", paidTotal)} className="gap-1 border-blue-300 dark:border-blue-500/30 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15">
            Record Partial Payment ({peso(paidTotal)} of {peso(order.total)})
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">Enter the cash the buyer handed over.</p>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setOpen(false); setCash("") }} className="ml-auto text-xs">Close</Button>
      </div>
    </div>
  )
}

/**
 * Pre-order payments: cash handed over at the counter, or an online transfer checked against the
 * receipt. Full → Payment Received (or, once ready, fully paid / released); less → Partially Paid.
 */
function RecordPayment({ order, busy, blocked, onRecord }: {
  order: Order
  busy: boolean
  blocked: boolean
  onRecord: (status: "completed" | "paid" | "partially_paid" | "ready_for_pickup", amountPaid: number) => void
}) {
  const online = order.payment_method !== "cash"
  const ready = order.status === "ready_for_pickup"
  const due = balanceOf(order)
  // An online "half now" pre-order: the receipt should show half the total
  const suggested = online && order.status === "pending" && order.payment_plan === "half" ? halfOf(order.total) : due
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState("")
  const received = amount === "" ? suggested : Number.parseFloat(amount)
  const valid = Number.isFinite(received) && received > 0
  const full = valid && received >= due
  const paidTotal = Math.min(order.total, (order.amount_paid ?? 0) + (valid ? received : 0))

  if (!open) {
    return (
      <Button size="sm" disabled={busy || blocked} onClick={() => setOpen(true)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
        <Banknote className="size-3.5" />{online ? "Record Payment" : "Receive Payment"}
      </Button>
    )
  }
  return (
    <div className="w-full rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-500/20 dark:bg-emerald-500/5">
      <div className="grid grid-cols-3 gap-3 text-sm">
        <div>
          <p className="text-[11px] text-muted-foreground">Balance</p>
          <p className="font-serif text-lg font-bold text-foreground">{peso(due)}</p>
        </div>
        <label className="block">
          <span className="text-[11px] text-muted-foreground">{online ? "Amount on receipt" : "Cash received"}</span>
          <Input type="number" inputMode="decimal" min="0" step="0.01" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)}
            placeholder={String(suggested)} className="mt-0.5 h-8 text-sm font-semibold" />
        </label>
        <div>
          <p className="text-[11px] text-muted-foreground">{full ? (online ? "Fully paid" : "Change") : "Balance after"}</p>
          <p className={cn("font-serif text-lg font-bold", full ? "text-emerald-700 dark:text-emerald-400" : "text-blue-600 dark:text-blue-400")}>
            {!valid ? "—" : full ? (online ? "✓" : peso(received - due)) : peso(order.total - paidTotal)}
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {!valid ? (
          <p className="text-xs text-muted-foreground">Enter the amount {online ? "on the receipt" : "the buyer handed over"}.</p>
        ) : full && ready ? (
          <>
            <Button size="sm" disabled={busy} onClick={() => onRecord("completed", order.total)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
              {busy ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Fully Paid &amp; Release Items
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onRecord("ready_for_pickup", order.total)} className="gap-1">
              Mark Fully Paid
            </Button>
          </>
        ) : full ? (
          <Button size="sm" disabled={busy} onClick={() => onRecord("paid", order.total)} className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
            {busy ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Payment Received
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onRecord(ready ? "ready_for_pickup" : "partially_paid", paidTotal)} className="gap-1 border-blue-300 dark:border-blue-500/30 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15">
            Partially Paid ({peso(paidTotal)} of {peso(order.total)})
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setOpen(false); setAmount("") }} className="ml-auto text-xs">Close</Button>
      </div>
    </div>
  )
}

const DATE_FILTERS = [
  { label: "Today", days: 0 },
  { label: "This Week", days: 7 },
  { label: "This Month", days: 30 },
  { label: "All time", days: 3650 },
]
/** The steps of an active order, in the order it moves through them */
const STEPS = [["all", "All Active"], ["pending", "Check Payment"], ["partially_paid", "Partial Paid"], ["paid", "To Prepare"], ["ready_for_pickup", "For Pick-up"]] as const
const HISTORY_STATUSES = [["all", "All"], ["completed", "Completed"], ["refunded", "Refunded"], ["cancelled", "Cancelled"]] as const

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
  const [refundFor, setRefundFor] = useState<{ orderId: string; prefill?: RefundPrefill | null } | null>(null)
  const [idChecked, setIdChecked] = useState<Set<string>>(new Set())
  const needsIdCheck = (id: string) => restricted.has(id) && !idChecked.has(id)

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
  const canRefund = (o: Order) => (o.amount_paid ?? 0) - (refunded[o.id] ?? 0) > 0 && o.status === "completed"

  if (!profile) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="size-6 animate-spin text-primary" /></div>

  const activeStatuses = ["pending", "paid", "partially_paid", "ready_for_pickup"]
  const historyStatuses = ["completed", "cancelled", "refunded"]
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
    if (!ofKind(o) || !ofProduct(o)) return false
    if (query && !o.id.toLowerCase().startsWith(query) && !(lookUp(buyers, o.id)?.name ?? "").toLowerCase().includes(query)
      && !o.items.some((l) => l.name.toLowerCase().includes(query))) return false
    if (tab === "active") {
      if (!activeStatuses.includes(o.status)) return false
      if (statusFilter !== "all" && o.status !== statusFilter) return false
      return true
    } else {
      if (!historyStatuses.includes(o.status)) return false
      // "Refunded" also lists completed orders that were partly refunded
      if (historyStatus === "refunded" && o.status !== "refunded" && !((refunded[o.id] ?? 0) > 0)) return false
      if (historyStatus !== "all" && historyStatus !== "refunded" && o.status !== historyStatus) return false
      const diff = (now.getTime() - new Date(o.created_at).getTime()) / 86400000
      return historyDays === 0 ? diff < 1 : diff <= historyDays
    }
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
            {(query || kind !== "all" || productFilter || (tab === "active" ? statusFilter !== "all" : historyDays !== 7 || historyStatus !== "all")) && (
              <Button size="sm" variant="outline" className="mt-3" onClick={() => { setSearch(""); setKind("all"); setProductFilter(""); setStatusFilter("all"); setHistoryDays(7); setHistoryStatus("all") }}>Clear filters</Button>
            )}
          </div>
        ) : (
          <PagedRows variant="plain" sizes pageSize={10} items={filteredOrders.map((o) => {
            const buyer = lookUp(buyers, o.id)
            const balance = balanceOf(o)
            const partlyPaid = (o.amount_paid ?? 0) > 0 && balance > 0
            const editRef = tab === "active" && o.payment_method !== "cash"
              && (["pending", "paid", "partially_paid"].includes(o.status) || (!!o.is_preorder && o.status === "ready_for_pickup"))
            const hint = tab === "active" ? nextStep(o, needsIdCheck(o.id)) : null
            const open = expanded.has(o.id) || chatOpen === o.id
            const tone = needsIdCheck(o.id) || pickupMissed(o) ? "warn" : o.status === "ready_for_pickup" ? "go" : "info"
            const pickupLine = o.status === "ready_for_pickup"
              ? pickupMissed(o) ? `Missed pick-up day${o.pickup_date ? ` (${shortDay(o.pickup_date)})` : ""}`
                : o.pickup_date ? `Picks up ${shortDay(o.pickup_date)}` : "No pick-up day yet"
              : null
            return (
            <div key={o.id} id={`order-${o.id}`} className="overflow-hidden rounded-2xl border border-primary/10 bg-card shadow-sm">
              {/* 1 · Summary: tap to show or hide the details */}
              <button type="button" onClick={() => toggleOpen(o.id)} aria-expanded={open} aria-controls={`order-details-${o.id}`}
                className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-muted/30">
                <ThumbStack items={o.items} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-sm font-semibold text-foreground">#{o.id.slice(0, 8)}</span>
                    <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", STATUS_COLORS[o.status] ?? STATUS_COLORS.pending)}>
                      {STATUS_LABELS[o.status] ?? o.status}
                    </span>
                    {o.is_preorder && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">Pre-order</span>
                    )}
                    {queue.has(o.id) && (
                      <span title={preorderPaid(o) ? "Paid: served first" : "Unpaid: served after paid pre-orders"}
                        className="rounded-full border border-primary/20 px-2 py-0.5 text-[10px] font-bold text-primary">Queue #{queue.get(o.id)}</span>
                    )}
                    {held[o.id] > 0 && (
                      <span title="Only part arrived: waiting for the buyer to take these now or wait for all" className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-800 dark:bg-sky-500/15 dark:text-sky-300">Partial offer · {held[o.id]} held</span>
                    )}
                    {refunded[o.id] > 0 && o.status !== "refunded" && (
                      <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-800 dark:bg-orange-500/15 dark:text-orange-300">Refunded {peso(refunded[o.id])}</span>
                    )}
                    {/* Pre-order I.D. check, visible without opening the details */}
                    {o.is_preorder && o.id_status === "approved" && (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">I.D. approved</span>
                    )}
                    {o.is_preorder && o.id_status === "pending" && (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground">I.D. not checked</span>
                    )}
                    {o.is_preorder && o.id_status === "rejected" && (
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-800 dark:bg-sky-500/15 dark:text-sky-300">I.D. needs fixing</span>
                    )}
                  </span>
                  <span className="mt-1 flex items-center gap-1 text-sm font-medium text-foreground">
                    <span className="truncate">{buyer ? firstFilled(buyer.name, "No name") : buyersState === "loading" ? "Loading buyer…" : o.payment_method === "cash" ? "Walk-in buyer" : "Buyer"}</span>
                    {buyer?.verified && <BadgeCheck className="size-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-label="Verified" />}
                    {buyer && buyer.accountStatus !== "active" && (
                      <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold capitalize text-destructive">{buyer.accountStatus}</span>
                    )}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {o.items.map((l) => `${l.name}${l.variant ? ` (${l.variant})` : ""} ×${l.quantity}`).join(", ")}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    {orderDate(o.created_at)} · {PAYMENT_LABELS[o.payment_method] ?? o.payment_method}
                    {pickupLine && <> · <span className={cn("font-semibold", pickupMissed(o) ? "text-destructive" : o.pickup_date ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-300")}>{pickupLine}</span></>}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className="font-serif text-lg font-bold leading-tight text-gold">{peso(o.total)}</span>
                  {partlyPaid && !["cancelled", "refunded"].includes(o.status) && (
                    <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400">{peso(balance)} left</span>
                  )}
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-primary">
                    {open ? "Hide" : "Details"}<ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} aria-hidden />
                  </span>
                </span>
              </button>

              {/* 2 · What to do now, in one line */}
              {hint && (
                <p className={cn("flex items-start gap-2 border-t px-4 py-2 text-xs font-medium",
                  tone === "warn" ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200"
                    : tone === "go" ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-200"
                    : "border-border bg-muted/40 text-foreground")}>
                  <ArrowRight className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span><span className="font-bold">Next step:</span> {hint}</span>
                </p>
              )}

              {/* Restricted items: the I.D. check has to be done first, so it is never hidden */}
              {restricted.has(o.id) && tab === "active" && !idChecked.has(o.id) && (
                <div className="border-t border-border px-4 py-2.5">
                  <BuyerIdCheck orderId={o.id} module={ctx.module} checked={idChecked.has(o.id)}
                    onChecked={() => setIdChecked((prev) => new Set(prev).add(o.id))} />
                </div>
              )}

              {lookUp(balancePays, o.id) && <BalancePaymentReview payment={balancePays[o.id]} onDone={() => { void load() }} />}

              {/* 3 · Details: items, buyer, payment, receipt */}
              {open && (
                <div id={`order-details-${o.id}`} className="border-t border-border">
                  <ul className="divide-y divide-border px-4">
                    {o.items.map((l, i) => (
                      <li key={i} className="flex items-center gap-3 py-2.5">
                        <ItemThumb item={l} className="size-12" />
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-2 text-sm font-medium leading-snug text-foreground">{l.name}</p>
                          <dl className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
                            {[...variantFields(l.variant), ["Qty", String(l.quantity)], ["Price", peso(l.unitPrice)]].map(([k, v]) => (
                              <div key={k}>
                                <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{k}</dt>
                                <dd className="text-xs font-semibold text-foreground">{v}</dd>
                              </div>
                            ))}
                          </dl>
                        </div>
                        <p className="shrink-0 text-sm font-semibold tabular-nums">{peso(l.unitPrice * l.quantity)}</p>
                      </li>
                    ))}
                  </ul>

                  <div className="grid gap-4 border-t border-border px-4 py-3 sm:grid-cols-2">
                    <div className="min-w-0">
                      <SectionLabel>Buyer</SectionLabel>
                      {buyer ? (
                        <>
                          <p className="text-xs text-muted-foreground">{firstFilled(buyer.contact, "No contact number")}</p>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <button onClick={() => setChatOpen(chatOpen === o.id ? null : o.id)} aria-expanded={chatOpen === o.id}
                              className="inline-flex items-center gap-1 rounded-lg border border-primary/30 px-2.5 py-1 text-xs font-semibold text-primary hover:bg-primary/5">
                              <MessageCircle className="size-3" />{chatOpen === o.id ? "Hide chat" : "Chat"}
                            </button>
                            <ReportBuyerButton orderId={o.id} module={ctx.module} buyerName={buyer.name} />
                            {!restricted.has(o.id) && <BuyerIdCheck orderId={o.id} module={ctx.module} label="View buyer's I.D." />}
                          </div>
                        </>
                      ) : buyersState === "failed" ? (
                        <p className="text-xs text-muted-foreground">Buyer details couldn&apos;t load. <button type="button" onClick={() => { void load() }} className="font-semibold text-primary hover:underline">Try again</button></p>
                      ) : buyersState === "loading" ? (
                        <p className="text-xs text-muted-foreground">Loading buyer…</p>
                      ) : (
                        // Loaded, but nothing for this order (a walk-in, or an order that came in after the list loaded)
                        <p className="text-xs text-muted-foreground">No buyer details. <button type="button" onClick={() => { void load() }} className="font-semibold text-primary hover:underline">Refresh</button></p>
                      )}
                    </div>

                    <div className="min-w-0">
                      <SectionLabel>Payment</SectionLabel>
                      <p className="text-sm font-medium text-foreground">
                        {PAYMENT_LABELS[o.payment_method] ?? o.payment_method}
                        {o.payment_plan === "half" && <span className="font-normal text-muted-foreground"> · half now</span>}
                      </p>
                      {o.amount_paid != null && partlyPaid && (
                        <p className="text-xs text-blue-600 dark:text-blue-400">Paid {peso(o.amount_paid)} of {peso(o.total)}</p>
                      )}
                      {!editRef && o.reference_number && <p className="text-xs text-muted-foreground">Ref # {o.reference_number}</p>}
                      {editRef && (
                        <div className="mt-1.5 flex items-center gap-2">
                          <Input placeholder="Reference # from receipt" defaultValue={o.reference_number ?? ""} className="h-8 flex-1 text-xs"
                            aria-label="Reference number" onChange={(e) => setRefNums((r) => ({ ...r, [o.id]: e.target.value }))} />
                          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={updating === o.id}
                            onClick={() => { void setStatus(o.id, o.status, lookUp(refNums, o.id) ?? o.reference_number ?? "") }}>
                            Save
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* GCash check (scripts/96): matched with the store's GCash history, or why it wasn't */}
              {/* "Check it yourself" only while it is still unpaid; once the store marked it, the store has decided */}
              {o.payment_method === "gcash" && (o.match_status === "matched" || ((o.match_status === "mismatch" || o.match_status === "not_found") && o.status === "pending")) && (
                <div className={cn("flex items-start gap-2 border-t px-4 py-2 text-xs",
                  o.match_status === "matched" ? "border-emerald-200 bg-emerald-50/60 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                    : "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200")}>
                  {o.match_status === "matched" ? <BadgeCheck className="mt-px size-4 shrink-0" /> : <AlertTriangle className="mt-px size-4 shrink-0" />}
                  <span>{o.match_status === "matched"
                    ? <><span className="font-semibold">Matched with your GCash history</span>{o.receipt_ref ? ` (Ref ${o.receipt_ref})` : ""}</>
                    : <><span className="font-semibold">Check this GCash payment yourself: </span>{o.match_note}</>}</span>
                </div>
              )}

              {/* No screenshot: the buyer typed the Reference No. and amount (paid at a store, couldn't save it) */}
              {o.payment_method === "gcash" && !o.receipt_url && o.receipt_ref && o.status === "pending" && o.match_status !== "matched" && (
                <div className="flex items-start gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                  <AlertTriangle className="mt-px size-4 shrink-0" />
                  <span><span className="font-semibold">No screenshot — the buyer typed: </span>
                    Ref No. <span className="font-mono">{o.receipt_ref}</span>{o.receipt_amount != null ? ` · ₱${Number(o.receipt_amount).toLocaleString("en-PH", { minimumFractionDigits: 2 })}` : ""}
                    {o.receipt_paid_at ? ` · ${new Date(o.receipt_paid_at).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : ""}.
                    {" "}Find it in your GCash history before marking it paid.</span>
                </div>
              )}

              {receiptOpen === o.id && o.receipt_url && (
                <div className="border-t border-border px-4 py-3">
                  <div className="max-h-64 overflow-hidden rounded-xl border border-border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={o.receipt_url} alt="Receipt" className="max-h-64 w-full object-contain" />
                  </div>
                </div>
              )}

              {chatOpen === o.id && (
                <div className="border-t border-border px-4 py-3">
                  <OrderChat orderId={o.id} asStore otherParty={firstFilled(buyer?.name, "Buyer")} />
                </div>
              )}

              {/* 4 · One row: small tools on the left, the main step on the right (on top on phones) */}
              {tab === "active" && activeStatuses.includes(o.status) && (
                <div className="flex flex-wrap items-center gap-x-1 gap-y-2 border-t border-border px-4 py-3">
                  <div className="order-first flex w-full flex-wrap items-center gap-2 sm:order-last sm:ml-auto sm:w-auto sm:justify-end">
                    {o.is_preorder ? (
                      <>
                        {o.status === "pending" && o.id_status !== "approved" && (
                          <PreorderIdReview orderId={o.id} idPath={o.buyer_id_path ?? null} idStatus={o.id_status} onDone={() => { void load() }} />
                        )}
                        {(o.status !== "pending" || o.id_status === "approved") && balance > 0 && (
                          <RecordPayment key={`${o.status}-${o.amount_paid}`} order={o} busy={updating === o.id} blocked={needsIdCheck(o.id)}
                            onRecord={(status, amountPaid) => { void setStatus(o.id, status, undefined, amountPaid) }} />
                        )}
                        {/* Only paid pre-orders (half or full) are on the waitlist and can be marked ready */}
                        {(o.status === "paid" || o.status === "partially_paid") && (
                          <Button size="sm" disabled={updating === o.id || needsIdCheck(o.id)} onClick={() => { void setStatus(o.id, "ready_for_pickup") }}
                            className="gap-1 bg-primary text-primary-foreground hover:bg-primary/90">
                            {updating === o.id ? <Loader2 className="size-3 animate-spin" /> : <Package className="size-3" />}Mark Ready for Pick Up
                          </Button>
                        )}
                        {o.status === "ready_for_pickup" && balance <= 0 && (
                          <Button size="sm" disabled={updating === o.id || needsIdCheck(o.id) || !!shortages[o.id]} onClick={() => { void setStatus(o.id, "completed") }}
                            className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
                            {updating === o.id ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Picked Up · Complete
                          </Button>
                        )}
                        {o.status === "ready_for_pickup" && shortages[o.id] && (
                          <p role="status" className="flex basis-full items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="size-3.5 shrink-0" />{shortages[o.id]}{" "}
                            <Link href={`${MODULES[ctx.module].basePath}/inventory`} className="font-semibold underline">Add stock</Link>
                          </p>
                        )}
                      </>
                    ) : (
                      <>
                        {/* Walk-in: paid in cash at the counter, like a register */}
                        {o.payment_method === "cash" && (o.status === "pending" || o.status === "partially_paid") && (
                          <CounterPayment order={o} busy={updating === o.id} blocked={needsIdCheck(o.id)}
                            onPaid={(status, amountPaid) => { void setStatus(o.id, status, undefined, amountPaid) }} />
                        )}
                        {o.status === "pending" && o.payment_method !== "cash" && (
                          <>
                            <Button size="sm" disabled={updating === o.id || needsIdCheck(o.id)} onClick={() => { void setStatus(o.id, "paid") }}
                              className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
                              {updating === o.id ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Payment Received
                            </Button>
                            <Button size="sm" variant="outline" disabled={updating === o.id || needsIdCheck(o.id)} onClick={() => { void setStatus(o.id, "partially_paid") }}
                              className="gap-1 border-blue-300 dark:border-blue-500/30 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15">
                              Partially Paid
                            </Button>
                          </>
                        )}
                        {(o.status === "paid" || (o.status === "partially_paid" && o.payment_method !== "cash")) && (
                          <Button size="sm" disabled={updating === o.id || needsIdCheck(o.id)} onClick={() => { void setStatus(o.id, "ready_for_pickup") }}
                            className="gap-1 bg-primary text-primary-foreground hover:bg-primary/90">
                            {updating === o.id ? <Loader2 className="size-3 animate-spin" /> : <Package className="size-3" />}Mark Ready for Pick Up
                          </Button>
                        )}
                        {o.status === "ready_for_pickup" && (
                          <Button size="sm" disabled={updating === o.id || needsIdCheck(o.id)} onClick={() => { void setStatus(o.id, "completed") }}
                            className="gap-1 bg-emerald-700 text-white hover:bg-emerald-800">
                            {updating === o.id ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}Picked Up · Complete
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                  {restricted.has(o.id) && idChecked.has(o.id) && (
                    <BuyerIdCheck orderId={o.id} module={ctx.module} checked onChecked={() => setIdChecked((prev) => new Set(prev).add(o.id))} />
                  )}
                  {o.receipt_url && (
                    <ToolButton hint="See the payment receipt the buyer uploaded" onClick={() => setReceiptOpen(receiptOpen === o.id ? null : o.id)}>
                      <Receipt className="size-3.5" />{receiptOpen === o.id ? "Hide receipt" : "Receipt"}
                    </ToolButton>
                  )}
                  {canRefund(o) && (
                    <ToolButton tone="refund" hint="Give the buyer's money back, all or part" disabled={updating === o.id} onClick={() => refund(o)}>
                      <RotateCcw className="size-3.5" />Refund
                    </ToolButton>
                  )}
                  {!!o.is_preorder && o.status === "ready_for_pickup" && (!!o.pickup_date || pickupMissed(o)) && (
                    <ToolButton tone="day" hint="Let the buyer choose a new pick-up day" disabled={updating === o.id} onClick={() => { void updateOrder(o.id, { pickup_date: null, pickup_deadline: null }) }}>
                      <CalendarClock className="size-3.5" />New pick-up day
                    </ToolButton>
                  )}
                  <ToolButton tone="cancel" hint="Cancel: the buyer is notified and the items go back to stock" disabled={updating === o.id}
                    onClick={() => { void (async () => { if (await confirmAction({ title: `Cancel order #${o.id.slice(0, 8)}?`, message: (o.amount_paid ?? 0) > 0 ? `The buyer is notified and the items go back to stock. They paid ₱${Number(o.amount_paid).toLocaleString()}: hand it back to them. This can't be undone.` : "The buyer is notified and the items go back to stock. This can't be undone.", confirmLabel: "Cancel order", cancelLabel: "Keep order" })) void setStatus(o.id, "cancelled") })() }}>
                    <X className="size-3.5" />Cancel order
                  </ToolButton>
                </div>
              )}
              {tab === "history" && o.status === "completed" && canRefund(o) && (
                <div className="flex justify-end border-t border-border px-4 py-2.5">
                  <Button size="sm" variant="outline" disabled={updating === o.id} onClick={() => refund(o)}
                    className="gap-1 border-orange-300 text-orange-700 hover:bg-orange-50 dark:text-orange-300">
                    <RotateCcw className="size-3" />Refund
                  </Button>
                </div>
              )}
            </div>
            )
          })} />
        )}
      </div>
    </ManagementShell>
  )
}
