import Image from "@/components/ui/smart-image"
import Link from "next/link"
import { redirect } from "next/navigation"
import { ChevronRight, MapPin, Package, QrCode, Star } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { getCurrentUser } from "@/lib/auth"
import { getBuyerOrders } from "@/lib/orders"
import { OrderStatusBadge } from "@/components/orders/order-parts"
import { ReorderButton } from "@/components/orders/reorder-button"
import { formatOrderTime, peso } from "@/lib/order-status"
import { cn } from "@/lib/utils"
import { PagedRows } from "@/components/ui/paged-rows"
import { noop } from "@/lib/noop"
import { must } from "@/lib/must"
import type { BuyerOrderItem, BuyerOrder } from "@/lib/orders"
import type { Fn, Optional } from "@/lib/types"

type Row = { status: string; pickupDate: string | null; isPreorder: boolean }
/** One tab per step, in the order an order moves through them; an order moves on as soon as it's updated */
const TABS: { id: string; label: string; match: Fn<[o: Row], boolean>; empty: string; past?: boolean }[] = [
  { id: "to-pay", label: "To Pay", match: (o) => o.status === "pending" || o.status === "partially_paid", empty: "Nothing to pay." },
  { id: "paid", label: "Paid", match: (o) => o.status === "paid", empty: "No paid orders being prepared." },
  { id: "choose-day", label: "Choose Pick-up Day", match: (o) => o.status === "ready_for_pickup" && !o.pickupDate, empty: "No ready orders without a pick-up day." },
  { id: "pickup", label: "For Pick-up", match: (o) => o.status === "ready_for_pickup" && !!o.pickupDate, empty: "No orders waiting for pick-up." },
  { id: "completed", label: "Completed", match: (o) => o.status === "completed", empty: "No completed purchases yet.", past: true },
  { id: "refunded", label: "Return & Refund", match: (o) => o.status === "refunded", empty: "No returned or refunded orders.", past: true },
  { id: "cancelled", label: "Cancelled", match: (o) => o.status === "cancelled", empty: "No cancelled orders.", past: true },
]
/** Inside "To Pay": nothing paid yet, or the 50% down payment made and the balance still due */
const averageOf = (ratings: number[]) => ratings.reduce((a, b) => a + b, 0) / ratings.length
const PAY = [
  ["all", "All", (o: Row) => o.status === "pending" || o.status === "partially_paid", "Nothing to pay."],
  ["full", "Pay in full", (o: Row) => o.status === "pending", "No orders waiting for payment or a payment check."],
  ["partial", "Partial paid", (o: Row) => o.status === "partially_paid", "No part-paid orders."],
] as const

