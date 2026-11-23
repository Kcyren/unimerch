// GCash auto-marking: every way a payment could be WRONGLY marked paid, run against the real database
// functions (scripts/96) in the TEST project. Only the exact payments in the control cases may be paid.
//
//   npm run test:gcash-db
//
// Safety: reads .env.test, and refuses to run when that is the same database as .env.local (the real
// one) or when the test accounts aren't configured. Everything it creates is removed at the end.
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { test, before, after } = require("node:test")
const { createClient } = require("@supabase/supabase-js")

const root = path.join(__dirname, "..", "..")
const readEnv = (f) => {
  const p = path.join(root, f)
  if (!fs.existsSync(p)) return {}
  return Object.fromEntries(fs.readFileSync(p, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]))
}
const env = readEnv(".env.test")
const real = readEnv(".env.local")
if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.TEST_SELLER_EMAIL || !env.TEST_BUYER_EMAIL) {
  throw new Error("Set up .env.test (test project URL, keys, TEST_SELLER_EMAIL / TEST_BUYER_EMAIL) first.")
}
if (real.NEXT_PUBLIC_SUPABASE_URL && real.NEXT_PUBLIC_SUPABASE_URL === env.NEXT_PUBLIC_SUPABASE_URL) {
  throw new Error("Refusing to run: .env.test points at the same database as .env.local (the real one).")
}

const { retryFetch } = require("./retry-fetch.cjs")
const opts = { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: retryFetch } }
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, opts)
const seller = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts)
const buyer = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts)

const NUMBER = "09170000001"
const NAME = "Maria Sana Torres"
const MASKED = "MAeooA SAeA T."
const DAY = "2026-11-20"
const startedAt = new Date().toISOString()
let storeId, otherStoreId, buyerId, accountId, otherAccountId, sellerUserId
const createdOrders = []
let seq = 0
// A fresh 13-digit reference for each case
const newRef = () => String(9000000000000 + (Date.now() % 1000000) * 1000 + (++seq)).slice(0, 13)
const at = (hhmm, day = DAY) => `${day}T${hhmm}`
const ts = (hhmm, day = DAY) => `${day}T${hhmm}:00+08:00`

async function makeOrder({ total, plan = null, status = "pending", method = "gcash", amountPaid = 0, ref, receipt = {}, store = storeId, account = accountId }) {
  const row = {
    buyer_id: buyerId, seller_id: store, status, total, payment_method: method, amount_paid: amountPaid,
    receipt_url: method === "gcash" ? "https://example.com/receipt.png" : null,
    ...(plan ? { is_preorder: true, payment_plan: plan } : {}),
    gcash_account_id: account,
    receipt_ref: ref ?? null,
    receipt_amount: "amount" in receipt ? receipt.amount : total,
    receipt_paid_at: "paidAt" in receipt ? receipt.paidAt : ts("17:53"),
    receipt_to_number: "toNumber" in receipt ? receipt.toNumber : NUMBER,
    receipt_to_name: "toName" in receipt ? receipt.toName : MASKED,
    // Paid from a bank / e-wallet / remittance (scripts/101): only sent when a case sets it
    ...("bank" in receipt ? { receipt_bank: receipt.bank, receipt_from_last4: receipt.fromLast4 ?? null } : {}),
  }
  const { data, error } = await admin.from("orders").insert(row).select("id").single()
  if (error) throw new Error("Couldn't create a test order: " + error.message)
  createdOrders.push(data.id)
  return data.id
}
const getOrder = async (id) => (await admin.from("orders").select("status, total, amount_paid, match_status, match_note").eq("id", id).single()).data
async function importRows(rows, client = seller, account = accountId) {
  const { data, error } = await client.rpc("import_gcash_statement", { p_account: account, p_from: "2026-11-01", p_to: "2026-11-30", p_rows: rows })
  if (error) throw new Error(error.message)
  return data
}
// Money in from a bank / e-wallet by InstaPay, or a remittance, as GCash's history writes it (scripts/101)
const bankCredit = (ref, amount, hhmm, bank, last4, invno = null) => ({ ref, at: at(hhmm), amount, from: null, to: null,
  description: bank === "Remittance" ? "Received Remittance" : `Received GCash from ${bank} with account ending in ${last4}${invno ? " and invno:" + invno : ""}`,
  bank, last4: bank === "Remittance" ? null : last4, invno })
