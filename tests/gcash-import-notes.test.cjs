// After a GCash history import: the notes that tell the store what to be careful of (numbers made up).
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")
const ts = require("typescript")

const source = fs.readFileSync(path.join(__dirname, "..", "lib", "gcash-import-notes.ts"), "utf8")
const m = { exports: {} }
new Function("module", "exports", ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(m, m.exports)
const { importNotes } = m.exports

const FILE = { to: "2026-11-22", number: "09170000001" }
const notFound = (code, ref, amount) => ({ kind: "order", orderId: code, code, buyer: "Ana Cruz", ref, amount, reasons: [`Reference no. ${ref} isn't in this GCash history.`] })
const order = (id, total, at, extra = {}) => [id, { id, total, payment_plan: "full", receipt_paid_at: at, receipt_amount: total, receipt_to_number: null, ...extra }]
const texts = (r, key) => (r.forItem.get(key) ?? []).map((n) => `${n.level}: ${n.text}`).join("\n")

test("right amount, different reference near the same time: the receipt may be edited", () => {
  const r = importNotes([notFound("A1", "0047000000001", 50)],
    [{ ref: "0047999999999", at: "2026-11-22T23:30", amount: 50, from: "09170000009", description: "Transfer from 09170000009 to 09170000001" }],
    new Map([order("A1", 50, "2026-11-22T15:28:00Z")]), FILE)
  const t = texts(r, "order-A1")
  assert.match(t, /^warn: Right amount, different reference/)
  assert.match(t, /Ref 0047999999999, from 09170000009/)
  assert.match(r.forUnclaimed.get("0047999999999"), /Same amount as order #A1/)
})

test("no payment of that amount at all in the file: be careful", () => {
  const r = importNotes([notFound("B2", "0047000000002", 120)], [], new Map([order("B2", 120, "2026-11-21T02:00:00Z")]), FILE)
  assert.match(texts(r, "order-B2"), /^warn: Be careful: no payment of ₱120\.00 reached 09170000001/)
})

test("paid after the file's last day: not suspicious, just import the next file", () => {
  const r = importNotes([notFound("C3", "0047000000003", 80)], [], new Map([order("C3", 80, "2026-11-22T16:30:00Z")]), FILE) // Nov 23, 12:30 AM in Manila
  const t = texts(r, "order-C3")
  assert.match(t, /^info: Paid after this file's last day/)
  assert.doesNotMatch(t, /warn/)
})

test("same amount but at another time: maybe this buyer's, check who sent it", () => {
  const r = importNotes([notFound("D4", "0047000000004", 99)],
    [{ ref: "0047888888888", at: "2026-11-20T09:00", amount: 99, from: null, description: null }],
    new Map([order("D4", 99, "2026-11-21T02:00:00Z")]), FILE)
  assert.match(texts(r, "order-D4"), /^info: Your GCash got ₱99\.00 with another reference/)
})

test("reference used twice, edited amount, other receiver, other number", () => {
  const check = [
    { kind: "order", orderId: "E5", code: "E5", buyer: "B", ref: "1", amount: 50, reasons: ["Reference no. 1 was already counted for another payment. One GCash payment can only pay one order."] },
    { kind: "order", orderId: "F6", code: "F6", buyer: "B", ref: "2", amount: 50, reasons: ["The receipt shows ₱500.00, but GCash shows ₱50.00."] },
    { kind: "order", orderId: "G7", code: "G7", buyer: "B", ref: "3", amount: 50, reasons: ["The receiver on the receipt (JO••N D.) isn't Maria Torres."] },
    { kind: "order", orderId: "H8", code: "H8", buyer: "B", ref: "4", amount: 50, reasons: ["Short by ₱50.00: GCash received ₱50.00, but the full payment is ₱100.00."] },
  ]
  const r = importNotes(check, [], new Map([order("H8", 100, null, { receipt_to_number: "09170000777" })]), FILE)
  assert.match(texts(r, "order-E5"), /used for another order/)
  assert.match(texts(r, "order-F6"), /screenshot may be edited/)
  assert.match(texts(r, "order-G7"), /receiver's name on the screenshot isn't yours/)
  assert.match(texts(r, "order-H8"), /amount is wrong/)
  assert.match(texts(r, "order-H8"), /went to 09170000777, not to this GCash/)
})

test("money with no order and no waiting order of that amount", () => {
  const r = importNotes([], [{ ref: "0047777777777", at: "2026-11-22T10:00", amount: 300, from: null, description: null }], new Map(), FILE)
  assert.match(r.forUnclaimed.get("0047777777777"), /No waiting order has this amount/)
})