function OrderSummaryRow({ first, order, count }: { first: Optional<BuyerOrderItem>; order: BuyerOrder; count: number }) {
  return (
    <div className="mt-3 flex items-center gap-3">
      <div className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-muted">
        {first?.image ? <Image src={first.image} alt="" fill className="object-cover" sizes="56px" /> : <Package className="m-auto mt-4 size-6 text-muted-foreground/40" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{first?.name}{order.items.length > 1 ? ` + ${order.items.length - 1} more` : ""}</p>
        <p className="text-xs text-muted-foreground">{count} item{count === 1 ? "" : "s"} · {formatOrderTime(order.createdAt)}</p>
        {order.pickupLocation && (
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground"><MapPin className="size-3 shrink-0" />{order.pickupLocation}</p>
        )}
      </div>
      <div className="text-right">
        <p className="font-bold text-gold">{peso(order.total)}</p>
        {order.amountPaid != null && order.amountPaid > 0 && order.amountPaid < order.total && !["cancelled", "refunded", "completed"].includes(order.status) && (
          <p className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">{peso(order.total - order.amountPaid)} left · Pay now</p>
        )}
        <ChevronRight className="ml-auto size-4 text-muted-foreground/50" />
      </div>
    </div>
  )
}

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ tab?: string; pay?: string }> }) {
  const { tab: rawTab, pay: rawPay } = await searchParams
  // Old links: "partial" was its own tab (now To Pay → Partial paid); "active" was All Active
  const tabParam = rawTab === "partial" ? "to-pay" : rawTab
  const payParam = rawTab === "partial" ? "partial" : rawPay
  const supabase = await createClient()
  const user = await getCurrentUser()
  if (!user) redirect("/auth/login")
  await Promise.all([
    supabase.rpc("notify_pickup_reminders").then(noop, noop), // scripts/48; ignored until it is run
    supabase.rpc("notify_rating_reminders").then(noop, noop), // scripts/83: "How was your …? Rate it"
  ])
  // Completed is the buyer's full purchase history, so load well past the usual page size
  const allOrders = await getBuyerOrders(supabase, { buyerId: user.id, limit: 500 })

  const countFor = (t: (typeof TABS)[number]) => allOrders.filter((o) => t.match(o)).length
  // No tab chosen: the first step that has something for the buyer to do (or their history)
  const tab = TABS.find((t) => t.id === tabParam)
    ?? TABS.find((t) => !t.past && countFor(t) > 0) ?? must(TABS.find((t) => t.id === "completed"))
  const pay = PAY.find(([k]) => k === payParam) ?? PAY[0]
  const orders = allOrders.filter((o) => tab.match(o) && (tab.id !== "to-pay" || pay[2](o)))
  const isPast = !!tab.past
  const emptyText = tab.id === "to-pay" ? pay[3] : tab.empty
  const href = (tabId: string, payId?: string) => {
    const q = new URLSearchParams({ tab: tabId })
    if (payId && payId !== "all") q.set("pay", payId)
    return `/marketplace/orders?${q.toString()}`
  }
  // Pre-orders whose I.D. the shop couldn't accept (scripts/50): flagged so the buyer notices
  const { data: idFixRows } = await supabase.from("orders").select("id").eq("buyer_id", user.id).eq("status", "pending").eq("id_status", "rejected")
  const needsIdFix = new Set((idFixRows ?? []).map((r) => r.id as string))
  // Completed orders: "Rate" until the buyer rates them, then their stars
  const stars = new Map<string, number[]>()
  if (tab.id === "completed" && orders.length > 0) {
    const { data: rows } = await supabase.from("product_reviews").select("order_id, rating").eq("buyer_id", user.id)
    for (const r of (rows ?? []) as { order_id: string; rating: number }[]) stars.set(r.order_id, [...(stars.get(r.order_id) ?? []), r.rating])
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="font-serif text-2xl font-semibold tracking-tight">My Orders</h1>
        <Link href="/marketplace/pasalo" className="text-xs font-semibold text-primary underline underline-offset-2">Pasalo for friends</Link>
      </div>
      <div className="mt-1.5 h-px bg-linear-to-r from-gold/60 via-gold/20 to-transparent" />

      <nav className="-mx-1 mt-4 flex gap-1.5 overflow-x-auto px-1 pb-1 md:flex-wrap md:overflow-visible" aria-label="Order status">
        {TABS.map((t) => {
          const n = countFor(t)
          const on = t.id === tab.id
          return (
            <Link key={t.id} href={href(t.id)} aria-current={on ? "page" : undefined}
              className={cn("flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
              {t.label}
              <span className={cn("rounded-full px-1.5 text-[10px] font-bold", on ? "bg-white/20" : n && !t.past ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" : "bg-muted text-muted-foreground")}>{n}</span>
            </Link>
          )
        })}
      </nav>
      {/* To Pay: nothing paid yet, or the balance after a 50% down payment */}
      {tab.id === "to-pay" && (
        <nav className="mt-2 flex gap-1 rounded-xl border border-border bg-muted/40 p-1" aria-label="To pay">
          {PAY.map(([k, l, match]) => {
            const n = allOrders.filter((o) => match(o)).length
            return (
              <Link key={k} href={href("to-pay", k)} aria-current={k === pay[0] ? "page" : undefined}
                className={cn("flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-center text-xs font-medium transition-colors sm:text-sm",
                  k === pay[0] ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                {l}<span className="rounded-full bg-muted px-1.5 text-[10px] font-bold text-muted-foreground">{n}</span>
              </Link>
            )
          })}
        </nav>
      )}

      {orders.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-border bg-card p-10 text-center">
          <Package className="mx-auto size-8 text-muted-foreground/40" />
          <p className="mt-3 text-sm text-muted-foreground">{allOrders.length === 0 ? "You haven't placed any orders yet." : emptyText}</p>
          <Link href="/marketplace" className="mt-4 inline-block text-sm font-medium text-primary hover:underline">Browse the marketplace</Link>
        </div>
      ) : (
        <div className="mt-5">
          <PagedRows variant="plain" pageSize={5} items={orders.map((order) => {
            const first = order.items.at(0)
            const count = order.items.reduce((n, i) => n + i.quantity, 0)
            return (
              <div key={order.id} className="overflow-hidden rounded-2xl border border-primary/10 bg-card shadow-sm transition hover:border-primary/30 hover:shadow-md">
                <Link href={`/marketplace/orders/${order.id}`} className="block p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-foreground">{order.store?.name ?? "Campus Seller"}</p>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {needsIdFix.has(order.id) && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">I.D. needs fixing</span>}
                      {/* Walk-in pick-up (scripts/74): choose the day, then the QR is on the order page */}
                      {order.status === "ready_for_pickup" && (order.pickupDate
                        ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"><QrCode className="size-3" aria-hidden />QR ready</span>
                        : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">Choose pick-up day</span>)}
                      <OrderStatusBadge status={order.status} preOrder={order.items.some((i) => i.preOrder)} />
                    </span>
                  </div>
                  <OrderSummaryRow first={first} order={order} count={count} />
                </Link>
                {isPast && (
                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-2.5">
                    {order.status === "completed" && (stars.has(order.id) ? (
                      <span className="mr-auto inline-flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
                        <Star className="size-3.5 fill-amber-500 text-amber-500" />Rated {averageOf(must(stars.get(order.id))).toFixed(1).replace(/\.0$/, "")}
                      </span>
                    ) : (
                      <Link href={`/marketplace/orders/${order.id}#rate`}
                        className="mr-auto inline-flex h-8 items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                        <Star className="size-3.5" />Rate
                      </Link>
                    ))}
                    <ReorderButton items={order.items} storeName={order.store?.name ?? "Campus Seller"} />
                  </div>
                )}
              </div>
            )
          })} />
        </div>
      )}
    </div>
  )
}
