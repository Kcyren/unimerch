import { expect, test, type Page } from "@playwright/test"
import { confirmPopup, needs, placeWalkInOrder, runId, signIn } from "./helpers"
import { env, must, noop, safeFetch } from "../support/safe.cjs"

/**
 * Walk-in pick-up (scripts/74–78): the buyer chooses a day and gets a QR; the store finds the buyer on
 * Pick-ups (search, QR link, offline download), checks the I.D. and hands over; reschedule requests;
 * pasalo with a PIN; pre-order stock released first come, first served with a "take now or wait" offer.
 */
test.setTimeout(4 * 60_000)

async function db(path: string, init: RequestInit = {}) {
  const url = env("NEXT_PUBLIC_SUPABASE_URL"), key = env("SUPABASE_SERVICE_ROLE_KEY")
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
const order = async (id: string) => (await db(`orders?id=eq.${id}&select=*`))[0]
const status = (id: string, s: string) => expect.poll(async () => (await order(id)).status, { timeout: 20_000 }).toBe(s)
const manilaDay = (offset = 0) => new Date(Date.now() + 8 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10)

/** A walk-in order the store has been paid for and marked ready (those steps are tested in orders.spec) */
async function readyOrder(buyer: Page) {
  const id = await placeWalkInOrder(buyer)
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) })
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "ready_for_pickup" }) })
  return id
}
const tidy = async (...ids: string[]) => {
  for (const id of ids) await db(`orders?id=eq.${id}&status=neq.completed`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) }).catch(noop)
}

/** Store: Pick-ups page, searched to one order, its card opened */
async function openOnPickups(seller: Page, search: string, code: string) {
  await seller.goto("/seller/pickups")
  await seller.getByRole("searchbox", { name: /search pick-ups/i }).fill(search)
  await seller.getByRole("button").filter({ hasText: `#${code}` }).first().click()
  const card = seller.getByRole("dialog", { name: "Pick-up" })
  await expect(card).toBeVisible()
  return card
}

test.beforeEach(async () => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  // Skip cleanly on a test database without the pick-up scripts
  const ok = await db("orders?select=pickup_token&limit=1").then(() => true, () => false)
  test.skip(!ok, "Run scripts/74_pickup_qr.sql (and 75–77) on the test database")
})

test("buyer chooses a day and gets a QR; the store finds, checks and hands over; a second scan is refused", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await readyOrder(buyer)
  const code = id.slice(0, 8).toUpperCase()
  try {
    // Buyer: choose today → the pick-up QR shows, with the four actions above it
    await buyer.goto(`/marketplace/orders/${id}`)
    await buyer.getByRole("button", { name: /pick up today/i }).click()
    await expect(buyer.getByRole("img", { name: `Pick-up QR for order ${code}` })).toBeVisible({ timeout: 20_000 })
    for (const name of [/chat with seller/i, /receipt/i, /request reschedule/i, /^pasalo/i]) await expect(buyer.getByRole("button", { name }).or(buyer.getByRole("link", { name })).first()).toBeVisible()
    expect((await order(id)).pickup_date).toBe(manilaDay())
    const token = (await order(id)).pickup_token as string

    // Store: Pick-ups lists it today; search by order number; the I.D. stays hidden until asked
    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    let card = await openOnPickups(seller, code.toLowerCase(), code)
    await expect(card.getByText(/bought from your store/i)).toBeVisible()
    await card.getByRole("button", { name: /show i\.d\. & cor/i }).click()
    await expect(card.getByRole("button", { name: /hide i\.d\. & cor/i })).toBeVisible({ timeout: 15_000 })
    await card.getByRole("button", { name: "Close" }).click()

    // Offline list: the Excel file downloads
    const download = seller.waitForEvent("download")
    await seller.getByRole("button", { name: /^excel$/i }).click()
    expect((await download).suggestedFilename()).toMatch(/Pick-ups.*\.xlsx$/)

    // The QR link (what a phone camera opens) lands on Pick-ups with the order open → hand over
    await seller.goto(`/pickup/${token}`)
    card = seller.getByRole("dialog", { name: "Pick-up" })
    await expect(card.getByText(`Order #${code}`)).toBeVisible({ timeout: 30_000 })
    await card.getByRole("button", { name: /mark as claimed/i }).click()
    await confirmPopup(seller)
    await status(id, "completed")
    expect((await order(id)).picked_up_at).toBeTruthy()

    // The same QR again: refused as already picked up
    await seller.goto(`/pickup/${token}`)
    await expect(seller.getByRole("dialog", { name: "Pick-up" }).getByText(/already picked up/i)).toBeVisible({ timeout: 30_000 })

    // Buyer: the order shows completed
    await buyer.goto(`/marketplace/orders/${id}`)
    await expect(buyer.getByText(/completed/i).first()).toBeVisible()
  } finally { await tidy(id) }
})

test("a QR that isn't a real pick-up code is refused", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller/pickups?scan=00000000-0000-4000-8000-000000000000")
  await expect(page.getByRole("alert").filter({ hasText: /invalid qr/i })).toBeVisible({ timeout: 20_000 })
})

