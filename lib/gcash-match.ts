/**
 * The rules that decide whether a GCash payment is marked paid automatically.
 * The database applies the same rules in import_gcash_statement() / gcash_amount_problems()
 * (scripts/96_gcash_auto_match.sql); this file mirrors them for the screens and the unit tests.
 *
 * Money rules:
 *   • What is due is worked out from the order, never from what the buyer typed or uploaded:
 *       full payment  = the order total
 *       50% plan      = exactly half of the total (rounded to the centavo)
 *       balance       = total − already paid
 *   • The amount in the STORE’S OWN GCash history must equal what is due, to the centavo.
 *     Short or over → never marked paid; the store sees by how much.
 *   • The receipt (screenshot) must agree with the GCash history: same reference, same amount,
 *     same date and time (to the minute), sent to the store’s number, and the masked name fits.
 *
 * No imports, so tests run this file directly; maskedNameFits is the same rule as lib/gcash-receipt.ts.
 */

export type Plan = "full" | "half" | "balance"

/**
 * Half of a total, the way the database works it out (round(total * 0.5, 2)): in whole centavos,
 * a half centavo rounded up. ₱128.17 → ₱64.09 (floating point gave ₱64.08, one centavo short).
 */
export function halfOf(total: number): number {
  return Math.round(Math.round(total * 100) / 2) / 100
}

export function dueFor(total: number, plan: Plan, alreadyPaid = 0): number {
  const t = Math.round(total * 100) / 100
  if (plan === "half") return halfOf(t)
  if (plan === "balance") return Math.max(0, Math.round((t - alreadyPaid) * 100) / 100)
  return t
}

const peso = (n: number) => "₱" + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const cents = (n: number) => Math.round(n * 100)
export const planLabel = (plan: Plan) => (plan === "half" ? "50% down payment" : plan === "balance" ? "balance" : "full payment")

export function amountProblems(received: number | null, due: number | null, what: string): string[] {
  if (due == null || cents(due) <= 0) return ["The amount due for this order is ₱0.00 or unknown, so it can’t be marked paid automatically."]
  if (received == null || cents(received) <= 0) return ["No amount was received in GCash for this reference."]
  if (cents(received) < cents(due)) return [`Short by ${peso((cents(due) - cents(received)) / 100)}: GCash received ${peso(received)}, but the ${what} is ${peso(due)}.`]
  if (cents(received) > cents(due)) return [`${peso((cents(received) - cents(due)) / 100)} more than due: GCash received ${peso(received)}, but the ${what} is ${peso(due)}. Check with the buyer before marking it.`]
  return []
}

function nameFits(masked: string | null, fullName: string | null): boolean {
  if (!masked || !fullName) return false
  const m = masked.toUpperCase().replace(/[^A-Z\s.]/g, "").trim()
  const words = fullName.toUpperCase().replace(/[^A-Z\s]/g, " ").split(/\s+/).filter(Boolean)
  if (words.length < 2 || m.length < 3) return false
  return m.startsWith(words[0].slice(0, 2)) && m.replace(/[.\s]+$/, "").endsWith(words[words.length - 1][0])
}

export type GcashRow = { ref: string; at: string; amount: number }
export type Receipt = { ref: string | null; amount: number | null; paidAt: string | null; toNumber: string | null; toName: string | null }
export type Account = { number: string; name: string | null }

/** Why this payment can’t be marked paid automatically (empty = mark it paid) */
export function matchProblems(row: GcashRow | null, receipt: Receipt, account: Account, total: number, plan: Plan, alreadyPaid = 0): string[] {
  if (!receipt.ref) return ["The receipt couldn’t be read (no reference no.), so it can’t be checked automatically."]
  if (!row || row.ref !== receipt.ref) return [`Reference no. ${receipt.ref} isn’t in this GCash history.`]
  const why = amountProblems(row.amount, dueFor(total, plan, alreadyPaid), planLabel(plan))
  // Same as gcash_receipt_vs_row(): every part must be readable AND agree
  if (receipt.amount == null) why.push("The amount on the receipt couldn’t be read.")
  else if (cents(receipt.amount) !== cents(row.amount)) why.push(`The receipt shows ${peso(receipt.amount)}, but GCash shows ${peso(row.amount)}.`)
  if (!receipt.paidAt) why.push("The date and time on the receipt couldn’t be read.")
  else if (receipt.paidAt.slice(0, 16) !== row.at.slice(0, 16)) why.push("The receipt time isn’t the GCash time.")
  if (!receipt.toNumber) why.push("The number on the receipt couldn’t be read.")
  else if (receipt.toNumber !== account.number) why.push(`The receipt was sent to ${receipt.toNumber}, not ${account.number}.`)
  if (!account.name) why.push("This GCash account has no registered name yet, so receipts can’t be fully checked.")
  else if (!receipt.toName) why.push("The receiver’s name on the receipt couldn’t be read.")
  else if (!nameFits(receipt.toName, account.name)) why.push(`The receiver on the receipt (${receipt.toName}) isn’t ${account.name}.`)
  return why
}
