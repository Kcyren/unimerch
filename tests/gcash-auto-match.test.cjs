// GCash Transaction History reader and GCash receipt reader.
// The fixtures come from a real GCash PDF and real receipts, with numbers, names and references replaced.
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const vm = require("node:vm")
const ts = require("typescript")

function load(file) {
  const source = fs.readFileSync(path.join(__dirname, "..", "lib", file), "utf8")
  const context = { exports: {}, Math, Number, String, Map, Set, Array, Object, RegExp, JSON }
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context)
  return context.exports
}
const st = load("gcash-statement.ts")
const rc = load("gcash-receipt.ts")
const items = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "gcash-statement-items.json"), "utf8"))
const STORE = "09170000001"

test("the GCash history is read completely and every check passes", () => {
  const s = st.parseStatementItems(items)
  assert.equal(s.problems.length, 0, s.problems.join(" | "))
  assert.equal(s.from, "2026-11-14")
  assert.equal(s.to, "2026-11-20")
  assert.equal(s.rows.length, 19)
  assert.equal(s.startBalance, 0.47)
  assert.equal(s.endBalance, 80.63)
  assert.equal(s.totalDebit, 18076.61)
  assert.equal(s.totalCredit, 18156.77)
})

test("money a buyer sends the store is a CREDIT row with both numbers", () => {
  const s = st.parseStatementItems(items)
  const row = s.rows.find((r) => r.ref === "0047000000019")
  assert.equal(row.at, "2026-11-20T17:53")
  assert.equal(row.credit, 80)
  assert.equal(row.debit, null)
  assert.equal(row.balance, 80.63)
  assert.equal(row.toNumber, STORE)
  assert.match(row.fromNumber, /^09\d{9}$/)
})

test("money the store sends out is DEBIT and is not counted as received", () => {
  const s = st.parseStatementItems(items)
  const out = s.rows.find((r) => r.ref === "7047000000014")
  assert.equal(out.debit, 1081)
  assert.equal(out.credit, null)
  assert.equal(out.fromNumber, STORE)
  const credits = st.creditRows(s)
  assert.ok(credits.every((r) => r.credit > 0))
  assert.ok(!credits.some((r) => r.ref === "7047000000014"))
})

test("a description on two lines is joined, and its row keeps its own amounts", () => {
  const s = st.parseStatementItems(items)
  const row = s.rows.find((r) => r.description.startsWith("Payment to Google, Merchant Transaction Number: G0") && r.debit === 1100)
  assert.ok(row, "the wrapped Google row")
  assert.equal(row.balance, 1081.63)
  const shopee = s.rows.find((r) => r.description.startsWith("Received GCash from ShopeePay"))
  assert.match(shopee.description, /invno:/)
  assert.equal(shopee.credit, 2500)
})

test("a misread amount is caught by the balance and totals check", () => {
  const broken = items.map((i) => (i.str === "80.00" ? { ...i, str: "800.00" } : i))
  const s = st.parseStatementItems(broken)
  assert.ok(s.problems.length > 0)
})

test("numbers are written the same way however they appear", () => {
  assert.equal(st.normalizeNumber("+63 917 000 0001"), STORE)
  assert.equal(st.normalizeNumber("0917-000-0001"), STORE)
  assert.equal(st.normalizeNumber("9170000001"), STORE)
  assert.equal(st.normalizeNumber("12345"), null)
  assert.equal(st.toLocalIso("2026-11-15 12:45 PM"), "2026-11-15T12:45")
  assert.equal(st.toLocalIso("2026-11-16 12:28 AM"), "2026-11-16T00:28")
})

// OCR output of real receipts (as tesseract reads them: the masked dots become letters, ₱ becomes £ or 4)
const RECEIPT_TO_STORE = `MAeooA SAeA T.
+63 917 000 0001
Sent via GCash
Amount 80.00
Total Amount Sent £80.00
Ref No. 0047 000 000019 Nov 20, 2026 5:53 PM
La a 000 0000000000000 0 0`
const RECEIPT_ELSEWHERE = `[ or ]
RAeel H.
+63 918 000 0004
Sent via GCash
Amount 1,081.00
Total Amount Sent 4 1 ,081 .00
Ref No. 7047 000 000014
Nov 17, 2026 5:52 PM
a2 0 0 0 0 00 40 0040000000040 460060060 46`
const FULL_SCREENSHOT = `=
RAeel H.
+63 918 000 0004
Amount 3,149.00
Total Amount Sent 3,1 49.00
Ref No. 7047 000 000010
Nov 17, 2026 9:49 AM
(® :]
4 #2
oa oR`