test("buyer requests a reschedule with a reason; the store approves it", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await readyOrder(buyer)
  const code = id.slice(0, 8).toUpperCase()
  try {
    await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ pickup_date: manilaDay() }) })
    await buyer.goto(`/marketplace/orders/${id}`)
    await buyer.getByRole("button", { name: /^request reschedule/i }).click()
    const dialog = buyer.getByRole("dialog", { name: "Request reschedule" })
    await dialog.getByRole("button", { name: "Sick" }).click()
    await dialog.getByLabel("New pick-up day").fill(manilaDay(2))
    await dialog.getByRole("button", { name: /send request/i }).click()
    await expect(dialog).toBeHidden({ timeout: 15_000 })
    await expect(buyer.getByRole("button", { name: /^request reschedule/i })).toContainText(/waiting/i)

    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    await seller.goto("/seller/pickups")
    const requests = seller.getByRole("region", { name: /new pick-up day requests/i })
    await requests.getByRole("listitem").filter({ hasText: `#${code}` }).getByRole("button", { name: /^approve$/i }).click()
    await expect.poll(async () => (await order(id)).pickup_date, { timeout: 20_000 }).toBe(manilaDay(2))

    await buyer.reload()
    await expect(buyer.getByRole("button", { name: /^request reschedule/i })).toContainText(/approved/i, { timeout: 15_000 })
  } finally { await tidy(id) }
})

test("pasalo: the buyer names a guest and gets a PIN; a wrong PIN is refused; the right one hands over", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await readyOrder(buyer)
  const code = id.slice(0, 8).toUpperCase()
  const idNumber = `G-${runId()}`.toUpperCase()
  try {
    await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ pickup_date: manilaDay() }) })
    await buyer.goto(`/marketplace/orders/${id}`)
    await buyer.getByRole("button", { name: /^pasalo/i }).click()
    const dialog = buyer.getByRole("dialog", { name: /pasalo/i })
    await dialog.getByRole("radio", { name: /guest/i }).click()
    await dialog.getByRole("textbox", { name: "Full name" }).fill("Juan Dela Cruz")
    await dialog.getByRole("textbox", { name: "I.D. number" }).fill(idNumber)
    await dialog.getByRole("button", { name: /save and get pin/i }).click()
    const pinBox = dialog.locator("span[aria-live=polite]")
    await expect(pinBox).toHaveText(/^\d{6}$/, { timeout: 15_000 })
    const pin = must(await pinBox.textContent()).trim()
    await dialog.getByRole("button", { name: /^hide$/i }).click()
    await expect(pinBox).toHaveText("••••••")

    // Store: find by the guest's I.D. number, wrong PIN first, then the right one
    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    const card = await openOnPickups(seller, idNumber, code)
    await expect(card.getByText("Juan Dela Cruz")).toBeVisible()
    const wrong = pin === "000000" ? "111111" : "000000"
    await card.getByRole("textbox", { name: "Pasalo PIN" }).fill(wrong)
    await card.getByRole("checkbox").check()
    await card.getByRole("button", { name: /hand to juan/i }).click()
    await expect(card.getByRole("alert").filter({ hasText: /wrong pin/i })).toBeVisible({ timeout: 15_000 })
    await card.getByRole("textbox", { name: "Pasalo PIN" }).fill(pin)
    await card.getByRole("button", { name: /hand to juan/i }).click()
    await status(id, "completed")
    expect((await db(`pickup_proxies?order_id=eq.${id}&select=status`))[0].status).toBe("used")
  } finally { await tidy(id) }
})

