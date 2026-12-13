/**
 * Mixed load test: 200 testers at the same time, each doing a different job, against the TEST
 * database in .env.test (never the real one).
 *
 *   pnpm test:load:mixed                  (both runs, 60 s each)
 *   LOAD_USERS=300 LOAD_SECONDS=90 pnpm test:load:mixed
 *
 * Run 1 "like real people": each tester waits 1–3 s between actions (reading, choosing).
 * Run 2 "nonstop": no waiting at all. Far heavier than 200 real people; it shows the ceiling.
 *
 * Who does what (of 200):
 *   80 shoppers   – product list, a product, its reviews, stores, search
 *   40 buyers     – signed in: My Orders, notifications, save / unsave an item
 *   20 checkouts  – signed in: place an order for a load-test item (deleted afterwards)
 *   40 store staff– orders to prepare, inventory, products, stock history
 *   12 BAO        – store scorecard, refund report, product approvals
 *    8 admin      – verification queue, reported reviews
 * At the end it checks the load-test item: stock taken = pieces sold (nothing lost, nothing oversold).
 */
import { readFileSync } from "node:fs"
import { random, safeFetch } from "../support/safe.cjs"

for (const line of readFileSync(".env.test", "utf8").split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL, ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY, PRODUCT = process.env.TEST_PRODUCT_ID
if (!URL_ || !ANON || !SERVICE || !PRODUCT) throw new Error("Fill in .env.test first (see docs/TESTING.md)")
const USERS = Number(process.env.LOAD_USERS ?? 200), SECONDS = Number(process.env.LOAD_SECONDS ?? 60)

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
    body: JSON.stringify({ email: process.env[`TEST_${who}_EMAIL`], password: process.env[`TEST_${who}_PASSWORD`] }),
  }).then((x) => x.json())
  if (!r.access_token) throw new Error(`${who} sign-in failed: ${r.error_description ?? r.msg ?? JSON.stringify(r)}`)
  return { token: r.access_token, id: r.user.id }
}
const pick = (a) => a[Math.floor(random() * a.length)]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const iso = (d) => d.toISOString().slice(0, 10)

// ── Accounts and data the testers use ──
const [buyer, guest, seller, bao, adm] = await Promise.all(["BUYER", "GUEST", "SELLER", "BAO", "ADMIN"].map(signIn))
const store = (await admin(`products?id=eq.${PRODUCT}&select=seller_id`))[0].seller_id
const productIds = (await admin("products?status=eq.approved&select=id&limit=60")).map((p) => p.id)
const words = ["shirt", "lanyard", "uniform", "pin", "mug", "cap", "jacket", "pe"]
const START_STOCK = 100000
const itemName = `Load test item ${Date.now().toString(36)}`
const [item] = await admin("products", { method: "POST", body: JSON.stringify({
  seller_id: store, name: itemName, category: "Merch & Souvenirs", price: 50, stock: START_STOCK, badge: "Available", status: "approved",
  image_url: "/placeholder.jpg", images: ["/placeholder.jpg"],
}) })
const orderIds = []
let sold = 0

