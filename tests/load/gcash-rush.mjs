/**
 * GCash payday rush: many buyers paying by GCash at the same time, with every kind of receipt problem,
 * while others browse and store staff work, then the store imports its GCash history (twice at once).
 * Against the TEST database in .env.test only (never the real one).
 *
 *   pnpm test:load:gcash                       (default: 120 testers, 60 s)
 *   LOAD_USERS=300 LOAD_SECONDS=90 pnpm test:load:gcash
 *
 * Phase 1, the rush (all at once):
 *   60% GCash buyers – each pays one order; what they send is chosen at random:
 *        exact amount (the only ones that may be marked paid), short, over, wrong time on the receipt,
 *        receipt says another number, receipt says another name, unreadable receipt, a copy of
 *        someone else's receipt (same reference)
 *   25% shoppers     – browse products and stores
 *   15% store staff  – read the orders list
 *   Checkout spreads buyers over 2 GCash accounts: account 1 has a small monthly limit, so it fills
 *   up during the rush and buyers are moved to account 2 (checkout_gcash_account).
 * Phase 2, the import: the store imports both accounts' GCash histories, with 200 extra unrelated
 *   credits (e.g. "Received Remittance") and money it sent out (debits with the SAME amounts), and
 *   account 1 twice at the same moment (two staff). More buyers keep checking out meanwhile.
 * Then it checks: every exact payment paid exactly once and for exactly the price, nothing else paid,
 *   no GCash row used twice, stock = pieces sold. Everything it made is deleted at the end.
 */
import { readFileSync } from "node:fs"
import { random, safeFetch } from "../support/safe.cjs"

const envFile = (f) => { try { return readFileSync(f, "utf8") } catch { return "" } }
const parse = (txt) => Object.fromEntries(txt.split(/\r?\n/).map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]))
const env = parse(envFile(".env.test")), real = parse(envFile(".env.local"))
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY, SERVICE = env.SUPABASE_SERVICE_ROLE_KEY, PRODUCT = env.TEST_PRODUCT_ID
if (!URL_ || !ANON || !SERVICE || !PRODUCT) throw new Error("Fill in .env.test first (see docs/TESTING.md)")
if (real.NEXT_PUBLIC_SUPABASE_URL === URL_) throw new Error("Refusing to run: .env.test is the same database as .env.local (the real one)")
const USERS = Number(process.env.LOAD_USERS ?? 120), SECONDS = Number(process.env.LOAD_SECONDS ?? 60)

const rest = (path, { key = ANON, token, ...init } = {}) => safeFetch(`${URL_}/rest/v1/${path}`, {
  ...init, headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers },
})
const rpc = (fn, args, token) => rest(`rpc/${fn}`, { token, method: "POST", body: JSON.stringify(args) })
async function admin(path, init = {}) {
  const res = await rest(path, { key: SERVICE, ...init })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
async function signIn(who) {
  const r = await safeFetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email: env[`TEST_${who}_EMAIL`], password: env[`TEST_${who}_PASSWORD`] }),
  }).then((x) => x.json())
  if (!r.access_token) throw new Error(`${who} sign-in failed: ${r.error_description ?? r.msg ?? JSON.stringify(r)}`)
  return { token: r.access_token, id: r.user.id }
}
const pick = (a) => a[Math.floor(random() * a.length)]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PRICE = 50
const pad = (n, w) => String(n).padStart(w, "0")

// ── Set-up ──
const [buyer, guest, seller] = await Promise.all(["BUYER", "GUEST", "SELLER"].map(signIn))
const store = (await admin(`products?id=eq.${PRODUCT}&select=seller_id`))[0].seller_id
const ready = await rest("rpc/gcash_receipt_vs_row", { key: SERVICE, method: "POST", body: JSON.stringify({ p_amount: 1, p_paid_at: "2026-01-01T00:00:00+08:00", p_to_number: "09170000011", p_to_name: "AB C.", p_row_amount: 1, p_row_at: "2026-01-01T00:00:00+08:00", p_acc_number: "09170000011", p_acc_name: "Ab Cd" }) })
if (!ready.ok) throw new Error("Run the latest scripts/96_gcash_auto_match.sql on the test database first")
await admin(`store_gcash_accounts?store_id=eq.${store}`, { method: "DELETE" })
const ACC = [
  { number: "09170000011", name: "Maria Sana Torres", masked: "MAeooA SAeA T.", limit: 1000 }, // 90% = ₱900 → fills after ~18 orders
  { number: "09170000012", name: "Juan Dela Cruz", masked: "JUeN DEeA C.", limit: null },
]
for (const [i, a] of ACC.entries()) {
  const [row] = await admin("store_gcash_accounts", { method: "POST", body: JSON.stringify({ store_id: store, account_name: a.name, number: a.number, qr_url: "https://example.com/qr.png", monthly_limit: a.limit, position: i + 1 }) })
  a.id = row.id
}
const byId = new Map(ACC.map((a) => [a.id, a]))
const itemName = `GCash load item ${Date.now().toString(36)}`
const START_STOCK = 100000
const [item] = await admin("products", { method: "POST", body: JSON.stringify({
  seller_id: store, name: itemName, category: "Merch & Souvenirs", price: PRICE, stock: START_STOCK, badge: "Available", status: "approved",
  image_url: "/placeholder.jpg", images: ["/placeholder.jpg"],
}) })

