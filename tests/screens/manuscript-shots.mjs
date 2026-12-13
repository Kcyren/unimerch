/**
 * Screenshots for the manuscript (Figures 5.25–5.36), taken from the TEST site with tidy sample data
 * that is removed afterwards. Public pages come from the live site (read-only, not signed in).
 *
 *   node tests/screens/manuscript-shots.mjs            (the test server must run on :3100)
 *
 * Each figure becomes one PNG (its parts side by side) in OneDrive\Documents\UniMerch_IMG\manuscript-v9.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs"
import { chromium } from "@playwright/test"
import { safeFetch } from "../support/safe.cjs"

for (const line of readFileSync(".env.test", "utf8").split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL, ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
const BASE = "http://localhost:3100", LIVE = "https://sorsu.unimerch.app"
const OUT = "C:/Users/cyren/OneDrive/Documents/UniMerch_IMG/manuscript-v9"
mkdirSync(OUT, { recursive: true })

// Photos of real products on the live site (public links, nothing on live is changed)
const LIVE_PHOTO = "https://lvdidgddbnseddgjwvth.supabase.co/storage/v1/object/public/product-images/85388b4f-2a5d-4a02-820e-74b4b9cf5856/"
const PHOTO = {
  shirt: LIVE_PHOTO + "1794440958625-kj8a9t3ghn.webp",
  jacket: LIVE_PHOTO + "1795163438000-clnuffq14af.jpg",
  cap: LIVE_PHOTO + "1794647622504-kub00ewwkc.webp",
}

async function db(path, init = {}) {
  const res = await safeFetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body).slice(0, 300)}`)
  return body
}
async function token(who) {
  const r = await safeFetch(`${URL_}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env[`TEST_${who}_EMAIL`], password: process.env[`TEST_${who}_PASSWORD`] }) }).then((x) => x.json())
  if (!r.access_token) throw new Error(`${who} sign-in: ${JSON.stringify(r).slice(0, 200)}`)
  return { token: r.access_token, id: r.user.id }
}
async function asUser(u, path, init = {}) {
  const res = await safeFetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { apikey: ANON, Authorization: `Bearer ${u.token}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body).slice(0, 300)}`)
  return body
}
const manilaDay = (plus) => new Date(Date.now() + 8 * 3600_000 + plus * 86_400_000).toISOString().slice(0, 10)

// ── Sample data ──
const made = { products: [], orders: [], sessions: [], reviews: [], reports: [] }
let storeId, oldStoreName, buyer, dashboards = [], oldProductName
async function setup() {
  buyer = await token("BUYER")
  storeId = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`))[0].seller_id
  oldStoreName = (await db(`seller_profiles?id=eq.${storeId}&select=org_name`))[0].org_name
  await db(`seller_profiles?id=eq.${storeId}`, { method: "PATCH", body: JSON.stringify({ org_name: oldStoreName.replace(/\s*\(Test\)\s*$/, "") }) })
  dashboards = await db(`dashboards?store_id=eq.${storeId}&select=id,name`)
  for (const dsh of dashboards) await db(`dashboards?id=eq.${dsh.id}`, { method: "PATCH", body: JSON.stringify({ name: dsh.name.replace(/\s*\(Test\)\s*$/, "") }) })
  oldProductName = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=name`))[0].name
  await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}`, { method: "PATCH", body: JSON.stringify({ name: "SorSU ID Lanyard" }) }).catch(() => {})

  const product = async (row, sizes) => {
    const [p] = await db("products", { method: "POST", body: JSON.stringify({ seller_id: storeId, category: "Shirts & Uniforms", status: "draft", images: [row.image_url], ...row }) })
    made.products.push(p.id)
    if (sizes) await db("product_variants", { method: "POST", body: JSON.stringify(sizes.map((s, i) => ({ product_id: p.id, name: s, size: s, price: row.price, stock: row.badge === "Pre-Order" ? 0 : 20, position: i, options: { Size: s } }))) })
    await db(`products?id=eq.${p.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) })
    return p.id
  }
  const shirt = await product({ name: "SorSU Department Shirt", price: 350, stock: 80, badge: "Available", image_url: PHOTO.shirt,
    description: "Official department shirt, cotton, with the SorSU print.",
    size_guide: { unit: "in", rows: [{ size: "S", chest: "36", length: "27" }, { size: "M", chest: "38", length: "28" }, { size: "L", chest: "40", length: "29" }, { size: "XL", chest: "42", length: "30" }], note: "Measured flat, armpit to armpit." } },
    ["S", "M", "L", "XL"])
  const jacket = await product({ name: "SorSU Wind Breaker Jacket", price: 650, stock: 0, badge: "Pre-Order", image_url: PHOTO.jacket,
    description: "Water-resistant wind breaker, made to order.", sell_until: new Date(Date.now() + 14 * 86_400_000).toISOString() }, ["S", "M", "L", "XL"])
  const cap = await product({ name: "SorSU Mesh Cap", price: 180, stock: 30, badge: "Available", image_url: PHOTO.cap, category: "Accessories", description: "Adjustable mesh cap." })
  const variants = await db(`product_variants?product_id=in.(${shirt},${jacket})&select=id,product_id,name,price`)
  const v = (pid, name) => variants.find((x) => x.product_id === pid && x.name === name)

  const order = async (lines, extra = {}) => {
    const items = lines.map(([pid, name, qty, price, variant]) => ({ product_id: pid, seller_id: storeId, quantity: qty, unit_price: price, original_price: price, product_name: name,
      ...(variant ? { variant: variant.name, variant_id: variant.id } : {}) }))
    const total = items.reduce((n, i) => n + i.unit_price * i.quantity, 0)
    const [id] = await asUser(buyer, "rpc/place_orders", { method: "POST", body: JSON.stringify({ p_orders: [{ order: { buyer_id: buyer.id, seller_id: storeId, status: "pending", total, payment_method: "cash", pickup_location: "CICT Building, Room 101", ...extra }, items }] }) })
    made.orders.push(id)
    return { id, total }
  }
  const step = (id, patch) => db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify(patch) })

  const ready = await order([[shirt, "SorSU Department Shirt", 1, 350, v(shirt, "M")]])
  await step(ready.id, { status: "paid", amount_paid: ready.total })
  await step(ready.id, { status: "ready_for_pickup" })
  await asUser(buyer, "rpc/set_pickup_day", { method: "POST", body: JSON.stringify({ p_order: ready.id, p_date: manilaDay(1) }) }).catch((e) => console.log("pick-up day:", e.message))

  const waiting = await order([[cap, "SorSU Mesh Cap", 2, 180]])
  const part = await order([[cap, "SorSU Mesh Cap", 1, 180]])
  await step(part.id, { status: "partially_paid", amount_paid: 90 })
  const pre = await order([[jacket, "SorSU Wind Breaker Jacket", 1, 650, v(jacket, "L")]], { is_preorder: true, payment_plan: "full", id_status: "approved" })
  await step(pre.id, { status: "paid", amount_paid: pre.total })
  const done = await order([[shirt, "SorSU Department Shirt", 1, 350, v(shirt, "L")]])
  await step(done.id, { status: "paid", amount_paid: done.total })
  await step(done.id, { status: "ready_for_pickup" })
  await step(done.id, { status: "completed" })

  const paidShirt = await order([[shirt, "SorSU Department Shirt", 2, 350, v(shirt, "S")]])
  await step(paidShirt.id, { status: "paid", amount_paid: paidShirt.total })
  return { shirt, jacket, cap, ready, waiting, part, pre, done, paidShirt }
}

async function addSession() {
  const [session] = await db("pickup_sessions", { method: "POST", body: JSON.stringify({ store_id: storeId, day: manilaDay(2), starts: "09:00", ends: "11:00", location: "CICT Building, Room 101", capacity: 50, note: "Bring your school I.D." }) })
  made.sessions.push(session.id)
}

async function addReview(d) {
  const [r] = await db("product_reviews", { method: "POST", body: JSON.stringify({ product_id: d.shirt, order_id: d.done.id, buyer_id: buyer.id, seller_id: storeId, rating: 5,
    comment: "Good quality and the size fits well. Pick-up was quick.", seller_reply: "Thank you! See you at the next batch.", seller_replied_at: new Date().toISOString() }) })
  made.reviews.push(r.id)
  const [bad] = await db("product_reviews", { method: "POST", body: JSON.stringify({ product_id: d.cap, order_id: d.ready.id, buyer_id: buyer.id, seller_id: storeId, rating: 1, comment: "Contact me at this number for a cheaper one." }) }).catch(() => [null])
  if (bad) {
    made.reviews.push(bad.id)
    const [rep] = await db("review_reports", { method: "POST", body: JSON.stringify({ review_id: bad.id, store_id: storeId, reason: "personal_info", details: "The buyer posted a phone number to sell outside the shop." }) }).catch(() => [null])
    if (rep) made.reports.push(rep.id)
  }
}

async function cleanup() {
  for (const id of made.reports) await db(`review_reports?id=eq.${id}`, { method: "DELETE" }).catch(() => {})
  for (const id of made.reviews) await db(`product_reviews?id=eq.${id}`, { method: "DELETE" }).catch(() => {})
  for (const id of made.sessions) await db(`pickup_sessions?id=eq.${id}`, { method: "DELETE" }).catch(() => {})
  for (const id of made.orders) {
    await db(`order_items?order_id=eq.${id}`, { method: "DELETE" }).catch(() => {})
    await db(`notifications?href=like.*${id}*`, { method: "DELETE" }).catch(() => {})
    await db(`orders?id=eq.${id}`, { method: "DELETE" }).catch((e) => console.log("cleanup order:", e.message.slice(0, 120)))
  }
  for (const id of made.products) {
    await db(`inventory_movements?product_id=eq.${id}`, { method: "DELETE" }).catch(() => {})
    await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "draft" }) }).catch(() => {})
    await db(`product_variants?product_id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
    await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
    await db(`products?id=eq.${id}`, { method: "DELETE" }).catch((e) => console.log("cleanup product:", e.message.slice(0, 120)))
  }
  if (oldStoreName) await db(`seller_profiles?id=eq.${storeId}`, { method: "PATCH", body: JSON.stringify({ org_name: oldStoreName }) }).catch(() => {})
  for (const dsh of dashboards) await db(`dashboards?id=eq.${dsh.id}`, { method: "PATCH", body: JSON.stringify({ name: dsh.name }) }).catch(() => {})
  if (oldProductName) await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}`, { method: "PATCH", body: JSON.stringify({ name: oldProductName }) }).catch(() => {})
}

// ── Browser ──
async function signIn(browser, who, phone = false) {
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  await page.addInitScript(() => { try { for (const r of ["buyer", "seller", "cashier", "supply_office", "bao", "verification"]) localStorage.setItem(`unimerch-tour-${r}`, "seen") } catch { /* */ } })
  await page.goto(`${BASE}/auth/login`)
  await page.locator("#email").fill(process.env[`TEST_${who}_EMAIL`])
  await page.locator("#password").fill(process.env[`TEST_${who}_PASSWORD`])
  await page.locator("form button[type=submit]").first().click()
  const later = page.getByRole("button", { name: /maybe later/i })
  await Promise.race([later.waitFor({ timeout: 30_000 }).then(() => later.click()), page.waitForURL((u) => !u.pathname.startsWith("/auth/login"), { timeout: 30_000 })]).catch(() => {})
  await page.waitForURL((u) => !u.pathname.startsWith("/auth/login"), { timeout: 30_000 })
  return page
}
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(800) }
const shot = async (target, opts = {}) => (await target.screenshot({ type: "png", ...opts })).toString("base64")
async function tall(page, max = 1900) {
  const h = await page.evaluate(() => document.documentElement.scrollHeight)
  await page.setViewportSize({ width: 390, height: Math.min(Math.max(h, 844), max) })
  await page.waitForTimeout(600)
  const s = await shot(page)
  await page.setViewportSize({ width: 390, height: 844 })
  return s
}
const fresh = async (page, url) => { await page.goto("about:blank"); await page.goto(url); await settle(page) }