test("a receipt is read: amount, reference, date and time, number, masked name", () => {
  const f = rc.parseReceiptText(RECEIPT_TO_STORE)
  assert.equal(f.amount, 80)
  assert.equal(f.ref, "0047000000019")
  assert.equal(f.paidAt, "2026-11-20T17:53")
  assert.equal(f.toNumber, STORE)
  assert.equal(f.toName, "MAeooA SAeA T.")
  assert.equal(rc.missingFields(f).length, 0)
})

test("a full phone screenshot with an ad below is read the same way", () => {
  const f = rc.parseReceiptText(FULL_SCREENSHOT)
  assert.equal(f.amount, 3149)
  assert.equal(f.ref, "7047000000010")
  assert.equal(f.paidAt, "2026-11-17T09:49")
  assert.equal(f.toName, "RAeel H.")
})

test("the receipt's reference and time are exactly the ones in the store's GCash history", () => {
  const s = st.parseStatementItems(items)
  const f = rc.parseReceiptText(RECEIPT_TO_STORE)
  const row = st.creditRows(s).find((r) => r.ref === f.ref)
  assert.ok(row)
  assert.equal(row.at, f.paidAt)
  assert.equal(row.credit, f.amount)
  assert.equal(row.toNumber, f.toNumber)
})

test("the masked name is checked by its first two letters and last-name initial", () => {
  assert.equal(rc.maskedNameFits("MAeooA SAeA T.", "Maria Sana Torres"), true)
  assert.equal(rc.maskedNameFits("CYeooE JASET.", "Cyrene Jane Teodocio"), true)
  assert.equal(rc.maskedNameFits("RAeel H.", "Maria Sana Torres"), false)
  assert.equal(rc.maskedNameFits(null, "Maria Sana Torres"), false)
})

test("a receipt sent elsewhere, for the wrong amount, or unreadable is flagged with the reason", () => {
  const store = { amount: 80, number: STORE, name: "Maria Sana Torres" }
  assert.equal(rc.receiptProblems(rc.parseReceiptText(RECEIPT_TO_STORE), store).length, 0)

  const elsewhere = rc.receiptProblems(rc.parseReceiptText(RECEIPT_ELSEWHERE), store)
  assert.ok(elsewhere.some((p) => p.includes("₱1,081.00") && p.includes("₱80.00")))
  assert.ok(elsewhere.some((p) => p.includes("09180000004")))
  assert.ok(elsewhere.some((p) => p.includes("RAeel H.")))

  const half = rc.receiptProblems(rc.parseReceiptText(RECEIPT_TO_STORE), { ...store, amount: 40 })
  assert.ok(half.some((p) => p.includes("₱40.00 is due")))

  const blank = rc.receiptProblems(rc.parseReceiptText("a blurry photo"), store)
  assert.match(blank[0], /Couldn’t read the amount and reference no\./) // the only two that are needed (scripts/99)
})

test("dates are shown the way GCash shows them", () => {
  assert.equal(rc.showDateTime("2026-11-20T17:53"), "Nov 20, 2026 5:53 PM")
  assert.equal(rc.showDateTime("2026-11-17T00:05"), "Nov 17, 2026 12:05 AM")
})

// ── The money rules (scripts/96 applies the same rules in the database) ─────────────────────────
const mt = load("gcash-match.ts")
const ACCOUNT = { number: STORE, name: "Maria Sana Torres" }
const receiptFor = (ref, amount, paidAt = "2026-11-20T17:53") => ({ ref, amount, paidAt, toNumber: STORE, toName: "MAeooA SAeA T." })
const rowFor = (ref, amount, at = "2026-11-20T17:53") => ({ ref, at, amount })

