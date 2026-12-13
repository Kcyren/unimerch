import type { Fn } from "@/lib/types"
import { matches } from "@/lib/matches"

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

// OCR reads ₱ as £, $, ¥ or €; "PHP" / "Php" / a lone P are written out by banks
// Each pattern below allows any of those in front of the amount ("1,000.00", "80. 00")
/** An amount anywhere in a line */
const MONEY = /(?:(?:PHP|Php|php|₱|£|\$|¥|€|\bP(?=\s?\d))\s*)?-?\s*((?:\d{1,3}(?:,\s?\d{3})+|\d+)\.\s?\d{2})(?!\d)/
/** "Amount 80.00" and nothing else on the line */
const AMOUNT_LINE = /^Amount\s*:?\s*(?:(?:PHP|Php|php|₱|£|\$|¥|€|\bP(?=\s?\d)))?\s*-?\s*((?:\d{1,3}(?:,\s?\d{3})+|\d+)\.\s?\d{2})(?!\d)\s*(?:PHP)?$/i
/** An amount with a currency sign but no centavos: "₱500" */
const WHOLE_PESOS = /(?:PHP|Php|php|₱|£|\$|¥|€|\bP(?=\s?\d))\s*((?:\d{1,3}(?:,\d{3})+|\d+))(?![\d.,])/
/** Only an amount on the line: "₱120.00", "-50.00" */
const AMOUNT_ALONE = /^(?:(?:PHP|Php|php|₱|£|\$|¥|€|\bP(?=\s?\d))\s*)?-?\s*((?:\d{1,3}(?:,\s?\d{3})+|\d+)\.\s?\d{2})(?!\d)\s*(?:PHP)?$/i
const toPeso = (s: string) => Math.round(Number(s.replace(/[\s,]/g, "")) * 100) / 100

/** Mobile numbers: "+63 917 000 0001", "09170000001", "0917-000-0001" */
const MOBILE = /(?<![\d])(?:\+?\s*63\s*|0)(9\d{2})[\s-]*(\d{3})[\s-]*(\d{4})(?!\d)/g

function readAmount(lines: string[]): number | null {
  const noise = /fee|charge|balance|discount|rebate|points|cash\s*back|limit/i
  // 1. "Amount 80.00" alone on its line (GCash's receipt: "Total Amount Sent ₱80.00" may read as 480.00)
  for (const l of lines) {
    const m = l.match(AMOUNT_LINE)
    if (m) return toPeso(m[1])
  }
  // 2. A labelled amount: "Transfer Amount PHP 620.00", "Amount: -80.00", "You sent 1,000.00 PHP", "Total ₱50.00";
  //    the value may be on the next line ("Amount" / "₱500.00")
  const label = /amount|you\s+sent|total|sent\s+money|money\s+sent|you\s+paid|you\s+transferred/i
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (!label.test(l) || noise.test(l)) continue
    const m = l.match(MONEY)
    if (m) return toPeso(m[1])
    const whole = l.match(WHOLE_PESOS)
    if (whole) return toPeso(whole[1])
    const next = lines[i + 1]?.match(AMOUNT_ALONE)
    if (next) return toPeso(next[1])
  }
  // 3. The amount shown big on its own line: "₱120.00", "PHP 300.00", "-50.00"
  for (const l of lines) {
    if (noise.test(l)) continue
    const m = l.match(AMOUNT_ALONE)
    if (m) return toPeso(m[1])
  }
  return null
}

/**
 * The reference number. GCash: 13 digits ("0047 485 355295"). Banks and e-wallets: their own number,
 * maybe with letters in front ("UB12345678", "PP-7788990"): the digits are kept. An InstaPay trace
 * number is preferred, as it is the one both banks know.
 */