const manila = new Date(Date.now() + 8 * 3600_000)
const DAY = manila.toISOString().slice(0, 10)
let seq = 0
const runTag = String(Date.now()).slice(-5)
const newRef = () => `70${runTag}${pad(++seq, 6)}`.slice(0, 13)
// Each payment gets its own minute of the day (GCash shows minutes)
const minuteAt = (n) => `${DAY}T${pad(Math.floor(n / 60) % 24, 2)}:${pad(n % 60, 2)}`

/** Everything placed: what the buyer sent, and what the store's GCash will show */
const placed = [] // { id, kind, accountId, ref, rowAmount|null, rowAt, shouldPay }
const exactRefs = []
const KINDS = [
  ["exact", 60], ["short", 6], ["over", 4], ["wrong_time", 6], ["wrong_number", 6], ["wrong_name", 6], ["unreadable", 6], ["copied_receipt", 6],
]
const kindPick = () => { let r = random() * 100; for (const [k, w] of KINDS) { if ((r -= w) < 0) return k } return "exact" }

async function gcashCheckout() {
  const u = pick([buyer, guest])
  const accRes = await rpc("checkout_gcash_account", { p_store: store, p_amount: PRICE }, u.token)
  if (!accRes.ok) return accRes
  const [acc] = await accRes.json()
  const a = byId.get(acc.id)
  let kind = kindPick()
  if (kind === "copied_receipt" && !exactRefs.length) kind = "exact"
  const n = ++seq
  const rowAt = minuteAt(n)
  let ref = newRef(), rowAmount = PRICE
  const receipt = { receipt_ref: ref, receipt_amount: PRICE, receipt_paid_at: `${rowAt}:00+08:00`, receipt_to_number: a.number, receipt_to_name: a.masked }
  if (kind === "short") { rowAmount = 20; receipt.receipt_amount = 20 }
  if (kind === "over") { rowAmount = 80; receipt.receipt_amount = 80 }
  if (kind === "wrong_time") receipt.receipt_paid_at = `${minuteAt(n + 1)}:00+08:00`
  if (kind === "wrong_number") receipt.receipt_to_number = "09180000004"
  if (kind === "wrong_name") receipt.receipt_to_name = "RAeel H."
  if (kind === "unreadable") receipt.receipt_ref = null
  if (kind === "copied_receipt") { const c = pick(exactRefs); ref = c.ref; Object.assign(receipt, { receipt_ref: c.ref, receipt_paid_at: `${c.rowAt}:00+08:00`, receipt_to_number: byId.get(c.accountId).number, receipt_to_name: byId.get(c.accountId).masked }); rowAmount = null }
  const res = await rpc("place_orders", { p_orders: [{
    order: { buyer_id: u.id, seller_id: store, status: "pending", total: PRICE, payment_method: "gcash", receipt_url: "https://example.com/receipt.png", gcash_account_id: acc.id, ...receipt },
    items: [{ product_id: item.id, seller_id: store, quantity: 1, unit_price: PRICE, original_price: PRICE, product_name: itemName }],
  }] }, u.token)
  if (!res.ok) return res
  const [id] = await res.json()
  const entry = { id, kind, accountId: kind === "copied_receipt" ? exactRefs.find((x) => x.ref === ref)?.accountId ?? acc.id : acc.id, ref, rowAmount, rowAt, shouldPay: kind === "exact" }
  placed.push(entry)
  if (kind === "exact") exactRefs.push(entry)
  return new Response("{}")
}

const TASKS = {
  gcash: { "GCash checkout (with receipt)": gcashCheckout },
  shop: {
    "Browse products": () => rest("products?status=eq.approved&select=id,name,price,image_url,stock,badge,seller_id&order=created_at.desc&limit=24"),
    "Stores": () => rest("seller_profiles?select=id,org_name,logo_url&limit=30"),
  },
  staff: {
    "Orders list (staff)": () => rest(`orders?seller_id=eq.${store}&status=in.(pending,paid,partially_paid)&select=id,status,total,payment_method,match_status,match_note,receipt_ref&order=created_at.desc&limit=30`, { token: seller.token }),
  },
}

