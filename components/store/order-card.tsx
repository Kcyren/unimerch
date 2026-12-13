"use client"

import { type ReactNode } from "react"
import { MODULES, type ModuleKey } from "@/lib/modules"
import Link from "next/link"
import { BuyerIdCheck } from "@/components/store/buyer-id-check"
import { type OrderBuyer } from "@/app/store-order-actions"
import { ReportBuyerButton } from "@/components/store/report-buyer-button"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { Package, Receipt, Check, Loader2, AlertTriangle, BadgeCheck, MessageCircle, CalendarClock, RotateCcw, ArrowRight, ChevronDown, X } from "lucide-react"
import { OrderChat } from "@/components/orders/order-chat"
import { PreorderIdReview } from "@/components/store/preorder-id-review"
import { confirmAction } from "@/components/ui/confirm"
import { BalancePaymentReview, type PendingBalancePayment } from "@/components/store/balance-payment-review"
import { lookUp } from "@/lib/look-up"
import { firstFilled } from "@/lib/first-filled"
import { variantFields, STATUS_COLORS, STATUS_LABELS, PAYMENT_LABELS, peso, balanceOf, preorderPaid, pickupMissed, shortDay, orderDate, nextStep, type OrderLine, type Order } from "@/components/store/order-steps"
import { CounterPayment, RecordPayment } from "@/components/store/order-payments"
import type { Fn, Optional } from "@/lib/types"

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

function GcashMatchNote({ o }: { o: Order }) {
  return (
    o.payment_method === "gcash" && (o.match_status === "matched" || ((o.match_status === "mismatch" || o.match_status === "not_found") && o.status === "pending")) && (
      <div className={cn("flex items-start gap-2 border-t px-4 py-2 text-xs",
        o.match_status === "matched" ? "border-emerald-200 bg-emerald-50/60 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
          : "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200")}>
        {o.match_status === "matched" ? <BadgeCheck className="mt-px size-4 shrink-0" /> : <AlertTriangle className="mt-px size-4 shrink-0" />}
        <span>{o.match_status === "matched"
          ? <><span className="font-semibold">Matched with your GCash history</span>{o.receipt_ref ? ` (Ref ${o.receipt_ref})` : ""}</>
          : <><span className="font-semibold">Check this GCash payment yourself: </span>{o.match_note}</>}</span>
      </div>
    )
  )
}