test("FULL payment of ₱250: a buyer who sent ₱50 is never marked paid", () => {
  const why = mt.matchProblems(rowFor("0047000000019", 50), receiptFor("0047000000019", 50), ACCOUNT, 250, "full")
  assert.ok(why.length > 0)
  assert.match(why[0], /^Short by ₱200\.00: GCash received ₱50\.00, but the full payment is ₱250\.00\./)
})

test("a screenshot edited to show ₱250 doesn't help: the store's GCash history decides", () => {
  const why = mt.matchProblems(rowFor("0047000000019", 50), receiptFor("0047000000019", 250), ACCOUNT, 250, "full")
  assert.ok(why.some((w) => w.startsWith("Short by ₱200.00")))
  assert.ok(why.some((w) => w.includes("The receipt shows ₱250.00, but GCash shows ₱50.00")))
})

test("FULL payment sent exactly is marked paid", () => {
  assert.equal(mt.matchProblems(rowFor("0047000000019", 250), receiptFor("0047000000019", 250), ACCOUNT, 250, "full").length, 0)
})

test("50% down payment: exactly half is accepted, anything else is not", () => {
  assert.equal(mt.dueFor(250, "half"), 125)
  assert.equal(mt.dueFor(255.55, "half"), 127.78)
  assert.equal(mt.matchProblems(rowFor("1", 125), receiptFor("1", 125), ACCOUNT, 250, "half").length, 0)
  assert.match(mt.matchProblems(rowFor("1", 100), receiptFor("1", 100), ACCOUNT, 250, "half")[0], /^Short by ₱25\.00: .* the 50% down payment is ₱125\.00/)
  // Paying the full ₱250 when the buyer chose 50% is more than due: the store decides
  assert.match(mt.matchProblems(rowFor("1", 250), receiptFor("1", 250), ACCOUNT, 250, "half")[0], /^₱125\.00 more than due/)
})

test("balance payment: exactly what is still owed", () => {
  assert.equal(mt.dueFor(250, "balance", 125), 125)
  assert.equal(mt.matchProblems(rowFor("2", 125), receiptFor("2", 125), ACCOUNT, 250, "balance", 125).length, 0)
  assert.match(mt.matchProblems(rowFor("2", 120), receiptFor("2", 120), ACCOUNT, 250, "balance", 125)[0], /^Short by ₱5\.00/)
})

test("one centavo off is still off", () => {
  assert.match(mt.amountProblems(249.99, 250, "full payment")[0], /^Short by ₱0\.01/)
  assert.match(mt.amountProblems(250.01, 250, "full payment")[0], /^₱0\.01 more than due/)
  assert.equal(mt.amountProblems(250.0, 250, "full payment").length, 0)
})

test("an order whose total is ₱0 or unknown is never marked paid automatically", () => {
  assert.match(mt.amountProblems(50, 0, "full payment")[0], /₱0\.00 or unknown/)
  assert.match(mt.amountProblems(50, null, "full payment")[0], /₱0\.00 or unknown/)
})

test("right amount but wrong time, wrong number, wrong name, or unreadable receipt: not marked paid", () => {
  const ok = receiptFor("3", 250)
  assert.ok(mt.matchProblems(rowFor("3", 250, "2026-11-20T17:54"), ok, ACCOUNT, 250, "full").some((w) => w.includes("time")))
  assert.ok(mt.matchProblems(rowFor("3", 250), { ...ok, toNumber: "09180000004" }, ACCOUNT, 250, "full").some((w) => w.includes("09180000004")))
  assert.ok(mt.matchProblems(rowFor("3", 250), { ...ok, toName: "RAeel H." }, ACCOUNT, 250, "full").some((w) => w.includes("RAeel H.")))
  assert.match(mt.matchProblems(rowFor("3", 250), { ...ok, ref: null }, ACCOUNT, 250, "full")[0], /couldn’t be read/)
  assert.match(mt.matchProblems(null, ok, ACCOUNT, 250, "full")[0], /isn’t in this GCash history/)
})