const credit = (ref, amount, hhmm = "17:53", extra = {}) => ({ ref, at: at(hhmm, extra.day), amount, from: "09180000006", to: extra.to ?? NUMBER, description: `Transfer from 09180000006 to ${extra.to ?? NUMBER}` })

// Every scenario: [name, order setup, GCash row(s), what must happen]
const cases = []
const scenario = (name, setup) => cases.push({ name, setup })

before(async () => {
  const s = await seller.auth.signInWithPassword({ email: env.TEST_SELLER_EMAIL, password: env.TEST_SELLER_PASSWORD })
  if (s.error) throw new Error("Test seller can't sign in: " + s.error.message)
  const b = await buyer.auth.signInWithPassword({ email: env.TEST_BUYER_EMAIL, password: env.TEST_BUYER_PASSWORD })
  if (b.error) throw new Error("Test buyer can't sign in: " + b.error.message)
  buyerId = b.data.user.id
  sellerUserId = s.data.user.id
  const { data: mem } = await admin.from("dashboard_members").select("dashboards(store_id)").eq("user_id", s.data.user.id)
  storeId = (mem ?? []).map((m) => (Array.isArray(m.dashboards) ? m.dashboards[0] : m.dashboards)?.store_id).find(Boolean)
  assert.ok(storeId, "the test seller runs a store")
  const { data: others } = await admin.from("seller_profiles").select("id").neq("id", storeId).limit(1)
  otherStoreId = others?.[0]?.id ?? null

  // Make sure script 96 is the latest version
  const { error: fnErr } = await admin.rpc("gcash_receipt_vs_row", { p_amount: 1, p_paid_at: ts("17:53"), p_to_number: NUMBER, p_to_name: MASKED, p_row_amount: 1, p_row_at: ts("17:53"), p_acc_number: NUMBER, p_acc_name: NAME })
  if (fnErr) throw new Error("Run the LATEST scripts/96_gcash_auto_match.sql in the test project first (" + fnErr.message + ")")

  await admin.from("store_gcash_accounts").delete().eq("store_id", storeId).eq("number", NUMBER)
  const acc = await admin.from("store_gcash_accounts").insert({ store_id: storeId, account_name: NAME, number: NUMBER, qr_url: "https://example.com/qr.png", position: 3 }).select("id").single()
  if (acc.error) throw new Error("Couldn't add the test GCash account: " + acc.error.message)
  accountId = acc.data.id
  if (otherStoreId) {
    await admin.from("store_gcash_accounts").delete().eq("store_id", otherStoreId).eq("number", "09170000099")
    const o = await admin.from("store_gcash_accounts").insert({ store_id: otherStoreId, account_name: "Other Store Owner", number: "09170000099", qr_url: "https://example.com/qr2.png", position: 3 }).select("id").single()
    otherAccountId = o.data?.id ?? null
  }
})

after(async () => {
  if (createdOrders.length) await admin.from("orders").delete().in("id", createdOrders)
  if (accountId) await admin.from("store_gcash_accounts").delete().eq("id", accountId)
  if (otherAccountId) await admin.from("store_gcash_accounts").delete().eq("id", otherAccountId)
  if (storeId) await admin.from("activity_log").delete().eq("kind", "gcash_import").eq("store_id", storeId).gte("created_at", startedAt)
  await seller.auth.signOut(); await buyer.auth.signOut()
})

