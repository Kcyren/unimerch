import type { Fn } from "@/lib/types"

/**
 * After a GCash history import: plain notes for the store about each order that wasn't marked paid, and
 * about money that no order claims, so the store knows what to be careful of (a receipt that may be
 * edited or fake, a reference used twice, the right amount with another reference…).
 * Nothing here marks anything paid: the database decides that (scripts/96–102). No imports, so tests
 * run this file directly.
 */

export type CheckItem = { kind: string; orderId: string; code: string; buyer: string; ref: string | null; amount: number | null; reasons: string[] }
export type UnclaimedRow = { ref: string; at: string; amount: number; from: string | null; description: string | null }
/** What the order's receipt said (read at checkout) */
export type OrderInfo = { id: string; total: number; payment_plan: string | null; receipt_paid_at: string | null; receipt_amount: number | null; receipt_to_number: string | null }
export type Note = { level: "warn" | "info"; text: string }

const half = (total: number) => Math.round(Math.round(total * 100) / 2) / 100
const peso = (n: number) => "₱" + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const same = (a: number, b: number) => Math.abs(a - b) < 0.005
/** "2026-11-22T23:28" (Philippine time, as the history gives it) → ms */
const rowMs = (at: string) => Date.parse(`${at}:00+08:00`)
/** "Nov 22, 11:28 PM" in Philippine time */
export function shortTime(ms: number): string {
  return new Date(ms).toLocaleString("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
}
/** The day after "2026-11-22" starts at this moment (Philippine time) */
const dayAfter = (date: string) => Date.parse(`${date}T00:00:00+08:00`) + 86_400_000

function noteMissingPayment({ text, o, c, dueOf, file, notes, unclaimed }: { text: string; o: OrderInfo | undefined; c: CheckItem; dueOf: Fn<[c: CheckItem], number | null>; file: { to: string | null; number: string }; notes: Note[]; unclaimed: UnclaimedRow[] }) {
  const notFound = /isn't in this GCash history|isn’t in this GCash history|No bank transfer/i.test(text)
  if (notFound) {
    const paidMs = o?.receipt_paid_at ? Date.parse(o.receipt_paid_at) : null
    const amount = c.amount ?? o?.receipt_amount ?? dueOf(c)
    if (paidMs != null && file.to && paidMs >= dayAfter(file.to)) {
      notes.push({ level: "info", text: `Paid after this file's last day (${file.to}). Import the next GCash history to check it.` })
    } else if (amount != null) {
      const sameAmount = unclaimed.filter((u) => same(Number(u.amount), amount))
      const near = paidMs == null ? undefined : sameAmount.find((u) => Math.abs(rowMs(u.at) - paidMs) <= 10 * 60_000)
      if (near) {
        notes.push({ level: "warn", text: `Right amount, different reference: your GCash got ${peso(amount)} at ${shortTime(rowMs(near.at))} (Ref ${near.ref}${near.from ? `, from ${near.from}` : ""}), but the receipt shows ${c.ref ? `Ref ${c.ref}` : "another reference"}. Compare them: the receipt may be edited, or it is another payment.` })
      } else if (sameAmount.length) {
        const u = sameAmount[0]
        notes.push({ level: "info", text: `Your GCash got ${peso(amount)} with another reference (Ref ${u.ref}, ${shortTime(rowMs(u.at))}${u.from ? `, from ${u.from}` : ""}). It may be this buyer's: check who sent it.` })
      } else {
        notes.push({ level: "warn", text: `Be careful: no payment of ${peso(amount)} reached ${file.number} in this file. The receipt may be fake or edited, or sent to another number. Ask the buyer before you give the items.` })
      }
    }
  }
  return notFound
}

export function importNotes(
  check: CheckItem[],
  unclaimed: UnclaimedRow[],
  orders: Map<string, OrderInfo>,
  file: { to: string | null; number: string },
): { forItem: Map<string, Note[]>; forUnclaimed: Map<string, string> } {
  const forItem = new Map<string, Note[]>()
  const forUnclaimed = new Map<string, string>()
  const key = (c: CheckItem) => `${c.kind}-${c.orderId}`
  /** What the buyer should have sent for each order still waiting */
  const dueOf = (c: CheckItem): number | null => {
    const o = orders.get(c.orderId)
    if (c.kind !== "order" || !o) return null
    return o.payment_plan === "half" ? half(Number(o.total)) : Number(o.total)
  }

  for (const c of check) {
    const notes: Note[] = []
    const o = orders.get(c.orderId)
    const text = c.reasons.join(" ")
    if (/already counted/i.test(text)) {
      notes.push({ level: "warn", text: "Be careful: this reference no. was already used for another order. The same receipt may have been sent twice." })
    }
    if (/^Short by|^More than|less than|more than/i.test(text)) {
      notes.push({ level: "warn", text: "The amount is wrong. Don't give the items until the right amount is paid." })
    }
    if (/The receipt shows ₱.*but GCash shows/i.test(text)) {
      notes.push({ level: "warn", text: "Be careful: the amount on the screenshot isn't what GCash received. The screenshot may be edited." })
    }
    if (/receipt time .* isn.t the GCash time/i.test(text)) {
      notes.push({ level: "warn", text: "The time on the screenshot isn't the GCash time. Check that it is the same payment: the screenshot may be edited or from another payment." })
    }
    if (/receiver on the receipt/i.test(text)) {
      notes.push({ level: "warn", text: "The receiver's name on the screenshot isn't yours. The money may have gone to someone else." })
    }
    if (o?.receipt_to_number && o.receipt_to_number !== file.number && !/was sent to/i.test(text)) {
      notes.push({ level: "warn", text: `The receipt says the money went to ${o.receipt_to_number}, not to this GCash (${file.number}).` })
    }
    const notFound = noteMissingPayment({ text, o, c, dueOf, file, notes, unclaimed })
    if (!c.ref && !notFound && /couldn.t be read/i.test(text)) {
      notes.push({ level: "info", text: "No reference no. could be read. Open the order and compare the screenshot with your GCash." })
    }
    if (notes.length) forItem.set(key(c), notes)
  }

  // Money with no order: which waiting order it might be
  for (const u of unclaimed) {
    const maybe = check.find((c) => {
      const amount = c.amount ?? orders.get(c.orderId)?.receipt_amount ?? dueOf(c)
      return amount != null && same(Number(u.amount), amount)
    })
    forUnclaimed.set(u.ref, maybe
      ? `Same amount as order #${maybe.code} (${maybe.buyer}), which isn't paid yet. It may be that buyer's payment.`
      : "No waiting order has this amount. A buyer may have paid without uploading a receipt, or the money isn't for the shop.")
  }
  return { forItem, forUnclaimed }
}