test("anything unreadable on the receipt, or an account without its registered name, is never auto-paid", () => {
  const ok = receiptFor("4", 250)
  const row = rowFor("4", 250)
  assert.equal(mt.matchProblems(row, ok, ACCOUNT, 250, "full").length, 0)
  assert.ok(mt.matchProblems(row, { ...ok, amount: null }, ACCOUNT, 250, "full").some((w) => w.includes("amount on the receipt couldn’t be read")))
  assert.ok(mt.matchProblems(row, { ...ok, paidAt: null }, ACCOUNT, 250, "full").some((w) => w.includes("date and time")))
  assert.ok(mt.matchProblems(row, { ...ok, toNumber: null }, ACCOUNT, 250, "full").some((w) => w.includes("number on the receipt")))
  assert.ok(mt.matchProblems(row, { ...ok, toName: null }, ACCOUNT, 250, "full").some((w) => w.includes("name on the receipt")))
  assert.ok(mt.matchProblems(row, ok, { ...ACCOUNT, name: null }, 250, "full").some((w) => w.includes("no registered name")))
})

test("a different day at the same time is not the same payment", () => {
  const why = mt.matchProblems(rowFor("5", 250, "2026-11-21T17:53"), receiptFor("5", 250, "2026-11-20T17:53"), ACCOUNT, 250, "full")
  assert.ok(why.some((w) => w.includes("time")))
})

// ── Debit and credit with the SAME amount (real file: ₱1,500 received, then ₱1,500 sent out) ──
test("the same amount as Credit and as Debit is told apart by its column", () => {
  const s = st.parseStatementItems(items)
  const in1 = s.rows.find((r) => r.at === "2026-11-18T17:05"), out1 = s.rows.find((r) => r.at === "2026-11-18T19:33")
  const in2 = s.rows.find((r) => r.at === "2026-11-20T14:49"), out2 = s.rows.find((r) => r.at === "2026-11-20T14:51")
  assert.equal(in1.credit, 1500); assert.equal(in1.debit, null)
  assert.equal(out1.debit, 1500); assert.equal(out1.credit, null)
  assert.equal(in2.credit, 1500); assert.equal(in2.debit, null)
  assert.equal(out2.debit, 1500); assert.equal(out2.credit, null)
  const refs = st.creditRows(s).map((r) => r.ref)
  assert.ok(refs.includes(in1.ref) && refs.includes(in2.ref))
  assert.ok(!refs.includes(out1.ref) && !refs.includes(out2.ref), "money sent out is never counted as received")
})

test("a Debit amount read in the Credit column is put back by the printed balance, and the store is told", () => {
  // Move the ₱1,500 sent out on Nov 18 7:33 PM into the Credit column, as if it were misread
  const y = items.find((i) => i.str === "2026-11-18 07:33 PM").y
  const shifted = items.map((i) => (i.str === "1500.00" && Math.abs(i.y - y) < 1 && i.right < 450 ? { ...i, x: i.x + 51.6, right: i.right + 51.6 } : i))
  const s = st.parseStatementItems(shifted)
  const row = s.rows.find((r) => r.at === "2026-11-18T19:33")
  assert.equal(row.debit, 1500) // GCash's own balance after that row says it was money out
  assert.equal(row.credit, null)
  assert.equal(s.problems.length, 0, s.problems.join(" | ")) // and the totals still add up
  assert.equal(s.corrections.length, 1)
})

test("a Credit amount read in the Debit column is put back too", () => {
  const y = items.find((i) => i.str === "2026-11-18 05:05 PM").y
  const shifted = items.map((i) => (i.str === "1500.00" && Math.abs(i.y - y) < 1 && i.right > 480 && i.right < 500 ? { ...i, x: i.x - 51.6, right: i.right - 51.6 } : i))
  const s = st.parseStatementItems(shifted)
  assert.equal(s.rows.find((r) => r.at === "2026-11-18T17:05").credit, 1500)
  assert.equal(s.problems.length, 0, s.problems.join(" | "))
})