function TypedReferenceNote({ o }: { o: Order }) {
  return (
    o.payment_method === "gcash" && !o.receipt_url && o.receipt_ref && o.status === "pending" && o.match_status !== "matched" && (
      <div className="flex items-start gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
        <AlertTriangle className="mt-px size-4 shrink-0" />
        <span><span className="font-semibold">No screenshot — the buyer typed: </span>
          Ref No. <span className="font-mono">{o.receipt_ref}</span>{o.receipt_amount != null ? ` · ₱${Number(o.receipt_amount).toLocaleString("en-PH", { minimumFractionDigits: 2 })}` : ""}
          {o.receipt_paid_at ? ` · ${new Date(o.receipt_paid_at).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : ""}.
          {" "}Find it in your GCash history before marking it paid.</span>
      </div>
    )
  )
}

function pickupText(o: Order) {
  const pickupLine = o.status === "ready_for_pickup"
    ? pickupMissed(o) ? `Missed pick-up day${o.pickup_date ? ` (${shortDay(o.pickup_date)})` : ""}`
      : o.pickup_date ? `Picks up ${shortDay(o.pickup_date)}` : "No pick-up day yet"
    : null
  return pickupLine
}

function OrderDateLine({ o, pickupLine }: { o: Order; pickupLine: string | null }) {
  return (
    <span className="mt-0.5 block text-[11px] text-muted-foreground">
      {orderDate(o.created_at)} · {PAYMENT_LABELS[o.payment_method] ?? o.payment_method}
      {pickupLine && <> · <span className={cn("font-semibold", pickupMissed(o) ? "text-destructive" : o.pickup_date ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-300")}>{pickupLine}</span></>}
    </span>
  )
}

function NextStepNote({ hint, tone }: { hint: string | null; tone: "info" | "warn" | "go" }) {
  return (
    hint && (
      <p className={cn("flex items-start gap-2 border-t px-4 py-2 text-xs font-medium",
        tone === "warn" ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200"
          : tone === "go" ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-200"
          : "border-border bg-muted/40 text-foreground")}>
        <ArrowRight className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span><span className="font-bold">Next step:</span> {hint}</span>
      </p>
    )
  )
}

function OrderTotal({ o, partlyPaid, balance, open }: { o: Order; partlyPaid: boolean; balance: number; open: boolean }) {
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <span className="font-serif text-lg font-bold leading-tight text-gold">{peso(o.total)}</span>
      {partlyPaid && !["cancelled", "refunded"].includes(o.status) && (
        <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400">{peso(balance)} left</span>
      )}
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-primary">
        {open ? "Hide" : "Details"}<ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} aria-hidden />
      </span>
    </span>
  )
}

/** What the page knows about an order besides the order itself */
type OrderState = {
  buyer: Optional<OrderBuyer>; buyersState: "loading" | "ready" | "failed"
  /** Place in the pre-order queue, when the order is in it */
  queuePlace: number | undefined
  /** Pieces held by a "part arrived" offer, and money already given back */
  heldPieces: number; refundedAmount: number
  restricted: boolean; idChecked: boolean
  /** What to restock before a ready pre-order can be handed over */
  shortage: string | undefined
  balancePayment: Optional<PendingBalancePayment>
  typedReference: string | undefined
  history: boolean; busy: boolean; open: boolean; chatOpen: boolean; receiptOpen: boolean; refundable: boolean
}

type OrderActions = {
  toggle: () => void; toggleChat: () => void; toggleReceipt: () => void
  reload: () => void; markIdChecked: () => void; typeReference: Fn<[value: string]>
  setStatus: Fn<[status: string, reference?: string, amountPaid?: number]>
  refund: () => void; newPickupDay: () => void
}

type CardProps = { o: Order; state: OrderState; actions: OrderActions; module: ModuleKey }

const isActive = (o: Order) => ["pending", "paid", "partially_paid", "ready_for_pickup"].includes(o.status)

const idBlocked = (state: OrderState) => state.restricted && !state.idChecked

function Chip({ tone, title, children }: { tone: string; title?: string; children: ReactNode }) {
  return <span title={title} className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", tone)}>{children}</span>
}

const ID_CHIPS: Record<string, { label: string; tone: string }> = {
  approved: { label: "I.D. approved", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" },
  pending: { label: "I.D. not checked", tone: "bg-muted text-muted-foreground" },
  rejected: { label: "I.D. needs fixing", tone: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300" },
}

/** Order number, status and what stands out about the order */
function OrderChips({ o, state }: { o: Order; state: OrderState }) {
  const idChip = o.is_preorder ? lookUp(ID_CHIPS, o.id_status) : undefined
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="font-mono text-sm font-semibold text-foreground">#{o.id.slice(0, 8)}</span>
      <Chip tone={lookUp(STATUS_COLORS, o.status) ?? STATUS_COLORS.pending}>{lookUp(STATUS_LABELS, o.status) ?? o.status}</Chip>
      {o.is_preorder && <Chip tone="bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">Pre-order</Chip>}
      {state.queuePlace !== undefined && (
        <Chip tone="border border-primary/20 text-primary" title={preorderPaid(o) ? "Paid: served first" : "Unpaid: served after paid pre-orders"}>Queue #{state.queuePlace}</Chip>
      )}
      {state.heldPieces > 0 && (
        <Chip tone="bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300" title="Only part arrived: waiting for the buyer to take these now or wait for all">Partial offer · {state.heldPieces} held</Chip>
      )}
      {state.refundedAmount > 0 && o.status !== "refunded" && (
        <Chip tone="bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300">Refunded {peso(state.refundedAmount)}</Chip>
      )}
      {/* Pre-order I.D. check, visible without opening the details */}
      {idChip && <Chip tone={idChip.tone}>{idChip.label}</Chip>}
    </span>
  )
}

function buyerLabel(o: Order, { buyer, buyersState }: OrderState) {
  if (buyer) return firstFilled(buyer.name, "No name")
  if (buyersState === "loading") return "Loading buyer…"
  return o.payment_method === "cash" ? "Walk-in buyer" : "Buyer"
}

/** Summary: tap to show or hide the details */
function OrderSummary({ o, state, actions }: Omit<CardProps, "module">) {
  const { buyer } = state
  const balance = balanceOf(o)
  return (
    <button type="button" onClick={actions.toggle} aria-expanded={state.open} aria-controls={`order-details-${o.id}`}
      className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-muted/30">
      <ThumbStack items={o.items} />
      <span className="min-w-0 flex-1">
        <OrderChips o={o} state={state} />
        <span className="mt-1 flex items-center gap-1 text-sm font-medium text-foreground">
          <span className="truncate">{buyerLabel(o, state)}</span>
          {buyer?.verified && <BadgeCheck className="size-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-label="Verified" />}
          {buyer && buyer.accountStatus !== "active" && (
            <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold capitalize text-destructive">{buyer.accountStatus}</span>
          )}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {o.items.map((l) => `${l.name}${l.variant ? ` (${l.variant})` : ""} ×${l.quantity}`).join(", ")}
        </span>
        <OrderDateLine o={o} pickupLine={pickupText(o)} />
      </span>
      <OrderTotal o={o} partlyPaid={isPartlyPaid(o)} balance={balance} open={state.open} />
    </button>
  )
}

const isPartlyPaid = (o: Order) => (o.amount_paid ?? 0) > 0 && balanceOf(o) > 0

function OrderItems({ items }: { items: OrderLine[] }) {
  return (
    <ul className="divide-y divide-border px-4">
      {items.map((l, i) => (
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
  )
}

function BuyerDetails({ o, state, actions, module }: CardProps) {
  const { buyer } = state
  if (buyer) return (
    <>
      <p className="text-xs text-muted-foreground">{firstFilled(buyer.contact, "No contact number")}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button onClick={actions.toggleChat} aria-expanded={state.chatOpen}
          className="inline-flex items-center gap-1 rounded-lg border border-primary/30 px-2.5 py-1 text-xs font-semibold text-primary hover:bg-primary/5">
          <MessageCircle className="size-3" />{state.chatOpen ? "Hide chat" : "Chat"}
        </button>
        <ReportBuyerButton orderId={o.id} module={module} buyerName={buyer.name} />
        {!state.restricted && <BuyerIdCheck orderId={o.id} module={module} label="View buyer's I.D." />}
      </div>
    </>
  )
  if (state.buyersState === "loading") return <p className="text-xs text-muted-foreground">Loading buyer…</p>
  // Loaded, but nothing for this order (a walk-in, or an order that came in after the list loaded)
  const failed = state.buyersState === "failed"
  return (
    <p className="text-xs text-muted-foreground">{failed ? <>Buyer details couldn&apos;t load.</> : <>No buyer details.</>} <button type="button" onClick={actions.reload} className="font-semibold text-primary hover:underline">{failed ? "Try again" : "Refresh"}</button></p>
  )
}

/** Online payments of an order still being handled: the store can type or fix the reference number */
const canEditReference = (o: Order, history: boolean) => !history && o.payment_method !== "cash"
  && (["pending", "paid", "partially_paid"].includes(o.status) || (!!o.is_preorder && o.status === "ready_for_pickup"))

function PaymentDetails({ o, state, actions }: Omit<CardProps, "module">) {
  return (
    <div className="min-w-0">
      <SectionLabel>Payment</SectionLabel>
      <p className="text-sm font-medium text-foreground">
        {lookUp(PAYMENT_LABELS, o.payment_method) ?? o.payment_method}
        {o.payment_plan === "half" && <span className="font-normal text-muted-foreground"> · half now</span>}
      </p>
      {o.amount_paid != null && isPartlyPaid(o) && (
        <p className="text-xs text-blue-600 dark:text-blue-400">Paid {peso(o.amount_paid)} of {peso(o.total)}</p>
      )}
      {canEditReference(o, state.history) ? (
        <div className="mt-1.5 flex items-center gap-2">
          <Input placeholder="Reference # from receipt" defaultValue={o.reference_number ?? ""} className="h-8 flex-1 text-xs"
            aria-label="Reference number" onChange={(e) => actions.typeReference(e.target.value)} />
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={state.busy}
            onClick={() => actions.setStatus(o.status, state.typedReference ?? o.reference_number ?? "")}>
            Save
          </Button>
        </div>
      ) : o.reference_number && <p className="text-xs text-muted-foreground">Ref # {o.reference_number}</p>}
    </div>
  )
}

/** Items, buyer and payment */
function OrderDetails(props: CardProps) {
  return (
    <div id={`order-details-${props.o.id}`} className="border-t border-border">
      <OrderItems items={props.o.items} />
      <div className="grid gap-4 border-t border-border px-4 py-3 sm:grid-cols-2">
        <div className="min-w-0">
          <SectionLabel>Buyer</SectionLabel>
          <BuyerDetails {...props} />
        </div>
        <PaymentDetails o={props.o} state={props.state} actions={props.actions} />
      </div>
    </div>
  )
}

function StepButton({ busy, blocked, icon: Icon, onClick, className, children }: { busy: boolean; blocked: boolean; icon: typeof Check; onClick: () => void; className: string; children: ReactNode }) {
  return (
    <Button size="sm" disabled={busy || blocked} onClick={onClick} className={cn("gap-1", className)}>
      {busy ? <Loader2 className="size-3 animate-spin" /> : <Icon className="size-3" />}{children}
    </Button>
  )
}

const READY_LOOK = "bg-primary text-primary-foreground hover:bg-primary/90"

const DONE_LOOK = "bg-emerald-700 text-white hover:bg-emerald-800"

/** Pre-orders: I.D. → payment → ready → picked up */
function PreorderSteps({ o, state, actions, module }: CardProps) {
  const balance = balanceOf(o)
  const step = { busy: state.busy, blocked: idBlocked(state) }
  const waitingForId = o.status === "pending" && o.id_status !== "approved"
  return (
    <>
      {waitingForId && <PreorderIdReview orderId={o.id} idPath={o.buyer_id_path ?? null} idStatus={o.id_status} onDone={actions.reload} />}
      {!waitingForId && balance > 0 && (
        <RecordPayment key={`${o.status}-${o.amount_paid}`} order={o} {...step} onRecord={(status, amountPaid) => actions.setStatus(status, undefined, amountPaid)} />
      )}
      {/* Only paid pre-orders (half or full) are on the waitlist and can be marked ready */}
      {(o.status === "paid" || o.status === "partially_paid") && (
        <StepButton {...step} icon={Package} onClick={() => actions.setStatus("ready_for_pickup")} className={READY_LOOK}>Mark Ready for Pick Up</StepButton>
      )}
      {o.status === "ready_for_pickup" && balance <= 0 && (
        <StepButton busy={step.busy} blocked={step.blocked || !!state.shortage} icon={Check} onClick={() => actions.setStatus("completed")} className={DONE_LOOK}>Picked Up · Complete</StepButton>
      )}
      {o.status === "ready_for_pickup" && state.shortage && (
        <p role="status" className="flex basis-full items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
          <AlertTriangle className="size-3.5 shrink-0" />{state.shortage}{" "}
          <Link href={`${MODULES[module].basePath}/inventory`} className="font-semibold underline">Add stock</Link>
        </p>
      )}
    </>
  )
}

/** Orders from stock: payment → ready → picked up */
function StockOrderSteps({ o, state, actions }: Omit<CardProps, "module">) {
  const step = { busy: state.busy, blocked: idBlocked(state) }
  const cash = o.payment_method === "cash"
  return (
    <>
      {/* Walk-in: paid in cash at the counter, like a register */}
      {cash && (o.status === "pending" || o.status === "partially_paid") && (
        <CounterPayment order={o} {...step} onPaid={(status, amountPaid) => actions.setStatus(status, undefined, amountPaid)} />
      )}
      {o.status === "pending" && !cash && (
        <>
          <StepButton {...step} icon={Check} onClick={() => actions.setStatus("paid")} className={DONE_LOOK}>Payment Received</StepButton>
          <Button size="sm" variant="outline" disabled={step.busy || step.blocked} onClick={() => actions.setStatus("partially_paid")}
            className="gap-1 border-blue-300 dark:border-blue-500/30 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15">
            Partially Paid
          </Button>
        </>
      )}
      {(o.status === "paid" || (o.status === "partially_paid" && !cash)) && (
        <StepButton {...step} icon={Package} onClick={() => actions.setStatus("ready_for_pickup")} className={READY_LOOK}>Mark Ready for Pick Up</StepButton>
      )}
      {o.status === "ready_for_pickup" && (
        <StepButton {...step} icon={Check} onClick={() => actions.setStatus("completed")} className={DONE_LOOK}>Picked Up · Complete</StepButton>
      )}
    </>
  )
}

async function confirmCancel(o: Order) {
  const paid = (o.amount_paid ?? 0) > 0 ? ` They paid ₱${Number(o.amount_paid).toLocaleString()}: hand it back to them.` : ""
  return await confirmAction({
    title: `Cancel order #${o.id.slice(0, 8)}?`,
    message: `The buyer is notified and the items go back to stock.${paid} This can't be undone.`,
    confirmLabel: "Cancel order", cancelLabel: "Keep order",
  })
}

/** One row: small tools on the left, the main step on the right (on top on phones) */
function OrderActionRow({ o, state, actions, module }: CardProps) {
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-2 border-t border-border px-4 py-3">
      <div className="order-first flex w-full flex-wrap items-center gap-2 sm:order-last sm:ml-auto sm:w-auto sm:justify-end">
        {o.is_preorder ? <PreorderSteps o={o} state={state} actions={actions} module={module} /> : <StockOrderSteps o={o} state={state} actions={actions} />}
      </div>
      {state.restricted && state.idChecked && <BuyerIdCheck orderId={o.id} module={module} checked onChecked={actions.markIdChecked} />}
      {o.receipt_url && (
        <ToolButton hint="See the payment receipt the buyer uploaded" onClick={actions.toggleReceipt}>
          <Receipt className="size-3.5" />{state.receiptOpen ? "Hide receipt" : "Receipt"}
        </ToolButton>
      )}
      {state.refundable && (
        <ToolButton tone="refund" hint="Give the buyer's money back, all or part" disabled={state.busy} onClick={actions.refund}>
          <RotateCcw className="size-3.5" />Refund
        </ToolButton>
      )}
      {!!o.is_preorder && o.status === "ready_for_pickup" && (!!o.pickup_date || pickupMissed(o)) && (
        <ToolButton tone="day" hint="Let the buyer choose a new pick-up day" disabled={state.busy} onClick={actions.newPickupDay}>
          <CalendarClock className="size-3.5" />New pick-up day
        </ToolButton>
      )}
      <ToolButton tone="cancel" hint="Cancel: the buyer is notified and the items go back to stock" disabled={state.busy}
        onClick={() => { void confirmCancel(o).then((yes) => { if (yes) actions.setStatus("cancelled") }) }}>
        <X className="size-3.5" />Cancel order
      </ToolButton>
    </div>
  )
}

