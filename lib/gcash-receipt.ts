/**
 * A GCash receipt screenshot ("Sent via GCash" / Express Send), read by OCR → its fields.
 *
 *   CY•••E JA•E T.            ← receiver, masked by GCash
 *   +63 935 168 2673          ← the number the money went to
 *   Amount            80.00
 *   Total Amount Sent ₱80.00  ← OCR often misreads ₱ (as £ or 4), so "Amount" is used
 *   Ref No. 0047 485 355295   Nov 20, 2026 5:53 PM
 *
 * The Ref No. is exactly the "Reference No." in the store's GCash Transaction History, and the
 * date and time match it to the minute.
 *
 * No imports (tests run this file directly); the OCR itself runs in lib/receipt-ocr.ts.
 */

export type ReceiptFields = {
  amount: number | null
  ref: string | null
  /** Philippine time, "YYYY-MM-DDTHH:MM" */
  paidAt: string | null
  /** 09xxxxxxxxx */
  toNumber: string | null
  /** As printed, e.g. "CY•••E JA•E T." (OCR turns the dots into letters) */
  toName: string | null
}

export type ReceiptField = keyof ReceiptFields

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" }

export function parseReceiptText(text: string): ReceiptFields {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const all = lines.join("\n")

  // "Amount 80.00" (receipt) or "Amount PHP 80.00" / "Amount ₱80.00" / "Amount: -80.00" (Transaction
  // Details). A misread ₱ is never taken as a digit: only PHP, ₱ and a lone P are skipped.
  let amount: number | null = null
  const a = all.match(/^Amount\s*:?\s*(?:PHP|₱|P(?=\s?\d))?\s*-?\s*([\d,]+\.\d{2})\s*$/im) ?? all.match(/^Amount\s*:?\s*(?:PHP|₱|P(?=\s?\d))?\s*-?\s*([\d,\s]+\.\s?\d{2})/im)
  // Other apps (paying into GCash from a bank): "Transfer Amount PHP 620.00", "Amount Sent: ₱620.00" —
  // only with PHP / ₱ written, so a misread ₱ (as 4) is never part of the number
  const a2 = a ? null : all.match(/^(?:Transfer|Total|Send)?\s*Amount(?:\s+(?:Sent|Paid|Transferred))?\s*:?\s*(?:PHP|₱)\s*-?\s*([\d,]+\.\d{2})/im)
  const am = a ?? a2
  if (am) amount = Math.round(Number(am[1].replace(/[\s,]/g, "")) * 100) / 100

  // "Ref No. 0047 485 355295", "Ref. No.:", "Reference No.", "Reference Number" — on the same line or the next
  let ref: string | null = null
  const r = all.match(/Ref(?:erence)?\.?\s*(?:No\.?|Number|#)\s*:?\s*([\d\s]{13,24})/i)
  if (r) {
    const digits = r[1].replace(/\D/g, "")
    if (digits.length >= 13) ref = digits.slice(0, 13)
  }
  // No label read: a GCash reference is 13 digits ("7046980451537" or "0047 485 355295"); phone
  // numbers have 11 or 12, so they're never taken for it
  if (!ref) {
    const bare = all.match(/(?<![\d+])(\d{4}\s?\d{3}\s?\d{6})(?!\d)/)
    if (bare) ref = bare[1].replace(/\D/g, "")
  }

  // "Nov 20, 2026 5:53 PM", "Nov 20, 2026, 5:53 PM", "November 20 2026 05:53 PM", "20 Nov 2026 5:53 PM"
  let paidAt: string | null = null
  const at = (y: string, mon: string, day: string, hh: string, mm: string, ap: string) => {
    let h = Number(hh) % 12
    if (ap.toUpperCase() === "P") h += 12
    return `${y}-${MONTHS[mon.slice(0, 3).toLowerCase()]}-${day.padStart(2, "0")}T${String(h).padStart(2, "0")}:${mm}`
  }
  const M = "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?"
  const d = all.match(new RegExp(`\\b${M}\\s+(\\d{1,2}),?\\s+(\\d{4}),?\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})\\s*([AP])\\.?\\s?M`, "i"))
  const d2 = d ? null : all.match(new RegExp(`\\b(\\d{1,2})\\s+${M}\\s+(\\d{4}),?\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})\\s*([AP])\\.?\\s?M`, "i"))
  if (d) paidAt = at(d[3], d[1], d[2], d[4], d[5], d[6])
  else if (d2) paidAt = at(d2[3], d2[2], d2[1], d2[4], d2[5], d2[6])

  let toNumber: string | null = null
  let numberLine = -1
  lines.forEach((l, i) => {
    if (toNumber) return
    const m = l.match(/\+?\s*63\s*(9\d{2})\s*(\d{3})\s*(\d{4})/)
    if (m) { toNumber = "0" + m[1] + m[2] + m[3]; numberLine = i }
  })
  // GCash "Transaction Details": "Transfer from 09351682673 to 09561167824" (maybe on two lines) — the "to" one
  if (!toNumber) {
    const t = all.match(/\bto\s+(09\d{2})\s*(\d{3})\s*(\d{4})\b/i)
    if (t) toNumber = t[1] + t[2] + t[3]
  }

  // The receiver's name is the line just above the number
  let toName: string | null = null
  for (let i = numberLine - 1; i >= 0 && i >= numberLine - 2; i--) {
    const l = lines[i]
    if (/[A-Z]{2}/.test(l) && /\.\s*$|[A-Z]\.?$/.test(l) && !/GCash|Express|Send/i.test(l)) { toName = l; break }
  }

  return { amount, ref, paidAt, toNumber, toName }
}

/**
 * Two screenshots of one payment (e.g. GCash's "Transaction Details" and the "Send Money" receipt):
 * each detail is taken from the first one that shows it. Two different payments (their reference
 * numbers or amounts disagree) can't be combined: the reason is returned instead.
 */
export function mergeReceipts(list: ReceiptFields[]): { fields: ReceiptFields; conflict: string | null } {
  const keys = ["amount", "ref", "paidAt", "toNumber", "toName"] as const
  const fields = { amount: null, ref: null, paidAt: null, toNumber: null, toName: null } as ReceiptFields
  for (const f of list) for (const k of keys) if (fields[k] == null && f[k] != null) (fields as Record<string, unknown>)[k] = f[k]
  const refs = new Set(list.map((f) => f.ref).filter(Boolean))
  const amounts = new Set(list.map((f) => f.amount).filter((n) => n != null))
  const conflict = refs.size > 1 ? "The two screenshots show different reference numbers: they're two different payments."
    : amounts.size > 1 ? "The two screenshots show different amounts: they're two different payments." : null
  return { fields, conflict }
}

/** What the buyer typed when they couldn't upload a screenshot → cleaned fields, or the reason it can't be used */
export function typedReceipt(input: { ref: string; amount: string; paidAt?: string }): { fields: ReceiptFields } | { error: string } {
  const ref = input.ref.replace(/\D/g, "")
  if (ref.length !== 13) return { error: "The Reference No. has 13 digits (e.g. 0047 485 355295)." }
  const amount = Math.round(Number(input.amount.replace(/[^\d.]/g, "")) * 100) / 100
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Type the amount you sent, e.g. 80.00." }
  const paidAt = input.paidAt && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input.paidAt) ? input.paidAt : null
  return { fields: { amount, ref, paidAt, toNumber: null, toName: null } }
}

/** Which fields couldn't be read */
export function missingFields(f: ReceiptFields): ReceiptField[] {
  return (["amount", "ref", "paidAt", "toNumber", "toName"] as const).filter((k) => f[k] == null)
}

/**
 * Does the masked name on the receipt fit the account holder's name?
 * GCash shows the first two letters of the first name and the initial of the last name
 * ("CY•••E JA•E T." for Cyrene Jane T…); the dots in between are unreliable after OCR.
 */
export function maskedNameFits(masked: string | null, fullName: string | null): boolean {
  if (!masked || !fullName) return false
  const m = masked.toUpperCase().replace(/[^A-Z\s.]/g, "").trim()
  const words = fullName.toUpperCase().replace(/[^A-Z\s]/g, " ").split(/\s+/).filter(Boolean)
  if (words.length < 2 || m.length < 3) return false
  const first2 = words[0].slice(0, 2)
  const lastInitial = words[words.length - 1][0]
  const tail = m.replace(/[.\s]+$/, "")
  return m.startsWith(first2) && tail.endsWith(lastInitial)
}

/** "₱1,081.00" */
export function peso(n: number): string {
  return "₱" + n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** "2026-11-20T17:53" → "Nov 20, 2026 5:53 PM" */
export function showDateTime(iso: string | null): string {
  if (!iso) return "—"
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
  if (!m) return iso
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  const h = Number(m[4])
  return `${months[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]} ${h % 12 || 12}:${m[5]} ${h < 12 ? "AM" : "PM"}`
}

/**
 * Checks the scanned receipt against what the buyer must pay and the account shown at checkout.
 * Returns the reasons it doesn't fit (empty = it fits). The store's GCash history decides in the end.
 */
export function receiptProblems(
  f: ReceiptFields,
  expected: { amount: number; number: string | null; name: string | null },
): string[] {
  const out: string[] = []
  // Only the Reference No. and the amount are needed (scripts/99); the date and time, the number and
  // the name are checked when the screenshot shows them (Transaction Details and bank apps don't all)
  const label: Record<ReceiptField, string> = { amount: "amount", ref: "reference no.", paidAt: "date and time", toNumber: "number it was sent to", toName: "receiver’s name" }
  const missing = missingFields(f).filter((k) => k === "amount" || k === "ref")
  if (missing.length) out.push("Couldn’t read the " + missing.map((k) => label[k]).join(" and ") + " on the screenshot.")
  if (f.amount != null && Math.abs(f.amount - expected.amount) > 0.004) out.push(`The receipt shows ${peso(f.amount)}, but ${peso(expected.amount)} is due.`)
  if (f.toNumber && expected.number && f.toNumber !== expected.number) out.push(`The money was sent to ${f.toNumber}, not to the store’s GCash ${expected.number}.`)
  if (f.toName && expected.name && !maskedNameFits(f.toName, expected.name)) out.push(`The receiver “${f.toName}” doesn’t match the store’s GCash name.`)
  return out
}