test("money the store sent out names the store's number as the SENDER, never as the receiver", () => {
  const s = st.parseStatementItems(items)
  for (const r of s.rows) {
    if (r.debit && r.fromNumber) assert.equal(r.fromNumber, STORE, `${r.ref}: money out is sent from the store`)
    if (r.credit && r.toNumber) assert.equal(r.toNumber, STORE, `${r.ref}: money in is sent to the store`)
  }
})

test("only money that came IN is read: GCash transfers to the store, banks / e-wallets and remittances; never money out or GSave", () => {
  const s = st.parseStatementItems(items)
  const pays = st.buyerPayments(s, STORE)
  assert.ok(pays.length > 0)
  for (const r of pays) {
    assert.ok(r.credit > 0 && !r.debit, `${r.ref} is a credit`)
    if (st.bankTransfer(r.description)) continue // from a bank, e-wallet or remittance (scripts/101)
    assert.equal(r.toNumber, STORE)
    assert.notEqual(r.fromNumber, STORE)
    assert.match(r.description, /^Transfer from 0\d{10} to 0\d{10}$/)
  }
  const descs = pays.map((r) => r.description).join(" | ")
  assert.doesNotMatch(descs, /GSave|Payment to|Sent GCash to|Transfer from \S+ to (?!09170000001)/)
  // The ₱1,500 sent out on Nov 18 and Nov 20 (debits with the same amount as credits) are not there
  assert.ok(!pays.some((r) => r.at === "2026-11-18T19:33" || r.at === "2026-11-20T14:51"))
  // Another account's number reads no GCash-to-GCash transfers from this file
  assert.equal(st.buyerPayments(s, "09189999999").filter((r) => !st.bankTransfer(r.description)).length, 0)
})

// GCash's "Transaction Details" screen (the other screenshot buyers send): different labels, PHP, a comma before the time
const TRANSACTION_DETAILS = `Transaction Details
Send Money
Amount PHP 80.00
Reference No. 0047 000 000019
Date Nov 20, 2026, 5:53 PM
Status Successful`

test("the Transaction Details screen is read too (Reference No., PHP amount, comma before the time)", () => {
  const f = rc.parseReceiptText(TRANSACTION_DETAILS)
  assert.equal(f.amount, 80)
  assert.equal(f.ref, "0047000000019")
  assert.equal(f.paidAt, "2026-11-20T17:53")
  assert.equal(f.toNumber, null) // this screen doesn't show the number: the other screenshot does
  assert.equal(rc.parseReceiptText("Amount ₱1,081.00\nRef. No.: 7047 000 000014\n17 Nov 2026 5:52 PM").paidAt, "2026-11-17T17:52")
})

test("two screenshots of one payment are combined; two different payments are refused", () => {
  const details = rc.parseReceiptText(TRANSACTION_DETAILS)
  const receipt = { ...rc.parseReceiptText(RECEIPT_TO_STORE), paidAt: null }
  const { fields, conflict } = rc.mergeReceipts([details, receipt])
  assert.equal(conflict, null)
  assert.deepEqual({ ...fields }, { amount: 80, ref: "0047000000019", paidAt: "2026-11-20T17:53", toNumber: STORE, toName: "MAeooA SAeA T.", bank: null, fromLast4: null })
  assert.equal(rc.receiptProblems(fields, { amount: 80, number: STORE, name: "Maria Santos Tan" }).length, 0)
  assert.match(rc.mergeReceipts([details, rc.parseReceiptText(RECEIPT_ELSEWHERE)]).conflict, /different reference numbers/)
})

test("typed details (no screenshot): 13-digit reference and an amount; the time is optional", () => {
  const ok = rc.typedReceipt({ ref: "0047 000 000019", amount: "₱80.00", paidAt: "2026-11-20T17:53" })
  assert.deepEqual({ ...ok.fields }, { amount: 80, ref: "0047000000019", paidAt: "2026-11-20T17:53", toNumber: null, toName: null })
  assert.equal(rc.typedReceipt({ ref: "0047 000 000019", amount: "80" }).fields.paidAt, null)
  assert.match(rc.typedReceipt({ ref: "12345", amount: "80" }).error, /at least 6 digits/)
  assert.equal(rc.typedReceipt({ ref: "829460", amount: "15" }).fields.ref, "829460") // a bank's own number (InstaPay)
  assert.match(rc.typedReceipt({ ref: "0047000000019", amount: "" }).error, /amount/)
})