/** One figure: its parts side by side (or stacked), each with a short label */
async function compose(browser, file, parts, { columns = parts.length } = {}) {
  const page = await browser.newPage({ viewport: { width: 2400, height: 1000 }, deviceScaleFactor: 1 })
  const cells = parts.map((p) => `<figure><img src="data:image/png;base64,${p.png}"/><figcaption>${p.label}</figcaption></figure>`).join("")
  await page.setContent(`<html><body style="margin:0;background:#fff;font:600 30px Arial, sans-serif;color:#333">
    <div id="g" style="display:grid;grid-template-columns:repeat(${columns},auto);gap:36px;padding:32px;align-items:start;justify-content:start;width:max-content">${cells}</div>
    <style>figure{margin:0}img{display:block;max-height:1700px;border:2px solid #ddd;border-radius:12px}figcaption{margin-top:12px;text-align:center}</style></body></html>`)
  const g = page.locator("#g")
  writeFileSync(`${OUT}/${file}`, await g.screenshot({ type: "png" }))
  await page.close()
  console.log("saved", file)
}

const browser = await chromium.launch()
try {
  const d = await setup()
  const buyerPage = await signIn(browser, "BUYER", true)
  const seller = await signIn(browser, "SELLER")
  const parts = {}
  const tryShot = async (key, fn) => { try { parts[key] = await fn() } catch (e) { console.log(`skipped ${key}:`, e.message.split("\n")[0]) } }

  // 5.25 buyer order page with pick-up day, QR and buttons
  await tryShot("orderReady", async () => { await fresh(buyerPage, `${BASE}/marketplace/orders/${d.ready.id}`); return tall(buyerPage, 1500) })
  await addSession()
  // 5.26 pasalo box
  await tryShot("pasalo", async () => {
    await buyerPage.goto(`${BASE}/marketplace/orders/${d.ready.id}`); await settle(buyerPage)
    const btn = buyerPage.getByRole("button", { name: /pasalo/i }).first()
    await btn.click(); await buyerPage.waitForTimeout(800)
    return shot(buyerPage)
  })
  // 5.27 / 5.28 / 5.31 / 5.32 pick-ups page, card, report, sessions
  await tryShot("pickups", async () => { await seller.goto(`${BASE}/seller/pickups`); await settle(seller); return shot(seller, { fullPage: false }) })
  await tryShot("pickupCard", async () => {
    await seller.goto(`${BASE}/seller/pickups`); await settle(seller)
    await seller.getByPlaceholder(/search name/i).fill(d.ready.id.slice(0, 8)); await seller.waitForTimeout(1500)
    const row = seller.getByText(d.ready.id.slice(0, 8)).first()
    await row.click().catch(() => {}); await seller.waitForTimeout(1500)
    const card = seller.getByRole("dialog").first()
    return (await card.count()) ? shot(card) : shot(seller)
  })
  await tryShot("sessions", async () => { await seller.goto(`${BASE}/seller/pickups`); await settle(seller); return shot(seller.getByRole("region", { name: "Pick-up sessions" })) })
  await tryShot("report", async () => {
    await seller.goto(`${BASE}/seller/pickups`); await settle(seller)
    await seller.getByRole("button", { name: /^report$/i }).click(); await seller.waitForTimeout(1500)
    return shot(seller.getByRole("region", { name: "Pick-up report" }))
  })
  // 5.29 pre-order stock arrived, 5.30 orders by product
  await tryShot("batch", async () => {
    await seller.goto(`${BASE}/seller/orders`); await settle(seller)
    await seller.getByText("Pre-order stock arrived").first().click(); await seller.waitForTimeout(1000)
    const dlg = seller.getByRole("dialog", { name: "Pre-order stock arrived" })
    const select = dlg.getByRole("combobox").first()
    if (await select.count()) await select.selectOption({ label: /Wind Breaker/ }).catch(async () => { const opts = await select.locator("option").allTextContents(); const o = opts.find((t) => /Wind Breaker/.test(t)); if (o) await select.selectOption({ label: o }) })
    await seller.waitForTimeout(800)
    const arrived = dlg.locator("input[type=number], input[inputmode=numeric]").first()
    if (await arrived.count()) { await arrived.fill("1"); await dlg.getByRole("button", { name: /^preview$/i }).click().catch(() => {}); await seller.waitForTimeout(1500) }
    // Leave out the list of earlier batches (test runs)
    const box = await dlg.boundingBox()
    const recent = dlg.getByText("Recent batches").first()
    const rb = (await recent.count()) ? await recent.boundingBox() : null
    return rb && box ? shot(seller, { clip: { x: box.x, y: box.y, width: box.width, height: rb.y - box.y - 4 } }) : shot(dlg)
  })
  await tryShot("byProduct", async () => {
    await seller.goto(`${BASE}/seller/orders`); await settle(seller)
    await seller.getByRole("button", { name: /orders by product/i }).click(); await seller.waitForTimeout(1000)
    const dlg = seller.getByRole("dialog", { name: "Orders by product" })
    const select = dlg.getByRole("combobox").first()
    const opts = await select.locator("option").allTextContents(); const o = opts.find((t) => /Department Shirt/.test(t)); if (o) await select.selectOption({ label: o })
    await seller.waitForTimeout(1200)
    return shot(dlg)
  })
  // Orders by step (Available / Pre-Orders, step tabs)
  await tryShot("ordersSteps", async () => {
    await seller.goto(`${BASE}/seller/orders`); await settle(seller)
    await seller.getByPlaceholder(/find an order/i).fill("SorSU"); await seller.waitForTimeout(800)
    await seller.evaluate(() => window.scrollTo(0, document.querySelector('[aria-label="Order type"]')?.getBoundingClientRect().top + window.scrollY - 20))
    await seller.waitForTimeout(500)
    return shot(seller)
  })
  // 5.33 refunds: store refund window, Refunds page, buyer request form
  await tryShot("refundWindow", async () => {
    await seller.goto(`${BASE}/seller/orders`); await settle(seller)
    await seller.getByRole("button", { name: /transaction history/i }).click()
    await seller.getByPlaceholder(/find an order/i).fill(d.done.id.slice(0, 8)); await seller.waitForTimeout(1000)
    await seller.getByRole("button", { name: /^refund$/i }).first().click(); await seller.waitForTimeout(1000)
    return shot(seller.getByRole("dialog", { name: "Refund" }))
  })
  await tryShot("refundsPage", async () => {
    await seller.goto(`${BASE}/seller/refunds`); await settle(seller)
    await seller.getByText(/^Refunds given/).first().click().catch(() => {}); await seller.waitForTimeout(1500)
    return shot(seller)
  })
  await tryShot("requestRefund", async () => {
    await fresh(buyerPage, `${BASE}/marketplace/orders/${d.done.id}`)
    await buyerPage.getByRole("button", { name: /request refund/i }).first().click(); await buyerPage.waitForTimeout(1000)
    return shot(buyerPage)
  })
  // 5.34 rating, store reviews, admin reported reviews
  await tryShot("rate", async () => {
    await fresh(buyerPage, `${BASE}/marketplace/orders/${d.done.id}`)
    await buyerPage.locator("#rate").scrollIntoViewIfNeeded()
    return shot(buyerPage.locator("#rate"))
  })
  await addReview(d).catch((e) => console.log("review:", e.message.slice(0, 160)))
  await tryShot("reviews", async () => { await seller.goto(`${BASE}/seller/reviews`); await settle(seller); return shot(seller) })
  if (process.env.TEST_ADMIN_EMAIL) await tryShot("reported", async () => { const a = await signIn(browser, "ADMIN"); await a.goto(`${BASE}/admin/review-reports`); await settle(a); const s = await shot(a); await a.context().close(); return s })
  // 5.35 buyer side: live home, product page with size guide, saved items
  await tryShot("liveHome", async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    const p = await ctx.newPage(); await p.goto(`${LIVE}/marketplace`); await settle(p); await p.waitForTimeout(1500)
    const s = await shot(p, { fullPage: false }); await ctx.close(); return s
  })
  await tryShot("product", async () => {
    await buyerPage.goto(`${BASE}/marketplace/product/${d.shirt}`); await settle(buyerPage)
    const guide = buyerPage.locator("summary", { hasText: "Size guide" }).first()
    if (await guide.count()) { await guide.click(); await buyerPage.waitForTimeout(500) }
    return tall(buyerPage, 1700)
  })
  await tryShot("saved", async () => {
    await asUser(buyer, "saved_products", { method: "POST", headers: { Prefer: "resolution=ignore-duplicates" }, body: JSON.stringify({ product_id: d.jacket }) }).catch(() => {})
    await fresh(buyerPage, `${BASE}/marketplace/saved`); return shot(buyerPage)
  })
  // 5.36 store dashboard, BAO scorecard, BAO reports
  await tryShot("dashboard", async () => { await seller.goto(`${BASE}/seller`); await settle(seller); return shot(seller, { fullPage: true }) })
  if (process.env.TEST_BAO_EMAIL) {
    const bao = await signIn(browser, "BAO")
    await tryShot("scorecard", async () => { await bao.goto(`${BASE}/bao/scorecard`); await settle(bao); return shot(bao) })
    await tryShot("baoReports", async () => {
      await bao.goto(`${BASE}/bao/reports`); await settle(bao)
      const panel = bao.getByRole("region", { name: "Refunds by store" })
      await panel.scrollIntoViewIfNeeded().catch(() => {})
      return shot(bao)
    })
    await tryShot("approvals", async () => {
      await bao.goto(`${BASE}/bao/approvals`); await settle(bao)
      const row = bao.locator("details[data-approval]").first()
      if (await row.count()) { await row.locator("summary").click(); await bao.waitForTimeout(800) }
      return shot(bao)
    })
    await bao.context().close()
  }
  await buyerPage.context().close(); await seller.context().close()

  // ── The figures ──
  const P = (key, label) => parts[key] ? [{ png: parts[key], label }] : []
  const figs = [
    ["fig-5-25.png", [...P("orderReady", "Buyer order page: pick-up day, QR code and actions")]],
    ["fig-5-26.png", [...P("pasalo", "Pasalo: naming a friend to pick up")]],
    ["fig-5-27.png", [...P("pickups", "Store Pick-ups page")]],
    ["fig-5-28.png", [...P("pickupCard", "Finding the buyer and the pick-up card")]],
    ["fig-5-29.png", [...P("batch", "Pre-order stock arrived")]],
    ["fig-5-30.png", [...P("byProduct", "Orders by product")]],
    ["fig-5-31.png", [...P("report", "Pick-up report")]],
    ["fig-5-32.png", [...P("sessions", "Pick-up sessions")]],
    ["fig-5-33.png", [...P("refundWindow", "Store Refund window"), ...P("requestRefund", "Buyer refund request")], 2],
    ["fig-5-33b.png", [...P("refundsPage", "Refunds page")]],
    ["fig-5-34.png", [...P("rate", "Buyer rating with photos"), ...P("reviews", "Store Reviews page")], 2],
    ["fig-5-34b.png", [...P("reported", "Verification Admin: Reported Reviews")]],
    ["fig-5-35.png", [...P("liveHome", "Marketplace Home (live site)"), ...P("product", "Product page with size guide"), ...P("saved", "Saved items")], 3],
    ["fig-5-36.png", [...P("dashboard", "Store dashboard: To do today and weekly sales")]],
    ["fig-5-36b.png", [...P("scorecard", "BAO Store Scorecard"), ...P("baoReports", "BAO Sales Reports")], 1],
    ["extra-orders-steps.png", [...P("ordersSteps", "Orders by step: Available / Pre-Orders")]],
    ["extra-approvals.png", [...P("approvals", "BAO Product Approvals opened in place")]],
  ]
  for (const [file, ps, cols] of figs) if (ps.length) await compose(browser, file, ps, { columns: cols ?? ps.length })
} finally {
  await browser.close()
  await cleanup()
  console.log("sample data removed")
}