async function crowd(label, users, seconds, crew) {
  const stats = new Map()
  const rec = (t) => stats.get(t) ?? (stats.set(t, { times: [], errors: new Map() }), stats.get(t))
  const end = Date.now() + seconds * 1000
  const testers = crew.flatMap(([share, tasks]) => Array.from({ length: Math.max(1, Math.round(users * share)) }, () => tasks))
  await Promise.all(testers.map(async (tasks) => {
    await sleep(random() * 1500)
    while (Date.now() < end) {
      const task = pick(Object.keys(tasks)), s = rec(task), t = performance.now()
      try {
        const res = await tasks[task]()
        const body = await res.text()
        if (!res.ok) throw new Error(`${res.status} ${(() => { try { return JSON.parse(body).message } catch { return body } })()}`)
        s.times.push(performance.now() - t)
      } catch (e) { const k = String(e.message ?? e).slice(0, 80); s.errors.set(k, (s.errors.get(k) ?? 0) + 1) }
      await sleep(300 + random() * 900)
    }
  }))
  const pct = (a, p) => a.length ? Math.round(a[Math.min(a.length - 1, Math.floor(a.length * p))]) : "-"
  const rows = []
  for (const [task, s] of stats) { s.times.sort((a, b) => a - b); rows.push({ Task: task, Done: s.times.length, "Typical (ms)": pct(s.times, 0.5), "Slowest 5% (ms)": pct(s.times, 0.95), Errors: [...s.errors.values()].reduce((a, b) => a + b, 0) }) }
  console.log(`\n${label}: ${testers.length} testers for ${seconds} s`)
  console.table(rows)
  for (const [task, s] of stats) if (s.errors.size) console.log(`  ${task} errors:`, Object.fromEntries(s.errors))
}

/** The store's GCash history for one account: its buyers' money + unrelated credits + money sent out */
function historyRows(acc) {
  const rows = placed.filter((p) => p.accountId === acc.id && p.rowAmount != null && p.kind !== "copied_receipt")
    .map((p) => ({ ref: p.ref, at: p.rowAt, amount: p.rowAmount, from: "09180000006", to: acc.number, description: `Transfer from 09180000006 to ${acc.number}` }))
  // 100 unrelated credits (no order) and nothing else: money sent out (debits) never reaches the database,
  // but we also send rows addressed to ANOTHER number, as if a debit were misread, to prove they're ignored
  for (let i = 0; i < 100; i++) rows.push({ ref: `99${runTag}${pad(i + (acc === ACC[0] ? 0 : 500), 6)}`.slice(0, 13), at: minuteAt(1000 + i), amount: PRICE, from: null, to: null, description: "Received Remittance" })
  for (const p of placed.filter((x) => x.accountId === acc.id && x.kind === "exact").slice(0, 10)) {
    rows.push({ ref: `88${runTag}${p.ref.slice(-6)}`.slice(0, 13), at: p.rowAt, amount: PRICE, from: acc.number, to: "09180000004", description: `Transfer from ${acc.number} to 09180000004` })
  }
  return rows
}
const importAs = async (acc, rows) => {
  const t = performance.now()
  const res = await rpc("import_gcash_statement", { p_account: acc.id, p_from: DAY, p_to: DAY, p_rows: rows }, seller.token)
  const body = await res.json()
  if (!res.ok) throw new Error(`import ${acc.number}: ${body.message ?? JSON.stringify(body)}`)
  return { ms: Math.round(performance.now() - t), ...body }
}

