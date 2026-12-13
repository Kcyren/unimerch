import { notFound, redirect } from "next/navigation"
import Link from "next/link"
import { ChevronDown, Headset, Megaphone, MessageCircle, Package, Receipt, Star } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { ReceiptButton } from "@/components/orders/receipt-button"
import { BalancePayment } from "@/components/orders/balance-payment"
import { getCurrentUser } from "@/lib/auth"
import { getBuyerOrders } from "@/lib/orders"
import { OrderHeader, OrderStepper, OrderTimeline, PickupLocationCard } from "@/components/orders/order-parts"
import Image from "@/components/ui/smart-image"
import { OrderChat } from "@/components/orders/order-chat"
import { PreorderPickup } from "@/components/orders/preorder-pickup"
import { PickupQr } from "@/components/orders/pickup-qr"
import { RescheduleRequest } from "@/components/orders/reschedule-request"
import { PickupProxy } from "@/components/orders/pickup-proxy"
import { InfoTip } from "@/components/ui/info-tip"
import { PreorderOffer } from "@/components/orders/preorder-offer"
import { RequestRefund } from "@/components/orders/request-refund"
import { ShopClosedNotice } from "@/components/orders/shop-closed-notice"
import { ReplacePreorderId } from "@/components/orders/replace-preorder-id"
import { ReorderButton } from "@/components/orders/reorder-button"
import { ReviewForm } from "@/components/reviews/review-form"
import { Button } from "@/components/ui/button"
import { peso } from "@/lib/order-status"
import { BackLink } from "@/components/navigation/history-nav"
import { noop } from "@/lib/noop"
import { maybe } from "@/lib/maybe"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { BuyerOrder } from "@/lib/orders"
import type { CurrentUser } from "@/lib/auth"
import { lookUp } from "@/lib/look-up"

const PAYMENT_LABELS: Record<string, string> = { gcash: "GCash", cash: "Cash (walk-in)", bank: "Bank transfer" }
const REFUND_METHODS: Record<string, string> = { gcash: "GCash", cash: "cash", bank: "bank transfer" }

async function loadRatingState(order: BuyerOrder, supabase: SupabaseClient, user: CurrentUser) {
  const refundable = order.status === "completed" && (order.amountPaid ?? 0) > 0

  // Rating a picked-up order makes it final: refunds close (scripts/82). A waiting refund request puts rating on hold.
  const completed = order.status === "completed" && !!order.store
  const [{ data: myReviews }, { data: pendingReq }, { data: doneRow }] = completed
    ? await Promise.all([
      supabase.from("product_reviews").select("rating").eq("order_id", order.id).eq("buyer_id", user.id),
      supabase.from("refund_requests").select("id").eq("order_id", order.id).eq("status", "pending").limit(1),
      supabase.from("orders").select("picked_up_at, updated_at").eq("id", order.id).maybeSingle(),
    ])
    : [{ data: null }, { data: null }, { data: null }]
  const ratings = ((myReviews ?? []) as { rating: number }[]).map((r) => r.rating)
  const rated = ratings.length > 0
  const refundPending = (pendingReq ?? []).length > 0
  const doneAt = (doneRow as { picked_up_at?: string | null; updated_at?: string | null } | null)?.picked_up_at ?? (doneRow as { updated_at?: string | null } | null)?.updated_at ?? null
  const refundWindowOpen = !completed || !doneAt || new Date(doneAt).getTime() > new Date().getTime() - 7 * 24 * 60 * 60 * 1000
  const showRefund = refundable && !rated && (refundWindowOpen || refundPending)
  const rateable = completed && order.items.some((i) => i.productId)
  return { refundable, ratings, rated, refundPending, showRefund, rateable }
}

function RescheduleSection({ order, user }: { order: BuyerOrder; user: CurrentUser }) {
  return (
    order.store && (order.status === "ready_for_pickup" || (order.status === "cancelled" && order.isPreorder && order.pickupDeadline)) && (
      <RescheduleRequest orderId={order.id} storeId={order.store.id} userId={user.id}
        canAsk={order.status === "ready_for_pickup"
          ? !!order.pickupDate || (!!order.pickupDeadline && new Date(order.pickupDeadline) < new Date())
          : !!order.pickupDeadline && new Date(order.pickupDeadline).getTime() > new Date().getTime() - 7 * 24 * 60 * 60 * 1000} />
    )
  )
}

