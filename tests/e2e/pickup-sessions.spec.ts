import { expect, test } from "@playwright/test"
import { confirmPopup, needs, placeWalkInOrder, signIn } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * Pick-up sessions (scripts/80): the shop opens a time and place for N people; "Notify" marks the first
 * buyers in line ready and books them into sessions (split, e.g. morning / afternoon); a full session
 * can't be booked; cancelling a session or adding busy time over it clears its bookings with no penalty.
 */
test.setTimeout(5 * 60_000)

async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
const order = async (id: string) => (await db(`orders?id=eq.${id}&select=*`))[0]
const manilaDay = (offset = 0) => new Date(Date.now() + 8 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10)

test.beforeEach(async () => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  const ok = await db("pickup_sessions?select=id&limit=1").then(() => true, () => false)
  test.skip(!ok, "Run scripts/80_pickup_sessions.sql on the test database")
})

test("Notify splits the first buyers in line into a morning and an afternoon session; the rest wait; full sessions can't be booked; cancelling and busy time clear bookings", async ({ browser }) => {
  const product = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=id,name,seller_id`))[0]
  const store = product.seller_id as string
  const day = manilaDay(2)
  const made: string[] = [], orders: string[] = [], busy: string[] = []
  try {
    // Earlier paid in-stock orders of this product would be first in line: set them aside
    const old = await db(`order_items?product_id=eq.${product.id}&select=order_id,orders!inner(id,status,is_preorder)&orders.status=eq.paid&orders.is_preorder=eq.false`)
    for (const r of old as { order_id: string }[]) await db(`orders?id=eq.${r.order_id}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) })

    const [morning] = await db("pickup_sessions", { method: "POST", body: JSON.stringify({ store_id: store, day, starts: "08:00", ends: "11:30", location: "E2E lobby", capacity: 1 }) })
    const [afternoon] = await db("pickup_sessions", { method: "POST", body: JSON.stringify({ store_id: store, day, starts: "13:00", ends: "16:00", location: "E2E lobby", capacity: 1 }) })
    made.push(morning.id, afternoon.id)

    // Three paid orders, oldest first
    const buyer = await browser.newPage()
    await signIn(buyer, "BUYER")
    for (let i = 0; i < 3; i++) {
      const id = await placeWalkInOrder(buyer)
      orders.push(id)
      await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) })
    }

    // Store: Orders by product → first in line, into sessions: morning 1, afternoon 1
    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    await seller.goto("/seller/orders")
    await seller.getByRole("button", { name: /orders by product/i }).click()
    const dialog = seller.getByRole("dialog", { name: "Orders by product" })
    await dialog.getByRole("combobox").first().selectOption(product.id)
    await dialog.getByRole("radio", { name: /first in line, into sessions/i }).click()
    await dialog.getByRole("combobox", { name: "Session 1" }).selectOption(morning.id)
    await dialog.getByRole("spinbutton", { name: "How many for session 1" }).fill("1")
    await dialog.getByRole("button", { name: /add another session/i }).click()
    await dialog.getByRole("combobox", { name: "Session 2" }).selectOption(afternoon.id)
    await dialog.getByRole("spinbutton", { name: "How many for session 2" }).fill("1")
    // Preview: one in each group, one more stays waiting
    await expect(dialog.getByText(/^Morning ·/)).toBeVisible({ timeout: 15_000 })
    await expect(dialog.getByText(/^Afternoon ·/)).toBeVisible()
    await expect(dialog.getByText(/1 more stay waiting/)).toBeVisible()
    await dialog.getByRole("button", { name: /^notify 2/i }).click()
    await confirmPopup(seller)
    await expect.poll(async () => (await order(orders[0])).pickup_session_id, { timeout: 20_000 }).toBe(morning.id)
    expect((await order(orders[1])).pickup_session_id).toBe(afternoon.id)
    expect((await order(orders[2])).status).toBe("paid")
    const buyerId = (await order(orders[0])).buyer_id
    expect((await db(`notifications?user_id=eq.${buyerId}&title=like.Ready!%20Pick%20up*&body=like.*${orders[0].slice(0, 8).toUpperCase()}*&select=id`)).length).toBe(1)

    // The third: notified with everyone else ("All"), then both sessions are full
    await dialog.getByRole("radio", { name: /all waiting/i }).click()
    await dialog.getByRole("button", { name: /^notify all/i }).click()
    await confirmPopup(seller)
    await expect.poll(async () => (await order(orders[2])).status, { timeout: 20_000 }).toBe("ready_for_pickup")
    await buyer.goto(`/marketplace/orders/${orders[2]}`)
    await expect(buyer.getByText(/no seats left in any session/i)).toBeVisible({ timeout: 20_000 })
    // One more seat in the afternoon → the buyer books it
    await db(`pickup_sessions?id=eq.${afternoon.id}`, { method: "PATCH", body: JSON.stringify({ capacity: 2 }) })
    await buyer.reload()
    await buyer.getByRole("button", { name: /1 left/i }).click()
    await expect(buyer.getByText(/^Pick-up: /)).toBeVisible({ timeout: 20_000 })
    expect((await order(orders[2])).pickup_session_id).toBe(afternoon.id)

    // The store cancels the morning session: its booking is cleared, no penalty
    await seller.goto("/seller/pickups")
    const panel = seller.getByRole("region", { name: "Pick-up sessions" })
    await panel.getByRole("button", { name: /^cancel session .*8:00 AM/i }).click()
    await confirmPopup(seller)
    await expect.poll(async () => (await order(orders[0])).pickup_session_id, { timeout: 20_000 }).toBeNull()
    expect((await order(orders[0])).status).toBe("ready_for_pickup")

    // Busy time over the afternoon: that session is called off as well
    const [b] = await db("seller_busy_dates", { method: "POST", body: JSON.stringify({ store_id: store, start_date: day, end_date: day, start_time: "12:00", end_time: "17:00", note: "E2E busy" }) })
    busy.push(b.id)
    await expect.poll(async () => (await db(`pickup_sessions?id=eq.${afternoon.id}&select=cancelled_at`))[0].cancelled_at, { timeout: 20_000 }).toBeTruthy()
    expect((await order(orders[1])).pickup_session_id).toBeNull()
  } finally {
    for (const id of busy) await db(`seller_busy_dates?id=eq.${id}`, { method: "DELETE" }).catch(() => {})
    for (const id of made) await db(`pickup_sessions?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ cancelled_at: new Date().toISOString() }) }).catch(() => {})
    for (const id of orders) await db(`orders?id=eq.${id}&status=neq.completed`, { method: "PATCH", body: JSON.stringify({ status: "cancelled", pickup_session_id: null }) }).catch(() => {})
  }
})

test("the store adds a session on the Pick-ups page and sees its head count", async ({ page }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller/pickups")
  const panel = page.getByRole("region", { name: "Pick-up sessions" })
  await panel.getByRole("button", { name: /add session/i }).click()
  // The weekly pattern in the same panel has its own From / Until boxes: use the new session form
  const form = panel.locator("div").filter({ has: page.getByLabel("Day", { exact: true }) }).filter({ has: page.getByRole("button", { name: /save session/i }) }).last()
  await form.getByLabel("Day", { exact: true }).fill(manilaDay(3))
  await form.getByLabel("From").fill("09:00")
  await form.getByLabel("Until").fill("10:00")
  await form.getByLabel("Place").fill("E2E room 101")
  await form.getByLabel("How many people").fill("7")
  await form.getByRole("button", { name: /save session/i }).click()
  await expect(panel.getByText("0 / 7 booked")).toBeVisible({ timeout: 20_000 })
  await expect(panel.getByText("E2E room 101")).toBeVisible()
  // Tidy: called off again
  const rows = await db(`pickup_sessions?location=eq.E2E%20room%20101&cancelled_at=is.null&select=id`)
  for (const r of rows as { id: string }[]) await db(`pickup_sessions?id=eq.${r.id}`, { method: "PATCH", body: JSON.stringify({ cancelled_at: new Date().toISOString() }) })
})
