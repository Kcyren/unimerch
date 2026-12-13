/**
 * Screenshots for the manuscript's new figures (GCash accounts, GCash payment at checkout, Import
 * GCash history, weekly pick-up pattern, Also show in, New arrivals, BAO Product Monitor, Inventory,
 * COR-only verification), taken from the TEST site with sample data that is removed afterwards.
 *
 *   node tests/screens/manuscript-shots-v11.mjs [outDir]      (the test server must run on :3100)
 */
import { chromium } from "@playwright/test"
import QRCode from "qrcode"
import { loadTestEnv, safeFetch } from "../support/safe.cjs"
import { fillHtml } from "../../lib/html.ts"

loadTestEnv()
const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL, SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
const BASE = "http://localhost:3100"
const OUT = process.argv[2] || "C:/Users/cyren/OneDrive/Documents/UniMerch_IMG/manuscript-v11"
const START = new Date().toISOString()

const LIVE_PHOTO = "https://lvdidgddbnseddgjwvth.supabase.co/storage/v1/object/public/product-images/85388b4f-2a5d-4a02-820e-74b4b9cf5856/"
const PHOTO = { shirt: LIVE_PHOTO + "1794440958625-kj8a9t3ghn.webp", jacket: LIVE_PHOTO + "1795163438000-clnuffq14af.jpg", cap: LIVE_PHOTO + "1794647622504-kub00ewwkc.webp" }
const GCASH = { name: "Juan Miguel Reyes", number: "09171234567" }