function OrderStatusSection({ order, me, user, isPast, rateable, rated, ratings, showRefund }: { order: BuyerOrder; me: { full_name: string | null } | null; user: CurrentUser; isPast: boolean; rateable: boolean; rated: boolean; ratings: number[]; showRefund: boolean }) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <OrderHeader order={order} />
      <div className="mt-5 border-t border-border pt-5">
        <OrderStepper order={order} />
      </div>
      {/* Everything the buyer can do with this order, in one row; ⓘ explains each */}
      <div className="mt-5 grid grid-cols-2 gap-2 border-t border-border pt-4 sm:grid-cols-4">
        <span className="relative flex">
          <Button asChild size="sm" className="h-10 w-full min-w-0 justify-center gap-1.5 pr-8 text-xs sm:text-sm">
            <a href="#chat"><MessageCircle className="size-3.5 shrink-0" /><span className="truncate">Chat with Seller</span></a>
          </Button>
          <InfoTip text="Message the shop about this order: payment, sizes or pick-up. They're notified of every message." label="What is Chat with Seller?" className="absolute right-1 top-1/2 -translate-y-1/2 text-primary-foreground/80 [&>button]:text-primary-foreground/80 [&>button:hover]:bg-white/15" />
        </span>
        {order.status !== "cancelled" && (
          <span className="relative flex">
            <ReceiptButton order={order} buyerName={(me?.full_name as string | null) ?? null} className="h-10 w-full min-w-0 justify-center gap-1.5 pr-8 text-xs sm:text-sm border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100 hover:text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200 dark:hover:bg-sky-500/20" />
            <InfoTip text="Download or print a copy of this order (items, total and payment) as a PDF." label="What is Receipt?" align="right" className="absolute right-1 top-1/2 -translate-y-1/2" />
          </span>
        )}
        {/* Can't come: ask the shop for a new day (scripts/75), also soon after a missed pre-order was cancelled */}
        <RescheduleSection order={order} user={user} />
        {/* Pasalo (scripts/76): someone else picks up for the buyer */}
        {order.store && !isPast && <PickupProxy orderId={order.id} code={order.id.slice(0, 8).toUpperCase()} />}
        {/* Picked up: rate the items (rating makes the order final, so refunds close) */}
        {rateable && (
          <span className="relative flex">
            <Button asChild size="sm" variant="outline" className="h-10 w-full min-w-0 justify-center gap-1.5 pr-8 text-xs sm:text-sm border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 hover:text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/20">
              <a href="#rate"><Star className={`size-3.5 shrink-0 ${rated ? "fill-amber-500 text-amber-500" : ""}`} /><span className="truncate">{rated ? `Rated ★${(ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1).replace(/.0$/, "")}` : "Rate items"}</span></a>
            </Button>
            <InfoTip text="Rate each item you picked up and add photos if you like. Rating means you're happy with it, so the order becomes final and a refund can no longer be requested." label="What is Rate items?" align="right" className="absolute right-1 top-1/2 -translate-y-1/2" />
          </span>
        )}
        {/* Not happy with it: ask the shop for a refund or return (scripts/81); gone once rated */}
        {order.store && showRefund && <RequestRefund orderId={order.id} storeId={order.store.id} userId={user.id}
          className="h-10 w-full min-w-0 justify-center gap-1.5 pr-8 text-xs sm:text-sm border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100 hover:text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200 dark:hover:bg-rose-500/20" />}
        {isPast && <ReorderButton items={order.items} storeName={order.store?.name ?? "Campus Seller"} className="w-full" />}
      </div>
    </section>
  )
}

