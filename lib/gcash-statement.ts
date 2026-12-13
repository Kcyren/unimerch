/**
 * GCash Transaction History (the password-protected PDF GCash e-mails) → rows.
 *
 * The PDF is a table: Date and Time | Description | Reference No. | Debit | Credit | Balance.
 * Money a buyer sends the store is CREDIT ("Transfer from 09xxxxxxxxx to <store number>");
 * DEBIT is money the account sent out. Amounts are right-aligned, so each amount is put in the
 * column whose heading ends nearest to where the amount ends. A long description wraps onto two
 * lines placed just above and below the row's date.
 *
 * The reading is checked before anything is trusted: every row's balance must equal the previous
 * balance + credit − debit, and the sums must equal the Total Debit / Total Credit printed at the end.
 *
 * No imports: the PDF is opened by lib/gcash-pdf.ts (browser), and tests run this file directly.
 */

export type PdfTextItem = { str: string; x: number; right: number; y: number; page: number }

export type StatementRow = {
  /** Philippine time, "YYYY-MM-DDTHH:MM" */
  at: string
  description: string
  ref: string
  debit: number | null
  credit: number | null
  balance: number | null
  /** "Transfer from A to B": the sender and the receiver */
  fromNumber: string | null
  toNumber: string | null
}

export type Statement = {
  from: string | null
  to: string | null
  rows: StatementRow[]
  startBalance: number | null
  endBalance: number | null
  totalDebit: number | null
  totalCredit: number | null
  /** Empty when the file was read completely and every check passed */
  problems: string[]
  /** Amounts read in the wrong column and put right by GCash's printed balance (shown to the store) */
  corrections: string[]
}

const DATE_TIME = /^(\d{4}-\d{2}-\d{2}) (\d{1,2}):(\d{2}) ([AP]M)$/
const AMOUNT = /^-?[\d,]+\.\d{2}$/
const REF = /^\d{10,16}$/
const LABELS = ["STARTING BALANCE", "ENDING BALANCE", "Total Debit", "Total Credit"]
const HEADINGS = ["Date and Time", "Description", "Reference No.", "Debit", "Credit", "Balance", "GCash Transaction History"]

export function toAmount(s: string): number {
  return Math.round(Number(s.replace(/,/g, "")) * 100) / 100
}

/** "2026-11-20 05:53 PM" → "2026-11-20T17:53" */
export function toLocalIso(dateTime: string): string | null {
  const m = dateTime.trim().match(DATE_TIME)
  if (!m) return null
  let h = Number(m[2]) % 12
  if (m[4] === "PM") h += 12
  return `${m[1]}T${String(h).padStart(2, "0")}:${m[3]}`
}

/** "Transfer from 09393953538 to 09351682673" → both numbers */
export function transferNumbers(description: string): { from: string; to: string } | null {
  const m = description.match(/Transfer from (0\d{10}) to (0\d{10})/)
  return m ? { from: m[1], to: m[2] } : null
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.005

function assignItemsToRows({ onPage, anchors, period, rowItems }: { onPage: { str: string; x: number; right: number; y: number; page: number }[]; anchors: { str: string; x: number; right: number; y: number; page: number }[]; period: { from: string; to: string } | null; rowItems: Map<{ str: string; x: number; right: number; y: number; page: number }, { str: string; x: number; right: number; y: number; page: number }[]> }) {
  for (const i of onPage) {
    if (anchors.includes(i) || HEADINGS.includes(i.str) || LABELS.includes(i.str)) continue
    if (period && /^\d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}$/.test(i.str)) continue
    if (LABELS.some((l) => { const li = onPage.find((x) => x.str === l); return li && Math.abs(li.y - i.y) < 1 })) continue
    let best: (typeof anchors)[number] | null = null
    for (const a of anchors) if (Math.abs(a.y - i.y) <= 6 && (!best || Math.abs(a.y - i.y) < Math.abs(best.y - i.y))) best = a
    if (best) rowItems.get(best)?.push(i)
  }
}

function readPageRows({ onPage, anchors, period, rowItems, e, problems, rows }: { onPage: { str: string; x: number; right: number; y: number; page: number }[]; anchors: { str: string; x: number; right: number; y: number; page: number }[]; period: { from: string; to: string } | null; rowItems: Map<{ str: string; x: number; right: number; y: number; page: number }, { str: string; x: number; right: number; y: number; page: number }[]>; e: { debit: number; credit: number; balance: number; ref: number }; problems: string[]; rows: StatementRow[] }) {
  assignItemsToRows({ onPage, anchors, period, rowItems })

  for (const a of anchors) {
    const parts = rowItems.get(a) ?? []
    const row: StatementRow = { at: toLocalIso(a.str) ?? a.str, description: "", ref: "", debit: null, credit: null, balance: null, fromNumber: null, toNumber: null }
    const desc: typeof parts = []
    for (const p of parts) {
      if (AMOUNT.test(p.str) && p.x > e.ref) {
        const col = (["debit", "credit", "balance"] as const)
          .map((k) => ({ k, gap: Math.abs(p.right - e[k]) }))
          .sort((x, y) => x.gap - y.gap)[0].k
        row[col] = toAmount(p.str)
      } else if (REF.test(p.str) && Math.abs((p.x + p.right) / 2 - e.ref) < 40) {
        row.ref = p.str
      } else {
        desc.push(p)
      }
    }
    row.description = desc.sort((x, y) => y.y - x.y || x.x - y.x).map((p) => p.str).join(" ").replace(/\s+/g, " ").trim()
    const t = transferNumbers(row.description)
    if (t) { row.fromNumber = t.from; row.toNumber = t.to }
    if (!row.ref) problems.push(`A row on ${a.str} has no reference number.`)
    if (row.debit == null && row.credit == null) problems.push(`A row on ${a.str} has no amount.`)
    rows.push(row)
  }
}

