import { expect, test } from "@playwright/test"
import { confirmPopup, needs, placeWalkInOrder, runId, signIn, testPhoto } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * Pick-up tools (scripts/79): day-before reminders, "Orders by product" (mark all ready, message all
 * buyers), the pick-up report, the list kept on the phone when offline, and order I.D. photos removed
 * 30 days after the order closes.
 */
test.setTimeout(4 * 60_000)

async function db(path: string, init: RequestInit = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const res = await safeFetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation", ...init.headers } })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(body)}`)
  return body
}
const order = async (id: string) => (await db(`orders?id=eq.${id}&select=*`))[0]
const manilaDay = (offset = 0) => new Date(Date.now() + 8 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10)
const tidy = async (...ids: string[]) => {
  for (const id of ids) await db(`orders?id=eq.${id}&status=neq.completed`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) }).catch(() => {})
}

test.beforeEach(async () => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  const ok = await db("product_announcements?select=id&limit=1").then(() => true, () => false)
  test.skip(!ok, "Run scripts/79_pickup_tools.sql on the test database")
})

test("the buyer is reminded the day before the pick-up day, once", async ({ page }) => {
  await signIn(page, "BUYER")
  const id = await placeWalkInOrder(page)
  const code = id.slice(0, 8).toUpperCase()
  try {
    await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) })
    await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "ready_for_pickup", pickup_date: manilaDay(1) }) })
    const buyerId = (await order(id)).buyer_id
    // Opening My Orders runs the reminders (no scheduler needed)
    await page.goto("/marketplace/orders")
    await expect.poll(async () => (await order(id)).pickup_reminded_at, { timeout: 20_000 }).toBeTruthy()
    const notes = await db(`notifications?user_id=eq.${buyerId}&title=eq.Pick-up%20tomorrow&body=like.*${code}*&select=id`)
    expect(notes.length).toBe(1)
    // A second visit doesn't remind again
    await page.goto("/marketplace/orders")
    await page.waitForLoadState("networkidle")
    expect((await db(`notifications?user_id=eq.${buyerId}&title=eq.Pick-up%20tomorrow&body=like.*${code}*&select=id`)).length).toBe(1)
    // A new day = a new reminder
    await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ pickup_date: manilaDay() }) })
    expect((await order(id)).pickup_reminded_at).toBeNull()
  } finally { await tidy(id) }
})

test("Orders by product: mark every paid in-stock order ready, then message all buyers", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await placeWalkInOrder(buyer)
  const product = (await db(`products?id=eq.${process.env.TEST_PRODUCT_ID}&select=id,name`))[0]
  const message = `Pick-up moves to Room 101 tomorrow. ${runId()}`
  try {
    await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) })
    await db(`product_announcements?product_id=eq.${product.id}`, { method: "DELETE" }) // the 10-minute limit from an earlier run

    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    await seller.goto("/seller/orders")
    await seller.getByRole("button", { name: /orders by product/i }).click()
    const dialog = seller.getByRole("dialog", { name: "Orders by product" })
    await dialog.getByRole("combobox").selectOption(product.id)
    // Since pick-up sessions (scripts/80): choose "All waiting", then "Notify all N"
    await dialog.getByRole("radio", { name: /^all waiting/i }).click()
    await dialog.getByRole("button", { name: /^notify all \d+/i }).click()
    await confirmPopup(seller)
    await expect.poll(async () => (await order(id)).status, { timeout: 20_000 }).toBe("ready_for_pickup")

    await dialog.getByRole("textbox", { name: "Message to buyers" }).fill(message)
    await dialog.getByRole("button", { name: /^send$/i }).click()
    await expect(seller.getByText(/message sent to \d+ buyer/i).first()).toBeVisible({ timeout: 15_000 })
    const buyerId = (await order(id)).buyer_id
    await expect.poll(async () => (await db(`notifications?user_id=eq.${buyerId}&body=eq.${encodeURIComponent(message)}&select=id`)).length, { timeout: 15_000 }).toBe(1)
    // A second message right away is refused (once every 10 minutes per product)
    await dialog.getByRole("textbox", { name: "Message to buyers" }).fill("Second message right away")
    await dialog.getByRole("button", { name: /^send$/i }).click()
    await expect(dialog.getByRole("alert")).toContainText(/wait 10 minutes/i, { timeout: 15_000 })
  } finally {
    await db(`product_announcements?product_id=eq.${product.id}`, { method: "DELETE" }).catch(() => {})
    await tidy(id)
  }
})

test("the pick-up report counts the period; the list stays on the phone when the signal drops", async ({ page, context }) => {
  await signIn(page, "SELLER")
  await page.goto("/seller/pickups")
  await page.getByRole("button", { name: /^report$/i }).click()
  const report = page.getByRole("region", { name: "Pick-up report" })
  await expect(report.getByText("Picked up on time")).toBeVisible({ timeout: 20_000 })
  await report.getByRole("button", { name: "Last 30 days" }).click()
  await expect(report.getByText("Missed their day")).toBeVisible({ timeout: 20_000 })

  // Offline: the saved list stays, with a note
  await page.getByRole("button", { name: /^report$/i }).click()
  await context.setOffline(true)
  try {
    await page.getByRole("button", { name: "Refresh list" }).click()
    await expect(page.getByRole("status").filter({ hasText: /offline/i })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole("searchbox", { name: /search pick-ups/i })).toBeEnabled()
  } finally { await context.setOffline(false) }
  await expect(page.getByRole("status").filter({ hasText: /offline/i })).toBeHidden({ timeout: 20_000 })
})

test("an I.D. photo sent with an order is deleted 30 days after the order closes", async ({ page, browser }) => {
  await signIn(page, "BUYER")
  const id = await placeWalkInOrder(page)
  const o = await order(id)
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!
  const path = `${o.seller_id}/${o.buyer_id}/e2e-${runId()}.png`
  const photo = testPhoto()
  const up = await safeFetch(`${url}/storage/v1/object/preorder-ids/${path}`, { method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": photo.mimeType }, body: photo.buffer })
  expect(up.ok).toBe(true)
  // A completed order, picked up 40 days ago, with that photo
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) })
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "ready_for_pickup" }) })
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "completed", buyer_id_path: path, picked_up_at: new Date(Date.now() - 40 * 86_400_000).toISOString() }) })

  // The store opens Pick-ups: the clean-up runs
  const seller = await browser.newPage() // a separate sign-in (this page is the buyer)
  await signIn(seller, "SELLER")
  await seller.goto("/seller/pickups")
  await expect.poll(async () => (await order(id)).buyer_id_path, { timeout: 30_000 }).toBeNull()
  const left = await safeFetch(`${url}/storage/v1/object/preorder-ids/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
  expect(left.status).not.toBe(200)
})