test("GCash auto-marking: only exact payments are marked paid", async (t) => {
  const rows = []
  const expect = [] // [label, orderId, check(order)]
  const mustStayUnpaid = (label, id, notePart) => expect.push([label, id, (o) => {
    assert.equal(o.status, "pending", `${label}: must NOT be marked paid`)
    assert.notEqual(o.match_status, "matched", `${label}: must not be matched`)
    if (notePart) assert.ok((o.match_note ?? "").includes(notePart), `${label}: reason should mention “${notePart}”, got: ${o.match_note}`)
  }])

  // ── Controls: these two MUST be paid (proves the checks aren't simply refusing everything) ──
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref }); rows.push(credit(ref, 250))
    expect.push(["exact full payment", id, (o) => { assert.equal(o.status, "paid"); assert.equal(Number(o.amount_paid), 250); assert.equal(o.match_status, "matched") }]) }
  { const ref = newRef(); const id = await makeOrder({ total: 250, plan: "half", ref, receipt: { amount: 125 } }); rows.push(credit(ref, 125))
    expect.push(["exact 50% down payment", id, (o) => { assert.equal(o.status, "partially_paid"); assert.equal(Number(o.amount_paid), 125); assert.equal(o.match_status, "matched") }]) }

  // ── Wrong amounts ──
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { amount: 50 } }); rows.push(credit(ref, 50)); mustStayUnpaid("full payment ₱250, sent ₱50", id, "Short by ₱200.00") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { amount: 250 } }); rows.push(credit(ref, 50)); mustStayUnpaid("edited screenshot says ₱250, GCash got ₱50", id, "Short by ₱200.00") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { amount: 125 } }); rows.push(credit(ref, 125)); mustStayUnpaid("chose FULL but sent only half", id, "Short by ₱125.00") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, plan: "half", ref, receipt: { amount: 250 } }); rows.push(credit(ref, 250)); mustStayUnpaid("chose 50% but sent the full ₱250", id, "more than due") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, plan: "half", ref, receipt: { amount: 100 } }); rows.push(credit(ref, 100)); mustStayUnpaid("chose 50% but sent ₱100 (not exactly half)", id, "Short by ₱25.00") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { amount: 300 } }); rows.push(credit(ref, 300)); mustStayUnpaid("overpaid ₱300 for ₱250", id, "more than due") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { amount: 249.99 } }); rows.push(credit(ref, 249.99)); mustStayUnpaid("one centavo short", id, "Short by ₱0.01") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { amount: 250.01 } }); rows.push(credit(ref, 250.01)); mustStayUnpaid("one centavo over", id, "more than due") }
  { const ref = newRef(); const id = await makeOrder({ total: 0, ref, receipt: { amount: 50 } }); rows.push(credit(ref, 50)); mustStayUnpaid("order total ₱0", id, "₱0.00 or unknown") }

  // ── Receipt doesn't agree with GCash ──
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { paidAt: ts("17:52") } }); rows.push(credit(ref, 250, "17:53")); mustStayUnpaid("receipt time one minute off", id, "isn't the GCash time") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { paidAt: ts("17:53", "2026-11-19") } }); rows.push(credit(ref, 250, "17:53")); mustStayUnpaid("same time, different day", id, "isn't the GCash time") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { toNumber: "09180000004" } }); rows.push(credit(ref, 250)); mustStayUnpaid("receipt sent to another number", id, "09180000004") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { toName: "RAeel H." } }); rows.push(credit(ref, 250)); mustStayUnpaid("receiver name is someone else", id, "RAeel H.") }

  // ── Unreadable receipts ──
  { const id = await makeOrder({ total: 250, ref: null }); mustStayUnpaid("no reference no. could be read", id, "couldn't be read") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { amount: null } }); rows.push(credit(ref, 250)); mustStayUnpaid("amount unreadable", id, "amount on the receipt couldn't be read") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { paidAt: null } }); rows.push(credit(ref, 250)); expect.push(["no date and time on the screenshot (scripts/99: optional)", id, (o) => { assert.equal(o.status, "paid"); assert.equal(o.match_status, "matched") }]) }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { toNumber: null } }); rows.push(credit(ref, 250)); expect.push(["no number on the screenshot (Transaction Details from a bank)", id, (o) => { assert.equal(o.status, "paid"); assert.equal(o.match_status, "matched") }]) }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { toName: null } }); rows.push(credit(ref, 250)); expect.push(["no name on the screenshot (Transaction Details)", id, (o) => { assert.equal(o.status, "paid"); assert.equal(o.match_status, "matched") }]) }

  // ── No screenshot: only the Reference No. and amount typed (scripts/99) ──
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { paidAt: null, toNumber: null, toName: null } }); rows.push(credit(ref, 250))
    expect.push(["typed Reference No. and amount only, money is in the GCash history", id, (o) => { assert.equal(o.status, "paid"); assert.equal(o.match_status, "matched") }]) }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, receipt: { paidAt: null, toNumber: null, toName: null, amount: 250 } }); rows.push(credit(ref, 50)); mustStayUnpaid("typed ₱250 but GCash got ₱50", id, "Short by ₱200.00") }

  // ── Paid from a bank / e-wallet by InstaPay (scripts/101): GCash gives its own reference ──
  { const id = await makeOrder({ total: 311, ref: "829460", receipt: { paidAt: ts("18:33"), toNumber: null, toName: null, bank: "MariBank", fromLast4: "7852" } })
    rows.push(bankCredit(newRef(), 311, "18:33", "MariBank", "7852"))
    expect.push(["bank: exact amount, same bank, same account ending, same minute", id, (o) => { assert.equal(o.status, "paid"); assert.equal(o.match_status, "matched") }]) }
  { const id = await makeOrder({ total: 312, ref: "829461", receipt: { paidAt: ts("18:34"), toNumber: null, toName: null, bank: "MariBank", fromLast4: null } })
    rows.push(bankCredit(newRef(), 312, "18:35", "MariBank", "1111", "20261122LAUIPHM2XXXB000000829461"))
    expect.push(["bank: no account ending, but the bank's reference is in GCash's invno", id, (o) => { assert.equal(o.status, "paid") }]) }
  { const id = await makeOrder({ total: 313, ref: "829462", receipt: { paidAt: ts("18:40"), toNumber: null, toName: null, bank: "MariBank", fromLast4: "7852" } })
    rows.push(bankCredit(newRef(), 313, "18:40", "MariBank", "9999")); mustStayUnpaid("bank: another account ending", id, "Probably GCash ref") }
  { const id = await makeOrder({ total: 314, ref: "829463", receipt: { paidAt: ts("18:40"), toNumber: null, toName: null, bank: "MariBank", fromLast4: "7852" } })
    rows.push(bankCredit(newRef(), 314, "18:46", "MariBank", "7852")); mustStayUnpaid("bank: 6 minutes apart", id, "Probably GCash ref") }
  { const id = await makeOrder({ total: 315, ref: "829464", receipt: { paidAt: ts("18:50"), toNumber: null, toName: null, bank: "BDO", fromLast4: "7852" } })
    rows.push(bankCredit(newRef(), 315, "18:50", "MariBank", "7852")); mustStayUnpaid("bank: a different bank", id, "Probably GCash ref") }
  { const id = await makeOrder({ total: 316, ref: "829465", receipt: { paidAt: ts("18:55"), toNumber: null, toName: null, bank: "MariBank", fromLast4: "7852" } })
    rows.push(bankCredit(newRef(), 158, "18:55", "MariBank", "7852")); mustStayUnpaid("bank: only half was sent", id) }
  { const id = await makeOrder({ total: 317, ref: "829466", receipt: { paidAt: ts("19:00"), toNumber: null, toName: null, bank: "MariBank", fromLast4: "7852" } })
    rows.push(bankCredit(newRef(), 317, "19:00", "MariBank", "7852"), bankCredit(newRef(), 317, "19:01", "MariBank", "7852"))
    mustStayUnpaid("bank: two transfers fit, so it isn't guessed", id, "fit this receipt") }
  { const id = await makeOrder({ total: 318, ref: "1234567890", receipt: { paidAt: ts("19:05"), toNumber: null, toName: null, bank: "Western Union", fromLast4: null } })
    rows.push(bankCredit(newRef(), 318, "19:05", "Remittance", null)); mustStayUnpaid("remittance: GCash names no sender, so the store confirms", id, "Probably GCash ref") }

  // ── Not in the GCash history / not really received by this account ──
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref }); mustStayUnpaid("reference not in the GCash file (fake receipt)", id, "isn't in this GCash history") }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref }); rows.push(credit(ref, 250, "17:53", { to: "09180000004" })); mustStayUnpaid("GCash row is money to ANOTHER number", id) }

  // ── One payment, two orders ──
  { const ref = newRef()
    const first = await makeOrder({ total: 250, ref })
    await new Promise((r) => setTimeout(r, 50))
    const copy = await makeOrder({ total: 250, ref }) // a second buyer uploads a copy of the same receipt
    rows.push(credit(ref, 250))
    expect.push(["first order with the reference", first, (o) => assert.equal(o.status, "paid")])
    mustStayUnpaid("second order reusing the same receipt", copy) }

  // ── Orders that must not be touched at all ──
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, status: "cancelled" }); rows.push(credit(ref, 250))
    expect.push(["cancelled order", id, (o) => assert.equal(o.status, "cancelled")]) }
  { const ref = newRef(); const id = await makeOrder({ total: 250, ref, method: "cash" }); rows.push(credit(ref, 250))
    expect.push(["cash order with the same reference", id, (o) => { assert.equal(o.status, "pending"); assert.notEqual(o.match_status, "matched") }]) }
  if (otherStoreId && otherAccountId) {
    const ref = newRef(); const id = await makeOrder({ total: 250, ref, store: otherStoreId, account: otherAccountId }); rows.push(credit(ref, 250))
    expect.push(["another store's order with that reference", id, (o) => { assert.equal(o.status, "pending"); assert.notEqual(o.match_status, "matched") }])
  }

  const result = await importRows(rows)
  for (const [label, id, check] of expect) {
    await t.test(label, async () => check(await getOrder(id)))
  }

  await t.test("importing the same file again pays nothing twice", async () => {
    const again = await importRows(rows)
    assert.equal(again.paidCount, 0)
    for (const [, id] of expect) {
      const o = await getOrder(id)
      // Never paid more than the order's own total (paying twice would add up)
      if (o.status === "paid") assert.equal(Number(o.amount_paid) <= Number(o.total), true)
    }
  })
  await t.test("the import result lists the paid and the ones to check", async () => {
    // Exactly the orders that ended up paid (controls, the first of the duplicate pair, bank and optional-field cases)
    const paidNow = (await Promise.all(expect.map(([, id]) => getOrder(id)))).filter((o) => o.status !== "pending" && o.match_status === "matched").length
    assert.equal(result.paidCount, paidNow)
    assert.ok(result.checkCount >= 18)
  })
})