/** Opened under the card: the receipt photo and the chat with the buyer */
function OrderExtras({ o, state }: { o: Order; state: OrderState }) {
  return (
    <>
      {state.receiptOpen && o.receipt_url && (
        <div className="border-t border-border px-4 py-3">
          <div className="max-h-64 overflow-hidden rounded-xl border border-border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={o.receipt_url} alt="Receipt" className="max-h-64 w-full object-contain" />
          </div>
        </div>
      )}
      {state.chatOpen && (
        <div className="border-t border-border px-4 py-3">
          <OrderChat orderId={o.id} asStore otherParty={firstFilled(state.buyer?.name, "Buyer")} />
        </div>
      )}
    </>
  )
}

function hintTone(o: Order, state: OrderState): "info" | "warn" | "go" {
  if (idBlocked(state) || pickupMissed(o)) return "warn"
  return o.status === "ready_for_pickup" ? "go" : "info"
}

/** One order on the store's Orders page */
export function OrderCard({ o, state, actions, module }: CardProps) {
  const { history } = state
  return (
    <div id={`order-${o.id}`} className="overflow-hidden rounded-2xl border border-primary/10 bg-card shadow-sm">
      <OrderSummary o={o} state={state} actions={actions} />
      <NextStepNote hint={history ? null : nextStep(o, idBlocked(state))} tone={hintTone(o, state)} />
      {/* Restricted items: the I.D. check has to be done first, so it is never hidden */}
      {idBlocked(state) && !history && (
        <div className="border-t border-border px-4 py-2.5">
          <BuyerIdCheck orderId={o.id} module={module} checked={false} onChecked={actions.markIdChecked} />
        </div>
      )}
      {state.balancePayment && <BalancePaymentReview payment={state.balancePayment} onDone={actions.reload} />}
      {state.open && <OrderDetails o={o} state={state} actions={actions} module={module} />}
      {/* GCash check (scripts/96): matched with the store's GCash history, or why it wasn't */}
      {/* "Check it yourself" only while it is still unpaid; once the store marked it, the store has decided */}
      <GcashMatchNote o={o} />
      {/* No screenshot: the buyer typed the Reference No. and amount (paid at a store, couldn't save it) */}
      <TypedReferenceNote o={o} />
      <OrderExtras o={o} state={state} />
      {!history && isActive(o) && <OrderActionRow o={o} state={state} actions={actions} module={module} />}
      {history && state.refundable && (
        <div className="flex justify-end border-t border-border px-4 py-2.5">
          <Button size="sm" variant="outline" disabled={state.busy} onClick={actions.refund}
            className="gap-1 border-orange-300 text-orange-700 hover:bg-orange-50 dark:text-orange-300">
            <RotateCcw className="size-3" />Refund
          </Button>
        </div>
      )}
    </div>
  )
}