// GCash "Transaction Details" as buyers actually send it (numbers and reference replaced)
const TRANSFER_DETAILS = `Transaction Details
Transfer from 09170000009
to 09170000001
Amount -620.00
Date & Time Nov 7, 2026 10:27 AM
Reference Number 7046000000037
Have questions or concerns about this
transaction? Get Help`

test("Transaction Details (Transfer from … to …): the receiver's number, -amount, Date & Time, unspaced Reference Number", () => {
  const f = rc.parseReceiptText(TRANSFER_DETAILS)
  assert.equal(f.amount, 620)
  assert.equal(f.ref, "7046000000037")
  assert.equal(f.paidAt, "2026-11-07T10:27")
  assert.equal(f.toNumber, STORE, "the TO number, never the sender's")
  assert.equal(f.toName, null)
  // No name on this screen: not a problem (only the Reference No. and amount are needed)
  assert.deepEqual([...rc.receiptProblems(f, { amount: 620, number: STORE, name: "Maria Santos Tan" })], [])
})

test("only the Reference No. and amount are needed; a bank app's receipt without labels still gives the reference", () => {
  const bank = rc.parseReceiptText("BPI\nTransfer Amount PHP 620.00\nTo GCash 0917 000 0001\n7046 000 000037\nNov 7, 2026 10:27 AM")
  assert.equal(bank.amount, 620)
  assert.equal(bank.ref, "7046000000037")
  assert.deepEqual([...rc.receiptProblems(bank, { amount: 620, number: STORE, name: null })], [])
  const noRef = rc.receiptProblems(rc.parseReceiptText("Amount 620.00"), { amount: 620, number: STORE, name: null })
  assert.match(noRef.join(" "), /reference no\./)
  // A number that IS shown and differs still counts
  assert.match(rc.receiptProblems({ ...bank, toNumber: "09180000004" }, { amount: 620, number: STORE, name: null }).join(" "), /09180000004/)
})

test("a misreading GCash's balance can't explain is still refused: nothing is imported", () => {
  const y = items.find((i) => i.str === "2026-11-18 05:05 PM").y
  const misread = items.map((i) => (i.str === "1500.00" && Math.abs(i.y - y) < 1 && i.right > 480 && i.right < 500 ? { ...i, str: "1600.00" } : i))
  const s = st.parseStatementItems(misread)
  assert.ok(s.problems.length > 0)
  assert.equal(s.corrections.length, 0)
})

test("GCash's balance jumps with no row listed (a refunded load) but both totals match: the file is used, with a note", () => {
  // As in a real statement: a failed ₱52 load refunded without a row of its own. Every printed balance
  // from one row on (and the ending balance) is ₱52 higher; the Total Debit / Total Credit don't change.
  const good = st.parseStatementItems(items)
  const from = good.rows[Math.floor(good.rows.length / 2)]
  const anchor = items.find((i) => i.str === from.at.replace("T", " ").replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})$/, (_, d, h, m) => `${d} ${String(Number(h) % 12 || 12).padStart(2, "0")}:${m} ${Number(h) < 12 ? "AM" : "PM"}`))
  assert.ok(anchor, "found the row")
  const balanceHead = items.find((i) => i.str.trim() === "Balance")
  const bump = (s) => (Number(s.replace(/,/g, "")) + 52).toFixed(2)
  const ending = items.find((i) => i.str === "ENDING BALANCE")
  const shifted = items.map((i) => {
    const isBalanceCell = /^-?[\d,]+\.\d{2}$/.test(i.str) && Math.abs(i.right - balanceHead.right) < 6 && i.page === anchor.page && i.y <= anchor.y + 0.5
    const isEnding = ending && /^-?[\d,]+\.\d{2}$/.test(i.str) && Math.abs(i.y - ending.y) < 1
    return isBalanceCell || isEnding ? { ...i, str: bump(i.str) } : i
  })
  const s = st.parseStatementItems(shifted)
  assert.equal(s.problems.length, 0, s.problems.join(" | "))
  assert.ok(s.corrections.some((c) => /goes up by ₱52\.00 with no payment shown/.test(c)), s.corrections.join(" | "))
  assert.deepEqual(s.rows.map((r) => [r.ref, r.debit, r.credit]), good.rows.map((r) => [r.ref, r.debit, r.credit]))
})