function readStatement(all: PdfTextItem[]) {
  const problems: string[] = []
  const items = all.filter((i) => i.str.trim() !== "").map((i) => ({ ...i, str: i.str.trim() }))
  let period: { from: string; to: string } | null = null
  for (const i of items) {
    const m = i.str.match(/^(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/)
    if (m) { period = { from: m[1], to: m[2] }; break }
  }

  // Column edges come from the headings (they repeat on every page; the first ones are kept if a page has none)
  let edges: { debit: number; credit: number; balance: number; ref: number } | null = null
  const rows: StatementRow[] = []
  const labelValues: Record<string, number> = {}
  const pages = [...new Set(items.map((i) => i.page))].sort((a, b) => a - b)

  for (const page of pages) {
    const onPage = items.filter((i) => i.page === page)
    const head = (name: string) => onPage.find((i) => i.str === name)
    const d = head("Debit"), c = head("Credit"), b = head("Balance"), r = head("Reference No.")
    if (d && c && b && r) edges = { debit: d.right, credit: c.right, balance: b.right, ref: (r.x + r.right) / 2 }
    if (!edges) { problems.push("The Debit, Credit and Balance columns weren’t found. Is this a GCash Transaction History?"); break }
    const e = edges

    const anchors = onPage.filter((i) => DATE_TIME.test(i.str)).sort((a, b) => b.y - a.y)
    const rowItems = new Map<(typeof anchors)[number], typeof onPage>()
    anchors.forEach((a) => rowItems.set(a, []))

    // Totals and balances: a label and the amount on the same line
    for (const label of LABELS) {
      const l = onPage.find((i) => i.str === label)
      if (!l) continue
      const v = onPage.find((i) => AMOUNT.test(i.str) && Math.abs(i.y - l.y) < 1)
      if (v) labelValues[label] = toAmount(v.str)
    }

    readPageRows({ onPage, anchors, period, rowItems, e, problems, rows })
  }

  const st: Statement = {
    from: period?.from ?? null, to: period?.to ?? null, rows,
    startBalance: labelValues["STARTING BALANCE"] ?? null, endBalance: labelValues["ENDING BALANCE"] ?? null,
    totalDebit: labelValues["Total Debit"] ?? null, totalCredit: labelValues["Total Credit"] ?? null,
    problems,
    corrections: [],
  }
  return { problems, rows, st }
}

function fixAmountSides({ rows, bal, corrections, balanceGaps }: { rows: StatementRow[]; bal: number; corrections: string[]; balanceGaps: { after: string; read: number; expected: number }[] }) {
  for (const row of rows) {
    const before = bal
    bal = Math.round((before + (row.credit ?? 0) - (row.debit ?? 0)) * 100) / 100
    // An amount read in the wrong column (money in taken as money out, or the other way): the
    // printed balance says which side it is. Swapped only when that makes the balance exact, and
    // the file's Total Debit / Total Credit below must still add up afterwards.
    const oneSide = (row.debit != null) !== (row.credit != null)
    if (row.balance != null && !near(bal, row.balance) && oneSide) {
      const swapped = Math.round((before + (row.debit ?? 0) - (row.credit ?? 0)) * 100) / 100
      if (near(swapped, row.balance)) {
        [row.debit, row.credit] = [row.credit, row.debit]
        bal = swapped
        corrections.push(`₱${(row.credit ?? row.debit ?? 0).toFixed(2)} (Ref. ${row.ref || row.at}) was fixed: it is money ${row.credit ? "received" : "sent out"}, as the GCash balance shows.`)
      }
    }
    if (row.balance != null && !near(bal, row.balance)) {
      balanceGaps.push({ after: row.ref || row.at, read: row.balance, expected: bal })
      bal = row.balance
    }
  }
  return bal
}

function readAndCheckStatement(all: PdfTextItem[]) {
  const { problems, rows, st } = readStatement(all)
  const corrections = st.corrections

  // Checks: the running balance and the printed totals
  const balanceGaps: { after: string; read: number; expected: number }[] = []
  let endGap = false
  if (st.startBalance != null) {
    let bal = st.startBalance
    bal = fixAmountSides({ rows, bal, corrections, balanceGaps })
    if (st.endBalance != null && !near(bal, st.endBalance)) endGap = true
  }
  const sum = (k: "debit" | "credit") => Math.round(rows.reduce((s, r) => s + (r[k] ?? 0), 0) * 100) / 100
  if (st.totalDebit != null && !near(sum("debit"), st.totalDebit)) problems.push(`Debits add up to ${sum("debit").toFixed(2)}, but the file says ${st.totalDebit.toFixed(2)}.`)
  if (st.totalCredit != null && !near(sum("credit"), st.totalCredit)) problems.push(`Credits add up to ${sum("credit").toFixed(2)}, but the file says ${st.totalCredit.toFixed(2)}.`)
  // A gap in GCash's own running balance (e.g. a failed load refunded without a row of its own) while
  // BOTH printed totals match every amount read, to the centavo: each amount was read right, so the
  // file is used and the store is told where the balance jumped. Without matching totals it's refused.
  const totalsProve = st.totalDebit != null && st.totalCredit != null && near(sum("debit"), st.totalDebit) && near(sum("credit"), st.totalCredit)
  if (totalsProve) {
    for (const g of balanceGaps) {
      const jump = Math.round((g.read - g.expected) * 100) / 100
      corrections.push(`After Ref. ${g.after}, the GCash balance ${jump > 0 ? "goes up" : "goes down"} by ₱${Math.abs(jump).toFixed(2)} with no payment shown (maybe a refund). This is OK: all the totals still match.`)
    }
  } else {
    for (const g of balanceGaps) problems.push(`The balance after ${g.after} doesn’t add up (read ${g.read.toFixed(2)}, expected ${g.expected.toFixed(2)}).`)
    if (endGap) problems.push("The ending balance doesn’t add up.")
  }
  return { problems, rows, st }
}

export function parseStatementItems(all: PdfTextItem[]): Statement {
  const { problems, rows, st } = readAndCheckStatement(all)
  // Nothing to check the reading against (no balances and no totals): don't trust it
  if (st.startBalance == null && st.totalCredit == null) problems.push("This file has no starting balance or totals, so the reading can’t be checked. Upload the full GCash Transaction History PDF.")
  // Without the dates ("2026-10-23 to 2026-11-21") the import can't tell which orders this file covers
  if (!st.from || !st.to) problems.push("The dates this file covers weren’t found. Upload the full GCash Transaction History PDF.")
  if (rows.length === 0 && problems.length === 0) problems.push("No transactions were found in this file.")
  return st
}

/** Money received: credit rows only */
export function creditRows(st: Statement): StatementRow[] {
  return st.rows.filter((r) => (r.credit ?? 0) > 0 && r.ref)
}

/**
 * The ONLY rows used to check payments: money another GCash user sent TO this account
 * ("Transfer from 09xxxxxxxxx to <this number>", in the Credit column, nothing in Debit).
 * Everything else is ignored: money sent out, remittances, bank/ShopeePay/GSave transfers, etc.
 * The database applies the same rule again (import_gcash_statement).
 */
export function buyerPayments(st: Statement, accountNumber: string): StatementRow[] {
  return st.rows.filter((r) =>
    (r.credit ?? 0) > 0 && !r.debit && !!r.ref && (
      (r.toNumber === accountNumber && !!r.fromNumber && r.fromNumber !== accountNumber &&
        /^Transfer from 0\d{10} to 0\d{10}$/.test(r.description))
      // Paid from a bank / e-wallet by InstaPay, or a remittance (scripts/101)
      || bankTransfer(r.description) !== null))
}

/**
 * Money into GCash from outside GCash, as the history writes it:
 *   "Received GCash from MariBank with account ending in 7852 and invno:20261112LAUIPHM2XXXB000000642065612"
 *   "Received Remittance" (Western Union, Wise, Palawan…: GCash names no sender)
 */
export function bankTransfer(description: string): { bank: string; last4: string | null; invno: string | null } | null {
  const m = description.match(/^Received GCash from (.+?) with account ending in (\d{3,6})(?:\s+and)?(?:\s*invno:\s*(\S+))?/i)
  if (m) return { bank: m[1].trim(), last4: m[2], invno: m.at(3) ?? null }
  if (/^Received Remittance\b/i.test(description)) return { bank: "Remittance", last4: null, invno: null }
  return null
}

/** Turn any way of writing a PH mobile number into 09xxxxxxxxx (or null) */
export function normalizeNumber(s: string | null | undefined): string | null {
  if (!s) return null
  const d = s.replace(/\D/g, "")
  if (/^639\d{9}$/.test(d)) return "0" + d.slice(2)
  if (/^09\d{9}$/.test(d)) return d
  if (/^9\d{9}$/.test(d)) return "0" + d
  return null
}