function OrderMessagesAndItems({ shopMessages, idFix, order, user, isPast, pickupToken }: { shopMessages: { id: string; title: string; body: string | null; created_at: string }[]; idFix: { reason: string | null; savedIdPath: string | null; docs: "id" | "cor" | "both"; askedAt: string | null } | null; order: BuyerOrder; user: CurrentUser; isPast: boolean; pickupToken: string | null }) {
  return (
    <div className="mt-4">
      <div className="space-y-3">
        {/* The shop's latest message about these items (also sent as a notification) */}
        {shopMessages.length > 0 && (
          <section aria-label="Messages from the shop" className="rounded-2xl border border-sky-200 bg-sky-50 p-4 dark:border-sky-500/30 dark:bg-sky-500/10">
            <p className="flex items-center gap-2 text-sm font-semibold text-sky-950 dark:text-sky-100"><Megaphone className="size-4" />{shopMessages.length === 1 ? "Message from the shop" : "Messages from the shop"}</p>
            <ul className="mt-2 space-y-2">
              {shopMessages.map((m) => (
                <li key={m.id} className="rounded-lg bg-card/80 px-3 py-2 text-sm">
                  <p className="whitespace-pre-line text-foreground">{m.body}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {m.title.slice(m.title.lastIndexOf(": ") + 2)} · {new Date(m.created_at).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  </p>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-muted-foreground">Sent to everyone who ordered this item. Questions? Use Chat with Seller below.</p>
          </section>
        )}
        {idFix && order.store && <ReplacePreorderId orderId={order.id} storeId={order.store.id} userId={user.id} reason={idFix.reason} savedIdPath={idFix.savedIdPath} docs={idFix.docs} askedAt={idFix.askedAt} />}
        {order.store && !(["completed", "cancelled", "refunded"] as string[]).includes(order.status) && <ShopClosedNotice storeId={order.store.id} storeName={order.store.name} />}
        {/* Part-paid: what's left and how to pay it, until it's fully paid */}
        {order.amountPaid != null && order.amountPaid > 0 && order.amountPaid < order.total && (
          <BalancePayment orderId={order.id} storeId={order.store?.id ?? null} total={order.total} paid={order.amountPaid} status={order.status} pickupLocation={order.pickupLocation} />
        )}
        {/* Pre-orders in line (scripts/77): place per size; "only part arrived: take now or wait" */}
        {order.isPreorder && !isPast && <PreorderOffer orderId={order.id} status={order.status} />}
        {/* Every order is picked up on campus: the buyer chooses the day, then gets the pick-up QR */}
        <PreorderPickup order={order} storeId={order.store?.id}>
          {pickupToken && order.status === "ready_for_pickup" && order.pickupDate && <PickupQr orderId={order.id} token={pickupToken} code={order.id.slice(0, 8).toUpperCase()} />}
        </PreorderPickup>
        {/* Where to go (the claim-by time only until a pick-up day is chosen; the I.D. reminder is on the QR) */}
        {!isPast && <PickupLocationCard compact hideIdHint={!!order.pickupDate} location={order.pickupLocation} notes={order.pickupNotes} storeHours={order.storeHours} deadline={order.pickupDate ? null : order.pickupDeadline} />}
      </div>
    </div>
  )
}

function OrderSummary({ rated, refundable, order, refundPending, discount, refunds }: { rated: boolean; refundable: boolean; order: BuyerOrder; refundPending: boolean; discount: number; refunds: { id: string; amount: number; method: string; reason: string; created_at: string }[] }) {
  return (
    <section id="rate" className="mt-4 scroll-mt-24 rounded-2xl border border-border bg-card p-5 shadow-sm">
      <h2 className="mb-3 font-serif text-base font-semibold">Order summary</h2>
      {rated && refundable && (
        <p className="mb-3 rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">You rated this order, so it&apos;s final and refunds are closed. If something is wrong, message the shop.</p>
      )}
      <ul className="divide-y divide-border">
        {order.items.map((item) => (
          <li key={item.id} className="py-3 first:pt-0">
            <div className="flex items-center gap-3">
              <div className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-muted">
                {item.image ? <Image src={item.image} alt="" fill className="object-cover" sizes="56px" /> : <Package className="m-auto mt-4 size-6 text-muted-foreground/40" />}
              </div>
              <div className="min-w-0 flex-1">
                {item.productId
                  ? <Link href={`/marketplace/product/${item.productId}`} className="line-clamp-2 text-sm font-medium text-foreground hover:text-primary">{item.name}</Link>
                  : <p className="line-clamp-2 text-sm font-medium">{item.name}</p>}
                <p className="text-xs text-muted-foreground">
                  {item.variant ? `${item.variant} · ` : ""}Qty {item.quantity} × {peso(item.unitPrice)}
                  {item.originalPrice > item.unitPrice && <span className="ml-1 line-through">{peso(item.originalPrice)}</span>}
                </p>
              </div>
              <p className="shrink-0 text-sm font-semibold tabular-nums">{peso(item.unitPrice * item.quantity)}</p>
            </div>
            {/* Verified reviews: only once the order is completed */}
            {order.status === "completed" && item.productId && order.store && (
              <div className="mt-3"><ReviewForm orderId={order.id} productId={item.productId} sellerId={order.store.id} productName={item.name} refundPending={refundPending} /></div>
            )}
          </li>
        ))}
      </ul>
      <dl className="mt-3 space-y-1 border-t border-border pt-3 text-sm">
        {discount > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Discount</dt><dd className="text-emerald-700 dark:text-emerald-400">−{peso(discount)}</dd></div>}
        <div className="flex justify-between text-base font-bold"><dt>Total</dt><dd className="text-gold">{peso(order.total)}</dd></div>
        <div className="flex justify-between"><dt className="text-muted-foreground">Payment</dt>
          <dd>{lookUp(PAYMENT_LABELS, order.paymentMethod) ?? order.paymentMethod}{order.paymentPlan === "half" ? " · half now" : ""}</dd></div>
        {order.amountPaid != null && order.amountPaid > 0 && order.amountPaid < order.total && (
          <div className="flex justify-between"><dt className="text-muted-foreground">Paid so far</dt><dd className="font-medium text-blue-700 dark:text-blue-300">{peso(order.amountPaid)} of {peso(order.total)}</dd></div>
        )}
        {order.referenceNumber && <div className="flex justify-between"><dt className="text-muted-foreground">Reference no.</dt><dd>{order.referenceNumber}</dd></div>}
        {/* Money given back (scripts/81) */}
        {refunds.map((r) => (
          <div key={r.id} className="flex justify-between gap-3 text-orange-800 dark:text-orange-300">
            <dt>Refunded {new Date(r.created_at).toLocaleDateString("en-PH", { month: "short", day: "numeric" })} · {REFUND_METHODS[r.method] ?? r.method}<span className="block text-xs text-muted-foreground">{r.reason}</span></dt>
            <dd className="font-semibold">−{peso(Number(r.amount))}</dd>
          </div>
        ))}
        {refunds.length > 0 && (
          <div className="flex justify-between border-t border-border pt-1 font-semibold"><dt>Paid after refunds</dt>
            <dd>{peso(Math.max(0, (order.amountPaid ?? order.total) - refunds.reduce((n, r) => n + Number(r.amount), 0)))}</dd></div>
        )}
      </dl>
      {order.receiptUrl && (
        <a href={order.receiptUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
          <Receipt className="size-3.5" /> View uploaded payment receipt
        </a>
      )}
    </section>
  )
}

async function loadIdRequest({ isPast, order, supabase, user }: { isPast: boolean; order: BuyerOrder; supabase: SupabaseClient; user: CurrentUser }) {
  let idFix: { reason: string | null; savedIdPath: string | null; docs: "id" | "cor" | "both"; askedAt: string | null } | null = null
  // Any open order whose shop asked for an I.D. and/or COR (scripts/50, 67, 70)
  if (!isPast && order.store?.id) {
    await supabase.rpc("expire_document_requests").then(noop, noop) // scripts/70; ignored until it is run
    const { data: idRow } = await supabase.from("orders").select("id_status, id_reject_reason, id_rejected_at").eq("id", order.id).maybeSingle()
    if (idRow?.id_status === "rejected") {
      const [{ data: saved }, { data: docRow }] = await Promise.all([
        supabase.from("profiles").select("saved_id_path").eq("id", user.id).maybeSingle(),
        supabase.from("orders").select("doc_request").eq("id", order.id).maybeSingle(),
      ])
      idFix = {
        reason: (idRow.id_reject_reason as string | null) ?? null,
        savedIdPath: (saved?.saved_id_path as string | null) ?? null,
        docs: ((docRow?.doc_request as string | null) ?? "id") as "id" | "cor" | "both",
        askedAt: (idRow.id_rejected_at as string | null) ?? null,
      }
    }
  }
  return idFix
}

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const user = await getCurrentUser()
  if (!user) redirect("/auth/login")

  const [[order], { data: me }] = await Promise.all([
    getBuyerOrders(supabase, { buyerId: user.id, ids: [id], limit: 1 }),
    supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle(),
  ])
  if (!maybe(order)) notFound()

  // The pick-up QR's secret code (scripts/74; none before it is run)
  let pickupToken: string | null = null
  if (order.status === "ready_for_pickup") {
    const { data: qrRow } = await supabase.from("orders").select("pickup_token").eq("id", order.id).maybeSingle()
    pickupToken = (qrRow?.pickup_token as string | null) ?? null
  }

  // Refunds the shop recorded (scripts/81; none before it is run)
  const { data: refundRows } = await supabase.from("order_refunds").select("id, amount, method, reason, created_at").eq("order_id", order.id).order("created_at")
  const refunds = (refundRows ?? []) as { id: string; amount: number; method: string; reason: string; created_at: string }[]
  // A refund is asked for after pick-up, once the buyer has checked the items (scripts/89)
  const { refundable, ratings, rated, refundPending, showRefund, rateable } = await loadRatingState(order, supabase, user)

  // Messages the shop sent to everyone who ordered one of these items (Orders by product → Message,
  // scripts/79). Each buyer gets them as a notification that opens this order: "<shop>: <product>".
  const { data: noteRows } = await supabase.from("notifications").select("id, title, body, created_at")
    .eq("user_id", user.id).eq("href", `/marketplace/orders/${order.id}`).order("created_at", { ascending: false }).limit(30)
  const itemNames = [...new Set(order.items.map((i): string => i.name))]
  const shopMessages = ((noteRows ?? []) as { id: string; title: string; body: string | null; created_at: string }[])
    .filter((n) => n.body && itemNames.some((name) => n.title.endsWith(`: ${String(name)}`)))
    .slice(0, 3)

  const originalTotal = order.items.reduce((sum, i) => sum + i.originalPrice * i.quantity, 0)
  const discount = Math.max(0, originalTotal - order.total)
  const isPast = ["completed", "cancelled", "refunded"].includes(order.status)
  // Pre-order I.D. the shop couldn't accept (scripts/50): the buyer sends a new one here
  let idFix = await loadIdRequest({ isPast, order, supabase, user })

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6">
      <BackLink href="/marketplace/orders" className="mb-4" />

      {/* Header: store + status, progress stepper, actions */}
      <OrderStatusSection order={order} me={me} user={user} isPast={isPast} rateable={rateable} rated={rated} ratings={ratings} showRefund={showRefund} />

      {/* 1 · What to do now: only the cards that apply to this order */}
      <OrderMessagesAndItems shopMessages={shopMessages} idFix={idFix} order={order} user={user} isPast={isPast} pickupToken={pickupToken} />

      {/* 2 · Order summary: items, totals and payment in one place */}
      <OrderSummary rated={rated} refundable={refundable} order={order} refundPending={refundPending} discount={discount} refunds={refunds} />

      {/* 3 · Full history, folded away (the steps at the top already show where the order is) */}
      <details className="group mt-4 rounded-2xl border border-border bg-card shadow-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-5 py-4 font-serif text-base font-semibold [&::-webkit-details-marker]:hidden">
          Order history
          <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="border-t border-border px-5 py-4"><OrderTimeline order={order} /></div>
      </details>

      {/* Buyer ↔ seller conversation about this order */}
      <section id="chat" className="mt-4 scroll-mt-24 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h2 className="mb-1 flex items-center gap-2 font-serif text-base font-semibold"><MessageCircle className="size-4 text-primary" />Chat with {order.store?.name ?? "the seller"}</h2>
        <p className="mb-3 text-xs text-muted-foreground">Questions about payment, pickup or your items? The seller is notified of every message.</p>
        <OrderChat orderId={order.id} otherParty={order.store?.name ?? "Seller"} />
      </section>
      <p className="mt-3 text-center text-xs text-muted-foreground">
        Problem the seller can&apos;t fix?{" "}
        <Link href={`/marketplace/support?order=${order.id}`} className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-2 hover:underline">
          <Headset className="size-3.5" />Get help with this order
        </Link>
      </p>
    </div>
  )
}
