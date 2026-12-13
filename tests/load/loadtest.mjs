/**
 * Load test for UniMerch. Runs against the TEST database in .env.test, never the real one.
 *
 *   node tests/load/loadtest.mjs            (all parts)
 *   node tests/load/loadtest.mjs browse     (one part: browse | pages | rush)
 *
 * 1. browse – many shoppers at once reading the database: the product list, a product, its reviews.
 * 2. pages  – many shoppers at once opening pages of the app (needs `pnpm test:e2e:server` on :3100).
 *             This measures THIS computer as the web server, so treat it as a lower bound.
 * 3. rush   – 30 buyers try to buy the last 5 pieces of an item at the same moment. Exactly 5 orders
 *             should go through and the rest should be told it's out of stock. Its orders are deleted after.
 */
import { readFileSync } from "node:fs"
import { safeFetch } from "../support/safe.cjs"

for (const line of readFileSync(".env.test", "utf8").split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL, ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY, PRODUCT = process.env.TEST_PRODUCT_ID
const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3100"
if (!URL_ || !ANON || !SERVICE || !PRODUCT) throw new Error("Fill in .env.test first (see docs/TESTING.md)")
const only = process.argv[2]

const rest = (path, { key = ANON, token, ...init } = {}) => safeFetch(`${URL_}/rest/v1/${path}`, {
  ...init, headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers },
})
async function admin(path, init = {}) {
  const res = await rest(path, { key: SERVICE, ...init })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}

/** Runs `users` shoppers for `seconds`, each doing `step()` back to back. Returns the timings. */
async function swarm(users, seconds, step) {
  const times = [], errors = new Map()
  const end = Date.now() + seconds * 1000
  await Promise.all(Array.from({ length: users }, async () => {
    while (Date.now() < end) {
      const t = performance.now()
      try {
        const res = await step()
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        await res.arrayBuffer()
        times.push(performance.now() - t)
      } catch (e) {
        const k = String(e.message ?? e).slice(0, 60); errors.set(k, (errors.get(k) ?? 0) + 1)
      }
    }
  }))
  times.sort((a, b) => a - b)
  const pct = (p) => times.length ? Math.round(times[Math.min(times.length - 1, Math.floor(times.length * p))]) : NaN
  const total = times.length + [...errors.values()].reduce((a, b) => a + b, 0)
  return { users, requests: total, perSecond: Math.round(total / seconds), median: pct(0.5), p95: pct(0.95), max: Math.round(times.at(-1) ?? NaN), errors: Object.fromEntries(errors) }
}

function table(title, rows) {
  console.log(`\n${title}`)
  console.table(rows.map((r) => ({ "Shoppers at once": r.users, "Requests": r.requests, "Per second": r.perSecond,
    "Typical (ms)": r.median, "Slowest 5% (ms)": r.p95, "Worst (ms)": r.max,
    "Errors": Object.values(r.errors).reduce((a, b) => a + b, 0) })))
  for (const r of rows) if (Object.keys(r.errors).length) console.log(`  errors at ${r.users}:`, r.errors)
}

async function browse() {
  const steps = [
    () => rest("products?status=eq.approved&select=id,name,price,image_url,stock,badge,seller_id&order=created_at.desc&limit=24"),
    () => rest(`products?id=eq.${PRODUCT}&select=*`),
    () => rest("rpc/product_review_list", { method: "POST", body: JSON.stringify({ p_product: PRODUCT }) }),
  ]
  let i = 0
  const rows = []
  for (const users of [10, 50, 100, 200]) rows.push(await swarm(users, 15, () => steps[i++ % steps.length]()))
  table("1. Browsing: database reads (product list, product, reviews)", rows)
}

async function pages() {
  const up = await safeFetch(`${BASE}/marketplace`).then((r) => r.ok, () => false)
  if (!up) { console.log(`\n2. Pages: skipped, the app isn't running on ${BASE} (pnpm test:e2e:server)`); return }
  const paths = ["/marketplace", `/marketplace/product/${PRODUCT}`, "/marketplace/stores"]
  let i = 0
  const rows = []
  for (const users of [10, 25, 50, 100]) rows.push(await swarm(users, 15, () => safeFetch(`${BASE}${paths[i++ % paths.length]}`)))
  table(`2. Pages: whole pages from the app on this computer (${BASE})`, rows)
}

