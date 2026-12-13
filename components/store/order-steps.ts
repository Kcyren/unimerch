"use client"
import { halfOf } from "@/lib/gcash-match"

/** One product line of an order, with the photo and price saved at checkout */
export type OrderLine = { name: string; variant: string | null; quantity: number; unitPrice: number; image: string | null }

/** "Seal / Maroon / L" → Design, Color, Size shown separately */
export function variantFields(variant: string | null): [string, string][] {
  const parts = (variant ?? "").split("/").map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0) return []
  if (parts.length === 1) return [[/^(\d*X*[SML]|XXS|\d+X?L|free ?size|\d+)$/i.test(parts[0]) ? "Size" : "Option", parts[0]]]
  if (parts.length === 2) return [["Color", parts[0]], ["Size", parts[1]]]
  return [["Design", parts[0]], ["Color", parts[1]], ["Size", parts.slice(2).join(" / ")]]
}

export type Order = {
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

export const STATUS_COLORS: Record<string, string> = {
  pending:          "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  paid:             "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  partially_paid:   "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
  ready_for_pickup: "bg-primary/10 text-primary",
  completed:        "bg-muted text-muted-foreground",
  cancelled:        "bg-destructive/10 text-destructive",
  refunded:         "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
}

export const STATUS_LABELS: Record<string, string> = {
  pending: "Pending", paid: "Payment Received", partially_paid: "Partially Paid",
  ready_for_pickup: "For Pick Up", completed: "Completed", cancelled: "Cancelled", refunded: "Returned / Refunded",
}

export const PAYMENT_LABELS: Record<string, string> = { cash: "Walk-in (cash)", gcash: "GCash", bank: "Bank transfer" }

export const peso = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`

export const balanceOf = (o: Order) => Math.max(0, o.total - (o.amount_paid ?? 0))

/** A pre-order counts as paid (served first) once any payment is recorded */
export const preorderPaid = (o: Order) => (o.amount_paid ?? 0) > 0 || o.status === "paid" || o.status === "partially_paid"

export const pickupMissed = (o: Order) => o.status === "ready_for_pickup" && !!o.pickup_deadline && new Date(o.pickup_deadline) < new Date()

export const shortDay = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })

const deadlineDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric" })

export const orderDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })

/** What the store should do next with an order, shown above its buttons */
export function nextStep(o: Order, needsId: boolean): string | null {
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