// ── The tasks ──
const SHOPPER = {
  "Browse products": () => rest("products?status=eq.approved&select=id,name,price,image_url,stock,badge,seller_id&order=created_at.desc&limit=24"),
  "Open a product": () => rest(`products?id=eq.${pick(productIds)}&select=*`),
  "Read reviews": () => rpc("product_review_list", { p_product: pick(productIds) }),
  "Browse stores": () => rest("seller_profiles?select=id,org_name,logo_url&limit=24"),
  "Search": () => rest(`products?status=eq.approved&name=ilike.*${pick(words)}*&select=id,name,price,image_url&limit=24`),
  "Product sizes": () => rest(`product_variants?product_id=eq.${pick(productIds)}&select=id,name,price,stock,options&order=position`),
  "Pre-orders list": () => rest("products?status=eq.approved&badge=eq.Pre-Order&select=id,name,price,image_url,sell_until&limit=24"),
}
const BUYER = {
  "My orders": () => { const u = pick([buyer, guest]); return rest(`orders?buyer_id=eq.${u.id}&select=id,status,total,created_at,order_items(product_name,quantity,unit_price)&order=created_at.desc&limit=20`, { token: u.token }) },
  "Notifications": () => { const u = pick([buyer, guest]); return rest(`notifications?user_id=eq.${u.id}&select=id,title,body,href,read_at,created_at&order=created_at.desc&limit=20`, { token: u.token }) },
  "My orders by step": () => { const u = pick([buyer, guest]); return rest(`orders?buyer_id=eq.${u.id}&status=eq.${pick(["pending", "partially_paid", "paid", "ready_for_pickup", "completed"])}&select=id,status,total,pickup_date,is_preorder&order=created_at.desc&limit=20`, { token: u.token }) },
  "My size requests": () => rest("special_size_requests?select=id,size,status,price&order=created_at.desc&limit=10", { token: buyer.token }),
  "Save / unsave an item": async () => {
    const p = pick(productIds)
    const r = await rest("saved_products", { token: buyer.token, method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify({ product_id: p }) })
    if (!r.ok) return r
    await r.arrayBuffer()
    return rest(`saved_products?user_id=eq.${buyer.id}&product_id=eq.${p}`, { token: buyer.token, method: "DELETE" })
  },
}
const CHECKOUT = {
  "Place an order": async () => {
    // One step, as checkout does since scripts/86: the order and its item together, or nothing
    const u = pick([buyer, guest])
    const res = await rpc("place_orders", { p_orders: [{
      order: { buyer_id: u.id, seller_id: store, status: "pending", total: 50, payment_method: "cash" },
      items: [{ product_id: item.id, seller_id: store, quantity: 1, unit_price: 50, original_price: 50, product_name: itemName }],
    }] }, u.token)
    if (!res.ok) return res
    const ids = await res.json()
    orderIds.push(...ids)
    sold++
    return new Response(JSON.stringify(ids))
  },
}
const STAFF = {
  "Orders to prepare": () => rest(`orders?seller_id=eq.${store}&status=in.(pending,paid,partially_paid,ready_for_pickup)&select=id,buyer_id,status,total,payment_method,created_at,receipt_url,amount_paid,order_items(product_name,quantity,unit_price,variant)&order=created_at.desc&limit=20`, { token: seller.token }),
  "Inventory": () => rest(`products?seller_id=eq.${store}&select=id,name,stock,badge,status,product_variants(id,name,stock)&order=name&limit=50`, { token: seller.token }),
  "Stock history": () => rest(`inventory_movements?store_id=eq.${store}&select=*&order=created_at.desc&limit=30`, { token: seller.token }),
  "Order history": () => rest(`orders?seller_id=eq.${store}&status=in.(completed,refunded,cancelled)&select=id,status,total,created_at&order=created_at.desc&limit=20`, { token: seller.token }),
  "Orders: Check Payment tab": () => rest(`orders?seller_id=eq.${store}&status=eq.pending&is_preorder=eq.${pick(["true", "false"])}&select=id,status,total,created_at,order_items(product_name,quantity)&order=created_at.desc&limit=20`, { token: seller.token }),
  "Size requests": () => rest(`special_size_requests?store_id=eq.${store}&select=id,size,status,quantity,products(name)&order=created_at.desc&limit=30`, { token: seller.token }),
  "Supply requests": () => rest(`supply_requests?requester_store_id=eq.${store}&select=id,title,status,kind,created_at&order=created_at.desc&limit=30`, { token: seller.token }),
  "Refund requests": () => rest("refund_requests?select=id,status,reason,created_at&order=created_at.desc&limit=30", { token: seller.token }),
}
const today = new Date(), monthAgo = new Date(Date.now() - 30 * 864e5)
const BAO = {
  "Store scorecard": () => rpc("bao_store_scorecard", { p_days: 30 }, bao.token),
  "Refund report": () => rpc("bao_refund_summary", { p_from: iso(monthAgo), p_to: iso(today) }, bao.token),
  "Product approvals (with sizes)": () => rest("products?status=eq.pending&select=id,name,price,seller_id,created_at,badge,has_logo,product_variants(id,name,price,stock)&order=created_at&limit=8", { token: bao.token }),
  "Product Monitor": () => rest("products?status=eq.approved&select=id,name,price,stock,badge,has_logo,seller_id,product_variants(id,name,stock)&order=created_at.desc&limit=25", { token: bao.token }),
}
const ADMIN = {
  "Verification queue": () => rest("verification_requests?status=eq.pending&select=id,full_name,student_employee_id,created_at&order=created_at&limit=20", { token: adm.token }),
  "Reported reviews": () => rest("review_reports?status=eq.open&select=*&order=created_at&limit=20", { token: adm.token }),
}
const share = (n) => Math.round((n / 200) * USERS)
const CREW = [[share(80), SHOPPER], [share(40), BUYER], [share(20), CHECKOUT], [share(40), STAFF], [share(12), BAO], [share(8), ADMIN]]

