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

  let amount: number | null = null
  const a = all.match(/^Amount\s+([\d,]+\.\d{2})\s*$/im) ?? all.match(/^Amount\s+([\d,\s]+\.\s?\d{2})/im)
  if (a) amount = Math.round(Number(a[1].replace(/[\s,]/g, "")) * 100) / 100

  let ref: string | null = null
  const r = all.match(/Ref\.?\s*No\.?\s*:?\s*([\d\s]{13,20})/i)
  if (r) {
    const digits = r[1].replace(/\D/g, "")
    if (digits.length >= 13) ref = digits.slice(0, 13)
  }

  let paidAt: string | null = null
  const d = all.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*([AP])\.?\s?M/i)
  if (d) {
    let h = Number(d[4]) % 12
    if (d[6].toUpperCase() === "P") h += 12
    paidAt = `${d[3]}-${MONTHS[d[1].slice(0, 3).toLowerCase()]}-${d[2].padStart(2, "0")}T${String(h).padStart(2, "0")}:${d[5]}`
  }

  let toNumber: string | null = null
  let numberLine = -1
  lines.forEach((l, i) => {
    if (toNumber) return
    const m = l.match(/\+?\s*63\s*(9\d{2})\s*(\d{3})\s*(\d{4})/)
    if (m) { toNumber = "0" + m[1] + m[2] + m[3]; numberLine = i }
  })

  // The receiver's name is the line just above the number
  let toName: string | null = null
  for (let i = numberLine - 1; i >= 0 && i >= numberLine - 2; i--) {
    const l = lines[i]
    if (/[A-Z]{2}/.test(l) && /\.\s*$|[A-Z]\.?$/.test(l) && !/GCash|Express|Send/i.test(l)) { toName = l; break }
  }

  return { amount, ref, paidAt, toNumber, toName }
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
  const label: Record<ReceiptField, string> = { amount: "amount", ref: "reference no.", paidAt: "date and time", toNumber: "number it was sent to", toName: "receiver’s name" }
  const missing = missingFields(f)
  if (missing.length) out.push("Couldn’t read the " + missing.map((k) => label[k]).join(", ") + " on the receipt.")
  if (f.amount != null && Math.abs(f.amount - expected.amount) > 0.004) out.push(`The receipt shows ${peso(f.amount)}, but ${peso(expected.amount)} is due.`)
  if (f.toNumber && expected.number && f.toNumber !== expected.number) out.push(`The money was sent to ${f.toNumber}, not to the store’s GCash ${expected.number}.`)
  if (f.toName && expected.name && !maskedNameFits(f.toName, expected.name)) out.push(`The receiver “${f.toName}” doesn’t match the store’s GCash name.`)
  return out
}