async function rush() {
  const buyers = Number(process.env.RUSH_BUYERS ?? 30), pieces = Number(process.env.RUSH_PIECES ?? 5)
  const sign = await safeFetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env.TEST_BUYER_EMAIL, password: process.env.TEST_BUYER_PASSWORD }),
  }).then((r) => r.json())
  if (!sign.access_token) throw new Error(`Buyer sign-in failed: ${JSON.stringify(sign)}`)
  const token = sign.access_token, buyerId = sign.user.id

  const seller = (await admin(`products?id=eq.${PRODUCT}&select=seller_id`))[0].seller_id
  const name = `Load test item ${Date.now().toString(36)}`
  const [p] = await admin("products", { method: "POST", body: JSON.stringify({
    seller_id: seller, name, category: "Merch & Souvenirs", price: 50, stock: pieces, badge: "Available", status: "approved",
    image_url: "/placeholder.jpg", images: ["/placeholder.jpg"],
  }) })
  const orderIds = []
  try {
    // Everyone presses Place order at the same moment: an order, then its line (what checkout does)
    const took = { order: [], item: [] }
    const timed = async (k, f) => { const t = performance.now(); const r = await f(); took[k].push(performance.now() - t); return r }
    // RUSH_ONESTEP=1: the order and its item in one call, as checkout does since scripts/86
    const oneStep = process.env.RUSH_ONESTEP === "1"
    const results = await Promise.all(Array.from({ length: buyers }, async () => {
      if (oneStep) {
        const r = await timed("order", () => rest("rpc/place_orders", { token, method: "POST", body: JSON.stringify({ p_orders: [{
          order: { buyer_id: buyerId, seller_id: seller, status: "pending", total: 50, payment_method: "cash" },
          items: [{ product_id: p.id, seller_id: seller, quantity: 1, unit_price: 50, original_price: 50, product_name: name }],
        }] }) }))
        const body = await r.json()
        if (!r.ok) return `checkout: ${body.message}`
        orderIds.push(...body)
        return "ok"
      }
      const o = await timed("order", () => rest("orders", { token, method: "POST", body: JSON.stringify({ buyer_id: buyerId, seller_id: seller, status: "pending", total: 50, payment_method: "cash" }) }))
      return checkoutRest(o)
    }))
    async function checkoutRest(o) {
      const ob = await o.json()
      if (!o.ok) return `order: ${ob.message}`
      orderIds.push(ob[0].id)
      const it = await timed("item", () => rest("order_items", { token, method: "POST", body: JSON.stringify({
        order_id: ob[0].id, product_id: p.id, seller_id: seller, quantity: 1, unit_price: 50, original_price: 50, product_name: name,
      }) }))
      if (!it.ok) return `item: ${(await it.json()).message}`
      return "ok"
    }
    const ms = (a) => { a.sort((x, y) => x - y); return `typical ${Math.round(a[Math.floor(a.length / 2)])} ms, worst ${Math.round(a.at(-1))} ms` }
    console.log(oneStep ? `  one-step checkout (order + item together): ${ms(took.order)}` : `  saving the order: ${ms(took.order)}; saving its item: ${took.item.length ? ms(took.item) : "-"}`)
    const sold = results.filter((r) => r === "ok").length
    const left = (await admin(`products?id=eq.${p.id}&select=stock`))[0].stock
    const reasons = {}
    for (const r of results) if (r !== "ok") reasons[r] = (reasons[r] ?? 0) + 1
    console.log(`\n3. Rush: ${buyers} buyers, ${pieces} pieces in stock, all at the same moment`)
    console.table([{ "Orders that went through": sold, "Turned away": buyers - sold, "Stock left": left, "Oversold by": Math.max(0, sold - pieces) }])
    if (Object.keys(reasons).length) console.log("  turned away because:", reasons)
    console.log(sold <= pieces ? "  PASS: never sold more than was in stock" : "  FAIL: sold more than was in stock")
  } finally {
    // Clean up: the test orders (and their lines), then the test item
    for (const id of orderIds) {
      await admin(`order_items?order_id=eq.${id}`, { method: "DELETE" }).catch(() => {})
      await admin(`inventory_movements?order_id=eq.${id}`, { method: "DELETE" }).catch(() => {})
      await admin(`notifications?href=like.*${id}*`, { method: "DELETE" }).catch(() => {})
      await admin(`orders?id=eq.${id}`, { method: "DELETE" }).catch((e) => console.log("  cleanup:", e.message))
    }
    await admin(`products?id=eq.${p.id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
    await admin(`inventory_movements?product_id=eq.${p.id}`, { method: "DELETE" }).catch(() => {})
    await admin(`products?id=eq.${p.id}`, { method: "DELETE" }).catch((e) => console.log("  cleanup:", e.message))
  }
}

console.log(`UniMerch load test against ${URL_.replace(/^https:\/\/([a-z0-9]{6}).*/, "https://$1…")} (test database)`)
if (!only || only === "rush") await rush()
if (!only || only === "browse") await browse()
if (!only || only === "pages") await pages()