async function run(label, think) {
  const stats = new Map()
  const rec = (task) => stats.get(task) ?? (stats.set(task, { times: [], errors: new Map() }), stats.get(task))
  const end = Date.now() + SECONDS * 1000
  const testers = CREW.flatMap(([n, tasks]) => Array.from({ length: n }, () => tasks))
  await Promise.all(testers.map(async (tasks) => {
    await sleep(random() * 2000) // people don't all arrive in the same millisecond
    while (Date.now() < end) {
      const task = pick(Object.keys(tasks)), s = rec(task), t = performance.now()
      try {
        const res = await tasks[task]()
        const body = await res.text()
        if (!res.ok) throw new Error(`${res.status} ${(() => { try { return JSON.parse(body).message } catch { return body } })()}`)
        s.times.push(performance.now() - t)
      } catch (e) {
        const k = String(e.message ?? e).slice(0, 70); s.errors.set(k, (s.errors.get(k) ?? 0) + 1)
      }
      if (think) await sleep(1000 + random() * 2000)
    }
  }))
  const pct = (a, p) => a.length ? Math.round(a[Math.min(a.length - 1, Math.floor(a.length * p))]) : "-"
  const rows = [], all = []
  let errs = 0
  for (const [task, s] of [...stats].sort()) {
    s.times.sort((a, b) => a - b); all.push(...s.times)
    const e = [...s.errors.values()].reduce((a, b) => a + b, 0); errs += e
    rows.push({ Task: task, Done: s.times.length, "Typical (ms)": pct(s.times, 0.5), "Slowest 5% (ms)": pct(s.times, 0.95), Errors: e })
  }
  all.sort((a, b) => a - b)
  rows.push({ Task: "ALL TASKS", Done: all.length, "Typical (ms)": pct(all, 0.5), "Slowest 5% (ms)": pct(all, 0.95), Errors: errs })
  console.log(`\n${label}: ${testers.length} testers for ${SECONDS} s (${Math.round((all.length + errs) / SECONDS)} actions per second)`)
  console.table(rows)
  for (const [task, s] of stats) if (s.errors.size) console.log(`  ${task} errors:`, Object.fromEntries(s.errors))
}

console.log(`UniMerch mixed load test against ${URL_.replace(/^https:\/\/([a-z0-9]{6}).*/, "https://$1…")} (test database)`)
try {
  await run("Run 1, like real people (1–3 s between actions)", true)
  await run("Run 2, nonstop (no waiting)", false)
  const left = (await admin(`products?id=eq.${item.id}&select=stock`))[0].stock
  console.log(`\nStock check: ${sold} sold, stock went from ${START_STOCK} to ${left} → ${START_STOCK - left === sold ? "PASS, every sale took exactly one piece" : "FAIL, stock and sales don't match"}`)
} finally {
  // Clean up the load-test orders and item
  for (let i = 0; i < orderIds.length; i += 50) {
    const ids = orderIds.slice(i, i + 50)
    await admin(`order_items?order_id=in.(${ids})`, { method: "DELETE" }).catch(() => {})
    await admin(`notifications?or=(${ids.map((id) => `href.like.*${id}*`)})`, { method: "DELETE" }).catch(() => {})
    await admin(`orders?id=in.(${ids})`, { method: "DELETE" }).catch((e) => console.log("  cleanup:", e.message.slice(0, 120)))
  }
  await admin(`inventory_movements?product_id=eq.${item.id}`, { method: "DELETE" }).catch(() => {})
  await admin(`products?id=eq.${item.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
  await admin(`products?id=eq.${item.id}`, { method: "DELETE" }).catch((e) => console.log("  cleanup:", e.message.slice(0, 120)))
  console.log(`Cleaned up ${orderIds.length} test orders and the load-test item.`)
}