test("balance payments: only the exact balance is approved", async (t) => {
  const mk = async (sent, receiptAmount = sent) => {
    const ref = newRef()
    const orderId = await makeOrder({ total: 250, plan: "half", status: "partially_paid", amountPaid: 125, ref: null })
    const { data, error } = await admin.from("order_payments").insert({
      order_id: orderId, buyer_id: buyerId, amount: 125, receipt_url: "https://example.com/r.png", status: "pending_review",
      gcash_account_id: accountId, receipt_ref: ref, receipt_amount: receiptAmount, receipt_paid_at: ts("17:53"), receipt_to_number: NUMBER, receipt_to_name: MASKED,
    }).select("id").single()
    if (error) throw new Error(error.message)
    return { orderId, paymentId: data.id, row: credit(ref, sent) }
  }
  const exact = await mk(125), short = await mk(100), over = await mk(150)
  await importRows([exact.row, short.row, over.row])
  const pay = async (p) => (await admin.from("order_payments").select("status, match_status, match_note").eq("id", p.paymentId).single()).data
  await t.test("exact ₱125 balance is approved and the order is fully paid", async () => {
    assert.equal((await pay(exact)).status, "approved")
    const o = await getOrder(exact.orderId)
    assert.equal(Number(o.amount_paid), 250)
  })
  await t.test("₱100 for a ₱125 balance is not approved", async () => {
    const p = await pay(short); assert.equal(p.status, "pending_review"); assert.ok(p.match_note.includes("Short by ₱25.00"))
    assert.equal(Number((await getOrder(short.orderId)).amount_paid), 125)
  })
  await t.test("₱150 for a ₱125 balance is not approved", async () => {
    const p = await pay(over); assert.equal(p.status, "pending_review"); assert.ok(p.match_note.includes("more than due"))
  })
})