test("half of a total is worked out like the database (whole centavos, a half centavo rounded up)", () => {
  // Floating point gave ₱64.08 for ₱128.17; the database (round(total * 0.5, 2)) wants ₱64.09
  assert.equal(mt.halfOf(128.17), 64.09)
  assert.equal(mt.dueFor(128.17, "half"), 64.09)
  assert.equal(mt.halfOf(250), 125)
  assert.equal(mt.halfOf(0.01), 0.01)
  assert.equal(mt.halfOf(503.81), 251.91)
  // Every centavo from ₱0.01 to ₱2,000.00: the same answer as round-half-up on exact centavos
  for (let c = 1; c <= 200000; c++) assert.equal(Math.round(mt.halfOf(c / 100) * 100), Math.floor((c + 1) / 2), `₱${(c / 100).toFixed(2)}`)
})

// A bank app's receipt for money sent INTO GCash by InstaPay (numbers replaced)
const MARIBANK_RECEIPT = `Transaction Details
PHP 15.00
From CYRENE JANE T.
MariBank: 16830000052
To cyrene jane c teodocio
G-Xchange / GCash
Acct No.: 09170000001
Transfer Amount PHP 15.00
Reference Number 829460
Transfer Method instaPay
Transaction Date & Time 22 Nov 2026, 18:33`

test("a bank's InstaPay receipt is read: its own reference, 24-hour time, the GCash number, the bank and account ending", () => {
  const f = rc.parseReceiptText(MARIBANK_RECEIPT)
  assert.deepEqual({ ...f }, { amount: 15, ref: "829460", paidAt: "2026-11-22T18:33", toNumber: STORE, toName: null, bank: "MariBank", fromLast4: "0052" })
  assert.deepEqual([...rc.receiptProblems(f, { amount: 15, number: STORE, name: null })], [])
  // A GCash receipt isn't taken for a bank one
  assert.equal(rc.parseReceiptText(RECEIPT_TO_STORE).bank, null)
})

test("money into GCash from a bank or e-wallet, or a remittance, is read with who sent it (scripts/101)", () => {
  assert.deepEqual({ ...st.bankTransfer("Received GCash from MariBank with account ending in 0052 and invno:20261112LAUIPHM2XXXB000000642065612") },
    { bank: "MariBank", last4: "0052", invno: "20261112LAUIPHM2XXXB000000642065612" })
  assert.deepEqual({ ...st.bankTransfer("Received GCash from ShopeePay with account ending in 2673 and invno:20261116SHPHPHM2XXXB000000824250381") },
    { bank: "ShopeePay", last4: "2673", invno: "20261116SHPHPHM2XXXB000000824250381" })
  assert.deepEqual({ ...st.bankTransfer("Received Remittance") }, { bank: "Remittance", last4: null, invno: null })
  assert.equal(st.bankTransfer("Transfer from 09170000009 to 09170000001"), null)
  assert.equal(st.bankTransfer("Sent GCash to MariBank with account ending in 0052"), null, "money sent OUT is never a payment")
  // A remittance receipt names the service; GCash's history won't, so it is only shown to the store
  assert.equal(rc.parseReceiptText("Western Union\nAmount PHP 500.00\nMTCN 1234567890\n22 Nov 2026, 10:05").bank, "Western Union")
})