/** fetch that tries again when the connection drops (the free test database closes some) */
async function fetchRetry(url, init, tries = 4) {
  for (let i = 1; ; i++) {
    try { return await safeFetch(url, init) } catch (e) {
      if (i >= tries) throw e
      await new Promise((r) => setTimeout(r, 1500 * i))
    }
  }
}
async function db(path, init = {}) {
  const res = await fetchRetry(`${URL_}/rest/v1/${path}`, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body).slice(0, 300)}`)
  return body
}

// ── Sample data ──
const made = { products: [], accounts: [], qr: null }
let storeId, oldStoreName, dashboards = [], patternBefore = []
async function setup() {
  storeId = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=seller_id`))[0].seller_id
  oldStoreName = (await db(`seller_profiles?id=eq.${storeId}&select=org_name`))[0].org_name
  await db(`seller_profiles?id=eq.${storeId}`, { method: "PATCH", body: JSON.stringify({ org_name: oldStoreName.replace(/\s*\(Test\)\s*$/, "") }) })
  dashboards = await db(`dashboards?store_id=eq.${storeId}&select=id,name`)
  for (const d of dashboards) await db(`dashboards?id=eq.${d.id}`, { method: "PATCH", body: JSON.stringify({ name: d.name.replace(/\s*\(Test\)\s*$/, "") }) })
  patternBefore = (await db(`pickup_weekly_pattern?store_id=eq.${storeId}&select=id`).catch(() => [])).map((r) => r.id)

  // A GCash account with a QR code (the QR only holds a sample text)
  const png = await QRCode.toBuffer("UniMerch sample GCash QR (test data)", { width: 360, margin: 2 })
  made.qr = `manuscript/gcash-qr-${Date.now()}.png`
  const up = await fetchRetry(`${URL_}/storage/v1/object/product-images/${made.qr}`, { method: "POST", headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "image/png" }, body: png })
  if (!up.ok) throw new Error("QR upload: " + (await up.text()))
  const existing = await db(`store_gcash_accounts?store_id=eq.${storeId}&select=id,position`)
  if (existing.length) console.log("the store already has GCash accounts:", existing.length, "(left as they are)")
  else {
    const [a] = await db("store_gcash_accounts", { method: "POST", body: JSON.stringify({ store_id: storeId, account_name: GCASH.name, number: GCASH.number,
      qr_url: `${URL_}/storage/v1/object/public/product-images/${made.qr}`, monthly_limit: 100000, position: 1, is_active: true }) })
    made.accounts.push(a.id)
  }

  const product = async (row, sizes) => {
    const [p] = await db("products", { method: "POST", body: JSON.stringify({ seller_id: storeId, category: "Shirts & Uniforms", status: "draft", images: [row.image_url], payment_modes: ["walk_in", "online"], ...row }) })
    made.products.push(p.id)
    if (sizes) await db("product_variants", { method: "POST", body: JSON.stringify(sizes.map((s, i) => ({ product_id: p.id, name: s, size: s, price: row.price, stock: row.badge === "Pre-Order" ? 0 : [12, 3, 0, 8][i % 4], position: i, options: { Size: s } }))) })
    await db(`products?id=eq.${p.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) })
    return p.id
  }
  const shirt = await product({ name: "SorSU Department Shirt", price: 350, stock: 0, badge: "Available", image_url: PHOTO.shirt, category: "Merch & Souvenirs",
    extra_categories: ["Shirts & Uniforms"], description: "Official department shirt, cotton, with the SorSU print." }, ["S", "M", "L", "XL"])
  const jacket = await product({ name: "SorSU Wind Breaker Jacket", price: 650, stock: 0, badge: "Pre-Order", image_url: PHOTO.jacket,
    description: "Water-resistant wind breaker, made to order.", sell_until: new Date(Date.now() + 14 * 86_400_000).toISOString() }, ["S", "M", "L", "XL"])
  const cap = await product({ name: "SorSU Mesh Cap", price: 180, stock: 30, badge: "Available", image_url: PHOTO.cap, category: "Accessories", description: "Adjustable mesh cap." })
  return { shirt, jacket, cap }
}

async function cleanup() {
  for (const id of made.products) {
    await db(`inventory_movements?product_id=eq.${id}`, { method: "DELETE" }).catch(() => {})
    await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "draft" }) }).catch(() => {})
    await db(`product_variants?product_id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
    await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
    await db(`products?id=eq.${id}`, { method: "DELETE" }).catch(async () => {
      // A checkout that was just open can still hold the stock for a moment: zero it again and retry
      await new Promise((r) => setTimeout(r, 3000))
      await db(`products?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ stock: 0 }) }).catch(() => {})
      await db(`products?id=eq.${id}`, { method: "DELETE" }).catch((e) => console.log("cleanup product:", e.message.slice(0, 160)))
    })
  }
  for (const id of made.accounts) await db(`store_gcash_accounts?id=eq.${id}`, { method: "DELETE" }).catch((e) => console.log("cleanup account:", e.message.slice(0, 120)))
  if (made.qr) await safeFetch(`${URL_}/storage/v1/object/product-images/${made.qr}`, { method: "DELETE", headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } }).catch(() => {})
  // The weekly pattern rows and sessions made by the pick-up shot
  const rows = await db(`pickup_weekly_pattern?store_id=eq.${storeId}&select=id`).catch(() => [])
  for (const r of rows) if (!patternBefore.includes(r.id)) await db(`pickup_weekly_pattern?id=eq.${r.id}`, { method: "DELETE" }).catch(() => {})
  await db(`pickup_sessions?store_id=eq.${storeId}&created_at=gte.${START}`, { method: "DELETE" }).catch((e) => console.log("cleanup sessions:", e.message.slice(0, 120)))
  if (oldStoreName) await db(`seller_profiles?id=eq.${storeId}`, { method: "PATCH", body: JSON.stringify({ org_name: oldStoreName }) }).catch(() => {})
  for (const d of dashboards) await db(`dashboards?id=eq.${d.id}`, { method: "PATCH", body: JSON.stringify({ name: d.name }) }).catch(() => {})
}

// ── Browser ──
async function signIn(browser, who, phone = false) {
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  await page.addInitScript(() => { try { for (const r of ["buyer", "seller", "cashier", "supply_office", "bao", "verification"]) localStorage.setItem(`unimerch-tour-${r}`, "seen") } catch { /* */ } })
  if (who === "VISITOR") return page
  await page.goto(`${BASE}/auth/login`)
  await page.locator("#email").fill(process.env[`TEST_${who}_EMAIL`])
  await page.locator("#password").fill(process.env[`TEST_${who}_PASSWORD`])
  await page.locator("form button[type=submit]").first().click()
  const later = page.getByRole("button", { name: /maybe later/i })
  await Promise.race([later.waitFor({ timeout: 30_000 }).then(() => later.click()), page.waitForURL((u) => !u.pathname.startsWith("/auth/login"), { timeout: 30_000 })]).catch(() => {})
  await page.waitForURL((u) => !u.pathname.startsWith("/auth/login"), { timeout: 30_000 })
  return page
}
const settle = async (page) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(900) }
/** Fixed and sticky bars (top bar, bottom menu) would cover element shots */
const hideBars = (page) => page.evaluate(() => {
  for (const el of document.querySelectorAll("body *")) {
    const p = getComputedStyle(el).position
    if (p === "fixed" || p === "sticky") el.style.setProperty("visibility", "hidden", "important")
  }
})
/** Floating pop-ups (notifications, toasts) that aren't the top bar or the bottom menu */
const hideToasts = (page) => page.evaluate(() => {
  for (const el of document.querySelectorAll("body *")) {
    if (getComputedStyle(el).position !== "fixed") continue
    const r = el.getBoundingClientRect()
    if (r.top > 40 && r.bottom < innerHeight - 90 && r.height > 20) el.style.setProperty("visibility", "hidden", "important")
  }
})
const shot = async (target, opts = {}) => (await target.screenshot({ type: "png", ...opts })).toString("base64")
async function tall(page, max = 1900) {
  const h = await page.evaluate(() => document.documentElement.scrollHeight)
  await page.setViewportSize({ width: 390, height: Math.min(Math.max(h, 844), max) })
  await page.waitForTimeout(700)
  const s = await shot(page)
  await page.setViewportSize({ width: 390, height: 844 })
  return s
}

/** Saves one picture as it is */
async function savePicture(browser, file, png) {
  const page = await browser.newPage()
  await page.setContent(fillHtml('<body style="margin:0"><img style="display:block" src="data:image/png;base64,{{png}}"/></body>', { png }))
  await page.locator("img").screenshot({ path: `${OUT}/${file}` })
  await page.close()
}

async function compose(browser, file, parts, { columns = parts.length } = {}) {
  const page = await browser.newPage({ viewport: { width: 2400, height: 1000 }, deviceScaleFactor: 1 })
  const cells = parts.map((p) => fillHtml(`<figure><img src="data:image/png;base64,{{png}}"/><figcaption>{{label}}</figcaption></figure>`, { png: p.png, label: p.label })).join("")
  await page.setContent(fillHtml(`<html><body style="margin:0;background:#fff;font:600 30px Arial, sans-serif;color:#333">
    <div id="g" style="display:grid;grid-template-columns:repeat({{columns}},auto);gap:36px;padding:32px;align-items:start;justify-content:start;width:max-content">{{{cells}}}</div>
    <style>figure{margin:0}img{display:block;max-height:1700px;border:2px solid #ddd;border-radius:12px}figcaption{margin-top:12px;text-align:center}</style></body></html>`, { columns: String(columns), cells }))
  await page.locator("#g").screenshot({ path: `${OUT}/${file}` })
  await page.close()
  console.log("saved", file)
}

/** A plain sample receipt image (test data) for the checkout reader */
async function sampleReceipt(browser, amount) {
  const page = await browser.newPage({ viewport: { width: 420, height: 640 }, deviceScaleFactor: 2 })
  const now = new Date(Date.now() + 8 * 3600_000)
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  let h = now.getUTCHours(); const ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12
  const when = `${months[now.getUTCMonth()]} ${now.getUTCDate()}, ${now.getUTCFullYear()} ${h}:${String(now.getUTCMinutes()).padStart(2, "0")} ${ap}`
  await page.setContent(fillHtml(`<body style="margin:0;background:#fff;font:20px Arial, sans-serif;color:#111">
    <div style="padding:36px 30px;line-height:1.9">
      <div style="font-size:26px;font-weight:bold">JU•N MI•••L R.</div>
      <div>+63 917 123 4567</div>
      <hr style="border:0;border-top:1px solid #ccc;margin:18px 0"/>
      <div style="display:flex;justify-content:space-between"><span>Amount</span><span>{{amount}}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:bold"><span>Total Amount Sent</span><span>PHP {{amount}}</span></div>
      <hr style="border:0;border-top:1px solid #ccc;margin:18px 0"/>
      <div>Ref No. 1023 456 789012</div>
      <div>{{when}}</div>
    </div></body>`, { amount: amount.toFixed(2), when }))
  const file = `${OUT}/sample-receipt.png`
  await page.screenshot({ path: file })
  await page.close()
  return file
}

const browser = await chromium.launch()
const shots = {}
async function tryShot(name, fn) {
  try { shots[name] = await fn(); console.log("shot", name) } catch (e) { console.log("FAILED", name, e.message.split("\n")[0].slice(0, 200)) }
}
try {
  const d = await setup()
  const seller = await signIn(browser, "SELLER")

  // GCash accounts (Edit storefront → Payments)
  await tryShot("gcashAccounts", async () => {
    await seller.goto(`${BASE}/seller/shop?edit=1#payments`); await settle(seller)
    const card = seller.locator("#payments")
    await card.scrollIntoViewIfNeeded(); await seller.waitForTimeout(800)
    return shot(card)
  })

  // Import GCash history (Orders)
  await tryShot("gcashImport", async () => {
    await seller.goto(`${BASE}/seller/orders`, { timeout: 120_000, waitUntil: "domcontentloaded" })
    const open = seller.getByRole("button", { name: /import gcash history/i }).first()
    await open.waitFor({ timeout: 90_000 }); await settle(seller)
    await open.click(); await seller.waitForTimeout(1000)
    const dlg = seller.getByRole("dialog").first()
    await dlg.locator("summary", { hasText: /how it works/i }).click().catch(() => {}); await seller.waitForTimeout(600)
    return shot(dlg)
  })

  // Weekly pick-up pattern (Pick-ups)
  await tryShot("weeklyPattern", async () => {
    await seller.goto(`${BASE}/seller/pickups`, { timeout: 120_000 }); await settle(seller)
    const summary = seller.locator("summary", { hasText: /weekly pattern/i }).first()
    await summary.waitFor({ timeout: 60_000 })
    if (!(await summary.evaluate((el) => el.parentElement.open))) await summary.click()
    const days = seller.getByRole("group", { name: "Days of the week" })
    for (const day of ["Mon", "Tue", "Wed", "Thu", "Fri"]) {
      const b = days.getByRole("button", { name: day, exact: true })
      if ((await b.getAttribute("aria-pressed")) !== "true") await b.click()
    }
    const form = days.locator("xpath=ancestor::details[1]")
    await form.getByLabel("From").fill("08:00"); await form.getByLabel("Until").fill("12:00")
    await form.getByLabel("How many people").fill("60"); await form.getByLabel("Place").fill("CICT Building, Room 101")
    await form.getByRole("button", { name: /add to the weekly pattern/i }).click(); await seller.waitForTimeout(1500)
    await form.getByRole("button", { name: /create sessions/i }).click(); await seller.waitForTimeout(1000)
    const yes = seller.getByRole("button", { name: /yes, it's right|create/i }).last()
    if (await seller.getByRole("dialog").count()) await yes.click().catch(() => {})
    await seller.waitForTimeout(2500)
    // Let the "sessions created" message go, and hide the top bar
    await seller.getByRole("status").getByRole("button").first().click().catch(() => {})
    await seller.waitForTimeout(6000); await hideBars(seller)
    const card = seller.locator("section, div.rounded-2xl").filter({ has: seller.getByText(/pick-up sessions/i).first() }).filter({ has: days }).last()
    return (await card.count()) ? shot(card) : shot(seller, { fullPage: true })
  })

  // Also show in (Add product)
  await tryShot("alsoShowIn", async () => {
    await seller.goto(`${BASE}/seller/products`); await settle(seller)
    await seller.getByRole("button", { name: /add product/i }).first().click()
    const dlg = seller.getByRole("dialog", { name: /add a product/i })
    await dlg.locator("#p-name").fill("SorSU Department Shirt")
    await dlg.locator("#p-category").click(); await seller.getByRole("option", { name: "Merch & Souvenirs" }).click()
    await dlg.getByRole("group", { name: /also show in/i }).getByRole("button", { name: "Shirts & Uniforms" }).click()
    await seller.waitForTimeout(600)
    return shot(dlg)
  })

  // Inventory: the shirt's color × size grid with low / out signs
  await tryShot("inventory", async () => {
    await seller.goto(`${BASE}/seller/inventory?q=${encodeURIComponent("SorSU Department Shirt")}`); await settle(seller)
    await seller.getByText(/view designs, sizes and stock/i).first().click().catch(() => {}); await seller.waitForTimeout(800)
    const h = await seller.evaluate(() => document.documentElement.scrollHeight)
    await seller.setViewportSize({ width: 1280, height: Math.min(h, 2400) }); await seller.waitForTimeout(700)
    const s = await shot(seller)
    await seller.setViewportSize({ width: 1280, height: 860 })
    return s
  })

  // New arrivals (visitor, marketplace Home)
  await tryShot("newArrivals", async () => {
    const v = await signIn(browser, "VISITOR")
    await v.goto(`${BASE}/marketplace`); await settle(v)
    const strip = v.locator('section[aria-labelledby="home-new-arrivals"]')
    await strip.scrollIntoViewIfNeeded(); await v.waitForTimeout(800)
    const s = await shot(strip)
    await v.context().close()
    return s
  })

  // BAO Product Monitor: one row per variant
  if (process.env.TEST_BAO_EMAIL) await tryShot("productMonitor", async () => {
    const bao = await signIn(browser, "BAO")
    await bao.goto(`${BASE}/bao/marketplace?q=${encodeURIComponent("SorSU Department Shirt")}`); await settle(bao)
    const s = await shot(bao)
    await bao.context().close()
    return s
  })

  // Checkout with GCash (buyer, phone): the QR with Download / Copy, then a receipt read
  const buyerPage = await signIn(browser, "BUYER", true)
  await tryShot("checkoutGcash", async () => {
    await buyerPage.goto(`${BASE}/marketplace/product/${d.cap}`); await settle(buyerPage)
    await buyerPage.getByRole("button", { name: /buy now/i }).first().click()
    await buyerPage.waitForURL(/\/marketplace\/checkout/, { timeout: 30_000 }); await settle(buyerPage)
    await buyerPage.getByText(/GCash \(QR Code\)/).first().click(); await buyerPage.waitForTimeout(2500)
    await hideToasts(buyerPage)
    return tall(buyerPage, 1900)
  })
  await tryShot("checkoutRead", async () => {
    const file = await sampleReceipt(browser, 180)
    await buyerPage.locator("input[type=file]").first().setInputFiles(file)
    await buyerPage.getByText(/what we read/i).first().waitFor({ timeout: 90_000 }).catch(() => {})
    await buyerPage.waitForTimeout(2000)
    // On a page as tall as its content the fixed bars sit at the very bottom, clear of the section
    const h = await buyerPage.evaluate(() => document.documentElement.scrollHeight)
    await buyerPage.setViewportSize({ width: 390, height: h }); await buyerPage.waitForTimeout(800)
    await hideToasts(buyerPage)
    const sec = buyerPage.locator("section, div").filter({ has: buyerPage.getByRole("heading", { name: /gcash payment/i }) }).last()
    const box = await sec.boundingBox()
    const s = await shot(buyerPage, { clip: { x: box.x, y: box.y, width: box.width, height: box.height } })
    await buyerPage.setViewportSize({ width: 390, height: 844 })
    return s
  })
  await buyerPage.context().close()

  // First-year students: COR only (guest account, phone)
  if (process.env.TEST_GUEST_EMAIL) await tryShot("firstYear", async () => {
    const g = await signIn(browser, "GUEST", true)
    await g.goto(`${BASE}/verify`); await settle(g)
    const student = g.getByRole("radio", { name: /^student/i }).first()
    if (await student.count()) { await student.click(); await g.waitForTimeout(600) }
    const yes = g.getByRole("group", { name: /first-year student/i }).getByRole("radio", { name: /^yes/i })
    if (await yes.count()) { await yes.click(); await g.waitForTimeout(600) }
    const s = await tall(g, 1900)
    await g.context().close()
    return s
  })

  const P = (k, label) => (shots[k] ? [{ png: shots[k], label }] : [])
  if (shots.gcashAccounts) await compose(browser, "fig-gcash-accounts.png", P("gcashAccounts", "Payments: up to three GCash accounts"))
  if (shots.checkoutGcash || shots.checkoutRead) await compose(browser, "fig-checkout-gcash.png", [...P("checkoutGcash", "GCash payment at checkout"), ...P("checkoutRead", "Receipt read on the phone")])
  if (shots.gcashImport) await compose(browser, "fig-gcash-import.png", P("gcashImport", "Import GCash history"))
  if (shots.weeklyPattern) await compose(browser, "fig-weekly-pattern.png", P("weeklyPattern", "Weekly pick-up pattern"))
  if (shots.alsoShowIn || shots.newArrivals) await compose(browser, "fig-categories-new.png", [...P("alsoShowIn", "Also show in"), ...P("newArrivals", "New arrivals")], { columns: 1 })
  if (shots.productMonitor || shots.inventory) await compose(browser, "fig-monitor-inventory.png", [...P("productMonitor", "BAO Product Monitor"), ...P("inventory", "Store Inventory")], { columns: 1 })
  if (shots.firstYear) await compose(browser, "fig-first-year.png", P("firstYear", "Verification with the COR only"))
  for (const [k, png] of Object.entries(shots)) await savePicture(browser, `raw-${k}.png`, png)
} finally {
  await cleanup().catch((e) => console.log("cleanup:", e.message))
  await browser.close()
}