test("who may import", async (t) => {
  await t.test("a buyer can't run an import", async () => {
    await assert.rejects(importRows([], buyer), /GCash account not found/)
  })
  await t.test("a seller can't import into another store's GCash account", { skip: !otherAccountId && "no second store in the test database" }, async () => {
    await assert.rejects(importRows([], seller, otherAccountId), /GCash account not found/)
  })
})

test("two staff importing the same file at the same moment pay an order only once", async () => {
  const ref = newRef()
  const id = await makeOrder({ total: 250, ref })
  const [a, b] = await Promise.all([importRows([credit(ref, 250)]), importRows([credit(ref, 250)])])
  assert.equal(a.paidCount + b.paidCount, 1)
  const o = await getOrder(id)
  assert.equal(o.status, "paid")
  assert.equal(Number(o.amount_paid), 250)
})

test("nobody can label an order 'Matched' by hand (only the GCash check can)", async () => {
  const ref = newRef()
  const id = await makeOrder({ total: 250, ref })
  // The store's own staff tries to fake the GCash check result and the receipt amount
  await seller.from("orders").update({ match_status: "matched", match_note: null, receipt_amount: 999 }).eq("id", id)
  const o = (await admin.from("orders").select("match_status, receipt_amount").eq("id", id).single()).data
  assert.notEqual(o.match_status, "matched")
  assert.equal(Number(o.receipt_amount), 250)
})

