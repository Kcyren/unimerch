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
  /** Paid from a bank or e-wallet into GCash (InstaPay): its name as GCash writes it, e.g. "MariBank" */
  bank?: string | null
  /** …and the last 4 digits of the account it came from ("MariBank: 16836107852" → "7852") */
  fromLast4?: string | null
}

/**
 * Banks and e-wallets that send money into GCash (InstaPay / PESONet), named the way GCash's history
 * writes them ("Received GCash from MariBank with account ending in 7852"). Matched without spaces/case.
 */
export const SENDING_BANKS = [
  "MariBank", "ShopeePay", "Maya", "PayMaya", "GoTyme", "SeaBank", "Tonik", "CIMB", "UnionBank", "BPI", "BDO",
  "Metrobank", "Landbank", "PNB", "RCBC", "Security Bank", "China Bank", "Chinabank", "EastWest", "PSBank",
  "AUB", "Bank of Commerce", "DBP", "UCPB", "Robinsons Bank", "Sterling Bank", "Coins.ph", "GrabPay", "Komo", "OwnBank",
  // Remittances: GCash's history only says "Received Remittance", so these are shown to the store to confirm
  "Western Union", "Wise", "Remitly", "MoneyGram", "WorldRemit", "Xoom", "Ria", "Palawan", "Cebuana", "M Lhuillier", "LBC",
]
export const bankKey = (name: string | null | undefined) => (name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")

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
  const r = all.match(/Ref(?:erence)?\.?\s*(?:No\.?|Number|#)\s*:?\s*([\d ]{6,24})/i)
  if (r) {
    const digits = r[1].replace(/\D/g, "")
    if (digits.length >= 13) ref = digits.slice(0, 13)
    else if (digits.length >= 6) ref = digits // a bank's own reference number
  }
  // No label read: a GCash reference is 13 digits ("7046980451537" or "0047 485 355295"); phone
  // numbers have 11 or 12, so they're never taken for it
  if (!ref) {
    const bare = all.match(/(?<![\d+])(\d{4}\s?\d{3}\s?\d{6})(?!\d)/)
    if (bare) ref = bare[1].replace(/\D/g, "")
  }

  // "Nov 20, 2026 5:53 PM", "Nov 20,2026 5:53 PM" (OCR drops the space), "Nov 20, 2026, 5:53 PM", "November 20 2026 05:53 PM", "20 Nov 2026 5:53 PM"
  let paidAt: string | null = null
  const at = (y: string, mon: string, day: string, hh: string, mm: string, ap: string) => {
    let h = Number(hh) % 12
    if (ap.toUpperCase() === "P") h += 12
    return `${y}-${MONTHS[mon.slice(0, 3).toLowerCase()]}-${day.padStart(2, "0")}T${String(h).padStart(2, "0")}:${mm}`
  }
  const M = "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?"
  const d = all.match(new RegExp(`\\b${M}\\s+(\\d{1,2})(?:,\\s*|\\s+)(\\d{4}),?\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})\\s*([AP])\\.?\\s?M`, "i"))
  const d2 = d ? null : all.match(new RegExp(`\\b(\\d{1,2})\\s+${M}\\s+(\\d{4}),?\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})\\s*([AP])\\.?\\s?M`, "i"))
  if (d) paidAt = at(d[3], d[1], d[2], d[4], d[5], d[6])
  else if (d2) paidAt = at(d2[3], d2[2], d2[1], d2[4], d2[5], d2[6])
  else {
    // Bank apps use a 24-hour clock: "22 Nov 2026, 18:33" or "Nov 22, 2026 18:33" (no AM / PM)
    const at24 = (y: string, mon: string, day: string, hh: string, mm: string) =>
      `${y}-${MONTHS[mon.slice(0, 3).toLowerCase()]}-${day.padStart(2, "0")}T${hh.padStart(2, "0")}:${mm}`
    const e1 = all.match(new RegExp(`\\b(\\d{1,2})\\s+${M}\\s+(\\d{4}),?\\s+(\\d{1,2}):(\\d{2})(?!\\s*[AP]\\.?\\s?M)`, "i"))
    const e2 = e1 ? null : all.match(new RegExp(`\\b${M}\\s+(\\d{1,2})(?:,\\s*|\\s+)(\\d{4}),?\\s+(\\d{1,2}):(\\d{2})(?!\\s*[AP]\\.?\\s?M)`, "i"))
    if (e1 && Number(e1[4]) < 24) paidAt = at24(e1[3], e1[2], e1[1], e1[4], e1[5])
    else if (e2 && Number(e2[4]) < 24) paidAt = at24(e2[3], e2[1], e2[2], e2[4], e2[5])
  }

  let toNumber: string | null = null
  let numberLine = -1
  lines.forEach((l, i) => {
    if (toNumber) return
    const m = l.match(/\+?\s*63\s*(9\d{2})\s*(\d{3})\s*(\d{4})/)
    if (m) { toNumber = "0" + m[1] + m[2] + m[3]; numberLine = i }
  })
  if (!toNumber) {
    const acct = all.match(/Acc(?:ou)?n?t\.?\s*(?:No\.?|Number)\s*:?\s*(09\d{2})\s*(\d{3})\s*(\d{4})\b/i)
    if (acct) toNumber = acct[1] + acct[2] + acct[3]
  }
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

  let bank: string | null = null
  let fromLast4: string | null = null
  const flat = all.replace(/\s+/g, " ")
  for (const b of SENDING_BANKS) {
    const re = new RegExp(`\\b${b.replace(/[.]/g, "\\.").replace(/ /g, "\\s*")}\\b\\s*:?\\s*([\\d*•xX\\s-]{4,24}\\d)?`, "i")
    const m = flat.match(re)
    if (m) {
      bank = b
      const digits = (m[1] ?? "").replace(/\D/g, "")
      if (digits.length >= 4) fromLast4 = digits.slice(-4)
      break
    }
  }
  // Paid from a bank: a GCash 13-digit reference isn't what the bank shows
  if (!bank && /\b(InstaPay|PESONet)\b/i.test(flat)) bank = "Bank"

  return { amount, ref, paidAt, toNumber, toName, bank, fromLast4 }
}

/**
 * Two screenshots of one payment (e.g. GCash's "Transaction Details" and the "Send Money" receipt):
 * each detail is taken from the first one that shows it. Two different payments (their reference
 * numbers or amounts disagree) can't be combined: the reason is returned instead.
 */
export function mergeReceipts(list: ReceiptFields[]): { fields: ReceiptFields; conflict: string | null } {
  const keys = ["amount", "ref", "paidAt", "toNumber", "toName", "bank", "fromLast4"] as const
  const fields = { amount: null, ref: null, paidAt: null, toNumber: null, toName: null, bank: null, fromLast4: null } as ReceiptFields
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
  // GCash: 13 digits. Paid from a bank (InstaPay): the bank's own number, often shorter (e.g. 829460)
  if (ref.length < 6 || ref.length > 20) return { error: "Type the Reference No. from your receipt (GCash: 13 digits, e.g. 0047 485 355295; bank: at least 6 digits)." }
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

/** "Cyrene Jane Tan" → "CY•••E JA•E T.", the way GCash hides the account name */
export function maskName(fullName: string): string {
  const words = fullName.toUpperCase().replace(/[^A-Z\s]/g, " ").split(/\s+/).filter(Boolean)
  if (words.length < 2) return words[0] ?? ""
  const hide = (w: string) => (w.length <= 3 ? w : w.slice(0, 2) + "•".repeat(w.length - 3) + w.slice(-1))
  return [...words.slice(0, -1).map(hide), words[words.length - 1][0] + "."].join(" ")
}

/**
 * The receiver to show the buyer. OCR reads GCash's dots as letters ("CYeeoE JACET."), so a name that
 * fits the store's is shown the way GCash writes it. Screens without the name (Transaction Details)
 * still name the receiver when the number is the store's.
 */
export function shownReceiver(f: Pick<ReceiptFields, "toName" | "toNumber">, store: { number: string | null; name: string | null }):
  { name: string; fromNumber: boolean } | null {
  const digits = (s: string | null) => (s ?? "").replace(/\D/g, "").replace(/^63/, "0")
  if (f.toName) {
    if (store.name && maskedNameFits(f.toName, store.name)) return { name: maskName(store.name), fromNumber: false }
    return { name: f.toName.replace(/[a-z•*°·]/g, "•"), fromNumber: false }
  }
  if (store.name && f.toNumber && store.number && digits(f.toNumber) === digits(store.number)) return { name: maskName(store.name), fromNumber: true }
  return null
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
  const label: Record<ReceiptField, string> = { amount: "amount", ref: "reference no.", paidAt: "date and time", toNumber: "number it was sent to", toName: "receiver’s name", bank: "bank", fromLast4: "account it came from" }
  const missing = missingFields(f).filter((k) => k === "amount" || k === "ref")
  if (missing.length) out.push("Couldn’t read the " + missing.map((k) => label[k]).join(" and ") + " on the screenshot.")
  if (f.amount != null && Math.abs(f.amount - expected.amount) > 0.004) out.push(`The receipt shows ${peso(f.amount)}, but ${peso(expected.amount)} is due.`)
  if (f.toNumber && expected.number && f.toNumber !== expected.number) out.push(`The money was sent to ${f.toNumber}, not to the store’s GCash ${expected.number}.`)
  if (f.toName && expected.name && !maskedNameFits(f.toName, expected.name)) out.push(`The receiver “${f.toName}” doesn’t match the store’s GCash name.`)
  return out
}