function readRef(lines: string[], isBank: boolean): string | null {
  const labels: RegExp[] = [
    /(?:InstaPay\s+)?Trace\s*(?:No\.?|Number|#)/i,
    /Ref(?:erence)?\.?\s*(?:No\.?|Number|#|Code)/i,
    /(?:Transaction|Transfer|Txn)\s+Ref(?:erence)?\.?(?:\s*(?:No\.?|Number|ID))?/i,
    /Reference\s*ID|Ref\s*ID/i,
    /MTCN|Control\s*(?:No\.?|Number)|Tracking\s*(?:No\.?|Number)/i,
    /Confirmation\s*(?:No\.?|Number|Code)|Transfer\s*(?:#|No\.?|Number)|Invoice\s*(?:No\.?|Number)/i,
    /(?:Transaction|Txn)\s*(?:ID|No\.?|Number|#)/i,
    /^Reference\b/i,
  ]
  const valueOf = (raw: string): string | null => {
    // Letters only in front ("UB", "PP-"): the rest must be digits (spaces and dashes allowed)
    const m = raw.trim().replace(/^[:#.\s]+/, "").match(/^(?:[A-Za-z]{1,6}[\s-]?)?(\d[\d\s-]{4,30}\d)(?![A-Za-z\d])/)
    if (!m) return null
    const digits = m[1].replace(/\D/g, "")
    if (digits.length < 6) return null
    if (!isBank && digits.length >= 13) return digits.slice(0, 13)
    return digits.length <= 20 ? digits : null
  }
  for (const label of labels) {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(label)
      if (!m || m.index == null) continue
      const after = lines[i].slice(m.index + m[0].length)
      const v = valueOf(after) ?? (after.trim() === "" && lines[i + 1] ? valueOf(lines[i + 1]) : null)
      if (v) return v
    }
  }
  // No label read: a GCash reference is 13 digits; phone numbers have 11 or 12, so they're never taken for it
  const bare = lines.join("\n").match(/(?<![\d+])(\d{4}\s?\d{3}\s?\d{6})(?!\d)/)
  return bare ? bare[1].replace(/\D/g, "") : null
}

/**
 * The date and time, in the many ways apps write it: "Nov 20, 2026 5:53 PM", "Nov 20,2026 5:53 PM"
 * (OCR drops the space), "November 20 2026 at 05:53 PM", "20 Nov 2026, 17:53", "20-Nov-2026 5:53 PM",
 * "11/20/2026 05:53 PM", "20/11/2026 17:53", "2026-11-20 17:53:41". The time may come before the date.
 */
function readDateTime(all: string): string | null {
  const mon = (s: string) => Number(MONTHS[s.slice(0, 3).toLowerCase()])
  type D = { y: number; m: number; d: number; start: number; end: number }
  const dates: D[] = []
  const add = (re: RegExp, pick: Fn<[m: RegExpExecArray], [number, number, number]>) => {
    for (const m of all.matchAll(re)) {
      const [y, mo, d] = pick(m)
      if (y >= 2020 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) dates.push({ y, m: mo, d, start: m.index, end: m.index + m[0].length })
    }
  }
  add(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*(\d{1,2})(?:,\s*|\s+)(\d{4})/gi, (m) => [Number(m[3]), mon(m[1]), Number(m[2])])
  add(/\b(\d{1,2})[\s-]+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?[\s-,]+(\d{4})/gi, (m) => [Number(m[3]), mon(m[2]), Number(m[1])])
  add(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/gi, (m) => [Number(m[1]), Number(m[2]), Number(m[3])])
  // 11/22/2026 (month first, as in the Philippines) or 22/11/2026 when the first number can't be a month
  add(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/gi, (m) => {
    const a = Number(m[1]), b = Number(m[2])
    return a > 12 ? [Number(m[3]), b, a] : [Number(m[3]), a, b]
  })
  dates.sort((p, q) => p.start - q.start)
  const clock = (h: number, mm: string, ap?: string): string | null => {
    if (ap) { if (h < 1 || h > 12) return null; h = (h % 12) + (ap.toUpperCase() === "P" ? 12 : 0) }
    if (h > 23 || Number(mm) > 59) return null
    return `${String(h).padStart(2, "0")}:${mm}`
  }
  for (const d of dates) {
    const after = all.slice(d.end).match(TIME_AFTER_DATE)
    const before = all.slice(Math.max(0, d.start - 16), d.start).match(TIME_BEFORE_DATE)
    const t = after ? clock(Number(after[1]), after[2], after[3]) : before ? clock(Number(before[1]), before[2], before[3]) : null
    if (t) return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}T${t}`
  }
  return null
}

/** The time right after ("5:53 PM", "at 17:53:41") or right before ("5:53 PM on") the date */
const TIME_AFTER_DATE = /^[,\s|•·-]*(?:at\s+)?(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([AP])\.?\s?M\b\.?)?/i
const TIME_BEFORE_DATE = /(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([AP])\.?\s?M\b\.?)?[,\s|•·-]*(?:on\s+)?$/i

/** Any of SENDING_BANKS (keep the two in step), then maybe its account number */
const BANK_NAME = /\b(MariBank|ShopeePay|Maya|PayMaya|GoTyme|SeaBank|Tonik|CIMB|UnionBank|BPI|BDO|Metrobank|Landbank|PNB|RCBC|Security\s*Bank|China\s*Bank|Chinabank|EastWest|PSBank|AUB|Bank\s*of\s*Commerce|DBP|UCPB|Robinsons\s*Bank|Sterling\s*Bank|Coins\.ph|GrabPay|Komo|OwnBank|Western\s*Union|Wise|Remitly|MoneyGram|WorldRemit|Xoom|Ria|Palawan|Cebuana|M\s*Lhuillier|LBC)\b\s*:?\s*([\d*•xX\s-]{4,24}\d)?/i

function readPhoneNumbers(lines: string[], bank: string | null, bankMatch: RegExpMatchArray | null) {
  let toNumber: string | null = null
  let numberLine = -1
  lines.forEach((l, i) => {
    if (toNumber || matches(l, /^(?:from|source|sender|debit)/i)) return
    for (const m of l.matchAll(MOBILE)) {
      if (matches(l.slice(0, m.index), /from\s*:?\s*$/i)) continue
      toNumber = "0" + m[1] + m[2] + m[3]; numberLine = i; break
    }
  })

  // The receiver's name is the line just above the number (GCash's receipt: "CY•••E JA•E T.")
  let toName: string | null = null
  for (let i = numberLine - 1; i >= 0 && i >= numberLine - 2; i--) {
    const l = lines[i]
    if (/[A-Z]{2}/.test(l) && /\.\s*$|[A-Z]\.?$/.test(l) && !/GCash|Express|Send|Account|Recipient|Number/i.test(l)) { toName = l; break }
  }

  // The last 4 digits of the account it came from: "MariBank: 16836107852", "From Savings ****1234",
  // "Source Account SA *******5678"
  let fromLast4: string | null = null
  if (bank) {
    const raw = bankMatch?.[2] ?? ""
    const digits = raw.match(MOBILE) ? "" : raw.replace(/\D/g, "")
    if (digits.length >= 4) fromLast4 = digits.slice(-4)
    for (const l of lines) {
      if (fromLast4) break
      if (!/^(?:(?:transfer\s+)?from|source|sender|debit|pay\s+from|send\s+from)/i.test(l) || l.match(MOBILE)) continue
      const m = l.match(/(\d[\d\s-]*\d|\d)\s*$/)
      const d = m ? m[1].replace(/\D/g, "") : ""
      if (d.length >= 4) fromLast4 = d.slice(-4)
    }
  }
  return { toNumber, toName, fromLast4 }
}

export function parseReceiptText(text: string): ReceiptFields {
  // A receipt is short: a very long text (a photo of something else) is cut so reading it stays quick
  const lines = text.slice(0, 20_000).split(/\r?\n/).map((l) => l.trim().slice(0, 500)).filter(Boolean)
  const all = lines.join("\n")
  const flat = all.replace(/\s+/g, " ")

  // Paid from a bank or e-wallet: its name (the one written first: the app's own name is at the top)
  const bankMatch = flat.match(BANK_NAME)
  let bank = bankMatch ? SENDING_BANKS.find((b) => bankKey(b) === bankKey(bankMatch[1])) ?? null : null
  if (!bank && /\b(InstaPay|PESONet)\b/i.test(flat)) bank = "Bank"

  const amount = readAmount(lines)
  const ref = readRef(lines, bank != null)
  const paidAt = readDateTime(all)

  // The number it was sent to: not the one after "from" (Transaction Details: "Transfer from 0917… to 0935…")
  let { toNumber, toName, fromLast4 } = readPhoneNumbers(lines, bank, bankMatch)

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