test("after an import the store is told what was done, and so is the person who imported (scripts/102)", async (t) => {
  const full = newRef(), half = newRef(), wrong = newRef()
  await makeOrder({ total: 250, ref: full })
  await makeOrder({ total: 250, plan: "half", ref: half, receipt: { amount: 125 } })
  await makeOrder({ total: 250, ref: wrong, receipt: { amount: 50 } })
  const since = new Date().toISOString()
  const r = await importRows([credit(full, 250), credit(half, 125), credit(wrong, 50), credit(newRef(), 77)])
  if (r.halfCount === undefined) return t.skip("run scripts/102_gcash_import_notice.sql in the test project first")
  assert.equal(r.paidCount, 2)
  assert.equal(r.halfCount, 1, "the 50% down payment is counted as a down payment")
  assert.equal(r.balanceCount, 0)
  assert.ok(r.checkCount >= 1, "the ₱50 one is listed to check")
  assert.ok(r.unclaimedCount >= 1, "the ₱77 with no order is listed")
  const { data: mine } = await admin.from("notifications").select("id, title, body").eq("user_id", sellerUserId).gte("created_at", since).like("title", "GCash check done%")
  assert.ok(mine?.length, "the person who imported gets the summary too")
  const n = mine.at(-1)
  assert.match(n.title, /^GCash check done: 2 marked paid, \d+ to check$/)
  assert.match(n.body, /1 paid in full\./)
  assert.match(n.body, /1 down payment\(s\): now partially paid\./)
  assert.match(n.body, /didn't match/)
  assert.match(n.body, /payment\(s\) in the file have no order/)
  await admin.from("notifications").delete().like("title", "GCash check done%").gte("created_at", since)
})
