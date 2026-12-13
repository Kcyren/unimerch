import { expect, test } from "@playwright/test"
import { needs, placeWalkInOrder, signIn } from "./helpers"
import { safeFetch } from "../support/safe.cjs"

/**
 * Refunds (scripts/81): the buyer asks for one on an in-stock order they picked up; the store refunds
 * it in full from the request. A partial refund keeps the order open, never more than was paid, and the
 * rest makes it "Returned / Refunded". Royalty already remitted becomes a credit on the next remittance.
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
const paid = async (id: string, completed = false) => {
  await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "paid" }) })
  if (completed) {
    await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "ready_for_pickup" }) })
    await db(`orders?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: "completed" }) })
  }
}

test.beforeEach(async () => {
  needs("TEST_PRODUCT_ID", "SUPABASE_SERVICE_ROLE_KEY")
  const ok = await db("order_refunds?select=id&limit=1").then(() => true, () => false)
  test.skip(!ok, "Run scripts/81_refunds_deals.sql on the test database")
})

test("the buyer asks for a refund of a picked-up order; the store refunds it in full from the request", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await placeWalkInOrder(buyer)
  const code = id.slice(0, 8).toUpperCase()
  await paid(id, true)
  const total = Number((await order(id)).total)

  await buyer.goto(`/marketplace/orders/${id}`)
  await buyer.getByRole("button", { name: /^request refund/i }).click()
  const ask = buyer.getByRole("dialog", { name: /request a refund/i })
  await ask.getByRole("radio", { name: "Not to my liking" }).click()
  await ask.getByRole("textbox", { name: "Details" }).fill("The color looks different in person.")
  await ask.getByRole("button", { name: /send request/i }).click()
  await expect(buyer.getByRole("button", { name: /^request refund/i })).toContainText(/waiting/i, { timeout: 15_000 })

  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  // The Orders page points to the Refunds page, where requests are answered
  await seller.goto("/seller/orders")
  await seller.getByRole("link", { name: "Refund requests" }).click()
  await expect(seller).toHaveURL(/\/seller\/refunds/)
  await seller.getByRole("listitem").filter({ hasText: `Order #${code}` }).getByRole("button", { name: /^refund$/i }).click()
  const dialog = seller.getByRole("dialog", { name: "Refund" })
  await expect(dialog.getByRole("textbox", { name: "Reason" })).toHaveValue("Not to my liking")
  await dialog.getByRole("radio", { name: "GCash" }).click()
  await dialog.getByRole("button", { name: /record refund/i }).click()
  await expect.poll(async () => (await order(id)).status, { timeout: 20_000 }).toBe("refunded")
  expect(Number((await order(id)).refunded_amount)).toBeCloseTo(total, 2)
  expect((await db(`refund_requests?order_id=eq.${id}&select=status`))[0].status).toBe("approved")
  // History: it moves to Refunded, and Refunds given lists it
  await seller.getByRole("tab", { name: /^refunded/i }).click()
  await expect(seller.getByRole("listitem").filter({ hasText: `Order #${code}` })).toContainText(/refunded/i)
  await seller.getByRole("tab", { name: /refunds given/i }).click()
  await expect(seller.getByRole("listitem").filter({ hasText: `Order #${code}` }).first()).toBeVisible()

  await buyer.reload()
  await expect(buyer.getByText(/paid after refunds/i)).toBeVisible({ timeout: 15_000 })
})

test("a partial refund keeps the order; more than was paid is refused; the rest closes it", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await placeWalkInOrder(buyer)
  const code = id.slice(0, 8).toUpperCase()
  // Refunds are given after pick-up (scripts/89): the order is completed first
  await paid(id, true)
  const total = Number((await order(id)).total)
  const half = Math.round(total * 50) / 100

  const seller = await browser.newPage()
  await signIn(seller, "SELLER")
  const openRefund = async () => {
    await seller.goto("/seller/orders")
    await seller.getByRole("button", { name: /transaction history/i }).click()
    await seller.getByPlaceholder(/find an order/i).fill(code.toLowerCase())
    const card = seller.locator("div.rounded-2xl").filter({ hasText: `#${code.toLowerCase()}` }).filter({ has: seller.getByRole("button", { name: /^refund$/i }) }).last()
    await card.getByRole("button", { name: /^refund$/i }).click()
    return seller.getByRole("dialog", { name: "Refund" })
  }

  let dialog = await openRefund()
  await dialog.getByRole("radio", { name: "Partial" }).click()
  await dialog.getByRole("spinbutton").fill(String(half))
  await dialog.getByRole("button", { name: "Wrong size" }).click()
  await dialog.getByRole("button", { name: /record refund/i }).click()
  await expect.poll(async () => Number((await order(id)).refunded_amount), { timeout: 20_000 }).toBeCloseTo(half, 2)
  expect((await order(id)).status).toBe("completed")
  await expect(seller.getByText(`Refunded ₱${half.toLocaleString(undefined, { maximumFractionDigits: 2 })}`).first()).toBeVisible({ timeout: 15_000 })

  // More than what's left: refused
  dialog = await openRefund()
  await dialog.getByRole("radio", { name: "Partial" }).click()
  await dialog.getByRole("spinbutton").fill(String(total))
  await dialog.getByRole("button", { name: "Defective" }).click()
  await dialog.getByRole("button", { name: /record refund/i }).click()
  await expect(dialog.getByRole("alert")).toContainText(/refund up to/i)

  // The rest: the order becomes Returned / Refunded
  await dialog.getByRole("radio", { name: /^full/i }).click()
  await dialog.getByRole("button", { name: /record refund/i }).click()
  await expect.poll(async () => (await order(id)).status, { timeout: 20_000 }).toBe("refunded")
  expect((await db(`order_refunds?order_id=eq.${id}&select=id`)).length).toBe(2)
})

test("royalty already remitted becomes a credit taken off the next remittance", async ({ browser }) => {
  const buyer = await browser.newPage()
  await signIn(buyer, "BUYER")
  const id = await placeWalkInOrder(buyer)
  await paid(id, true)
  const o = await order(id)
  const [line] = await db(`order_items?order_id=eq.${id}&select=id,quantity`)
  // This line was remitted (royalty ₱5 a unit) in an approved remittance
  const [rem] = await db("royalty_remittances", { method: "POST", body: JSON.stringify({ store_id: o.seller_id, method: "gcash", receipt_url: "https://example.com/r.png", status: "approved", amount: 5 * line.quantity }) })
  await db(`order_items?id=eq.${line.id}`, { method: "PATCH", body: JSON.stringify({ royalty_amount: 5, royalty_percentage: 3, royalty_store_id: o.seller_id, remittance_id: rem.id }) })
  try {
    const seller = await browser.newPage()
    await signIn(seller, "SELLER")
    await seller.goto("/seller/orders")
    await seller.getByRole("tab", { name: /transaction history/i }).or(seller.getByRole("button", { name: /transaction history/i })).first().click()
    await seller.getByPlaceholder(/find an order/i).fill(id.slice(0, 8))
    await seller.getByRole("button", { name: /^refund$/i }).first().click()
    const dialog = seller.getByRole("dialog", { name: "Refund" })
    await dialog.getByRole("button", { name: "Defective" }).click()
    await dialog.getByRole("button", { name: /record refund/i }).click()
    await expect.poll(async () => (await order(id)).status, { timeout: 20_000 }).toBe("refunded")
    const credits = await db(`royalty_credits?order_id=eq.${id}&select=amount,applied_remittance_id`)
    expect(credits.length).toBe(1)
    expect(Number(credits[0].amount)).toBeCloseTo(5 * line.quantity, 2)
    expect(credits[0].applied_remittance_id).toBeNull()
  } finally {
    await db(`royalty_credits?order_id=eq.${id}`, { method: "DELETE" }).catch(() => {})
    await db(`order_items?id=eq.${line.id}`, { method: "PATCH", body: JSON.stringify({ remittance_id: null }) }).catch(() => {})
    await db(`royalty_remittances?id=eq.${rem.id}`, { method: "DELETE" }).catch(() => {})
  }
})