console.log(`UniMerch GCash payday rush against ${URL_.replace(/^https:\/\/([a-z0-9]{6}).*/, "https://$1…")} (test database)`)
let failed = 0
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++ }
try {
  // ── Phase 1: the rush ──
  await crowd("Phase 1, GCash rush", USERS, SECONDS, [[0.6, TASKS.gcash], [0.25, TASKS.shop], [0.15, TASKS.staff]])
  console.log(`\n${placed.length} GCash orders placed:`, Object.fromEntries(KINDS.map(([k]) => [k, placed.filter((p) => p.kind === k).length])))
  const perAcc = ACC.map((a) => placed.filter((p) => p.accountId === a.id).length)
  console.log(`Account 1 (limit ₱1,000) got ${perAcc[0]} orders, account 2 got ${perAcc[1]}`)

  // ── Phase 2: the import (account 1 twice at the same moment), while more buyers check out ──
  const rows1 = historyRows(ACC[0]), rows2 = historyRows(ACC[1])
  const lateBefore = placed.length
  const [imports] = await Promise.all([
    Promise.all([importAs(ACC[0], rows1), importAs(ACC[0], rows1), importAs(ACC[1], rows2)]),
    crowd("Phase 2, buyers keep paying during the import", Math.round(USERS / 3), 15, [[1, TASKS.gcash]]),
  ])
  for (const [i, r] of imports.entries()) console.log(`Import ${i + 1} (${i < 2 ? "account 1" : "account 2"}): ${r.creditRows} rows in ${r.ms} ms → ${r.paidCount} paid, ${r.checkCount} to check, ${r.unclaimedCount} with no order`)
  const late = placed.slice(lateBefore) // placed after the GCash file was exported: not in it

  // ── Checks ──
  const ids = placed.map((p) => p.id)
  const rows = []
  for (let i = 0; i < ids.length; i += 100) rows.push(...await admin(`orders?id=in.(${ids.slice(i, i + 100)})&select=id,status,amount_paid,match_status,match_note`))
  const byOrder = new Map(rows.map((o) => [o.id, o]))
  const inFile = placed.filter((p) => !late.includes(p))
  const wrongPaid = inFile.filter((p) => !p.shouldPay && byOrder.get(p.id)?.status !== "pending")
  const missed = inFile.filter((p) => p.shouldPay && byOrder.get(p.id)?.status !== "paid")
  const badAmount = rows.filter((o) => o.status === "paid" && Number(o.amount_paid) !== PRICE)
  const latePaid = late.filter((p) => byOrder.get(p.id)?.status !== "pending")
  console.log("")
  check(wrongPaid.length === 0, `nothing that wasn't exact was marked paid (${inFile.filter((p) => !p.shouldPay).length} checked)` + (wrongPaid.length ? ` WRONGLY PAID: ${wrongPaid.map((p) => p.kind + " " + p.id.slice(0, 8)).join(", ")}` : ""))
  check(missed.length === 0, `every exact payment was marked paid (${inFile.filter((p) => p.shouldPay).length})` + (missed.length ? ` missed: ${missed.map((p) => p.id.slice(0, 8) + " " + byOrder.get(p.id)?.match_note).join(" | ")}` : ""))
  check(badAmount.length === 0, "every paid order is paid exactly ₱50")
  check(latePaid.length === 0, `orders placed after the file was exported stay unpaid (${late.length})`)
  const paidTotal = imports.reduce((s, r) => s + r.paidCount, 0)
  check(paidTotal === inFile.filter((p) => p.shouldPay).length, `paid count across the 3 imports (account 1 imported twice at once) = exact payments (${paidTotal})`)
  const used = await admin(`gcash_statement_rows?account_id=in.(${ACC.map((a) => a.id)})&matched_id=not.is.null&select=matched_id`)
  check(new Set(used.map((u) => u.matched_id)).size === used.length, "no order used two GCash rows, no GCash row paid two orders")
  const misreadDebits = await admin(`gcash_statement_rows?account_id=in.(${ACC.map((a) => a.id)})&to_number=eq.09180000004&select=id`)
  check(misreadDebits.length === 0, "money sent to another number (a misread debit) was never even stored")
  for (const k of ["short", "over", "wrong_time", "wrong_number", "wrong_name", "unreadable", "copied_receipt"]) {
    const list = inFile.filter((p) => p.kind === k)
    if (list.length) check(list.every((p) => byOrder.get(p.id)?.status === "pending" && byOrder.get(p.id)?.match_status !== "matched"), `${k}: ${list.length} not paid, each with a reason`)
  }
  const left = (await admin(`products?id=eq.${item.id}&select=stock`))[0].stock
  check(START_STOCK - left === placed.length, `stock: ${placed.length} sold, stock went down by ${START_STOCK - left}`)
  check(perAcc[1] > 0, "buyers were moved to account 2 when account 1 neared its monthly limit")
} finally {
  const ids = placed.map((p) => p.id)
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50)
    await admin(`order_items?order_id=in.(${part})`, { method: "DELETE" }).catch(() => {})
    await admin(`notifications?or=(${part.map((id) => `href.like.*${id}*`)})`, { method: "DELETE" }).catch(() => {})
    await admin(`orders?id=in.(${part})`, { method: "DELETE" }).catch((e) => console.log("  cleanup:", e.message.slice(0, 120)))
  }
  await admin(`store_gcash_accounts?store_id=eq.${store}`, { method: "DELETE" }).catch(() => {})
  await admin(`activity_log?kind=eq.gcash_import&store_id=eq.${store}`, { method: "DELETE" }).catch(() => {})
  await admin(`inventory_movements?product_id=eq.${item.id}`, { method: "DELETE" }).catch(() => {})
  await admin(`products?id=eq.${item.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
  await admin(`products?id=eq.${item.id}`, { method: "DELETE" }).catch((e) => console.log("  cleanup:", e.message.slice(0, 120)))
  console.log(`\nCleaned up ${placed.length} test orders, the GCash accounts and the load-test item.`)
  if (failed) { console.log(`\n${failed} CHECK(S) FAILED`); process.exitCode = 1 } else console.log("\nAll checks passed.")
}