test("the date is read when OCR drops the space after the comma (\"Nov 22,2026\")", () => {
  // OCR text of a real Express Send receipt and its Transaction Details (numbers changed)
  const receipt = "X Express Send\nCYeeoE JACET.\n+63 917 000 0001\nSent via GCash\nAmount 50.00\nTotal Amount Sent £50.00\nRef No. 0047 000 000001\nNov 22,2026 11:28 PM"
  const details = "c= Transaction Details\nTransfer from 09170000009\nto 09170000001\n\nAmount -50.00\n\nDate & Time Nov 22,2026 11:28 PM\n\nReference Number 0047000000001 (J"
  for (const text of [receipt, details]) {
    const f = rc.parseReceiptText(text)
    assert.equal(f.paidAt, "2026-11-22T23:28")
    assert.equal(f.amount, 50)
    assert.equal(f.ref, "0047000000001")
  }
  assert.equal(rc.parseReceiptText("Nov 22,2026 18:33").paidAt, "2026-11-22T18:33", "24-hour clock too")
})

test("the receiver is shown the way GCash writes it", () => {
  assert.equal(rc.maskName("Cyrene Jane Tan"), "CY•••E JA•E T.")
  const store = { number: "09170000001", name: "Cyrene Jane Tan" }
  // OCR reads the dots as letters: shown cleanly when it fits the store's name
  assert.deepEqual({ ...rc.shownReceiver({ toName: "CYeeoE JACET.", toNumber: "09170000001" }, store) }, { name: "CY•••E JA•E T.", fromNumber: false })
  // Transaction Details has no name: the store's number names it
  assert.deepEqual({ ...rc.shownReceiver({ toName: null, toNumber: "09170000001" }, store) }, { name: "CY•••E JA•E T.", fromNumber: true })
  // Another number: nothing is made up
  assert.equal(rc.shownReceiver({ toName: null, toNumber: "09170000009" }, store), null)
  // A name that doesn't fit is shown as read, dots cleaned
  assert.deepEqual({ ...rc.shownReceiver({ toName: "MAeooA SAeA T.", toNumber: null }, store) }, { name: "MA•••A SA•A T.", fromNumber: false })
})

test("receipts from other banks and e-wallets are read (OCR text of 20 app layouts, numbers made up)", () => {
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "bank-receipts-ocr.json"), "utf8"))
  // Known limits: Wise's faint label was lost (no way to know which number is the reference);
  // Coins.ph's "COINS12345" has only 5 digits. Both still show the amount, date, number and bank.
  const noRef = new Set(["Wise", "Coins.ph"])
  for (const c of list) {
    const f = rc.parseReceiptText(c.text)
    for (const [k, v] of Object.entries(c.want)) {
      if (k === "ref" && noRef.has(c.name)) continue
      assert.equal(f[k], v, `${c.name}: ${k}`)
    }
    if (!noRef.has(c.name)) assert.ok(f.ref, `${c.name}: reference no.`)
    assert.ok(f.amount > 0, `${c.name}: amount`)
  }
})

test("receipt reader: ₱ misread, amount on the next line, many date styles, the sender's number is skipped", () => {
  const r = (t) => rc.parseReceiptText(t)
  assert.equal(r("Amount\n£1,250.00").amount, 1250)
  assert.equal(r("You sent\n$300.00\nService fee ¥15.00").amount, 300)
  assert.equal(r("Service Fee PHP 25.00\nAmount PHP 2,000.00").amount, 2000, "the fee is never the amount")
  assert.equal(r("Amount ₱500").amount, 500)
  assert.equal(r("11/22/2026 06:33 PM").paidAt, "2026-11-22T18:33")
  assert.equal(r("22/11/2026 18:33").paidAt, "2026-11-22T18:33")
  assert.equal(r("2026-11-22 18:33:41").paidAt, "2026-11-22T18:33")
  assert.equal(r("22-Nov-2026 06:33 PM").paidAt, "2026-11-22T18:33")
  assert.equal(r("6:33 PM, Nov 22 2026").paidAt, "2026-11-22T18:33", "time before the date")
  assert.equal(r("Nov 22, 2026").paidAt, null, "no time: not guessed")
  assert.equal(r("Transfer from 09170000009 to 09170000001").toNumber, "09170000001")
  assert.equal(r("From 09170000009\nTo GCash 0917-000-0001").toNumber, "09170000001")
  assert.equal(r("Maya\nSent to 09170000001").fromLast4, null, "the receiver's number is not the sender's account")
  assert.equal(r("Reference ID 6A2B 91C0 FF12\nTrace No. 482913").ref, "482913")
})