test("pre-order stock arrives: the oldest paid order gets a partial offer; the buyer takes it and the order splits", async ({ browser }) => {
  const ok = await db("preorder_offers?select=id&limit=1").then(() => true, () => false)
  test.skip(!ok, "Run scripts/77_preorder_batches.sql on the test database")
  const product = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=id,name,seller_id,price,stock`))[0]
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  // The buyer's id, from an order they just made
  const probe = await placeWalkInOrder(buyer)
  const buyerId = (await order(probe)).buyer_id as string
  await tidy(probe)

  // A paid pre-order for more than the shop can supply after this delivery (in stock + 1 arriving)
  const want = Number(product.stock) + 5
  const [pre] = await db("orders", { method: "POST", body: JSON.stringify({ buyer_id: buyerId, seller_id: product.seller_id, status: "paid", total: Number(product.price) * want, amount_paid: Number(product.price) * want, payment_method: "cash", is_preorder: true }) })
  const ids = [pre.id as string]
  try {
    await db("order_items", { method: "POST", body: JSON.stringify({ order_id: pre.id, product_id: product.id, seller_id: product.seller_id, product_name: product.name, quantity: want, unit_price: product.price }) })

    // Store: Pre-order stock arrived → 1 piece → what will happen shows by itself → release & notify
    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    await seller.goto("/seller/orders")
    await seller.getByRole("button", { name: /pre-order stock arrived/i }).click()
    const dialog = seller.getByRole("dialog", { name: /pre-order stock arrived/i })
    await dialog.getByRole("combobox").first().selectOption(product.id)
    await dialog.getByRole("spinbutton", { name: `Arrived ${product.name}` }).fill("1")
    await expect(dialog.getByRole("status")).toContainText(/only gets? part of their order/i, { timeout: 20_000 })
    await dialog.getByRole("button", { name: /release & notify/i }).click()
    await confirmPopup(seller)
    await expect.poll(async () => (await db(`preorder_offers?order_id=eq.${pre.id}&status=eq.pending&select=id`)).length, { timeout: 20_000 }).toBe(1)

    // Buyer: "N of your M pieces arrived" → take them now → a separate ready order; the rest stay in line
    await buyer.goto(`/marketplace/orders/${pre.id}`)
    await expect(buyer.getByText(`of your ${want} pieces arrived`)).toBeVisible({ timeout: 20_000 })
    await buyer.getByRole("button", { name: /^take \d+ now$/i }).click()
    await buyer.waitForURL((u) => u.pathname.startsWith("/marketplace/orders/") && !u.pathname.endsWith(pre.id), { timeout: 30_000 })
    const split = must(buyer.url().split("/").pop())
    ids.push(split)
    const [ready, rest] = [await order(split), await order(pre.id)]
    expect(ready.status).toBe("ready_for_pickup")
    expect(ready.split_from).toBe(pre.id)
    expect(rest.status).toBe("paid")
    const qty = async (oid: string) => (await db(`order_items?order_id=eq.${oid}&select=quantity`)).reduce((n: number, r: { quantity: number }) => n + r.quantity, 0)
    expect((await qty(split)) + (await qty(pre.id))).toBe(want)
    // Money moved, none lost
    expect(Number(ready.amount_paid) + Number(rest.amount_paid)).toBeCloseTo(Number(product.price) * want, 2)
  } finally {
    await db(`preorder_offers?order_id=eq.${pre.id}&status=eq.pending`, { method: "PATCH", body: JSON.stringify({ status: "expired" }) }).catch(noop)
    await tidy(...ids)
  }
})

test("pre-order stock arrives into a pick-up session: the first in line get its seats, the rest choose a day", async ({ browser }) => {
  const ok = await db("pickup_sessions?select=id&limit=1").then(() => true, () => false)
  test.skip(!ok, "Run scripts/80_pickup_sessions.sql on the test database")
  const product = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=id,name,seller_id,price`))[0]
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const probe = await placeWalkInOrder(buyer)
  const buyerId = (await order(probe)).buyer_id as string
  await tidy(probe)

  // Four paid pre-orders (one buyer, like a student ordering four sizes) and a session with 3 seats
  const tomorrow = new Date(Date.now() + 8 * 3600_000 + 86_400_000).toISOString().slice(0, 10)
  const [session] = await db("pickup_sessions", { method: "POST", body: JSON.stringify({ store_id: product.seller_id, day: tomorrow, starts: "06:00", ends: "06:30", location: `Test room ${runId()}`, capacity: 3 }) })
  const ids: string[] = []
  try {
    for (let i = 0; i < 4; i++) {
      const [pre] = await db("orders", { method: "POST", body: JSON.stringify({ buyer_id: buyerId, seller_id: product.seller_id, status: "paid", total: Number(product.price), amount_paid: Number(product.price), payment_method: "cash", is_preorder: true }) })
      ids.push(pre.id)
      await db("order_items", { method: "POST", body: JSON.stringify({ order_id: pre.id, product_id: product.id, seller_id: product.seller_id, product_name: product.name, quantity: 1, unit_price: product.price }) })
    }

    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    await seller.goto("/seller/orders")
    await seller.getByRole("button", { name: /pre-order stock arrived/i }).click()
    const dialog = seller.getByRole("dialog", { name: /pre-order stock arrived/i })
    await dialog.getByRole("combobox").first().selectOption(product.id)
    await dialog.getByRole("spinbutton", { name: `Arrived ${product.name}` }).fill("4")
    await dialog.getByLabel(/pick-up session for the ready orders/i).selectOption(session.id)
    // What will happen shows by itself; Release & notify can be pressed without a Preview step
    await expect(dialog.getByRole("status")).toContainText(/becomes? ready for pick-up/i, { timeout: 20_000 })
    await expect(dialog.getByRole("status")).toContainText(/first 3 in line are booked into/i)
    await dialog.getByRole("button", { name: /release & notify/i }).click()
    await confirmPopup(seller)

    // Exactly the 3 seats are given, first in line first; the 4th chooses a day
    await expect.poll(async () => (await db(`orders?pickup_session_id=eq.${session.id}&select=id`)).length, { timeout: 20_000 }).toBe(3)
    const mine = await db(`orders?id=in.(${ids.join(",")})&select=id,status,pickup_session_id,created_at&order=created_at`)
    expect(mine.every((o: { status: string }) => o.status === "ready_for_pickup")).toBe(true)
    expect(mine.filter((o: { pickup_session_id: string | null }) => !o.pickup_session_id).length).toBeGreaterThanOrEqual(1)
  } finally {
    await tidy(...ids)
    await db(`pickup_sessions?id=eq.${session.id}`, { method: "DELETE" }).catch(noop)
  }
})
